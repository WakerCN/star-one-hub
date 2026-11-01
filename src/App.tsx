import { startTransition, useCallback, useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { Cpu, Grid3x3, LayoutDashboard, Library, Settings, ShieldCheck } from "lucide-react";
import { AuditResult, ServiceStatus, SkillsOverview, api, pendingCount } from "./api";
import ServicesPage from "./pages/Services";
import MatrixPage from "./pages/Matrix";
import SkillsPage from "./pages/Skills";
import AuditPage from "./pages/Audit";
import { OverviewPage, PageKey, SettingsPage } from "./pages/Misc";
import { TooltipLayer, useSlidingIndicator } from "./ui";
import "./App.css";

type NavItem = { key: PageKey; label: string; icon: typeof Cpu; badge?: number; tone?: "warn" };

export default function App() {
  // 侧边栏选中态立即更新(滑块马上开始动画),页面内容放进 transition 里渲染,
  // 避免切到 Skills 这类重页面时渲染卡住,导致按下回弹和滑块动画一卡一卡
  const [navPage, setNavPage] = useState<PageKey>("overview");
  const [page, setPageState] = useState<PageKey>("overview");
  const setPage = useCallback((p: PageKey) => {
    setNavPage(p);
    startTransition(() => setPageState(p));
  }, []);
  const [statuses, setStatuses] = useState<ServiceStatus[]>([]);
  const [ov, setOv] = useState<SkillsOverview | null>(null);
  const [audit, setAudit] = useState<AuditResult | null>(null);
  const [skillsLoading, setSkillsLoading] = useState(false);
  const [toastMsg, setToastMsg] = useState<string | null>(null);

  const toast = useCallback((msg: string) => {
    setToastMsg(msg);
    window.setTimeout(() => setToastMsg((m) => (m === msg ? null : m)), 3000);
  }, []);

  const refreshServices = useCallback(async () => {
    try {
      setStatuses(await invoke<ServiceStatus[]>("list_status"));
    } catch (e) {
      toast(String(e));
    }
  }, [toast]);

  const reloadSkills = useCallback(async () => {
    setSkillsLoading(true);
    try {
      const [o, a] = await Promise.all([api.skillsOverview(), api.skillsAudit()]);
      setOv(o);
      setAudit(a);
    } catch (e) {
      toast(`读取 skills 失败: ${e}`);
    } finally {
      setSkillsLoading(false);
    }
  }, [toast]);

  useEffect(() => {
    const onToast = (e: Event) => toast((e as CustomEvent<string>).detail);
    window.addEventListener("app-toast", onToast);
    return () => window.removeEventListener("app-toast", onToast);
  }, [toast]);

  useEffect(() => {
    refreshServices();
    reloadSkills();
    const un = listen<ServiceStatus[]>("status-updated", (e) => setStatuses(e.payload));
    return () => {
      un.then((f) => f());
    };
  }, [refreshServices, reloadSkills]);

  const blocking = pendingCount(audit);
  const { ref: navRef, indicator: navIndicator } = useSlidingIndicator<HTMLElement>(".nav-item.active", [navPage]);
  const running = statuses.filter((s) => s.state === "running").length;

  const groups: { title?: string; items: NavItem[] }[] = [
    { items: [{ key: "overview", label: "概览", icon: LayoutDashboard }] },
    { title: "进程", items: [{ key: "services", label: "常驻服务", icon: Cpu, badge: running }] },
    {
      title: "Skills",
      items: [
        { key: "matrix", label: "运行时矩阵", icon: Grid3x3 },
        { key: "skills", label: "全部 Skills", icon: Library },
        { key: "audit", label: "体检", icon: ShieldCheck, badge: blocking || undefined, tone: "warn" },
      ],
    },
  ];

  return (
    <div className="shell">
      <aside className="sidebar" data-tauri-drag-region="deep">
        <div className="sidebar-brand">
          <img src="/app-icon.svg" alt="" width={34} height={34} className="brand-icon" />
          星一枢
        </div>
        <nav className="nav" ref={navRef}>
          {navIndicator}
          {groups.map((g, i) => (
            <div className="nav-group" key={i}>
              {g.title && <div className="nav-title">{g.title}</div>}
              {g.items.map((it) => (
                <button key={it.key} className={`nav-item ${navPage === it.key ? "active" : ""}`} onClick={() => setPage(it.key)}>
                  <it.icon size={15} />
                  <span>{it.label}</span>
                  {it.badge !== undefined && <span className={`nav-badge ${it.tone ?? ""}`}>{it.badge}</span>}
                </button>
              ))}
            </div>
          ))}
        </nav>
        <button className={`nav-item ${navPage === "settings" ? "active" : ""}`} onClick={() => setPage("settings")}>
          <Settings size={15} />
          <span>设置</span>
        </button>
      </aside>

      <main className="content">
        {page === "overview" && <OverviewPage statuses={statuses} ov={ov} audit={audit} go={setPage} />}
        {page === "services" && <ServicesPage statuses={statuses} refresh={refreshServices} toast={toast} />}
        {page === "matrix" && (
          <MatrixPage ov={ov} loading={skillsLoading} reload={reloadSkills} toast={toast} openAudit={() => setPage("audit")} />
        )}
        {page === "skills" && <SkillsPage ov={ov} reload={reloadSkills} toast={toast} />}
        {page === "audit" && <AuditPage ov={ov} audit={audit} loading={skillsLoading} reload={reloadSkills} toast={toast} />}
        {page === "settings" && <SettingsPage toast={toast} refresh={refreshServices} />}
      </main>

      {toastMsg && <div className="toast">{toastMsg}</div>}
      <TooltipLayer />
    </div>
  );
}
