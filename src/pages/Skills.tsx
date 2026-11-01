import { useMemo, useState } from "react";
import { Search, X } from "lucide-react";
import { CELL_LABEL, CellState, Runtime, SkillInfo, SkillsOverview } from "../api";
import { Empty, PageHeader, Select, Spin, Tag } from "../ui";
import { RuntimeIcon } from "../runtimeIcon";
import ProfileView from "./Profiles";

type Mode = "all" | "runtime" | "profile";

const SOURCE_LABEL: Record<SkillInfo["source"], string> = {
  canon: "中心库",
  external: "外部安装器",
  local: "散落在运行时目录",
  unmanaged: "外部维护(豁免)",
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
  ];
  return (
    <div className="segmented">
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
          <dd className="mono">{skill.path}</dd>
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
                  <td className="left mono small">{c?.target ?? ""}</td>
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
  const rows = ov.skills.filter((s) => match(s, q) && (!source || s.source === source));
  return (
    <>
      <div className="toolbar">
        <SearchBox value={q} onChange={setQ} />
        <Select
          value={source}
          onChange={setSource}
          width={190}
          options={[
            { value: "", label: `全部来源(${ov.skills.length})` },
            ...(Object.keys(SOURCE_LABEL) as SkillInfo["source"][])
              .filter((k) => counts[k])
              .map((k) => ({ value: k, label: `${SOURCE_LABEL[k]}(${counts[k]})` })),
          ]}
        />
        <span className="grow" />
        <span className="muted small">{rows.length} 个</span>
      </div>
      <section className="panel scroll">
        <table className="grid-table sticky">
          <thead>
            <tr>
              <th className="left">Skill</th>
              <th className="left">来源</th>
              <th className="left">Profile</th>
              <th className="left">在哪些运行时</th>
              <th className="left">描述</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((s) => {
              const rts = presentIn(ov, s.name);
              return (
                <tr key={s.name}>
                  <td className="left nowrap">
                    <button className="link-btn name-btn" onClick={() => props.open(s)} data-tip={s.description || undefined}>
                      {s.name}
                    </button>
                  </td>
                  <td className="left nowrap muted small">{SOURCE_LABEL[s.source]}</td>
                  <td className="left">{s.profiles.length ? s.profiles.map((p) => <Tag key={p}>{p}</Tag>) : <span className="muted small">无</span>}</td>
                  <td className="left">
                    {rts.length === ov.runtimes.length ? (
                      <Tag tone="info">全部</Tag>
                    ) : rts.length ? (
                      <span className="rt-icons">{rts.map((r) => <RuntimeIcon key={r.name} rt={r} />)}</span>
                    ) : (
                      <span className="muted small">未启用</span>
                    )}
                  </td>
                  <td className="left muted small ellipsis-cell" data-tip={s.description}>{s.description}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {rows.length === 0 && <Empty>没有匹配的 skill</Empty>}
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
        <section className="panel scroll">
          <table className="grid-table sticky">
            <thead>
              <tr>
                <th className="left">Skill({rows.length})</th>
                <th className="left">状态</th>
                <th className="left">由哪个组带来</th>
                <th className="left">描述</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(({ n, c, s }) => {
                const via = (s?.profiles ?? []).filter((p) => rt.profiles.includes(p));
                return (
                  <tr key={n}>
                    <td className="left nowrap">
                      {s ? (
                        <button className="link-btn name-btn" onClick={() => props.open(s)}>{n}</button>
                      ) : (
                        n
                      )}
                    </td>
                    <td className="left"><Tag tone={CELL_TONE[c.state]}>{CELL_LABEL[c.state]}</Tag></td>
                    <td className="left">
                      {via.length ? via.map((p) => <Tag key={p}>{p}</Tag>) : <span className="muted small">{c.state === "unmanaged" ? "外部维护" : "不在启用的组里"}</span>}
                    </td>
                    <td className="left muted small ellipsis-cell" data-tip={s?.description}>{s?.description}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {rows.length === 0 && <Empty>没有匹配的 skill</Empty>}
        </section>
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
  };
  const header = <PageHeader title="Skills" sub={subs[mode]} actions={<Modes mode={mode} setMode={setMode} />} />;

  if (mode === "profile") return <ProfileView header={header} ov={ov} reload={props.reload} toast={props.toast} />;

  return (
    <div className="page">
      {header}
      <div className="page-body">
        {!ov ? (
          <Empty>
            <Spin /> 读取中…
          </Empty>
        ) : mode === "all" ? (
          <AllView ov={ov} open={setDetail} />
        ) : (
          <RuntimeView ov={ov} open={setDetail} />
        )}
      </div>
      {detail && ov && <Detail ov={ov} skill={detail} onClose={() => setDetail(null)} />}
    </div>
  );
}
