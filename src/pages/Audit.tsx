import { useMemo, useState } from "react";
import { CircleHelp, RefreshCw, Wrench } from "lucide-react";
import { pendingCount, AuditResult, Finding, FixRequest, KIND_LABEL, SEVERITY, SkillsOverview, api } from "../api";
import { Confirm, Empty, PageHeader, Select, Spin, Tag } from "../ui";
import { RuntimeIcon } from "../runtimeIcon";

type Option = { action: FixRequest["action"]; label: string; needsProfile?: boolean; danger?: boolean; explain: string };

/** 问题类型 → 可选修复动作(与后端 skills::fix 一一对应) */
function optionsFor(f: Finding, isRuntime: boolean): Option[] {
  const resync: Option = { action: "resync", label: "重新同步", explain: "对该运行时执行 sync-profile.sh runtime <名称>,按 profile 组合重建链接。" };
  const adopt: Option = { action: "adopt", label: "纳入 profile", needsProfile: true, explain: "" };
  const unlink: Option = { action: "unlink", label: "删除", danger: true, explain: "删掉运行时目录里这条链接,该运行时就不再用这个 skill。skill 本身的文件不受影响。" };
  const exempt: Option = { action: "exempt", label: "豁免", explain: "告诉体检「这个不归清单管,别再报了」:名字写进 unmanaged.list,链接和文件都保持原样。适合由别的工具自己安装和维护的 skill。" };
  switch (f.kind) {
    case "PROFILE_DRIFT":
    case "MISSING_LINK":
    case "DEAD_LINK":
    case "WRONG_TARGET":
      return isRuntime ? [resync] : [];
    case "UNMANAGED_ENTRY":
      return isRuntime
        ? [{ ...adopt, explain: "把它正式登记到一个分组里(写进该组的 .list),再按分组重新建链接。之后它就由清单管理,用了这个分组的运行时都会自动有它。" }, unlink, exempt]
        : [];
    case "ROGUE_ENTITY":
      return isRuntime
        ? [{ ...adopt, explain: "把 skill 文件从运行时目录搬到中心库 ~/.cc-switch/skills/,登记到所选分组,再按分组重新建链接。原位置会变成指向中心库的链接,用法不变。中心库已有同名 skill 时会拒绝。" }, exempt]
        : [];
    case "UNPROFILED_ENTITY":
      return [{ ...adopt, explain: "把中心库实体加进所选 profile 并同步。" }];
    case "ORPHAN_LINK":
      return isRuntime ? [unlink] : [];
    default:
      return [];
  }
}

const TONE = { 高: "bad", 中: "warn", 低: "muted" } as const;

/** 同一个 skill 的同一类问题在多个运行时出现时合并成一行 */
type Group = { kind: string; skill: string; platforms: string[]; detail: string; key: string };

function groupFindings(fs: Finding[]): Group[] {
  const m = new Map<string, Group>();
  for (const f of fs) {
    const key = `${f.kind}|${f.skill}`;
    const g = m.get(key);
    if (g) g.platforms.push(f.platform);
    else m.set(key, { kind: f.kind, skill: f.skill, platforms: [f.platform], detail: f.detail, key });
  }
  return [...m.values()];
}

