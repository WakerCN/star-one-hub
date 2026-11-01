import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { ArrowRight, Boxes, Cpu, ShieldCheck } from "lucide-react";
import { AuditResult, ServiceStatus, SkillsOverview, pendingCount, stateTone } from "../api";
import { PageHeader, Tag } from "../ui";
import { RuntimeIcon } from "../runtimeIcon";

export type PageKey = "overview" | "services" | "matrix" | "skills" | "audit" | "settings";

export function OverviewPage(props: {
  statuses: ServiceStatus[];
  ov: SkillsOverview | null;
  audit: AuditResult | null;
  go: (p: PageKey) => void;
}) {
  const { statuses, ov, audit, go } = props;
  const running = statuses.filter((s) => s.state === "running").length;
  const down = statuses.filter((s) => stateTone(s) === "bad");
  return (
    <div className="page">
      <PageHeader title="概览" />
      <div className="page-body">
        <div className="stat-grid">
          <button className="stat" onClick={() => go("services")}>
            <Cpu size={18} />
            <div className="stat-num">
              {running}<span className="muted"> / {statuses.length}</span>
            </div>
            <div className="stat-label">常驻服务运行中</div>
            {down.length > 0 && <div className="bad-text small">自启服务未运行:{down.map((s) => s.name).join("、")}</div>}
          </button>
          <button className="stat" onClick={() => go("matrix")}>
            <Boxes size={18} />
            <div className="stat-num">{ov?.runtimes.length ?? "-"}</div>
            <div className="stat-label">纳管的 AI 运行时 · 本机 {ov?.skills.length ?? "-"} 个 skill</div>
          </button>
          <button className="stat" onClick={() => go("audit")}>
            <ShieldCheck size={18} />
            <div className={`stat-num ${pendingCount(audit) > 0 ? "warn-text" : ""}`}>{audit ? pendingCount(audit) : "-"}</div>
            <div className="stat-label">skill 体检待处理</div>
          </button>
        </div>

        <section className="panel">
          <div className="panel-title">
            运行时
            <button className="link-btn" onClick={() => go("matrix")}>
              管理 <ArrowRight size={12} />
            </button>
          </div>
          <table className="grid-table">
            <tbody>
              {ov?.runtimes.map((r) => (
                <tr key={r.name}>
                  <td className="left nowrap">
                    <RuntimeIcon rt={r} withName /> {r.shared && <Tag tone="warn">共享目录</Tag>}
                  </td>
                  <td className="left">{r.profiles.map((p) => <Tag key={p} tone="info">{p}</Tag>)}</td>
                  <td className="num">{r.managedCount} 项</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      </div>
    </div>
  );
}

export function SettingsPage(props: { toast: (msg: string) => void; refresh: () => void }) {
  const [text, setText] = useState("");
  const [dirty, setDirty] = useState(false);

  useEffect(() => {
    invoke<string>("get_services_raw").then(setText).catch((e) => props.toast(String(e)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const save = async () => {
    try {
      await invoke("save_services_raw", { content: text });
      setDirty(false);
      props.toast("配置已保存");
      props.refresh();
    } catch (e) {
      props.toast(`保存失败: ${e}`);
    }
  };

  return (
    <div className="page">
      <PageHeader
        title="设置"
        actions={
          <button className="btn primary" disabled={!dirty} onClick={save}>
            保存
          </button>
        }
      />
      <div className="page-body">
        <section className="panel pad">
          <div className="panel-title">常驻服务配置 · ~/.localhub/services.json</div>
          <textarea
            className="codebox editor"
            value={text}
            onChange={(e) => {
              setText(e.target.value);
              setDirty(true);
            }}
            spellCheck={false}
          />
          <div className="muted small">保存时会校验 JSON 合法性,下次轮询按新配置探活。</div>
        </section>
        <section className="panel pad">
          <div className="panel-title">Skill 事实源(只读)</div>
          <dl className="kv">
            <dt>实体</dt>
            <dd className="mono">~/.cc-switch/skills/</dd>
            <dt>profile 清单</dt>
            <dd className="mono">~/.cc-switch/skill-profiles/*.list</dd>
            <dt>运行时组合</dt>
            <dd className="mono">~/.cc-switch/skill-profiles/runtimes.conf</dd>
            <dt>同步 / 体检</dt>
            <dd className="mono">sync-profile.sh runtime &lt;名称|all&gt; · audit.py --json</dd>
            <dt>备份</dt>
            <dd className="mono">~/.cc-switch/skill-backups/&lt;时间戳&gt;_localhub-*</dd>
          </dl>
        </section>
      </div>
    </div>
  );
}
