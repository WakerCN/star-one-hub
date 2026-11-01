import { ReactNode, useMemo, useState } from "react";
import { Plus, Search, X } from "lucide-react";
import { SkillsOverview, api } from "../api";
import { Confirm, Empty, SkillName, Spin, Tag } from "../ui";
import { RuntimeIcon } from "../runtimeIcon";

type Pending = { skill: string; enabled: boolean };

export default function ProfileView(props: {
  header: ReactNode;
  ov: SkillsOverview | null;
  reload: () => Promise<void>;
  toast: (msg: string) => void;
}) {
  const { ov, reload, toast } = props;
  const [active, setActive] = useState("base");
  const [query, setQuery] = useState("");
  const [pending, setPending] = useState<Pending | null>(null);
  const [busy, setBusy] = useState(false);

  const profile = ov?.profiles.find((p) => p.name === active) ?? ov?.profiles[0];
  const users = ov?.runtimes.filter((r) => profile && r.profiles.includes(profile.name)) ?? [];
  const desc = useMemo(() => new Map(ov?.skills.map((s) => [s.name, s]) ?? []), [ov]);

  const candidates = useMemo(() => {
    if (!ov || !profile) return [];
    const q = query.trim().toLowerCase();
    if (!q) return [];
    return ov.skills
      .filter((s) => s.source === "canon" && !profile.skills.includes(s.name))
      .filter((s) => s.name.toLowerCase().includes(q) || s.description.toLowerCase().includes(q))
      .slice(0, 12);
  }, [ov, profile, query]);

  if (!ov || !profile) {
    return (
      <div className="page">
        {props.header}
        <div className="page-body"><Empty><Spin /> 读取中…</Empty></div>
      </div>
    );
  }

  const run = async () => {
    if (!pending) return;
    setBusy(true);
    try {
      await api.setMember(profile.name, pending.skill, pending.enabled);
      toast(`${pending.enabled ? "已加入" : "已移出"} ${profile.name}:${pending.skill}`);
      setPending(null);
      setQuery("");
    } catch (e) {
      toast(`操作失败: ${e}`);
    } finally {
      setBusy(false);
      await reload();
    }
  };

  return (
    <div className="page">
      {props.header}
      <div className="page-body split">
        <nav className="sublist">
          {ov.profiles.map((p) => {
            const n = p.skills.length + Object.keys(p.external).length;
            return (
              <button key={p.name} className={`sublist-item ${p.name === profile.name ? "active" : ""}`} onClick={() => setActive(p.name)}>
                <span>{p.name}</span>
                <span className="count">{n}</span>
              </button>
            );
          })}
        </nav>

        <div className="split-main">
          <div className="panel pad">
            <div className="row gap">
              <b>{profile.name}</b>
              <span className="muted small">启用于:</span>
              {users.length ? <span className="rt-icons">{users.map((r) => <RuntimeIcon key={r.name} rt={r} />)}</span> : <span className="muted small">没有运行时启用,改动不会生效到任何目录</span>}
            </div>
            <div className="search wide">
              <Plus size={13} />
              <input placeholder="搜索中心库 skill 加入该 profile" value={query} onChange={(e) => setQuery(e.target.value)} />
              {query && (
                <button className="btn ghost" onClick={() => setQuery("")}>
                  <X size={12} />
                </button>
              )}
            </div>
            {candidates.length > 0 && (
              <div className="pick-list">
                {candidates.map((s) => (
                  <button key={s.name} className="pick" onClick={() => setPending({ skill: s.name, enabled: true })}>
                    <b>{s.name}</b>
                    {s.profiles.length > 0 && <span className="muted small">已在 {s.profiles.join("、")}</span>}
                    <span className="muted small ellipsis" data-tip={s.description || undefined}>{s.description}</span>
                  </button>
                ))}
              </div>
            )}
            {query && candidates.length === 0 && <div className="muted small"><Search size={12} /> 没有可加入的中心库 skill</div>}
          </div>

          <div className="panel scroll">
            <table className="grid-table">
              <thead>
                <tr>
                  <th className="left">成员({profile.skills.length})</th>
                  <th className="left">描述</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {profile.skills.map((n) => (
                  <tr key={n}>
                    <td className="left nowrap"><SkillName name={n} path={desc.get(n)?.path} desc={desc.get(n)?.description} /></td>
                    <td className="left muted small ellipsis-cell" data-tip={desc.get(n)?.description || undefined}>{desc.get(n)?.description}</td>
                    <td>
                      <button className="btn ghost" data-tip="移出" onClick={() => setPending({ skill: n, enabled: false })}>
                        <X size={13} />
                      </button>
                    </td>
                  </tr>
                ))}
                {Object.entries(profile.external).map(([n, t]) => (
                  <tr key={n}>
                    <td className="left nowrap">
                      {n} <Tag>外部</Tag>
                    </td>
                    <td className="left muted small mono ellipsis-cell" data-tip={t}>{t}</td>
                    <td className="muted small" data-tip={`外部入口在 ${profile.name}.external.list 维护`}>只读</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {pending && (
        <Confirm
          title={`${pending.enabled ? "加入" : "移出"} ${pending.skill}`}
          body={
            <>
              {pending.enabled ? "写入" : "从"} {profile.name}.list{pending.enabled ? "" : " 删除"},然后同步:
              {users.length ? users.map((r) => r.label).join("、") : "无(没有运行时启用该 profile)"}。改动前自动备份。
            </>
          }
          confirmText={pending.enabled ? "加入并同步" : "移出并同步"}
          danger={!pending.enabled}
          busy={busy}
          onCancel={() => setPending(null)}
          onConfirm={run}
        >
          {!pending.enabled && users.length > 0 && (
            <div className="warn-text small">
              以上运行时将看不到 {pending.skill}(除非它也在这些运行时启用的其他 profile 里)。
            </div>
          )}
        </Confirm>
      )}
    </div>
  );
}
