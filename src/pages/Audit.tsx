import { useMemo, useState } from "react";
import { RefreshCw, Wrench } from "lucide-react";
import { AuditResult, Finding, FixRequest, KIND_LABEL, SEVERITY, SkillsOverview, api } from "../api";
import { Confirm, Empty, PageHeader, Spin, Tag } from "../ui";

type Option = { action: FixRequest["action"]; label: string; needsProfile?: boolean; danger?: boolean; explain: string };

/** 问题类型 → 可选修复动作(与后端 skills::fix 一一对应) */
function optionsFor(f: Finding, isRuntime: boolean): Option[] {
  const resync: Option = { action: "resync", label: "重新同步", explain: "对该运行时执行 sync-profile.sh runtime <名称>,按 profile 组合重建链接。" };
  const adopt: Option = { action: "adopt", label: "纳入 profile", needsProfile: true, explain: "" };
  const unlink: Option = { action: "unlink", label: "删除", danger: true, explain: "只删除这条软链,不动它指向的实体。" };
  const exempt: Option = { action: "exempt", label: "豁免", explain: "把名称写进 unmanaged.list,以后不再报这一项。" };
  switch (f.kind) {
    case "PROFILE_DRIFT":
    case "MISSING_LINK":
    case "DEAD_LINK":
    case "WRONG_TARGET":
      return isRuntime ? [resync] : [];
    case "UNMANAGED_ENTRY":
      return isRuntime
        ? [{ ...adopt, explain: "把它加进所选 profile 的 .list,再同步启用该 profile 的运行时;手工链会被托管链替换。" }, unlink, exempt]
        : [];
    case "ROGUE_ENTITY":
      return isRuntime
        ? [{ ...adopt, explain: "把实体从平台目录移到 ~/.cc-switch/skills/,加进所选 profile,再同步。中心库已有同名实体时会拒绝。" }, exempt]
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
        sub={audit ? `audit.py · 中心库 ${audit.canon_count} 个实体 · ${audit.blocking_count} 项需处理` : "audit.py"}
        actions={
          <button className="btn ghost" onClick={reload} disabled={loading} title="重新体检">
            {loading ? <Spin size={14} /> : <RefreshCw size={14} />}
          </button>
        }
      />
      <div className="page-body">
        <div className="toolbar">
          <span className="muted small">同一个 skill 在多个运行时出现同类问题时合并成一行,修复会作用到这一行列出的所有运行时。</span>
          <span className="grow" />
          <label className="check">
            <input type="checkbox" checked={showLow} onChange={(e) => setShowLow(e.target.checked)} />
            显示仅提示项({lowCount})
          </label>
        </div>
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
                      <td className="left">{f.platforms.map((p) => <Tag key={p}>{label(p)}</Tag>)}</td>
                      <td className="left muted small detail-cell" title={f.detail}>{f.detail}</td>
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
                <select value={profile} onChange={(e) => setProfile(e.target.value)}>
                  {ov.profiles.map((p) => (
                    <option key={p.name} value={p.name}>
                      {p.name}(启用于 {ov.runtimes.filter((r) => r.profiles.includes(p.name)).map((r) => r.label).join("、") || "无"})
                    </option>
                  ))}
                </select>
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
