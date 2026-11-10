//! 本机 skill 管理：只读汇总 + 通过 cc-switch 的 sync-profile.sh / audit.py 完成写操作。
//!
//! 事实源（约定见 ~/.cc-switch/skills/skill-lifecycle-manager/SKILL.md）：
//! - 实体：~/.cc-switch/skills/<name>/SKILL.md
//! - 启用清单：~/.cc-switch/skill-profiles/<profile>.list（+ <profile>.external.list）
//! - 运行时组合：~/.cc-switch/skill-profiles/runtimes.conf
//! - 各端实际托管：<运行时目录>/.cc-switch-managed
//!
//! 本模块不自己建链，所有链接变化都交给 sync-profile.sh，保证与终端操作结果一致。

use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet};
use std::path::{Path, PathBuf};
use std::process::Command;

const MARKER: &str = ".cc-switch-managed";

fn home() -> PathBuf {
    dirs::home_dir().unwrap_or_default()
}
fn cc_root() -> PathBuf {
    home().join(".cc-switch")
}
fn canon_dir() -> PathBuf {
    cc_root().join("skills")
}
fn profile_dir() -> PathBuf {
    cc_root().join("skill-profiles")
}
fn runtimes_conf() -> PathBuf {
    profile_dir().join("runtimes.conf")
}
fn sync_script() -> PathBuf {
    profile_dir().join("sync-profile.sh")
}
fn audit_script() -> PathBuf {
    canon_dir().join("skill-lifecycle-manager/scripts/audit.py")
}

