import { useMemo, useState } from "react";
import { Search, X } from "lucide-react";
import { CELL_LABEL, CellState, Runtime, SkillInfo, SkillsOverview } from "../api";
import { Empty, PageHeader, PathLink, Select, SkillCard, Spin, Tag, useSlidingIndicator } from "../ui";
import { RuntimeIcon } from "../runtimeIcon";
import ProfileView from "./Profiles";

type Mode = "all" | "runtime" | "profile" | "unmanaged";

const SOURCE_LABEL: Record<SkillInfo["source"], string> = {
  canon: "中心库",
  external: "外部安装器",
  local: "散落在运行时目录",
};

const CELL_TONE: Record<CellState, "ok" | "warn" | "bad" | "muted"> = {
  managed: "ok",
  unmanaged: "muted",
  manual: "warn",
  rogue: "warn",
  dead: "bad",
  missing: "bad",
};

function Modes(props: { mode: Mode; setMode: (m: Mode) => void }) {
  const items: [Mode, string][] = [
    ["all", "全部"],
    ["runtime", "按运行时"],
    ["profile", "按 Profile"],
    ["unmanaged", "豁免"],
  ];
  const { ref, indicator } = useSlidingIndicator<HTMLDivElement>(".active", [props.mode]);
  return (
    <div className="segmented" ref={ref}>
      {indicator}
      {items.map(([k, l]) => (
        <button key={k} className={props.mode === k ? "active" : ""} onClick={() => props.setMode(k)}>
          {l}
        </button>
      ))}
    </div>
  );
}

function SearchBox(props: { value: string; onChange: (v: string) => void }) {
  return (
    <div className="search">
      <Search size={13} />
      <input placeholder="搜索 skill 名称或描述" value={props.value} onChange={(e) => props.onChange(e.target.value)} />
      {props.value && (
        <button className="btn ghost" onClick={() => props.onChange("")}>
          <X size={12} />
        </button>
      )}
    </div>
  );
}

function match(s: SkillInfo, q: string) {
  const k = q.trim().toLowerCase();
  return !k || s.name.toLowerCase().includes(k) || s.description.toLowerCase().includes(k);
}

/** skill 在哪些运行时目录里能被看到(任何形态都算) */
function presentIn(ov: SkillsOverview, name: string): Runtime[] {
  return ov.runtimes.filter((r) => ov.cells[r.name]?.[name]);
}

