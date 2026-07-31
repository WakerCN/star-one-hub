import { useEffect, useState, useCallback } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import "./App.css";

type ServiceStatus = {
  id: string;
  name: string;
  description: string;
  kind: string;
  port: number | null;
  state: "running" | "stopped" | "starting" | "stopping" | "unknown";
  autostart: boolean;
};

type View = "list" | "logs" | "config";

function dotColor(s: ServiceStatus): string {
  if (s.state === "running") return "#1FA463";
  if (s.state === "starting" || s.state === "stopping") return "#2D7FF0";
  if (s.state === "stopped") return s.autostart ? "#E03A2F" : "#8A9099";
  return "#8A9099";
}

function stateLabel(s: ServiceStatus): string {
  if (s.state === "running") return "运行中";
  if (s.state === "starting") return "启动中…";
  if (s.state === "stopping") return "停止中…";
  if (s.state === "stopped") return "已停止";
  return "未知";
}

function isTransition(s: ServiceStatus): boolean {
  return s.state === "starting" || s.state === "stopping";
}

export default function App() {
  const [statuses, setStatuses] = useState<ServiceStatus[]>([]);
  const [busy, setBusy] = useState<Record<string, boolean>>({});
  const [view, setView] = useState<View>("list");
  const [activeId, setActiveId] = useState<string | null>(null);
  const [logText, setLogText] = useState("");
  const [configText, setConfigText] = useState("");
  const [toast, setToast] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      const s = await invoke<ServiceStatus[]>("list_status");
      setStatuses(s);
    } catch (e) {
      setToast(String(e));
    }
  }, []);

  useEffect(() => {
    refresh();
    const un = listen<ServiceStatus[]>("status-updated", (e) => {
      setStatuses(e.payload);
    });
    return () => {
      un.then((f) => f());
    };
  }, [refresh]);

  const showToast = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 2600);
  };

  const act = async (id: string, cmd: "start" | "stop" | "restart") => {
    // 已在处理中(本地防抖或后端过渡态)则忽略
    if (busy[id]) return;
    const cur = statuses.find((s) => s.id === id);
    if (cur && isTransition(cur)) return;

    setBusy((b) => ({ ...b, [id]: true }));
    try {
      await invoke(cmd, { id });
      showToast(`${cmd === "start" ? "启动" : cmd === "stop" ? "停止" : "重启"}完成`);
      refresh();
    } catch (e) {
      showToast(`操作失败: ${e}`);
      refresh();
    } finally {
      setBusy((b) => ({ ...b, [id]: false }));
    }
  };

  const openLogs = async (id: string) => {
    setActiveId(id);
    setView("logs");
    setLogText("加载中…");
    try {
      const t = await invoke<string>("logs", { id, lines: 200 });
      setLogText(t || "(暂无日志)");
    } catch (e) {
      setLogText(`读取日志失败: ${e}`);
    }
  };

  const openConfig = async () => {
    setView("config");
    try {
      const t = await invoke<string>("get_services_raw");
      setConfigText(t);
    } catch (e) {
      showToast(String(e));
    }
  };

  const saveConfig = async () => {
    try {
      await invoke("save_services_raw", { content: configText });
      showToast("配置已保存");
      setView("list");
      refresh();
    } catch (e) {
      showToast(`保存失败: ${e}`);
    }
  };

  const active = statuses.find((s) => s.id === activeId);

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <span className="brand-dot" />
          星一枢
        </div>
        <div className="topbar-actions">
          {view !== "list" && (
            <button className="ghost" onClick={() => setView("list")}>
              ‹ 返回
            </button>
          )}
          {view === "list" && (
            <>
              <button className="ghost" onClick={refresh} title="刷新">
                ⟳
              </button>
              <button className="ghost" onClick={openConfig} title="编辑配置">
                ⚙
              </button>
            </>
          )}
        </div>
      </header>

      {view === "list" && (
        <div className="list">
          {statuses.length === 0 && (
            <div className="empty">没有配置服务</div>
          )}
          {statuses.map((s) => {
            const trans = isTransition(s);
            const locked = trans || busy[s.id];
            return (
            <div className="card" key={s.id}>
              <div className="card-main">
                <span
                  className={`dot${trans ? " dot-pulse" : ""}`}
                  style={{ background: dotColor(s) }}
                  title={stateLabel(s)}
                />
                <div className="card-text">
                  <div className="card-title">
                    {s.name}
                    {s.autostart && <span className="badge">自启</span>}
                  </div>
                  <div className="card-sub">
                    {stateLabel(s)}
                    {s.port ? ` · :${s.port}` : ""}
                    {` · ${s.kind}`}
                  </div>
                </div>
              </div>
              <div className="card-actions">
                {s.state === "stopping" ? (
                  <button className="btn stop" disabled>
                    <span className="spinner" /> 停止中…
                  </button>
                ) : s.state === "starting" ? (
                  <button className="btn start" disabled>
                    <span className="spinner" /> 启动中…
                  </button>
                ) : s.state === "running" ? (
                  <button
                    className="btn stop"
                    disabled={locked}
                    onClick={() => act(s.id, "stop")}
                  >
                    停止
                  </button>
                ) : (
                  <button
                    className="btn start"
                    disabled={locked}
                    onClick={() => act(s.id, "start")}
                  >
                    启动
                  </button>
                )}
                <button
                  className="btn"
                  disabled={locked}
                  onClick={() => act(s.id, "restart")}
                  title="重启"
                >
                  ↻
                </button>
                <button className="btn" onClick={() => openLogs(s.id)} title="日志">
                  日志
                </button>
              </div>
            </div>
            );
          })}
        </div>
      )}

      {view === "logs" && active && (
        <div className="detail">
          <div className="detail-head">
            <b>{active.name}</b> 日志(最近 200 行)
            <button className="ghost" onClick={() => openLogs(active.id)}>
              ⟳ 刷新
            </button>
          </div>
          <pre className="logbox">{logText}</pre>
        </div>
      )}

      {view === "config" && (
        <div className="detail">
          <div className="detail-head">
            <b>services.json</b>
            <button className="btn start" onClick={saveConfig}>
              保存
            </button>
          </div>
          <textarea
            className="configbox"
            value={configText}
            onChange={(e) => setConfigText(e.target.value)}
            spellCheck={false}
          />
          <div className="hint">保存时会校验 JSON 合法性。改完立即生效,下次轮询按新配置探活。</div>
        </div>
      )}

      {toast && <div className="toast">{toast}</div>}
    </div>
  );
}
