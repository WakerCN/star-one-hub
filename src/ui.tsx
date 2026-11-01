import { CSSProperties, ReactNode, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Check, ChevronDown, FolderOpen, Info, LoaderCircle } from "lucide-react";
import { api } from "./api";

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
    <span className={`tag tag-${props.tone ?? "muted"}`} data-tip={props.title}>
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

// ---------- Tooltip ----------

/**
 * 全局 tooltip:任何元素加 data-tip="文字" 即可。
 * 用事件委托挂在 document 上,不用给每个元素包组件;替代原生 title(原生样式和应用不一致,且有延迟)。
 */
export function TooltipLayer() {
  const [tip, setTip] = useState<{ text: string; rect: DOMRect } | null>(null);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let current: HTMLElement | null = null;
    const over = (e: MouseEvent) => {
      const el = (e.target as HTMLElement).closest?.("[data-tip]") as HTMLElement | null;
      if (el === current) return;
      current = el;
      window.clearTimeout(timer.current);
      setTip(null);
      if (el?.dataset.tip) {
        timer.current = window.setTimeout(() => setTip({ text: el.dataset.tip!, rect: el.getBoundingClientRect() }), 280);
      }
    };
    const hide = () => {
      current = null;
      window.clearTimeout(timer.current);
      setTip(null);
    };
    document.addEventListener("mouseover", over);
    document.addEventListener("mousedown", hide);
    document.addEventListener("scroll", hide, true);
    window.addEventListener("blur", hide);
    return () => {
      document.removeEventListener("mouseover", over);
      document.removeEventListener("mousedown", hide);
      document.removeEventListener("scroll", hide, true);
      window.removeEventListener("blur", hide);
    };
  }, []);

  // 先按不可见状态渲染量出尺寸,再决定放上方还是下方,并夹在视口内
  useLayoutEffect(() => {
    if (!tip || !ref.current) return setPos(null);
    const { width, height } = ref.current.getBoundingClientRect();
    const pad = 8;
    const gap = 6;
    const r = tip.rect;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    let top = r.top - gap - height;
    if (top < pad) top = Math.min(r.bottom + gap, vh - pad - height);
    const left = Math.max(pad, Math.min(r.left + r.width / 2 - width / 2, vw - pad - width));
    setPos({ left, top: Math.max(pad, top) });
  }, [tip]);

  if (!tip) return null;
  return (
    <div
      ref={ref}
      className="tooltip"
      style={pos ? { left: pos.left, top: pos.top } : { left: 0, top: 0, visibility: "hidden" }}
    >
      {tip.text}
    </div>
  );
}

// ---------- 打开本地目录 ----------

async function reveal(path: string) {
  try {
    await api.openInFinder(path);
  } catch (e) {
    window.dispatchEvent(new CustomEvent("app-toast", { detail: `打开失败: ${e}` }));
  }
}

/**
 * skill 名:点击在 Finder 打开它的目录;右侧小按钮打开详情。
 * 悬停名称显示描述,右侧按钮主动打开完整详情。
 */
export function SkillName(props: { name: string; path?: string; desc?: string; onDetail?: () => void }) {
  return (
    <span className="skill-name">
      {props.path ? (
        <button
          className="link-btn name-btn"
          onClick={() => reveal(props.path!)}
          aria-label={`在 Finder 中打开 ${props.name}`}
          data-tip={props.desc || undefined}
        >
          {props.name}
        </button>
      ) : (
        <span data-tip={props.desc || undefined}>{props.name}</span>
      )}
      {props.onDetail && (
        <button className="btn ghost icon-xs" onClick={props.onDetail} aria-label={`${props.name} 详情`}>
          <Info size={12} />
        </button>
      )}
    </span>
  );
}

/** 可点击的路径:在 Finder 中打开 */
export function PathLink({ path }: { path: string }) {
  return (
    <button className="path-link mono" onClick={() => reveal(path)} data-tip="在 Finder 中打开">
      <FolderOpen size={11} />
      <span>{path}</span>
    </button>
  );
}

/** Skills 各视图共用的卡片,保留目录入口与显式操作。 */
export function SkillCard(props: {
  name: string;
  path?: string;
  description?: string;
  onDetail?: () => void;
  action?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <article className="skill-card">
      <div className="skill-card-head">
        <SkillName name={props.name} path={props.path} desc={props.description} onDetail={props.onDetail} />
        {props.action}
      </div>
      <p className="skill-card-desc">{props.description || "暂无描述"}</p>
      <div className="skill-card-meta">{props.children}</div>
    </article>
  );
}

// ---------- 滑动指示器 ----------

/**
 * 在容器里给当前选中项画一块会滑动的背景。
 * 容器需要 position: relative;选中项用 selector 找(如 ".active")。
 * 窗口缩放、内容变化时重新测量。
 */
export function useSlidingIndicator<T extends HTMLElement>(selector: string, deps: unknown[]) {
  const ref = useRef<T>(null);
  const [style, setStyle] = useState<{ left: number; top: number; width: number; height: number; duration: number } | null>(null);
  useLayoutEffect(() => {
    const box = ref.current;
    if (!box) return;
    const measure = () => {
      const el = box.querySelector(selector) as HTMLElement | null;
      if (!el) return setStyle(null);
      const next = { left: el.offsetLeft, top: el.offsetTop, width: el.offsetWidth, height: el.offsetHeight };
      setStyle((prev) => {
        if (prev && prev.left === next.left && prev.top === next.top && prev.width === next.width && prev.height === next.height) return prev;
        const distance = prev ? Math.hypot(next.left - prev.left, next.top - prev.top) : 0;
        return { ...next, duration: prev ? Math.min(320, Math.max(140, 120 + distance * 0.8)) : 0 };
      });
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(box);
    return () => ro.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  return {
    ref,
    indicator: style ? <span className="slide-indicator" style={{
      left: 0,
      top: 0,
      translate: `${style.left}px ${style.top}px`,
      width: style.width,
      height: style.height,
      "--slide-duration": `${style.duration}ms`,
    } as CSSProperties} /> : null,
  };
}
