use serde::{Deserialize, Serialize};
use std::net::{TcpStream, ToSocketAddrs};
use std::path::PathBuf;
use std::process::Command;
use std::time::Duration;

/// launchd 专属配置
#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct LaunchdConfig {
    pub label: String,
    pub program: String,
    #[serde(default)]
    pub args: Vec<String>,
    #[serde(default)]
    pub env: std::collections::HashMap<String, String>,
    #[serde(default)]
    pub stdout: Option<String>,
    #[serde(default)]
    pub stderr: Option<String>,
    #[serde(default = "default_true")]
    pub keep_alive: bool,
    #[serde(default = "default_true")]
    pub run_at_load: bool,
}

fn default_true() -> bool {
    true
}

/// 单个服务的定义
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Service {
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub description: String,
    /// "launchd" | "script"
    #[serde(rename = "type")]
    pub kind: String,
    #[serde(default)]
    pub port: Option<u16>,
    /// "tcp" | "cmd" | "none"
    #[serde(default = "default_health")]
    pub health_check: String,
    // launchd 类型
    #[serde(default)]
    pub launchd: Option<LaunchdConfig>,
    // script 类型
    #[serde(default)]
    pub start: Option<String>,
    #[serde(default)]
    pub stop: Option<String>,
    #[serde(default, rename = "statusCmd")]
    pub status_cmd: Option<String>,
    #[serde(default, rename = "statusOkPattern")]
    pub status_ok_pattern: Option<String>,
    #[serde(default)]
    pub autostart: bool,
}

fn default_health() -> String {
    "tcp".to_string()
}

#[derive(Debug, Serialize, Deserialize)]
pub struct ServicesFile {
    pub services: Vec<Service>,
}

/// 运行时状态,推给前端
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ServiceStatus {
    pub id: String,
    pub name: String,
    pub description: String,
    pub kind: String,
    pub port: Option<u16>,
    /// "running" | "stopped" | "unknown"
    pub state: String,
    /// 该服务是否设为自启(launchd 已加载)
    pub autostart: bool,
}

// ---------- 路径 ----------

pub fn localhub_dir() -> PathBuf {
    dirs::home_dir().unwrap_or_default().join(".localhub")
}

pub fn services_file_path() -> PathBuf {
    localhub_dir().join("services.json")
}

pub fn logs_dir() -> PathBuf {
    localhub_dir().join("logs")
}

// ---------- 读写配置 ----------

pub fn load_services() -> Result<Vec<Service>, String> {
    let path = services_file_path();
    let data = std::fs::read_to_string(&path)
        .map_err(|e| format!("读取 {} 失败: {}", path.display(), e))?;
    let parsed: ServicesFile =
        serde_json::from_str(&data).map_err(|e| format!("解析 services.json 失败: {}", e))?;
    Ok(parsed.services)
}

#[allow(dead_code)]
pub fn save_services(services: &[Service]) -> Result<(), String> {
    let path = services_file_path();
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).ok();
    }
    let file = ServicesFile {
        services: services.to_vec(),
    };
    let json = serde_json::to_string_pretty(&file)
        .map_err(|e| format!("序列化失败: {}", e))?;
    std::fs::write(&path, json).map_err(|e| format!("写入失败: {}", e))?;
    Ok(())
}

pub fn find_service(id: &str) -> Result<Service, String> {
    load_services()?
        .into_iter()
        .find(|s| s.id == id)
        .ok_or_else(|| format!("找不到服务: {}", id))
}

// ---------- 探活 ----------

fn tcp_alive(port: u16) -> bool {
    let addr = format!("127.0.0.1:{}", port);
    if let Ok(mut addrs) = addr.to_socket_addrs() {
        if let Some(sa) = addrs.next() {
            return TcpStream::connect_timeout(&sa, Duration::from_millis(400)).is_ok();
        }
    }
    false
}

fn cmd_alive(status_cmd: &str, ok_pattern: &Option<String>) -> bool {
    let out = Command::new("bash").arg("-lc").arg(status_cmd).output();
    match out {
        Ok(o) => {
            let combined = format!(
                "{}{}",
                String::from_utf8_lossy(&o.stdout),
                String::from_utf8_lossy(&o.stderr)
            );
            match ok_pattern {
                Some(p) => combined.to_lowercase().contains(&p.to_lowercase()),
                None => o.status.success(),
            }
        }
        Err(_) => false,
    }
}

/// launchd 服务是否已加载(存在于 launchctl list)
fn launchd_loaded(label: &str) -> bool {
    let out = Command::new("launchctl").arg("list").output();
    match out {
        Ok(o) => String::from_utf8_lossy(&o.stdout)
            .lines()
            .any(|l| l.contains(label)),
        Err(_) => false,
    }
}

