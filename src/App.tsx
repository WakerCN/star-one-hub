import { useEffect, useState, useCallback, useRef } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import {
  ChevronLeft,
  LoaderCircle,
  Play,
  RefreshCw,
  RotateCw,
  Save,
  ScrollText,
  Settings,
  Square,
  Trash,
  Undo2,
} from "lucide-react";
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

/** 后端 remove 返回的删除记录,撤销时原样传回 restore */
type RemovedService = {
  id: string;
  name: string;
  index: number;
  raw: unknown;
  cleaned: boolean;
  restartOnRestore: boolean;
};

/** 撤销窗口时长 */
const UNDO_MS = 8000;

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
  const [confirmTarget, setConfirmTarget] = useState<ServiceStatus | null>(null);
  const [cleanup, setCleanup] = useState(true);
  const [removing, setRemoving] = useState(false);
  const [undoItem, setUndoItem] = useState<RemovedService | null>(null);
  const [restoring, setRestoring] = useState(false);
  const undoTimer = useRef<number | undefined>(undefined);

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

  const askRemove = (s: ServiceStatus) => {
    setCleanup(true);
    setConfirmTarget(s);
  };

  const doRemove = async () => {
    if (!confirmTarget || removing) return;
    setRemoving(true);
    try {
      const removed = await invoke<RemovedService>("remove", {
        id: confirmTarget.id,
        cleanup,
      });
      setConfirmTarget(null);
      // 新的删除会顶掉上一条撤销
      window.clearTimeout(undoTimer.current);
      setUndoItem(removed);
      undoTimer.current = window.setTimeout(() => setUndoItem(null), UNDO_MS);
      refresh();
    } catch (e) {
      showToast(`删除失败: ${e}`);
    } finally {
      setRemoving(false);
    }
  };

  const doUndo = async () => {
    if (!undoItem || restoring) return;
    window.clearTimeout(undoTimer.current);
    setRestoring(true);
    try {
      await invoke("restore", { removed: undoItem });
      showToast(`已恢复「${undoItem.name}」`);
    } catch (e) {
      showToast(`撤销失败: ${e}`);
    } finally {
      setUndoItem(null);
      setRestoring(false);
      refresh();
    }
  };

  useEffect(() => () => window.clearTimeout(undoTimer.current), []);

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
              <ChevronLeft size={14} /> 返回
            </button>
          )}
          {view === "list" && (
            <>
              <button className="ghost" onClick={refresh} title="刷新">
                <RefreshCw size={14} />
              </button>
              <button className="ghost" onClick={openConfig} title="编辑配置">
                <Settings size={14} />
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
                    <LoaderCircle size={12} className="icon-spin" /> 停止中…
                  </button>
                ) : s.state === "starting" ? (
                  <button className="btn start" disabled>
                    <LoaderCircle size={12} className="icon-spin" /> 启动中…
                  </button>
                ) : s.state === "running" ? (
                  <button
                    className="btn stop"
                    disabled={locked}
                    onClick={() => act(s.id, "stop")}
                  >
                    <Square size={12} /> 停止
                  </button>
                ) : (
                  <button
                    className="btn start"
                    disabled={locked}
                    onClick={() => act(s.id, "start")}
                  >
                    <Play size={12} /> 启动
                  </button>
                )}
                <button
                  className="btn"
                  disabled={locked}
                  onClick={() => act(s.id, "restart")}
                  title="重启"
                >
                  <RotateCw size={12} />
                </button>
                <button className="btn" onClick={() => openLogs(s.id)} title="日志">
                  <ScrollText size={12} /> 日志
                </button>
                <button
                  className="btn btn-del"
                  disabled={locked}
                  onClick={() => askRemove(s)}
                  title="删除"
                >
                  <Trash size={12} />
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
              <RefreshCw size={12} /> 刷新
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
              <Save size={12} /> 保存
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

      {confirmTarget && (
        <div className="modal-mask" onClick={() => !removing && setConfirmTarget(null)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <div className="modal-title">删除「{confirmTarget.name}」?</div>
            <div className="modal-body">将从 services.json 移除,原配置备份为 services.json.bak。</div>
            <label className="modal-check">
              <input
                type="checkbox"
                checked={cleanup}
                disabled={removing}
                onChange={(e) => setCleanup(e.target.checked)}
              />
              同时停止服务{confirmTarget.kind === "launchd" ? "并删除 launchd 配置(plist)" : ""}
            </label>
            {!cleanup && (
              <div className="modal-warn">不清理的话进程会继续运行,星一枢里将看不到它。</div>
            )}
            <div className="modal-actions">
              <button className="btn" disabled={removing} onClick={() => setConfirmTarget(null)}>
                取消
              </button>
              <button className="btn stop" disabled={removing} onClick={doRemove}>
                {removing ? (
                  <>
                    <LoaderCircle size={12} className="icon-spin" /> 删除中…
                  </>
                ) : (
                  <>
                    <Trash size={12} /> 删除
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {undoItem ? (
        <div className="toast toast-undo" key={undoItem.id}>
          <span>已删除「{undoItem.name}」</span>
          <button className="undo-btn" disabled={restoring} onClick={doUndo}>
            {restoring ? (
              <>
                <LoaderCircle size={12} className="icon-spin" /> 恢复中…
              </>
            ) : (
              <>
                <Undo2 size={12} /> 撤销
              </>
            )}
          </button>
          <span className="undo-bar" style={{ animationDuration: `${UNDO_MS}ms` }} />
        </div>
      ) : (
        toast && <div className="toast">{toast}</div>
      )}
    </div>
  );
}
