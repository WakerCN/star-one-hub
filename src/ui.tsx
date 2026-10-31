import { ReactNode, useEffect, useRef, useState } from "react";
import { Check, ChevronDown, LoaderCircle } from "lucide-react";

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

export type SelectOption = { value: string; label: string; hint?: string };

/** 自绘下拉框:替代原生 select,样式与应用一致,选项可带一行说明 */
export function Select(props: {
  value: string;
  options: SelectOption[];
  onChange: (v: string) => void;
  width?: number | string;
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const cur = props.options.find((o) => o.value === props.value);

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", esc);
    };
  }, [open]);

  return (
    <div className="select" ref={ref} style={{ width: props.width }}>
      <button type="button" className={`select-trigger ${open ? "open" : ""}`} disabled={props.disabled} onClick={() => setOpen((o) => !o)}>
        <span className="ellipsis">{cur?.label ?? "请选择"}</span>
        <ChevronDown size={14} />
      </button>
      {open && (
        <div className="select-menu">
          {props.options.map((o) => (
            <button
              type="button"
              key={o.value}
              className={`select-item ${o.value === props.value ? "active" : ""}`}
              onClick={() => {
                props.onChange(o.value);
                setOpen(false);
              }}
            >
              <span className="select-check">{o.value === props.value && <Check size={13} />}</span>
              <span className="select-text">
                <span>{o.label}</span>
                {o.hint && <span className="select-hint">{o.hint}</span>}
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