pub fn probe_state(svc: &Service) -> String {
    // 优先端口探活(最能反映"真的在服务")
    if svc.health_check == "tcp" {
        if let Some(port) = svc.port {
            return if tcp_alive(port) {
                "running".into()
            } else {
                "stopped".into()
            };
        }
    }
    if svc.health_check == "cmd" {
        if let Some(cmd) = &svc.status_cmd {
            return if cmd_alive(cmd, &svc.status_ok_pattern) {
                "running".into()
            } else {
                "stopped".into()
            };
        }
    }
    // launchd 兜底:看是否加载
    if svc.kind == "launchd" {
        if let Some(l) = &svc.launchd {
            return if launchd_loaded(&l.label) {
                "running".into()
            } else {
                "stopped".into()
            };
        }
    }
    "unknown".into()
}

pub fn status_of(svc: &Service) -> ServiceStatus {
    let autostart = match (&svc.kind[..], &svc.launchd) {
        ("launchd", Some(l)) => launchd_loaded(&l.label),
        _ => svc.autostart,
    };
    ServiceStatus {
        id: svc.id.clone(),
        name: svc.name.clone(),
        description: svc.description.clone(),
        kind: svc.kind.clone(),
        port: svc.port,
        state: probe_state(svc),
        autostart,
    }
}

// ---------- launchd plist 生成 ----------

fn plist_path(label: &str) -> PathBuf {
    dirs::home_dir()
        .unwrap_or_default()
        .join("Library/LaunchAgents")
        .join(format!("{}.plist", label))
}

fn xml_escape(s: &str) -> String {
    s.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
}

pub fn write_plist(cfg: &LaunchdConfig) -> Result<PathBuf, String> {
    let mut args_xml = String::new();
    // 第一个 ProgramArgument 是程序本身
    args_xml.push_str(&format!(
        "    <string>{}</string>\n",
        xml_escape(&cfg.program)
    ));
    for a in &cfg.args {
        args_xml.push_str(&format!("    <string>{}</string>\n", xml_escape(a)));
    }

    let mut env_xml = String::new();
    if !cfg.env.is_empty() {
        env_xml.push_str("  <key>EnvironmentVariables</key>\n  <dict>\n");
        for (k, v) in &cfg.env {
            env_xml.push_str(&format!(
                "    <key>{}</key>\n    <string>{}</string>\n",
                xml_escape(k),
                xml_escape(v)
            ));
        }
        env_xml.push_str("  </dict>\n");
    }

    let stdout_xml = cfg
        .stdout
        .as_ref()
        .map(|p| format!("  <key>StandardOutPath</key>\n  <string>{}</string>\n", xml_escape(p)))
        .unwrap_or_default();
    let stderr_xml = cfg
        .stderr
        .as_ref()
        .map(|p| format!("  <key>StandardErrorPath</key>\n  <string>{}</string>\n", xml_escape(p)))
        .unwrap_or_default();

    let plist = format!(
        r#"<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>{label}</string>
  <key>ProgramArguments</key>
  <array>
{args}  </array>
{env}{stdout}{stderr}  <key>RunAtLoad</key>
  <{run_at_load}/>
  <key>KeepAlive</key>
  <{keep_alive}/>
</dict>
</plist>
"#,
        label = xml_escape(&cfg.label),
        args = args_xml,
        env = env_xml,
        stdout = stdout_xml,
        stderr = stderr_xml,
        run_at_load = if cfg.run_at_load { "true" } else { "false" },
        keep_alive = if cfg.keep_alive { "true" } else { "false" },
    );

    let path = plist_path(&cfg.label);
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).ok();
    }
    std::fs::write(&path, plist).map_err(|e| format!("写 plist 失败: {}", e))?;
    Ok(path)
}

// ---------- 启停 ----------

