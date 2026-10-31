import { ReactNode } from "react";
import { LoaderCircle } from "lucide-react";

export function PageHeader(props: { title: string; sub?: ReactNode; actions?: ReactNode }) {
  return (
    <header className="page-head" data-tauri-drag-region="deep">
      <div>
        <h1>{props.title}</h1>
        {props.sub && <div className="page-sub">{props.sub}</div>}
      </div>
      {props.actions && <div className="page-actions">{props.actions}</div>}
    </header>
  );
}

export function Spin({ size = 12 }: { size?: number }) {
  return <LoaderCircle size={size} className="icon-spin" />;
}

export function Tag(props: { tone?: "ok" | "warn" | "bad" | "info" | "muted"; children: ReactNode; title?: string }) {
  return (
    <span className={`tag tag-${props.tone ?? "muted"}`} title={props.title}>
      {props.children}
    </span>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <div className="empty">{children}</div>;
}

/** 二次确认弹窗:展示即将执行的动作与命令,确认后才执行 */
export function Confirm(props: {
  title: string;
  body?: ReactNode;
  confirmText?: string;
  danger?: boolean;
  busy?: boolean;
  onCancel: () => void;
  onConfirm: () => void;
  children?: ReactNode;
}) {
  return (
    <div className="modal-mask" onClick={() => !props.busy && props.onCancel()}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <div className="modal-title">{props.title}</div>
        {props.body && <div className="modal-body">{props.body}</div>}
        {props.children}
        <div className="modal-actions">
          <button className="btn" disabled={props.busy} onClick={props.onCancel}>
            取消
          </button>
          <button
            className={`btn ${props.danger ? "danger" : "primary"}`}
            disabled={props.busy}
            onClick={props.onConfirm}
          >
            {props.busy ? (
              <>
                <Spin /> 执行中…
              </>
            ) : (
              props.confirmText ?? "确定"
            )}
          </button>
        </div>
      </div>
    </div>
  );
}
