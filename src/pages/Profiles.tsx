import { ReactNode, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Plus, Search, X } from "lucide-react";
import { SkillsOverview, api } from "../api";
import { Confirm, Empty, SkillCard, Spin, Tag } from "../ui";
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
  const [searchOpen, setSearchOpen] = useState(false);
  const [optionIndex, setOptionIndex] = useState(0);
  const searchRef = useRef<HTMLInputElement>(null);
  const resultsRef = useRef<HTMLDivElement>(null);
  const resultsId = useId();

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

  // 只调整下拉列表自己的滚动位置,不让页面或卡片列表跟着滚动。
  useLayoutEffect(() => {
    if (!searchOpen) return;
    const list = resultsRef.current;
    const option = list?.children[optionIndex] as HTMLElement | undefined;
    if (!list || !option) return;
    const bounds = list.getBoundingClientRect();
    const item = option.getBoundingClientRect();
    if (item.top < bounds.top) list.scrollTop += item.top - bounds.top;
    else if (item.bottom > bounds.bottom) list.scrollTop += item.bottom - bounds.bottom;
  }, [optionIndex, searchOpen, candidates]);

  if (!ov || !profile) {
    return (
      <div className="page skills-page">
        {props.header}
        <div className="page-body"><Empty><Spin /> 读取中…</Empty></div>
      </div>
    );
  }

  const choose = (skill: string) => {
    setSearchOpen(false);
    setPending({ skill, enabled: true });
  };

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
    <div className="page skills-page">
      {props.header}
      <div className="page-body split">
        <nav className="sublist">
          {ov.profiles.map((p) => {
            const n = p.skills.length + Object.keys(p.external).length;
            return (
              <button key={p.name} className={`sublist-item ${p.name === profile.name ? "active" : ""}`} onClick={() => { setActive(p.name); setQuery(""); setSearchOpen(false); setOptionIndex(0); }}>
                <span>{p.name}</span>
                <span className="count">{n}</span>
              </button>
            );
          })}
        </nav>

        <div className="split-main">
          <div className="panel pad profile-search-panel">
            <div className="row gap">
              <b>{profile.name}</b>
              <span className="muted small">启用于:</span>
              {users.length ? <span className="rt-icons">{users.map((r) => <RuntimeIcon key={r.name} rt={r} />)}</span> : <span className="muted small">没有运行时启用,改动不会生效到任何目录</span>}
            </div>
            <div className="profile-picker"
              onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setSearchOpen(false); }}
              onKeyDown={(e) => { if (e.key === "Escape") { setSearchOpen(false); e.stopPropagation(); } }}>
              <div className="search wide">
                <Plus size={13} />
                <input ref={searchRef} placeholder="搜索中心库 skill 加入该 profile" value={query}
                  role="combobox" aria-autocomplete="list" aria-expanded={searchOpen && !!query.trim()}
                  aria-controls={resultsId}
                  aria-activedescendant={searchOpen && query.trim() && candidates[optionIndex] ? `${resultsId}-${optionIndex}` : undefined}
                  onFocus={() => setSearchOpen(true)} onClick={() => setSearchOpen(true)}
                  onChange={(e) => { setQuery(e.target.value); setOptionIndex(0); setSearchOpen(true); }}
                  onKeyDown={(e) => {
                    if (e.nativeEvent.isComposing) return;
                    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                      e.preventDefault();
                      setSearchOpen(true);
                      setOptionIndex((i) => candidates.length ? (i + (e.key === "ArrowDown" ? 1 : -1) + candidates.length) % candidates.length : 0);
                    } else if (e.key === "Enter" && searchOpen && candidates[optionIndex]) {
                      e.preventDefault();
                      choose(candidates[optionIndex].name);
                    }
                  }} />
                {query && <button className="btn ghost" aria-label="清除搜索" onClick={() => { setQuery(""); setSearchOpen(false); searchRef.current?.focus(); }}><X size={12} /></button>}
              </div>
              {searchOpen && query.trim() && (
                <div className="profile-search-popover">
                  <div className="pick-list" ref={resultsRef} id={resultsId} role="listbox" aria-label="可加入的 Skills">
                    {candidates.map((s, i) => (
                      <button key={s.name} id={`${resultsId}-${i}`} role="option" aria-selected={i === optionIndex}
                        className={`pick ${i === optionIndex ? "active" : ""}`}
                        onMouseEnter={() => setOptionIndex(i)} onMouseDown={(e) => e.preventDefault()} onClick={() => choose(s.name)}>
                        <span className="profile-pick-title"><b>{s.name}</b>{s.profiles.length > 0 && <span className="muted small">已在 {s.profiles.join("、")}</span>}</span>
                        <span className="profile-pick-desc">{s.description || "暂无描述"}</span>
                      </button>
                    ))}
                  </div>
                  {candidates.length === 0 && <div className="profile-search-empty" role="status"><Search size={13} /> 没有可加入的中心库 skill</div>}
                </div>
              )}
            </div>
          </div>

          <span className="muted small">{profile.skills.length} 个成员 · {Object.keys(profile.external).length} 个外部入口</span>
          <section className="skill-grid">
            {profile.skills.map((n) => (
              <SkillCard key={n} name={n} path={desc.get(n)?.path} description={desc.get(n)?.description}
                action={<button className="btn ghost" aria-label={`移出 ${n}`} onClick={() => setPending({ skill: n, enabled: false })}><X size={13} /></button>}>
                {(() => {
                  const others = (desc.get(n)?.profiles ?? []).filter((p) => p !== profile.name);
                  return others.length ? <><span className="small muted">也在</span>{others.map((p) => <Tag key={p}>{p}</Tag>)}</> : <span className="small muted">只在 {profile.name}</span>;
                })()}
              </SkillCard>
            ))}
            {Object.entries(profile.external).map(([n, t]) => (
              <SkillCard key={n} name={n} path={desc.get(n)?.path} description={t}>
                <Tag>外部</Tag><span className="muted small">只读 · 在 {profile.name}.external.list 维护</span>
              </SkillCard>
            ))}
          </section>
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
