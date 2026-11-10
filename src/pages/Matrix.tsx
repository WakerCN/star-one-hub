import { useMemo, useState } from "react";
import { Check, Info, RefreshCw, Search, X } from "lucide-react";
import { CELL_LABEL, CellState, SkillInfo, SkillsOverview, api } from "../api";
import { Confirm, Empty, PageHeader, PathLink, Select, SkillName, Spin, Tag } from "../ui";
import { RuntimeIcon } from "../runtimeIcon";

type Staged = Record<string, string[]>;

/** 某个运行时按 profile 组合「应该」启用的 skill 集合 */
function expectedSet(ov: SkillsOverview, profiles: string[]): Set<string> {
  const out = new Set<string>();
  for (const p of ov.profiles) {
    if (!profiles.includes(p.name)) continue;
    p.skills.forEach((s) => out.add(s));
    Object.keys(p.external).forEach((s) => out.add(s));
  }
  return out;
}

const PROBLEM: CellState[] = ["dead", "missing", "manual", "rogue"];

export default function MatrixPage(props: {
  ov: SkillsOverview | null;
  loading: boolean;
  reload: () => Promise<void>;
  toast: (msg: string) => void;
  openAudit: () => void;
}) {
  const { ov, loading, reload, toast } = props;
  const [staged, setStaged] = useState<Staged>({});
  const [confirming, setConfirming] = useState(false);
  const [applying, setApplying] = useState(false);
  const [query, setQuery] = useState("");
  const [profileFilter, setProfileFilter] = useState("");
  const [onlyProblem, setOnlyProblem] = useState(false);
  const [detail, setDetail] = useState<SkillInfo | null>(null);

  const combo = (rt: string) => staged[rt] ?? ov?.runtimes.find((r) => r.name === rt)?.profiles ?? [];

  const toggle = (rt: string, profile: string) => {
    if (!ov) return;
    const orig = ov.runtimes.find((r) => r.name === rt)!.profiles;
    const cur = combo(rt);
    const next = cur.includes(profile) ? cur.filter((p) => p !== profile) : [...cur, profile];
    // 保留原组合里的顺序,新勾的追加在后面;是否有变更按集合比较,和顺序无关
    const ordered = [...orig.filter((p) => next.includes(p)), ...next.filter((p) => !orig.includes(p))];
    const same = ordered.length === orig.length && ordered.every((p) => orig.includes(p));
    setStaged((s) => {
      const copy = { ...s };
      if (same) delete copy[rt];
      else copy[rt] = ordered;
      return copy;
    });
  };

  const changes = Object.entries(staged).map(([name, profiles]) => ({ name, profiles }));
  const invalid = changes.find((c) => c.profiles.length === 0);

  const expected = useMemo(() => {
    const m: Record<string, Set<string>> = {};
    ov?.runtimes.forEach((r) => (m[r.name] = expectedSet(ov, combo(r.name))));
    return m;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ov, staged]);

  const diffSummary = useMemo(() => {
    if (!ov) return [];
    return changes.map((c) => {
      const before = expectedSet(ov, ov.runtimes.find((r) => r.name === c.name)!.profiles);
      const after = expected[c.name];
      return {
        name: c.name,
        label: ov.runtimes.find((r) => r.name === c.name)!.label,
        add: [...after].filter((s) => !before.has(s)),
        remove: [...before].filter((s) => !after.has(s)),
      };
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ov, staged, expected]);

  const apply = async () => {
    setApplying(true);
    try {
      await api.applyRuntimes(changes);
      toast(`已同步 ${changes.length} 个运行时`);
      setStaged({});
      setConfirming(false);
    } catch (e) {
      toast(`同步失败: ${e}`);
    } finally {
      setApplying(false);
      await reload();
    }
  };

  const rows = useMemo(() => {
    if (!ov) return [];
    const q = query.trim().toLowerCase();
    return ov.skills.filter((s) => {
      if (q && !s.name.toLowerCase().includes(q) && !s.description.toLowerCase().includes(q)) return false;
      if (profileFilter && !s.profiles.includes(profileFilter)) return false;
      const anyCell = ov.runtimes.some((r) => ov.cells[r.name]?.[s.name] || expected[r.name]?.has(s.name));
      if (onlyProblem) {
        return ov.runtimes.some((r) => PROBLEM.includes(ov.cells[r.name]?.[s.name]?.state as CellState));
      }
      return anyCell || !!profileFilter || !!q;
    });
  }, [ov, query, profileFilter, onlyProblem, expected]);

  if (!ov) {
    return (
      <div className="page">
        <PageHeader title="运行时矩阵" />
        <div className="page-body">{loading ? <Empty><Spin /> 读取中…</Empty> : <Empty>读取失败</Empty>}</div>
      </div>
    );
  }

  const legacy = ov.runtimes.filter((r) => !r.migrated);

  return (
    <div className="page">
      <PageHeader
        title="运行时矩阵"
        sub="上表决定每个运行时启用哪些 profile;下表是各运行时目录里的实际结果"
        actions={
          <>
            <button className="btn ghost" onClick={reload} data-tip="刷新" disabled={loading}>
              {loading ? <Spin size={14} /> : <RefreshCw size={14} />}
            </button>
            {changes.length > 0 && (
              <button className="btn ghost" onClick={() => setStaged({})}>
                放弃改动
              </button>
            )}
            <button
              className="btn primary"
              disabled={changes.length === 0 || !!invalid}
              onClick={() => setConfirming(true)}
              data-tip={invalid ? "每个运行时至少保留一个 profile" : undefined}
            >
              同步 {changes.length} 个运行时
            </button>
          </>
        }
      />
      <div className="page-body">
        {legacy.length > 0 && (
          <div className="notice">
            <Info size={14} />
            <span>
              {legacy.map((r) => r.label).join("、")} 目前仍由旧作用域(
              {[...new Set(legacy.map((r) => r.declaredScope ?? "无 marker"))].join(" / ")}
              )管理。首次对它同步时会切换为按运行时管理,启用的 skill 不变。
            </span>
          </div>
        )}

        <section className="panel">
          <table className="grid-table">
            <thead>
              <tr>
                <th className="left">运行时</th>
                {ov.profiles.map((p) => (
                  <th key={p.name} className="toggle-th">{p.name}</th>
                ))}
                <th>启用数</th>
              </tr>
            </thead>
            <tbody>
              {ov.runtimes.map((r) => {
                const changed = !!staged[r.name];
                return (
                  <tr key={r.name} className={changed ? "row-changed" : ""}>
                    <td className="left rt-col">
                      <div className="rt-name">
                        <RuntimeIcon rt={r} withName />
                        {r.shared && (
                          <Tag tone="warn" title="多个工具共读这个目录,改动影响所有读者">
                            共享目录
                          </Tag>
                        )}
                        {!r.migrated && <Tag tone="muted">旧作用域</Tag>}
                      </div>
                      <div className="mono muted small">{r.dir.replace(/^\/Users\/[^/]+/, "~")}</div>
                    </td>
                    {ov.profiles.map((p) => {
                      const on = combo(r.name).includes(p.name);
                      const was = r.profiles.includes(p.name);
                      return (
                        <td key={p.name}>
                          <button
                            className={`toggle ${on ? "on" : ""} ${on !== was ? "pending" : ""}`}
                            onClick={() => toggle(r.name, p.name)}
                            data-tip={`${on ? "取消" : "启用"} ${p.name}(${p.skills.length + Object.keys(p.external).length} 项)`}
                          >
                            {on && <Check size={12} />}
                          </button>
                        </td>
                      );
                    })}
                    <td className="num">
                      {changed ? (
                        <>
                          <span className="muted">{r.managedCount} → </span>
                          {expected[r.name].size}
                        </>
                      ) : (
                        r.managedCount
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </section>

        <div className="toolbar">
          <div className="search">
            <Search size={13} />
            <input placeholder="搜索 skill 名称或描述" value={query} onChange={(e) => setQuery(e.target.value)} />
          </div>
          <Select
            value={profileFilter}
            onChange={setProfileFilter}
            width={150}
            options={[{ value: "", label: "全部 profile" }, ...ov.profiles.map((p) => ({ value: p.name, label: p.name }))]}
          />
          <label className="check">
            <input type="checkbox" checked={onlyProblem} onChange={(e) => setOnlyProblem(e.target.checked)} />
            只看异常
          </label>
          <span className="grow" />
          <div className="legend">
            <span><i className="cell-dot managed" />已启用</span>
            <span><i className="cell-dot pending-add" />待启用</span>
            <span><i className="cell-dot pending-remove" />待移除</span>
            <span><i className="cell-dot problem" />异常</span>
            <span><i className="cell-dot unmanaged" />豁免</span>
          </div>
        </div>

        <section className="panel scroll">
          <table className="grid-table sticky">
            <thead>
              <tr>
                <th className="left">Skill({rows.length})</th>
                <th className="left">Profile</th>
                {ov.runtimes.map((r) => (
                  <th key={r.name}><RuntimeIcon rt={r} size={17} /></th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((s) => (
                <tr key={s.name}>
                  <td className="left">
                    <SkillName name={s.name} path={s.path} desc={s.description} onDetail={() => setDetail(s)} />
                  </td>
                  <td className="left">
                    {s.profiles.length ? (
                      s.profiles.map((p) => <Tag key={p}>{p}</Tag>)
                    ) : (
                      <span className="muted small">{s.unmanaged ? "豁免" : "未收录"}</span>
                    )}
                  </td>
                  {ov.runtimes.map((r) => {
                    const cell = ov.cells[r.name]?.[s.name];
                    const want = expected[r.name]?.has(s.name);
                    const isManaged = cell?.state === "managed";
                    let cls = "none";
                    let title = "未启用";
                    if (cell && PROBLEM.includes(cell.state)) {
                      cls = "problem";
                      title = CELL_LABEL[cell.state];
                    } else if (cell?.state === "unmanaged") {
                      cls = "unmanaged";
                      title = "豁免(外部维护)";
                    } else if (want && !isManaged) {
                      cls = "pending-add";
                      title = "同步后启用";
                    } else if (!want && isManaged) {
                      cls = "pending-remove";
                      title = "同步后移除";
                    } else if (isManaged) {
                      cls = "managed";
                      title = "已启用";
                    }
                    return (
                      <td key={r.name} data-tip={title}>
                        <i className={`cell-dot ${cls}`} />
                        {cls === "problem" && <span className="cell-note">{title}</span>}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
          {rows.length === 0 && <Empty>没有匹配的 skill</Empty>}
        </section>
      </div>

      {detail && (
        <div className="drawer">
          <div className="drawer-head">
            <b>{detail.name}</b>
            <Tag>{{ canon: "中心库", external: "外部安装器", local: "平台目录" }[detail.source]}</Tag>
            {detail.unmanaged && <Tag tone="muted" title="unmanaged.list 豁免">豁免</Tag>}
            <span className="grow" />
            <button className="btn ghost" onClick={() => setDetail(null)}>
              <X size={14} />
            </button>
          </div>
          <div className="drawer-body">
            <p className="desc">{detail.description || "(SKILL.md 没有 description)"}</p>
            <dl className="kv">
              <dt>实体路径</dt>
              <dd><PathLink path={detail.path} /></dd>
              <dt>所属 profile</dt>
              <dd>{detail.profiles.join("、") || "无"}</dd>
            </dl>
            <table className="grid-table">
              <tbody>
                {ov.runtimes.map((r) => {
                  const c = ov.cells[r.name]?.[detail.name];
                  return (
                    <tr key={r.name}>
                      <td className="left"><RuntimeIcon rt={r} withName /></td>
                      <td className="left">{c ? CELL_LABEL[c.state] : "未启用"}</td>
                      <td className="left small">{c?.target ? <PathLink path={c.target.startsWith("/") ? c.target : `${r.dir}/${detail.name}`} /> : ""}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            {ov.runtimes.some((r) => PROBLEM.includes(ov.cells[r.name]?.[detail.name]?.state as CellState)) && (
              <button className="btn" onClick={props.openAudit}>
                去体检页修复
              </button>
            )}
          </div>
        </div>
      )}

      {confirming && (
        <Confirm
          title={`同步 ${changes.length} 个运行时`}
          body="将改写 runtimes.conf,再对每个运行时执行 sync-profile.sh runtime <名称>。改动前自动备份到 skill-backups/。"
          confirmText="同步"
          busy={applying}
          onCancel={() => setConfirming(false)}
          onConfirm={apply}
        >
          <div className="diff-list">
            {diffSummary.map((d) => (
              <div key={d.name} className="diff-item">
                <div>
                  <b>{d.label}</b>
                  <span className="muted"> → {staged[d.name].join(" + ")}</span>
                </div>
                {d.add.length > 0 && <div className="ok-text small">+ {d.add.length} 项:{d.add.slice(0, 8).join("、")}{d.add.length > 8 ? " …" : ""}</div>}
                {d.remove.length > 0 && <div className="bad-text small">- {d.remove.length} 项:{d.remove.slice(0, 8).join("、")}{d.remove.length > 8 ? " …" : ""}</div>}
                {ov.runtimes.find((r) => r.name === d.name)?.shared && (
                  <div className="warn-text small">共享目录:DeepSeek Harness 等读这个目录的工具都会受影响</div>
                )}
              </div>
            ))}
          </div>
        </Confirm>
      )}
    </div>
  );
}