function Detail(props: { ov: SkillsOverview; skill: SkillInfo; onClose: () => void }) {
  const { ov, skill } = props;
  return (
    <div className="drawer">
      <div className="drawer-head">
        <b>{skill.name}</b>
        <Tag>{SOURCE_LABEL[skill.source]}</Tag>
        <span className="grow" />
        <button className="btn ghost" onClick={props.onClose}>
          <X size={14} />
        </button>
      </div>
      <div className="drawer-body">
        <p className="desc">{skill.description || "(SKILL.md 没有 description)"}</p>
        <dl className="kv">
          <dt>文件位置</dt>
          <dd><PathLink path={skill.path} /></dd>
          <dt>来源</dt>
          <dd>{SOURCE_LABEL[skill.source]}</dd>
          <dt>豁免</dt>
          <dd>
            {skill.unmanaged ? (
              (() => {
                const pats = [...new Set(ov.unmanagedHits.filter((h) => h.skill === skill.name).map((h) => h.pattern))];
                return pats.length
                  ? <>{pats.map((p) => <Tag key={p} tone="muted">{p}</Tag>)}<span className="muted small">unmanaged.list 命中的规则</span></>
                  : <Tag tone="muted">已豁免</Tag>;
              })()
            ) : (
              <span className="muted small">不属于任何豁免规则</span>
            )}
          </dd>
          <dt>所属 profile</dt>
          <dd>{skill.profiles.join("、") || "无"}</dd>
        </dl>
        <table className="grid-table">
          <thead>
            <tr>
              <th className="left">运行时</th>
              <th className="left">状态</th>
              <th className="left">链接目标</th>
            </tr>
          </thead>
          <tbody>
            {ov.runtimes.map((r) => {
              const c = ov.cells[r.name]?.[skill.name];
              return (
                <tr key={r.name}>
                  <td className="left nowrap"><RuntimeIcon rt={r} withName /></td>
                  <td className="left">{c ? <Tag tone={CELL_TONE[c.state]}>{CELL_LABEL[c.state]}</Tag> : <span className="muted small">未启用</span>}</td>
                  <td className="left small">{c ? <PathLink path={`${r.dir}/${skill.name}`} /> : ""}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function AllView(props: { ov: SkillsOverview; open: (s: SkillInfo) => void }) {
  const { ov } = props;
  const [q, setQ] = useState("");
  const [source, setSource] = useState("");
  const counts = useMemo(() => {
    const m: Record<string, number> = {};
    ov.skills.forEach((s) => (m[s.source] = (m[s.source] ?? 0) + 1));
    return m;
  }, [ov]);
  const exemptCount = ov.skills.filter((s) => s.unmanaged).length;
  const rows = ov.skills.filter((s) =>
    match(s, q) && (!source || (source === "exempt" ? s.unmanaged : s.source === source)),
  );
  return (
    <>
      <div className="toolbar">
        <SearchBox value={q} onChange={setQ} />
        <Select
          value={source}
          onChange={setSource}
          width={200}
          options={[
            { value: "", label: `全部来源(${ov.skills.length})` },
            ...(Object.keys(SOURCE_LABEL) as SkillInfo["source"][])
              .filter((k) => counts[k])
              .map((k) => ({ value: k, label: `${SOURCE_LABEL[k]}(${counts[k]})` })),
            { value: "exempt", label: `已豁免(${exemptCount})` },
          ]}
        />
        <span className="grow" />
        <span className="muted small">{rows.length} 个</span>
      </div>
      <section className="skill-grid">
        {rows.map((s) => {
          const rts = presentIn(ov, s.name);
          return (
            <SkillCard key={s.name} name={s.name} path={s.path} description={s.description} onDetail={() => props.open(s)}>
              <div className="skill-card-meta-lines">
                <div className="skill-card-meta-row">
                  <span className="small muted">运行时</span>
                  {rts.length ? <span className="rt-icons">{rts.map((r) => <RuntimeIcon key={r.name} rt={r} size={14} />)}</span> : <span className="small muted">未启用</span>}
                  <span className="meta-sep" />
                  <span className="small muted">{SOURCE_LABEL[s.source]}</span>
                  {s.unmanaged && <Tag tone="muted" title="不归 profile 清单管,由别的工具维护">豁免</Tag>}
                </div>
                <div className="skill-card-meta-row">
                  <span className="small muted">Profile</span>
                  {s.profiles.length ? s.profiles.map((p) => <Tag key={p}>{p}</Tag>) : <span className="small muted">未关联</span>}
                </div>
              </div>
            </SkillCard>
          );
        })}
      </section>
      {rows.length === 0 && <Empty>没有匹配的 skill</Empty>}
    </>
  );
}

/** 豁免清单:上半是规则(能被谁命中),下半是每一条具体命中。规则为空也要显示,死规则才清得掉。 */
function UnmanagedView(props: { ov: SkillsOverview; open: (s: SkillInfo) => void }) {
  const { ov } = props;
  const [q, setQ] = useState("");
  const byName = useMemo(() => new Map(ov.skills.map((s) => [s.name, s])), [ov]);
  const [active, setActive] = useState("");

  const rules = ov.unmanagedRules;
  const hits = useMemo(() => {
    const k = q.trim().toLowerCase();
    return ov.unmanagedHits
      .filter((h) => (!active || h.pattern === active) && (!k || h.skill.toLowerCase().includes(k)))
      .sort((a, b) => a.pattern.localeCompare(b.pattern) || a.skill.localeCompare(b.skill));
  }, [ov, q, active]);

  if (!rules.length) return <Empty>unmanaged.list 里没有规则</Empty>;

  const totalHits = ov.unmanagedHits.length;
  const dead = rules.filter((r) => r.hits === 0);
  const wrong = ov.unmanagedHits.filter((h) => h.wrongTarget);

  return (
    <>
      <div className="toolbar">
        <SearchBox value={q} onChange={setQ} />
        <Select
          value={active}
          onChange={setActive}
          width={220}
          options={[{ value: "", label: `全部规则(${rules.length})` }, ...rules.map((r) => ({ value: r.pattern, label: `${r.pattern}(${r.hits})` }))]}
        />
        <span className="grow" />
        <span className="muted small">{hits.length} 条命中</span>
      </div>

      <section className="panel pad">
        <div className="help-grid">
          <b>豁免是什么</b>
          <span>
            <code>~/.cc-switch/skill-profiles/unmanaged.list</code> 里登记的规则,表示「这个 skill 由别的工具自己维护,不归 profile 清单管」——
            被命中的条目体检不再报,链接和文件都保持原样。第二列只对软链生效:校验链接目标须包含这段路径,实体目录忽略。
          </span>
        </div>
      </section>

      <div className="toolbar">
        <span className="muted small">
          {rules.length} 条规则 · 命中 {totalHits} 条目录条目 · {new Set(ov.unmanagedHits.map((h) => h.skill)).size} 个去重 skill
        </span>
        <span className="grow" />
        {dead.length > 0 && <Tag tone="warn">{dead.length} 条规则没有任何命中</Tag>}
        {wrong.length > 0 && <Tag tone="bad">{wrong.length} 条指向约定外位置</Tag>}
      </div>

      <section className="panel scroll rules">
        <table className="grid-table sticky">
          <thead>
            <tr>
              <th className="left">规则</th>
              <th className="left">目标须含</th>
              <th className="num">命中</th>
              <th className="left">命中 skill</th>
              <th className="left">运行时</th>
            </tr>
          </thead>
          <tbody>
            {rules.map((r) => (
              <tr key={r.pattern} onClick={() => setActive(active === r.pattern ? "" : r.pattern)} style={{ cursor: "pointer" }}>
                <td className="left nowrap mono">{r.pattern}</td>
                <td className="left small mono">{r.fragment ?? <span className="muted">—</span>}</td>
                <td className="num">
                  {r.hits === 0 ? <Tag tone="warn">0</Tag> : r.hits}
                </td>
                <td className="left small" title={r.skills.join("、")}>
                  {r.skills.length === 0 ? <span className="muted">无命中</span> : r.skills.slice(0, 3).join("、") + (r.skills.length > 3 ? ` 等 ${r.skills.length} 个` : "")}
                </td>
                <td className="left">
                  <span className="rt-icons">
                    {r.runtimes.map((n) => {
                      const rt = ov.runtimes.find((x) => x.name === n);
                      return rt ? <RuntimeIcon key={n} rt={rt} /> : <Tag key={n}>{n}</Tag>;
                    })}
                  </span>
                  {r.runtimes.length === 0 && <span className="muted small">—</span>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <section className="panel scroll hits">
        <div className="panel-title">命中明细{active && <Tag tone="info">{active}</Tag>}</div>
        <table className="grid-table sticky">
          <thead>
            <tr>
              <th className="left">Skill</th>
              <th className="left">运行时</th>
              <th className="left">形态</th>
              <th className="left">位置</th>
            </tr>
          </thead>
          <tbody>
            {hits.map((h) => {
              const s = byName.get(h.skill);
              const rt = ov.runtimes.find((x) => x.name === h.runtime);
              // 软链给目标目录;实体目录没有链接目标,直接给它自己的目录,否则这一列点不开
              const openPath = h.target ?? (rt ? `${rt.dir}/${h.skill}` : null);
              return (
                <tr key={`${h.pattern}|${h.skill}|${h.runtime}`}>
                  <td className="left nowrap">
                    <button className="name-btn" onClick={() => s && props.open(s)}>
                      {h.skill}
                    </button>
                  </td>
                  <td className="left nowrap">{rt ? <RuntimeIcon rt={rt} withName /> : <Tag>{h.runtime}</Tag>}</td>
                  <td className="left nowrap">
                    <Tag tone={h.kind === "entity" ? "warn" : "muted"}>{h.kind === "entity" ? "实体目录" : "软链"}</Tag>
                    {h.wrongTarget && <Tag tone="bad">目标不符</Tag>}
                  </td>
                  <td className="left small mono">
                    {openPath ? <PathLink path={openPath} /> : <span className="muted">—</span>}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {hits.length === 0 && <Empty>没有匹配的命中</Empty>}
      </section>
    </>
  );
}

function RuntimeView(props: { ov: SkillsOverview; open: (s: SkillInfo) => void }) {
  const { ov } = props;
  const [active, setActive] = useState(ov.runtimes[0]?.name ?? "");
  const [q, setQ] = useState("");
  const rt = ov.runtimes.find((r) => r.name === active) ?? ov.runtimes[0];
  const byName = useMemo(() => new Map(ov.skills.map((s) => [s.name, s])), [ov]);
  if (!rt) return <Empty>没有运行时</Empty>;
  const cells = ov.cells[rt.name] ?? {};
  const rows = Object.entries(cells)
    .map(([n, c]) => ({ n, c, s: byName.get(n) }))
    .filter((x) => !x.s || match(x.s, q))
    .sort((a, b) => a.n.localeCompare(b.n));

  return (
    <div className="split">
      <nav className="sublist">
        {ov.runtimes.map((r) => (
          <button key={r.name} className={`sublist-item ${r.name === rt.name ? "active" : ""}`} onClick={() => setActive(r.name)}>
            <RuntimeIcon rt={r} withName />
            <span className="count">{Object.keys(ov.cells[r.name] ?? {}).length}</span>
          </button>
        ))}
      </nav>
      <div className="split-main">
        <div className="toolbar">
          <SearchBox value={q} onChange={setQ} />
          <span className="muted small mono">{rt.dir.replace(/^\/Users\/[^/]+/, "~")}</span>
          <span className="grow" />
          <span className="muted small">启用的组:</span>
          {rt.profiles.map((p) => <Tag key={p} tone="info">{p}</Tag>)}
        </div>
        <span className="muted small">{rows.length} 个 skill</span>
        <section className="skill-grid">
          {rows.map(({ n, c, s }) => {
            const via = (s?.profiles ?? []).filter((p) => rt.profiles.includes(p));
            return (
              <SkillCard key={n} name={n} path={`${rt.dir}/${n}`} description={s?.description} onDetail={s ? () => props.open(s) : undefined}>
                <Tag tone={CELL_TONE[c.state]}>{CELL_LABEL[c.state]}</Tag>
                <span className="meta-sep" />
                {via.length ? <><span className="small muted">来自</span>{via.map((p) => <Tag key={p}>{p}</Tag>)}</> : <span className="muted small">{c.state === "unmanaged" ? "外部维护" : "不在启用的组里"}</span>}
              </SkillCard>
            );
          })}
        </section>
        {rows.length === 0 && <Empty>没有匹配的 skill</Empty>}
      </div>
    </div>
  );
}

export default function SkillsPage(props: {
  ov: SkillsOverview | null;
  reload: () => Promise<void>;
  toast: (msg: string) => void;
}) {
  const { ov } = props;
  const [mode, setMode] = useState<Mode>("all");
  const [detail, setDetail] = useState<SkillInfo | null>(null);

  const subs: Record<Mode, string> = {
    all: "本机所有 skill:中心库、外部安装器维护的,以及散落在运行时目录里的",
    runtime: "每个运行时目录里实际能用的 skill,以及它是被哪个组带进来的",
    profile: "每个组包含哪些 skill;增删成员后会同步启用了该组的运行时",
    unmanaged: `unmanaged.list 的豁免规则及命中明细 · ${ov?.unmanagedRuleCount ?? "-"} 条规则`,
  };
  const header = <PageHeader title="Skills" sub={subs[mode]} actions={<Modes mode={mode} setMode={setMode} />} />;

  if (mode === "profile") return <ProfileView header={header} ov={ov} reload={props.reload} toast={props.toast} />;

  return (
    <div className="page skills-page">
      {header}
      <div className="page-body">
        {!ov ? (
          <Empty>
            <Spin /> 读取中…
          </Empty>
        ) : mode === "all" ? (
          <AllView ov={ov} open={setDetail} />
        ) : mode === "unmanaged" ? (
          <UnmanagedView ov={ov} open={setDetail} />
        ) : (
          <RuntimeView ov={ov} open={setDetail} />
        )}
      </div>
      {detail && ov && <Detail ov={ov} skill={detail} onClose={() => setDetail(null)} />}
    </div>
  );
}