export default function AuditPage(props: {
  ov: SkillsOverview | null;
  audit: AuditResult | null;
  loading: boolean;
  reload: () => Promise<void>;
  toast: (msg: string) => void;
}) {
  const { ov, audit, loading, reload, toast } = props;
  const [target, setTarget] = useState<{ f: Group; opt: Option } | null>(null);
  const [profile, setProfile] = useState("");
  const [busy, setBusy] = useState(false);
  const [showLow, setShowLow] = useState(false);
  const [lastLog, setLastLog] = useState("");
  const [help, setHelp] = useState(false);

  const runtimeNames = new Set(ov?.runtimes.map((r) => r.name));
  const label = (p: string) => ov?.runtimes.find((r) => r.name === p)?.label ?? p;

  const list = useMemo(() => {
    const order = ["高", "中", "低"];
    return groupFindings((audit?.findings ?? []).filter((f) => showLow || SEVERITY[f.kind] !== "低"))
      .sort((a, b) => order.indexOf(SEVERITY[a.kind]) - order.indexOf(SEVERITY[b.kind]) || a.kind.localeCompare(b.kind) || a.skill.localeCompare(b.skill));
  }, [audit, showLow]);
  const lowCount = (audit?.findings ?? []).filter((f) => SEVERITY[f.kind] === "低").length;

  const open = (f: Group, opt: Option) => {
    // 默认选一个这些运行时都已启用的 profile,纳管后马上可见
    const rts = ov?.runtimes.filter((r) => f.platforms.includes(r.name)) ?? [];
    const common = ov?.profiles.map((p) => p.name).filter((p) => rts.length > 0 && rts.every((r) => r.profiles.includes(p))) ?? [];
    setProfile(common.find((p) => p !== "base") ?? common[0] ?? ov?.profiles[0]?.name ?? "");
    setTarget({ f, opt });
  };

  const run = async () => {
    if (!target) return;
    const { f, opt } = target;
    setBusy(true);
    try {
      const rts = f.platforms.filter((p) => runtimeNames.has(p));
      // 纳入 profile 和登记豁免只需执行一次(纳入时会同步所有启用该 profile 的运行时);
      // 重新同步和删除链接要对每个运行时各做一次
      const perRuntime = opt.action === "resync" || opt.action === "unlink";
      const targets = perRuntime ? rts : [rts[0]];
      const logs: string[] = [];
      for (const rt of targets) {
        logs.push(
          await api.fix({ action: opt.action, skill: f.skill, runtime: rt, profile: opt.needsProfile ? profile : undefined }),
        );
      }
      setLastLog(logs.join("\n"));
      toast(`已修复 ${f.skill}`);
      setTarget(null);
    } catch (e) {
      setLastLog(String(e));
      toast(`修复失败: ${e}`);
    } finally {
      setBusy(false);
      await reload();
    }
  };

  const missingRts = target ? (ov?.runtimes ?? []).filter((r) => target.f.platforms.includes(r.name) && !r.profiles.includes(profile)) : [];

  return (
    <div className="page">
      <PageHeader
        title="体检"
        sub={audit ? `audit.py · 中心库 ${audit.canon_count} 个实体 · ${pendingCount(audit)} 项需处理` : "audit.py"}
        actions={
          <button className="btn ghost" onClick={reload} disabled={loading} data-tip="重新体检">
            {loading ? <Spin size={14} /> : <RefreshCw size={14} />}
          </button>
        }
      />
      <div className="page-body">
        <div className="toolbar">
          <button className="link-btn" onClick={() => setHelp((h) => !h)}>
            <CircleHelp size={13} /> {help ? "收起名词解释" : "这些是什么意思?"}
          </button>
          <span className="grow" />
          <label className="check">
            <input type="checkbox" checked={showLow} onChange={(e) => setShowLow(e.target.checked)} />
            显示仅提示项({lowCount})
          </label>
        </div>
        {help && (
          <section className="panel pad help">
            <div className="help-grid">
              <b>正常情况</b>
              <span>skill 文件只放在中心库 ~/.cc-switch/skills/,各运行时目录里只有指向它的链接,而且链接是按分组清单由脚本建的。</span>
              <b>手工链接</b>
              <span>运行时目录里有这个 skill 的链接,但不是按清单建的(以前手动 ln -s 的)。能用,但清单不知道它,改分组时管不到它。</span>
              <b>散落实体</b>
              <span>skill 的真实文件直接放在某个运行时目录里(比如 ~/.kiro/skills/ohoai-code-graph 是个文件夹,不是链接),中心库里没有。只有这一个运行时能用,也不受清单管理。</span>
              <b>未同步</b>
              <span>清单里写了,但运行时目录里还没链接。重新同步即可。</span>
              <b>纳入 profile</b>
              <span>把它正式登记进某个分组,以后由清单统一管理。散落实体会先被搬进中心库。</span>
              <b>删除</b>
              <span>只删运行时目录里那条链接,该运行时不再用它,skill 文件不动。</span>
              <b>豁免</b>
              <span>登记成「不归清单管」,体检不再报它,什么都不改。适合 hbcli-*、dingtalk-* 这类由外部工具维护的 skill。</span>
            </div>
          </section>
        )}
        <section className="panel scroll">
          {!audit ? (
            <Empty>{loading ? <><Spin /> 体检中…</> : "没有体检结果"}</Empty>
          ) : list.length === 0 ? (
            <Empty>没有需处理的问题</Empty>
          ) : (
            <table className="grid-table">
              <thead>
                <tr>
                  <th className="left">级别</th>
                  <th className="left">问题</th>
                  <th className="left">Skill</th>
                  <th className="left">运行时</th>
                  <th className="left">说明</th>
                  <th className="left">修复</th>
                </tr>
              </thead>
              <tbody>
                {list.map((f) => {
                  const opts = optionsFor({ ...f, platform: f.platforms[0], fix: null }, runtimeNames.has(f.platforms[0]));
                  return (
                    <tr key={f.key}>
                      <td className="left"><Tag tone={TONE[SEVERITY[f.kind]]}>{SEVERITY[f.kind]}</Tag></td>
                      <td className="left nowrap">{KIND_LABEL[f.kind] ?? f.kind}</td>
                      <td className="left nowrap">{f.skill}</td>
                      <td className="left"><span className="rt-icons">{f.platforms.map((p) => { const r = ov?.runtimes.find((x) => x.name === p); return r ? <RuntimeIcon key={p} rt={r} /> : <Tag key={p}>{label(p)}</Tag>; })}</span></td>
                      <td className="left muted small detail-cell" data-tip={f.detail}>{f.detail}</td>
                      <td className="left nowrap">
                        {opts.length ? (
                          opts.map((o) => (
                            <button key={o.action} className={`btn small ${o.danger ? "danger-soft" : ""}`} onClick={() => open(f, o)}>
                              {o.action === "resync" && <Wrench size={11} />} {o.label}
                            </button>
                          ))
                        ) : (
                          <span className="muted small">无需处理</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </section>
        {lastLog && (
          <section className="panel">
            <div className="muted small pad-x">最近一次执行输出</div>
            <pre className="codebox short">{lastLog}</pre>
          </section>
        )}
      </div>

      {target && (
        <Confirm
          title={`${target.opt.label}:${target.f.skill}`}
          body={target.opt.explain}
          confirmText={target.opt.label}
          danger={target.opt.danger}
          busy={busy}
          onCancel={() => setTarget(null)}
          onConfirm={run}
        >
          {target.opt.needsProfile && ov && (
            <>
              <label className="field">
                <span>加入 profile</span>
                <Select
                  value={profile}
                  onChange={setProfile}
                  options={ov.profiles.map((p) => {
                    const users = ov.runtimes.filter((r) => r.profiles.includes(p.name)).map((r) => r.label);
                    return { value: p.name, label: p.name, hint: users.length ? `启用于 ${users.join("、")}` : "没有运行时启用" };
                  })}
                />
              </label>
              {missingRts.length > 0 && (
                <div className="warn-text small">
                  {missingRts.map((r) => r.label).join("、")} 没有启用 {profile},纳管后在这些运行时里将不可见,手工链接也会保留。可先在「运行时矩阵」给它们加上 {profile},或换一个它们都启用的 profile。
                </div>
              )}
            </>
          )}
        </Confirm>
      )}
    </div>
  );
}
