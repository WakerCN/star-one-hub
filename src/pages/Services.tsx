import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Play, RefreshCw, RotateCw, ScrollText, Square, Trash, Undo2, X } from "lucide-react";
import { RemovedService, ServiceStatus, isTransition, stateLabel, stateTone } from "../api";
import { Confirm, Empty, PageHeader, Spin, Tag } from "../ui";

/** 撤销窗口时长 */
const UNDO_MS = 8000;

export default function ServicesPage(props: {
  statuses: ServiceStatus[];
  refresh: () => void;
  toast: (msg: string) => void;
}) {
  const { statuses, refresh, toast } = props;
  const [busy, setBusy] = useState<Record<string, boolean>>({});
  const [logOf, setLogOf] = useState<ServiceStatus | null>(null);
  const [logText, setLogText] = useState("");
  const [confirmTarget, setConfirmTarget] = useState<ServiceStatus | null>(null);
  const [cleanup, setCleanup] = useState(true);
  const [removing, setRemoving] = useState(false);
  const [undoItem, setUndoItem] = useState<RemovedService | null>(null);
  const [restoring, setRestoring] = useState(false);
  const undoTimer = useRef<number | undefined>(undefined);

  useEffect(() => () => window.clearTimeout(undoTimer.current), []);

  const act = async (id: string, cmd: "start" | "stop" | "restart") => {
    const cur = statuses.find((s) => s.id === id);
    if (busy[id] || (cur && isTransition(cur))) return;
    setBusy((b) => ({ ...b, [id]: true }));
    try {
      await invoke(cmd, { id });
      toast(`${cmd === "start" ? "启动" : cmd === "stop" ? "停止" : "重启"}完成`);
    } catch (e) {
      toast(`操作失败: ${e}`);
    } finally {
      setBusy((b) => ({ ...b, [id]: false }));
      refresh();
    }
  };

  const openLogs = async (s: ServiceStatus) => {
    setLogOf(s);
    setLogText("加载中…");
    try {
      const t = await invoke<string>("logs", { id: s.id, lines: 200 });
      setLogText(t || "(暂无日志)");
    } catch (e) {
      setLogText(`读取日志失败: ${e}`);
    }
  };

  const doRemove = async () => {
    if (!confirmTarget || removing) return;
    setRemoving(true);
    try {
      const removed = await invoke<RemovedService>("remove", { id: confirmTarget.id, cleanup });
      setConfirmTarget(null);
      window.clearTimeout(undoTimer.current);
      setUndoItem(removed);
      undoTimer.current = window.setTimeout(() => setUndoItem(null), UNDO_MS);
      refresh();
    } catch (e) {
      toast(`删除失败: ${e}`);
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
      toast(`已恢复「${undoItem.name}」`);
    } catch (e) {
      toast(`撤销失败: ${e}`);
    } finally {
      setUndoItem(null);
      setRestoring(false);
      refresh();
    }
  };

  const running = statuses.filter((s) => s.state === "running").length;

  return (
    <div className="page">
      <PageHeader
        title="常驻服务"
        sub={`${running} / ${statuses.length} 运行中`}
        actions={
          <button className="btn ghost" onClick={refresh} data-tip="刷新">
            <RefreshCw size={14} />
          </button>
        }
      />
      <div className="page-body">
        {statuses.length === 0 && <Empty>没有配置服务,可在「设置」里编辑 services.json</Empty>}
        <div className="svc-grid">
          {statuses.map((s) => {
            const trans = isTransition(s);
            const locked = trans || busy[s.id];
            return (
              <div className="svc-card" key={s.id}>
                <div className="svc-top">
                  <span className={`dot dot-${stateTone(s)}${trans ? " dot-pulse" : ""}`} />
                  <div className="svc-text">
                    <div className="svc-name">
                      {s.name}
                      {s.autostart && <Tag tone="info">自启</Tag>}
                    </div>
                    <div className="svc-sub">
                      {stateLabel(s)}
                      {s.port ? ` · :${s.port}` : ""} · {s.kind}
                    </div>
                  </div>
                </div>
                {s.description && <div className="svc-desc" data-tip={s.description}>{s.description}</div>}
                <div className="svc-actions">
                  {trans ? (
                    <button className="btn" disabled>
                      <Spin /> {stateLabel(s)}
                    </button>
                  ) : s.state === "running" ? (
                    <button className="btn danger-soft" disabled={locked} onClick={() => act(s.id, "stop")}>
                      <Square size={12} /> 停止
                    </button>
                  ) : (
                    <button className="btn primary" disabled={locked} onClick={() => act(s.id, "start")}>
                      <Play size={12} /> 启动
                    </button>
                  )}
                  <button className="btn" disabled={locked} onClick={() => act(s.id, "restart")} data-tip="重启">
                    <RotateCw size={12} />
                  </button>
                  <button className="btn" onClick={() => openLogs(s)} data-tip="日志">
                    <ScrollText size={12} /> 日志
                  </button>
                  <span className="grow" />
                  <button
                    className="btn ghost btn-del"
                    disabled={locked}
                    onClick={() => {
                      setCleanup(true);
                      setConfirmTarget(s);
                    }}
                    data-tip="删除"
                  >
                    <Trash size={13} />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {logOf && (
        <div className="drawer">
          <div className="drawer-head">
            <b>{logOf.name}</b>
            <span className="muted">最近 200 行</span>
            <span className="grow" />
            <button className="btn ghost" onClick={() => openLogs(logOf)} data-tip="刷新">
              <RefreshCw size={13} />
            </button>
            <button className="btn ghost" onClick={() => setLogOf(null)} data-tip="关闭">
              <X size={14} />
            </button>
          </div>
          <pre className="codebox">{logText}</pre>
        </div>
      )}

      {confirmTarget && (
        <Confirm
          title={`删除「${confirmTarget.name}」?`}
          body="将从 services.json 移除,原配置备份为 services.json.bak。"
          confirmText="删除"
          danger
          busy={removing}
          onCancel={() => setConfirmTarget(null)}
          onConfirm={doRemove}
        >
          <label className="check">
            <input type="checkbox" checked={cleanup} disabled={removing} onChange={(e) => setCleanup(e.target.checked)} />
            同时停止服务{confirmTarget.kind === "launchd" ? "并删除 launchd 配置(plist)" : ""}
          </label>
          {!cleanup && <div className="warn-text">不清理的话进程会继续运行,星一枢里将看不到它。</div>}
        </Confirm>
      )}

      {undoItem && (
        <div className="toast toast-undo" key={undoItem.id}>
          <span>已删除「{undoItem.name}」</span>
          <button className="link-btn" disabled={restoring} onClick={doUndo}>
            {restoring ? <Spin /> : <Undo2 size={12} />} {restoring ? "恢复中…" : "撤销"}
          </button>
          <span className="undo-bar" style={{ animationDuration: `${UNDO_MS}ms` }} />
        </div>
      )}
    </div>
  );
}