// ---------- 数据结构 ----------

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Runtime {
    pub name: String,
    pub label: String,
    pub dir: String,
    pub profiles: Vec<String>,
    /// marker 首行自述，如 "runtime kiro" / "user backend"；无 marker 为 None
    pub declared_scope: Option<String>,
    /// 是否已由 runtime 作用域管理（否则下一次同步会接管）
    pub migrated: bool,
    pub managed_count: usize,
    /// 多个工具共读的目录（目前是 ~/.agents/skills）
    pub shared: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Profile {
    pub name: String,
    /// 中心库成员
    pub skills: Vec<String>,
    /// 外部安装器维护的入口（名称 -> 绝对路径）
    pub external: BTreeMap<String, String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SkillInfo {
    pub name: String,
    pub description: String,
    /// "canon" | "external" | "local"
    pub source: String,
    /// 被 unmanaged.list 中某条规则命中。与 source 正交：hbcli-* 既是 external 也豁免
    pub unmanaged: bool,
    pub path: String,
    pub profiles: Vec<String>,
}

/// unmanaged.list 的一条规则，附实际命中统计（让「死规则」看得见）
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UnmanagedRule {
    pub pattern: String,
    /// 第二列：软链目标必须包含的片段；实体目录忽略
    pub fragment: Option<String>,
    /// 跨运行时累加的命中条目数
    pub hits: usize,
    /// 命中的 skill 名（去重）
    pub skills: Vec<String>,
    /// 命中的运行时名（去重）
    pub runtimes: Vec<String>,
}

/// 一条具体命中：哪个运行时的哪个条目落在这条规则下
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UnmanagedHit {
    pub skill: String,
    pub runtime: String,
    pub pattern: String,
    /// "link" 软链 | "entity" 实体目录
    pub kind: String,
    /// 软链指向的绝对路径；实体目录为 None
    pub target: Option<String>,
    /// 软链目标与规则第二列不符（audit.py 的 WRONG_TARGET）
    pub wrong_target: bool,
}

/// 某个 skill 在某个运行时目录里的实际形态
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Cell {
    /// "managed" 托管且有效 | "dead" 托管但悬空 | "missing" 托管但不在目录
    /// | "manual" 手工软链 | "rogue" 散落实体 | "unmanaged" 已登记豁免
    pub state: String,
    pub target: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SkillsOverview {
    pub runtimes: Vec<Runtime>,
    pub profiles: Vec<Profile>,
    pub skills: Vec<SkillInfo>,
    /// runtime 名称 -> skill 名称 -> 形态
    pub cells: BTreeMap<String, BTreeMap<String, Cell>>,
    /// unmanaged.list 的规则及命中统计，供「豁免」视图展示
    pub unmanaged_rules: Vec<UnmanagedRule>,
    /// 每条具体命中
    pub unmanaged_hits: Vec<UnmanagedHit>,
    /// 规则文件解析出的非空、非注释行总数，用于区分「文件不存在」和「文件为空」
    pub unmanaged_rule_count: usize,
}

// ---------- 解析 ----------

fn strip(line: &str) -> &str {
    line.split('#').next().unwrap_or("").trim()
}

fn expand(p: &str) -> String {
    match p.strip_prefix("~/") {
        Some(rest) => home().join(rest).to_string_lossy().to_string(),
        None => p.to_string(),
    }
}

/// 软链的 raw target 可能是相对路径（如 `../../.agents/skills/x`），必须按链接所在目录
/// 展开成绝对路径，否则前端拿它去 open 会以应用 CWD 为基准，必然报「路径不存在」。
fn resolve_link(dir: &Path, raw: &str) -> String {
    let t = Path::new(raw);
    if t.is_absolute() {
        return raw.to_string();
    }
    let joined = dir.join(t);
    joined.canonicalize().unwrap_or(joined).to_string_lossy().to_string()
}

#[derive(Debug, Clone)]
struct RuntimeRow {
    name: String,
    dir_raw: String,
    profiles: Vec<String>,
    label: String,
}

fn read_runtime_rows() -> Result<Vec<RuntimeRow>, String> {
    let text = std::fs::read_to_string(runtimes_conf())
        .map_err(|e| format!("读取 runtimes.conf 失败: {}", e))?;
    Ok(text
        .lines()
        .filter(|l| !l.trim().is_empty() && !l.trim_start().starts_with('#'))
        .filter_map(|l| {
            let cols: Vec<&str> = l.split('\t').collect();
            if cols.len() < 3 {
                return None;
            }
            let name = cols[0].trim().to_string();
            Some(RuntimeRow {
                label: cols.get(3).map(|s| s.trim()).filter(|s| !s.is_empty()).unwrap_or(&name).to_string(),
                name,
                dir_raw: cols[1].trim().to_string(),
                profiles: cols[2].split(',').map(|s| s.trim().to_string()).filter(|s| !s.is_empty()).collect(),
            })
        })
        .collect())
}

fn profile_names() -> Vec<String> {
    let mut out: Vec<String> = std::fs::read_dir(profile_dir())
        .map(|rd| {
            rd.filter_map(|e| e.ok())
                .filter_map(|e| e.file_name().into_string().ok())
                .filter_map(|n| n.strip_suffix(".list").map(|s| s.to_string()))
                .filter(|n| !n.ends_with(".external") && n != "unmanaged")
                .collect()
        })
        .unwrap_or_default();
    out.sort();
    out
}

fn read_profile(name: &str) -> Profile {
    let skills = std::fs::read_to_string(profile_dir().join(format!("{}.list", name)))
        .unwrap_or_default()
        .lines()
        .map(strip)
        .filter(|s| !s.is_empty())
        .map(|s| s.to_string())
        .collect();
    let external = std::fs::read_to_string(profile_dir().join(format!("{}.external.list", name)))
        .unwrap_or_default()
        .lines()
        .filter(|l| !l.trim_start().starts_with('#'))
        .filter_map(|l| {
            let mut it = l.splitn(2, '\t');
            let n = it.next()?.trim();
            let t = it.next()?.trim();
            (!n.is_empty() && !t.is_empty()).then(|| (n.to_string(), t.to_string()))
        })
        .collect();
    Profile { name: name.to_string(), skills, external }
}

/// marker → (首行自述, 名称 -> 目标)
fn read_marker(dir: &Path) -> Option<(Option<String>, BTreeMap<String, String>)> {
    let text = std::fs::read_to_string(dir.join(MARKER)).ok()?;
    let mut declared = None;
    let mut map = BTreeMap::new();
    for (i, line) in text.lines().enumerate() {
        if line.starts_with('#') {
            if i == 0 {
                declared = line
                    .strip_prefix("# cc-switch-scope")
                    .map(|s| s.trim().to_string())
                    .filter(|s| !s.is_empty());
            }
            continue;
        }
        let mut it = line.splitn(2, '\t');
        let n = it.next().unwrap_or("").trim();
        if n.is_empty() {
            continue;
        }
        let t = it
            .next()
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| canon_dir().join(n).to_string_lossy().to_string());
        map.insert(n.to_string(), t);
    }
    Some((declared, map))
}

/// unmanaged.list → (pattern, 目标必须包含的片段)。空行与 # 注释跳过。
fn unmanaged_rules() -> Vec<(String, Option<String>)> {
    std::fs::read_to_string(profile_dir().join("unmanaged.list"))
        .unwrap_or_default()
        .lines()
        .filter(|l| !l.trim().is_empty() && !l.trim_start().starts_with('#'))
        .filter_map(|l| {
            let mut cols = l.split('\t');
            let pat = cols.next()?.trim();
            if pat.is_empty() {
                return None;
            }
            let frag = cols
                .next()
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty());
            Some((pat.to_string(), frag))
        })
        .collect()
}

/// 命中第一条匹配的规则，返回其下标。末尾 * 表示前缀匹配。
fn match_unmanaged(name: &str, rules: &[(String, Option<String>)]) -> Option<usize> {
    rules.iter().position(|(pat, _)| match pat.strip_suffix('*') {
        Some(prefix) => name.starts_with(prefix),
        None => name == pat,
    })
}

fn is_unmanaged(name: &str, rules: &[(String, Option<String>)]) -> bool {
    match_unmanaged(name, rules).is_some()
}

fn description_of(skill_md: &Path) -> String {
    let text = std::fs::read_to_string(skill_md).unwrap_or_default();
    let mut lines = text.lines();
    if lines.next().map(|l| l.trim()) != Some("---") {
        return String::new();
    }
    let mut desc = String::new();
    let mut folding = false;
    for line in lines {
        if line.trim() == "---" {
            break;
        }
        if folding {
            if line.starts_with(' ') || line.starts_with('\t') {
                desc.push_str(line.trim());
                continue;
            }
            break;
        }
        if let Some(v) = line.strip_prefix("description:") {
            let v = v.trim();
            if v.is_empty() || v == ">" || v == "|" || v == ">-" || v == "|-" {
                folding = true;
            } else {
                desc = v.trim_matches('"').to_string();
                break;
            }
        }
    }
    desc
}

// ---------- 汇总 ----------

pub fn overview() -> Result<SkillsOverview, String> {
    let rows = read_runtime_rows()?;
    let profiles: Vec<Profile> = profile_names().iter().map(|n| read_profile(n)).collect();
    let rules = unmanaged_rules();

    // skill 列表：中心库实体 + 外部入口
    let mut skills: BTreeMap<String, SkillInfo> = BTreeMap::new();
    if let Ok(rd) = std::fs::read_dir(canon_dir()) {
        for e in rd.filter_map(|e| e.ok()) {
            let name = e.file_name().to_string_lossy().to_string();
            if name.starts_with('.') || !e.path().is_dir() {
                continue;
            }
            skills.insert(
                name.clone(),
                SkillInfo {
                    description: description_of(&e.path().join("SKILL.md")),
                    source: "canon".into(),
                    unmanaged: is_unmanaged(&name, &rules),
                    path: e.path().to_string_lossy().to_string(),
                    profiles: vec![],
                    name,
                },
            );
        }
    }
    for p in &profiles {
        for (n, t) in &p.external {
            skills.entry(n.clone()).or_insert_with(|| SkillInfo {
                name: n.clone(),
                description: description_of(&Path::new(t).join("SKILL.md")),
                source: "external".into(),
                unmanaged: is_unmanaged(n, &rules),
                path: t.clone(),
                profiles: vec![],
            });
        }
    }
    for p in &profiles {
        for n in p.skills.iter().chain(p.external.keys()) {
            if let Some(s) = skills.get_mut(n) {
                if !s.profiles.contains(&p.name) {
                    s.profiles.push(p.name.clone());
                }
            }
        }
    }

    let mut runtimes = vec![];
    let mut cells = BTreeMap::new();
    let mut hits: Vec<UnmanagedHit> = vec![];
    for row in rows {
        let dir = PathBuf::from(expand(&row.dir_raw));
        let marker = read_marker(&dir);
        let declared = marker.as_ref().and_then(|m| m.0.clone());
        let managed = marker.map(|m| m.1).unwrap_or_default();

        let mut row_cells: BTreeMap<String, Cell> = BTreeMap::new();
        for (n, t) in &managed {
            let p = dir.join(n);
            let state = if p.is_symlink() {
                if p.exists() { "managed" } else { "dead" }
            } else if p.exists() {
                "rogue"
            } else {
                "missing"
            };
            row_cells.insert(n.clone(), Cell { state: state.into(), target: Some(t.clone()) });
        }
        if let Ok(rd) = std::fs::read_dir(&dir) {
            for e in rd.filter_map(|e| e.ok()) {
                let n = e.file_name().to_string_lossy().to_string();
                if n.starts_with('.') || managed.contains_key(&n) {
                    continue;
                }
                let p = e.path();
                let is_link = p.is_symlink();
                let target = std::fs::read_link(&p)
                    .ok()
                    .map(|t| resolve_link(&dir, &t.to_string_lossy()));
                let rule = match_unmanaged(&n, &rules);
                let state = if rule.is_some() {
                    "unmanaged"
                } else if target.is_some() {
                    "manual"
                } else {
                    "rogue"
                };
                // 豁免规则只管「不归清单管」，软链目标仍要按规则第二列校验，
                // 与 audit.py 的 WRONG_TARGET 判定保持一致
                if let Some(idx) = rule {
                    let wrong = is_link
                        && rules[idx]
                            .1
                            .as_ref()
                            .zip(target.as_deref())
                            .map(|(frag, tgt)| !tgt.contains(frag))
                            .unwrap_or(false);
                    hits.push(UnmanagedHit {
                        pattern: rules[idx].0.clone(),
                        kind: if is_link { "link".into() } else { "entity".into() },
                        target: target.clone(),
                        wrong_target: wrong,
                        runtime: row.name.clone(),
                        skill: n.clone(),
                    });
                }
                row_cells.insert(n.clone(), Cell { state: state.into(), target });
                // 散落实体 / 外部链接也进 skill 列表，矩阵里才看得到。
                // source 描述「文件从哪来」，豁免是正交的独立标记，不互相覆盖
                skills.entry(n.clone()).or_insert_with(|| SkillInfo {
                    name: n.clone(),
                    description: description_of(&p.join("SKILL.md")),
                    source: "local".into(),
                    unmanaged: rule.is_some(),
                    path: p.to_string_lossy().to_string(),
                    profiles: vec![],
                });
            }
        }

        runtimes.push(Runtime {
            migrated: declared.as_deref() == Some(&format!("runtime {}", row.name)),
            shared: row.name == "agents",
            managed_count: managed.len(),
            declared_scope: declared,
            dir: dir.to_string_lossy().to_string(),
            profiles: row.profiles,
            label: row.label,
            name: row.name.clone(),
        });
        cells.insert(row.name, row_cells);
    }

    // 规则 → 命中统计，死规则（hits == 0）也要出现在列表里，否则永远清不掉
    let unmanaged_rules: Vec<UnmanagedRule> = rules
        .iter()
        .map(|(pat, frag)| {
            let mut names: Vec<String> = vec![];
            let mut rts: Vec<String> = vec![];
            let mut n = 0;
            for h in hits.iter().filter(|h| &h.pattern == pat) {
                n += 1;
                if !names.contains(&h.skill) {
                    names.push(h.skill.clone());
                }
                if !rts.contains(&h.runtime) {
                    rts.push(h.runtime.clone());
                }
            }
            UnmanagedRule {
                pattern: pat.clone(),
                fragment: frag.clone(),
                hits: n,
                skills: names,
                runtimes: rts,
            }
        })
        .collect();

    Ok(SkillsOverview {
        runtimes,
        profiles,
        skills: skills.into_values().collect(),
        cells,
        unmanaged_rule_count: rules.len(),
        unmanaged_hits: hits,
        unmanaged_rules,
    })
}

// ---------- 外部脚本 ----------

/// GUI 进程的 PATH 很窄，补上常用目录
fn command(program: &str) -> Command {
    let mut c = Command::new(program);
    let h = home();
    let path = format!(
        "/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin:{}/.local/bin:{}",
        h.display(),
        std::env::var("PATH").unwrap_or_default()
    );
    c.env("PATH", path).env("HOME", &h).current_dir(profile_dir());
    c
}

fn run(mut c: Command) -> Result<String, String> {
    let out = c.output().map_err(|e| format!("执行失败: {}", e))?;
    let text = format!(
        "{}{}",
        String::from_utf8_lossy(&out.stdout),
        String::from_utf8_lossy(&out.stderr)
    );
    if out.status.success() {
        Ok(text.trim().to_string())
    } else {
        Err(text.trim().to_string())
    }
}

fn sync_runtime(name: &str) -> Result<String, String> {
    let mut c = command("sh");
    c.arg(sync_script()).arg("runtime").arg(name);
    run(c)
}

pub fn audit() -> Result<serde_json::Value, String> {
    let mut c = command("python3");
    c.arg(audit_script()).arg("--json");
    let out = c.output().map_err(|e| format!("执行 audit.py 失败: {}", e))?;
    // 退出码 1 只表示有待处理项，JSON 照常输出
    serde_json::from_slice(&out.stdout).map_err(|_| {
        format!(
            "audit.py 输出无法解析: {}{}",
            String::from_utf8_lossy(&out.stdout),
            String::from_utf8_lossy(&out.stderr)
        )
    })
}

// ---------- 备份 ----------

/// 按 skill-lifecycle-manager §5.3：覆盖任何文件前先备份到 skill-backups/<时间戳>_<简述>/
fn backup(tag: &str, files: &[PathBuf]) -> Result<PathBuf, String> {
    let ts = Command::new("date")
        .arg("+%Y%m%d_%H%M%S")
        .output()
        .map(|o| String::from_utf8_lossy(&o.stdout).trim().to_string())
        .unwrap_or_else(|_| "unknown".into());
    let dir = cc_root().join("skill-backups").join(format!("{}_localhub-{}", ts, tag));
    std::fs::create_dir_all(&dir).map_err(|e| format!("创建备份目录失败: {}", e))?;
    for f in files.iter().filter(|f| f.is_file()) {
        // 用相对 HOME 的路径扁平化成文件名，避免同名 marker 互相覆盖
        let rel = f.strip_prefix(home()).unwrap_or(f).to_string_lossy().replace('/', "__");
        std::fs::copy(f, dir.join(rel)).map_err(|e| format!("备份 {} 失败: {}", f.display(), e))?;
    }
    Ok(dir)
}

fn markers_of(names: &[String]) -> Vec<PathBuf> {
    read_runtime_rows()
        .unwrap_or_default()
        .into_iter()
        .filter(|r| names.contains(&r.name))
        .map(|r| PathBuf::from(expand(&r.dir_raw)).join(MARKER))
        .collect()
}

fn runtimes_using(profile: &str) -> Vec<String> {
    read_runtime_rows()
        .unwrap_or_default()
        .into_iter()
        .filter(|r| r.profiles.iter().any(|p| p == profile))
        .map(|r| r.name)
        .collect()
}

fn sync_many(names: &[String]) -> Result<String, String> {
    let mut logs = vec![];
    let mut failed = false;
    for n in names {
        match sync_runtime(n) {
            Ok(o) => logs.push(o),
            Err(e) => {
                failed = true;
                logs.push(format!("[{}] 失败: {}", n, e));
            }
        }
    }
    let text = logs.join("\n");
    if failed { Err(text) } else { Ok(text) }
}

// ---------- 写操作 ----------

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RuntimeChange {
    pub name: String,
    pub profiles: Vec<String>,
}

/// 批量修改运行时的 profile 组合 → 改写 runtimes.conf 第三列 → 对改动的运行时跑 sync。
pub fn apply_runtime_profiles(changes: &[RuntimeChange]) -> Result<String, String> {
    let known: BTreeSet<String> = profile_names().into_iter().collect();
    for c in changes {
        if c.profiles.is_empty() {
            return Err(format!("{} 至少要保留一个 profile", c.name));
        }
        if let Some(bad) = c.profiles.iter().find(|p| !known.contains(*p)) {
            return Err(format!("profile 不存在: {}", bad));
        }
    }
    let names: Vec<String> = changes.iter().map(|c| c.name.clone()).collect();
    let mut files = vec![runtimes_conf()];
    files.extend(markers_of(&names));
    let bak = backup("runtime-profiles", &files)?;

    let text = std::fs::read_to_string(runtimes_conf()).map_err(|e| e.to_string())?;
    let mut hit = BTreeSet::new();
    let lines: Vec<String> = text
        .lines()
        .map(|l| {
            if l.trim_start().starts_with('#') {
                return l.to_string();
            }
            let mut cols: Vec<String> = l.split('\t').map(|s| s.to_string()).collect();
            if let Some(c) = changes.iter().find(|c| cols.first().map(|s| s.trim()) == Some(c.name.as_str())) {
                if cols.len() >= 3 {
                    cols[2] = c.profiles.join(",");
                    hit.insert(c.name.clone());
                }
            }
            cols.join("\t")
        })
        .collect();
    if let Some(miss) = names.iter().find(|n| !hit.contains(*n)) {
        return Err(format!("runtimes.conf 中没有运行时: {}", miss));
    }
    std::fs::write(runtimes_conf(), lines.join("\n") + "\n").map_err(|e| e.to_string())?;
    let log = sync_many(&names)?;
    Ok(format!("{}\n备份: {}", log, bak.display()))
}

/// 增删 profile 成员（只改 .list，外部入口不在这里改）→ 对使用该 profile 的运行时跑 sync。
pub fn set_profile_member(profile: &str, skill: &str, enabled: bool) -> Result<String, String> {
    if !profile_names().iter().any(|p| p == profile) {
        return Err(format!("profile 不存在: {}", profile));
    }
    let list = profile_dir().join(format!("{}.list", profile));
    if enabled && !canon_dir().join(skill).join("SKILL.md").is_file() {
        return Err(format!("中心库没有 {}（或缺 SKILL.md），不能加入 profile", skill));
    }
    let affected = runtimes_using(profile);
    let mut files = vec![list.clone()];
    files.extend(markers_of(&affected));
    let bak = backup(&format!("profile-{}", profile), &files)?;

    let text = std::fs::read_to_string(&list).unwrap_or_default();
    let exists = text.lines().any(|l| strip(l) == skill);
    // 已是目标状态时不改清单，但照样同步：纳管手工链 / 修漂移时需要这一步
    let new_text = if enabled == exists {
        None
    } else if enabled {
        let mut t = text.clone();
        if !t.is_empty() && !t.ends_with('\n') {
            t.push('\n');
        }
        Some(t + skill + "\n")
    } else {
        Some(
            text.lines()
                .filter(|l| strip(l) != skill)
                .collect::<Vec<_>>()
                .join("\n")
                + "\n",
        )
    };
    if let Some(t) = new_text {
        std::fs::write(&list, t).map_err(|e| e.to_string())?;
    }
    let log = sync_many(&affected)?;
    Ok(format!("{}\n备份: {}", log, bak.display()))
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FixRequest {
    /// "resync" | "unlink" | "adopt" | "exempt"
    pub action: String,
    pub skill: String,
    /// 运行时名称（audit.py 的 platform 列）
    pub runtime: Option<String>,
    /// adopt 时要加入的 profile
    pub profile: Option<String>,
}

fn runtime_dir(name: &str) -> Result<PathBuf, String> {
    read_runtime_rows()?
        .into_iter()
        .find(|r| r.name == name)
        .map(|r| PathBuf::from(expand(&r.dir_raw)))
        .ok_or_else(|| format!("未知运行时: {}", name))
}

/// 体检问题修复。动作与 audit.py 的问题类型对应：
/// - resync：PROFILE_DRIFT / MISSING_LINK / DEAD_LINK → 重跑该运行时的 sync
/// - unlink：UNMANAGED_ENTRY / ORPHAN_LINK → 删掉手工软链（只删软链，不碰实体）
/// - adopt：UNMANAGED_ENTRY / ROGUE_ENTITY / UNPROFILED_ENTITY → 散落实体先移入中心库，再加入 profile 并同步
/// - exempt：UNMANAGED_ENTRY → 登记进 unmanaged.list，不再报
pub fn fix(req: &FixRequest) -> Result<String, String> {
    match req.action.as_str() {
        "resync" => {
            let rt = req.runtime.as_deref().ok_or("缺少运行时")?;
            let bak = backup("resync", &markers_of(&[rt.to_string()]))?;
            Ok(format!("{}\n备份: {}", sync_runtime(rt)?, bak.display()))
        }
        "unlink" => {
            let dir = runtime_dir(req.runtime.as_deref().ok_or("缺少运行时")?)?;
            let p = dir.join(&req.skill);
            if !p.is_symlink() {
                return Err(format!("{} 不是软链，拒绝删除", p.display()));
            }
            if read_marker(&dir).map(|m| m.1.contains_key(&req.skill)).unwrap_or(false) {
                return Err(format!("{} 由 profile 托管，请通过修改 profile 来移除", req.skill));
            }
            std::fs::remove_file(&p).map_err(|e| e.to_string())?;
            Ok(format!("已删除软链 {}", p.display()))
        }
        "adopt" => {
            let profile = req.profile.as_deref().ok_or("缺少 profile")?;
            if let Some(rt) = req.runtime.as_deref() {
                let p = runtime_dir(rt)?.join(&req.skill);
                if p.is_dir() && !p.is_symlink() {
                    let dest = canon_dir().join(&req.skill);
                    if dest.exists() {
                        return Err(format!("中心库已存在同名 {}，请先人工比对", req.skill));
                    }
                    if !p.join("SKILL.md").is_file() {
                        return Err(format!("{} 缺 SKILL.md，不能纳管", p.display()));
                    }
                    std::fs::rename(&p, &dest).map_err(|e| format!("移入中心库失败: {}", e))?;
                }
            }
            set_profile_member(profile, &req.skill, true)
        }
        "exempt" => {
            let f = profile_dir().join("unmanaged.list");
            let bak = backup("exempt", &[f.clone()])?;
            let mut t = std::fs::read_to_string(&f).unwrap_or_default();
            if !t.ends_with('\n') {
                t.push('\n');
            }
            t.push_str(&format!("{}\n", req.skill));
            std::fs::write(&f, t).map_err(|e| e.to_string())?;
            Ok(format!("已登记豁免 {}\n备份: {}", req.skill, bak.display()))
        }
        other => Err(format!("未知修复动作: {}", other)),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_folded_description() {
        let d = std::env::temp_dir().join(format!("lh-desc-{}", std::process::id()));
        std::fs::create_dir_all(&d).unwrap();
        std::fs::write(d.join("a.md"), "---\nname: a\ndescription: >\n  第一行\n  第二行\n---\nbody").unwrap();
        std::fs::write(d.join("b.md"), "---\nname: b\ndescription: \"单行\"\n---\n").unwrap();
        assert_eq!(description_of(&d.join("a.md")), "第一行第二行");
        assert_eq!(description_of(&d.join("b.md")), "单行");
        let _ = std::fs::remove_dir_all(&d);
    }

    /// 在隔离副本上跑真实脚本：LH_TEST_HOME=<副本 HOME> cargo test -- --ignored
    #[test]
    #[ignore]
    fn end_to_end_on_isolated_home() {
        let h = std::env::var("LH_TEST_HOME").expect("需要 LH_TEST_HOME");
        assert!(h.contains("tmp"), "只允许在临时目录跑");
        std::env::set_var("HOME", &h);

        let ov = overview().unwrap();
        assert_eq!(ov.runtimes.len(), 5);
        assert!(ov.runtimes.iter().all(|r| r.migrated), "副本已迁移到 runtime 作用域");
        let claude = ov.runtimes.iter().find(|r| r.name == "claude").unwrap();
        assert_eq!(claude.profiles, ["base"]);
        assert_eq!(ov.cells["claude"]["xh-oss-upload"].state, "manual");
        assert_eq!(ov.cells["kiro"]["ohoai-code-graph"].state, "rogue");

        // claude 加 docs → 再改回 base
        apply_runtime_profiles(&[RuntimeChange { name: "claude".into(), profiles: vec!["base".into(), "docs".into()] }]).unwrap();
        let n_docs = overview().unwrap().runtimes.iter().find(|r| r.name == "claude").unwrap().managed_count;
        apply_runtime_profiles(&[RuntimeChange { name: "claude".into(), profiles: vec!["base".into()] }]).unwrap();
        let n_base = overview().unwrap().runtimes.iter().find(|r| r.name == "claude").unwrap().managed_count;
        assert!(n_docs > n_base, "docs 加入后托管数应增加：{} vs {}", n_docs, n_base);
        assert!(apply_runtime_profiles(&[RuntimeChange { name: "claude".into(), profiles: vec!["nope".into()] }]).is_err());

        // 手工链纳管到 docs：claude 不用 docs，所以先给 claude 加 docs
        apply_runtime_profiles(&[RuntimeChange { name: "claude".into(), profiles: vec!["base".into(), "docs".into()] }]).unwrap();
        fix(&FixRequest { action: "adopt".into(), skill: "xh-oss-upload".into(), runtime: Some("claude".into()), profile: Some("docs".into()) }).unwrap();
        assert_eq!(overview().unwrap().cells["claude"]["xh-oss-upload"].state, "managed");

        // 散落实体移入中心库并纳管
        fix(&FixRequest { action: "adopt".into(), skill: "ohoai-code-graph".into(), runtime: Some("kiro".into()), profile: Some("backend".into()) }).map_err(|e| panic!("{}", e)).ok();
        assert_eq!(overview().unwrap().cells["kiro"]["ohoai-code-graph"].state, "managed");

        // 删除手工链只删软链
        fix(&FixRequest { action: "unlink".into(), skill: "xh-yuque-dualpub".into(), runtime: Some("kiro".into()), profile: None }).unwrap();
        assert!(!overview().unwrap().cells["kiro"].contains_key("xh-yuque-dualpub"));
        assert!(fix(&FixRequest { action: "unlink".into(), skill: "java-backend-expert".into(), runtime: Some("kiro".into()), profile: None }).is_err(), "托管链不允许直接删");

        let a = audit().unwrap();
        assert!(a["findings"].is_array());
    }

    #[test]
    fn unmanaged_prefix_rule() {
        let rules = vec![
            ("hbcli-*".to_string(), None),
            ("codex-primary-runtime".to_string(), None),
            ("dingtalk-*".to_string(), Some(".agents/skills".to_string())),
        ];
        assert!(is_unmanaged("hbcli-metis", &rules));
        assert!(is_unmanaged("codex-primary-runtime", &rules));
        assert!(!is_unmanaged("xh-oss-upload", &rules));
        // 第二列只影响 WRONG_TARGET 判定，不参与匹配
        assert_eq!(match_unmanaged("dingtalk-chat", &rules), Some(2));
    }

    /// 相对软链目标必须按链接所在目录展开成绝对路径，否则前端拿它去 open 必然失败
    #[test]
    fn resolve_relative_link_target() {
        let root = std::env::temp_dir().join(format!("lh-link-{}", std::process::id()));
        let dir = root.join(".claude/skills");
        let shared = root.join(".agents/skills/foo");
        std::fs::create_dir_all(&shared).unwrap();
        std::fs::create_dir_all(&dir).unwrap();
        std::os::unix::fs::symlink("../../.agents/skills/foo", dir.join("foo")).unwrap();

        let raw = std::fs::read_link(dir.join("foo")).unwrap();
        let got = resolve_link(&dir, &raw.to_string_lossy());
        assert_eq!(got, shared.canonicalize().unwrap().to_string_lossy());

        // 绝对目标原样返回
        let abs = dir.to_string_lossy().to_string();
        assert_eq!(resolve_link(&dir, &abs), abs);
        let _ = std::fs::remove_dir_all(&root);
    }
}