fn run_script(script_path: &str, log_tag: &str) -> Result<(), String> {
    // 展开 ~,用 bash 跑,不阻塞在交互 read 上(脚本末尾的 read -n1 用 </dev/null 绕过)
    let expanded = if script_path.starts_with("~/") {
        dirs::home_dir()
            .unwrap_or_default()
            .join(&script_path[2..])
            .to_string_lossy()
            .to_string()
    } else {
        script_path.to_string()
    };

    // GUI 应用启动的进程 PATH 很窄,补上常用目录,确保能找到 docker / multica / brew 等
    let home = dirs::home_dir().unwrap_or_default();
    let extra_path = format!(
        "/opt/homebrew/bin:/opt/homebrew/sbin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin:{}/.local/bin",
        home.display()
    );
    let base_path = std::env::var("PATH").unwrap_or_default();
    let full_path = format!("{}:{}", extra_path, base_path);

    // 输出写到 ~/.localhub/logs/<tag>.log,方便在应用「日志」里排查
    let log_file = logs_dir().join(format!("{}.log", log_tag));
    std::fs::create_dir_all(logs_dir()).ok();
    let out = Command::new("bash")
        .arg(&expanded)
        .env("PATH", full_path)
        .stdin(std::process::Stdio::null())
        .output()
        .map_err(|e| format!("执行脚本失败: {}", e))?;

    let combined = format!(
        "$ {}\n--- stdout ---\n{}\n--- stderr ---\n{}\n",
        expanded,
        String::from_utf8_lossy(&out.stdout),
        String::from_utf8_lossy(&out.stderr)
    );
    let _ = std::fs::write(&log_file, &combined);

    if out.status.success() {
        Ok(())
    } else {
        Err(format!(
            "脚本退出码 {:?}(详情见日志)",
            out.status.code()
        ))
    }
}

/// 按监听端口找到进程并 kill(launchd 兜底 / 手动进程接管用)
fn kill_by_port(port: u16) -> bool {
    let out = Command::new("lsof")
        .args(["-ti", &format!("tcp:{}", port), "-sTCP:LISTEN"])
        .output();
    if let Ok(o) = out {
        let pids: Vec<String> = String::from_utf8_lossy(&o.stdout)
            .split_whitespace()
            .map(|s| s.to_string())
            .collect();
        if pids.is_empty() {
            return false;
        }
        for pid in &pids {
            let _ = Command::new("kill").arg(pid).output();
        }
        return true;
    }
    false
}

pub fn start_service(svc: &Service) -> Result<(), String> {
    match svc.kind.as_str() {
        "launchd" => {
            let cfg = svc
                .launchd
                .as_ref()
                .ok_or("launchd 配置缺失")?;
            // 接管前:若端口被一个"非 launchd 的手动进程"占着,先清掉,避免端口冲突起不来
            if let Some(port) = svc.port {
                if !launchd_loaded(&cfg.label) {
                    kill_by_port(port);
                    std::thread::sleep(std::time::Duration::from_millis(300));
                }
            }
            // 确保 plist 存在
            let path = write_plist(cfg)?;
            let uid = unsafe { libc_getuid() };
            // bootstrap(若未加载)+ kickstart 拉起
            let _ = Command::new("launchctl")
                .args(["bootstrap", &format!("gui/{}", uid), &path.to_string_lossy()])
                .output();
            let _ = Command::new("launchctl")
                .args(["kickstart", "-k", &format!("gui/{}/{}", uid, cfg.label)])
                .output();
            Ok(())
        }
        "script" => {
            let s = svc.start.as_ref().ok_or("未配置 start 脚本")?;
            run_script(s, &format!("{}-start", svc.id))
        }
        other => Err(format!("未知服务类型: {}", other)),
    }
}

pub fn stop_service(svc: &Service) -> Result<(), String> {
    match svc.kind.as_str() {
        "launchd" => {
            let cfg = svc.launchd.as_ref().ok_or("launchd 配置缺失")?;
            let uid = unsafe { libc_getuid() };
            // 先 bootout(若被 launchd 管着)
            let _ = Command::new("launchctl")
                .args(["bootout", &format!("gui/{}/{}", uid, cfg.label)])
                .output();
            // 兜底:若还占着端口(比如是手动进程,launchd 没管),按端口 kill
            std::thread::sleep(std::time::Duration::from_millis(300));
            if let Some(port) = svc.port {
                kill_by_port(port);
            }
            Ok(())
        }
        "script" => {
            let s = svc.stop.as_ref().ok_or("未配置 stop 脚本")?;
            run_script(s, &format!("{}-stop", svc.id))
        }
        other => Err(format!("未知服务类型: {}", other)),
    }
}

// getuid via libc (avoid extra crate)
extern "C" {
    fn getuid() -> u32;
}
unsafe fn libc_getuid() -> u32 {
    getuid()
}

// ---------- 日志 ----------

pub fn read_log(svc: &Service, lines: usize) -> Result<String, String> {
    let log_path = match svc.kind.as_str() {
        "launchd" => svc
            .launchd
            .as_ref()
            .and_then(|l| l.stdout.clone())
            .unwrap_or_default(),
        _ => logs_dir()
            .join(format!("{}.log", svc.id))
            .to_string_lossy()
            .to_string(),
    };
    if log_path.is_empty() {
        return Ok("(该服务未配置日志文件)".into());
    }
    let out = Command::new("tail")
        .args(["-n", &lines.to_string(), &log_path])
        .output()
        .map_err(|e| format!("读日志失败: {}", e))?;
    Ok(String::from_utf8_lossy(&out.stdout).to_string())
}
