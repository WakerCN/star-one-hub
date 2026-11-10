import { invoke } from "@tauri-apps/api/core";

// ---------- 常驻服务 ----------

export type ServiceStatus = {
  id: string;
  name: string;
  description: string;
  kind: string;
  port: number | null;
  state: "running" | "stopped" | "starting" | "stopping" | "unknown";
  autostart: boolean;
};

/** 后端 remove 返回的删除记录,撤销时原样传回 restore */
export type RemovedService = {
  id: string;
  name: string;
  index: number;
  raw: unknown;
  cleaned: boolean;
  restartOnRestore: boolean;
};

export function isTransition(s: ServiceStatus): boolean {
  return s.state === "starting" || s.state === "stopping";
}

export function stateLabel(s: ServiceStatus): string {
  if (s.state === "running") return "运行中";
  if (s.state === "starting") return "启动中…";
  if (s.state === "stopping") return "停止中…";
  if (s.state === "stopped") return "已停止";
  return "未知";
}

/** 状态圆点的语义色:自启服务挂了用红色,普通停止用灰色 */
export function stateTone(s: ServiceStatus): "ok" | "busy" | "bad" | "idle" {
  if (s.state === "running") return "ok";
  if (isTransition(s)) return "busy";
  if (s.state === "stopped" && s.autostart) return "bad";
  return "idle";
}

// ---------- Skills ----------

export type Runtime = {
  name: string;
  label: string;
  dir: string;
  profiles: string[];
  declaredScope: string | null;
  migrated: boolean;
  managedCount: number;
  shared: boolean;
};

export type Profile = {
  name: string;
  skills: string[];
  external: Record<string, string>;
};

export type SkillInfo = {
  name: string;
  description: string;
  source: "canon" | "external" | "local";
  /** 被 unmanaged.list 中某条规则命中。与 source 正交:hbcli-* 既是 external 也豁免 */
  unmanaged: boolean;
  path: string;
  profiles: string[];
};

export type UnmanagedRule = {
  /** 规则原文,末尾 * 表示前缀匹配 */
  pattern: string;
  /** 第二列:软链目标必须包含的片段 */
  fragment: string | null;
  hits: number;
  skills: string[];
  runtimes: string[];
};

export type UnmanagedHit = {
  skill: string;
  runtime: string;
  pattern: string;
  kind: "link" | "entity";
  target: string | null;
  /** 软链目标与规则第二列不符 */
  wrongTarget: boolean;
};

export type CellState = "managed" | "dead" | "missing" | "manual" | "rogue" | "unmanaged";

export type Cell = { state: CellState; target: string | null };

export type SkillsOverview = {
  runtimes: Runtime[];
  profiles: Profile[];
  skills: SkillInfo[];
  cells: Record<string, Record<string, Cell>>;
  /** unmanaged.list 的规则及命中统计 */
  unmanagedRules: UnmanagedRule[];
  unmanagedHits: UnmanagedHit[];
  /** 规则文件里的有效行数,用来区分「文件不存在」和「文件为空」 */
  unmanagedRuleCount: number;
};

export type Finding = {
  kind: string;
  skill: string;
  platform: string;
  detail: string;
  fix: string | null;
};

export type AuditResult = {
  ok: boolean;
  scope: string;
  canon_count: number;
  blocking_count: number;
  targets: Record<string, number>;
  findings: Finding[];
};

export type FixRequest = {
  action: "resync" | "unlink" | "adopt" | "exempt";
  skill: string;
  runtime?: string;
  profile?: string;
};

/** 与 audit.py 的 SEVERITY 表一致 */
export const SEVERITY: Record<string, "高" | "中" | "低"> = {
  MISSING_LINK: "高",
  DEAD_LINK: "高",
  MISSING_ENTITY: "高",
  PROFILE_DRIFT: "中",
  ROGUE_ENTITY: "中",
  UNMANAGED_ENTRY: "中",
  WRONG_TARGET: "中",
  BAD_SKILL_MD: "中",
  ORPHAN_LINK: "低",
  UNPROFILED_ENTITY: "低",
  NAME_MISMATCH: "低",
  NO_MARKER: "低",
};

export const KIND_LABEL: Record<string, string> = {
  MISSING_LINK: "缺链接",
  DEAD_LINK: "链接悬空",
  MISSING_ENTITY: "实体缺失",
  PROFILE_DRIFT: "未同步",
  ROGUE_ENTITY: "散落实体",
  UNMANAGED_ENTRY: "手工链接",
  WRONG_TARGET: "目标不符",
  BAD_SKILL_MD: "SKILL.md 不合规",
  ORPHAN_LINK: "残留链接",
  UNPROFILED_ENTITY: "未进 profile",
  NAME_MISMATCH: "名称不一致",
  NO_MARKER: "未纳管",
};

export const CELL_LABEL: Record<CellState, string> = {
  managed: "已启用",
  dead: "链接悬空",
  missing: "缺链接",
  manual: "手工链接",
  rogue: "散落实体",
  unmanaged: "豁免",
};

export const api = {
  skillsOverview: () => invoke<SkillsOverview>("skills_overview"),
  skillsAudit: () => invoke<AuditResult>("skills_audit"),
  applyRuntimes: (changes: { name: string; profiles: string[] }[]) =>
    invoke<string>("skills_apply_runtimes", { changes }),
  setMember: (profile: string, skill: string, enabled: boolean) =>
    invoke<string>("skills_set_member", { profile, skill, enabled }),
  fix: (req: FixRequest) => invoke<string>("skills_fix", { req }),
  openInFinder: (path: string) => invoke<void>("open_in_finder", { path }),
};

/** 体检待处理数:同一个 skill 的同类问题合并后计数,和体检页表格行数一致 */
export function pendingCount(a: AuditResult | null): number {
  if (!a) return 0;
  return new Set(a.findings.filter((f) => SEVERITY[f.kind] !== "低").map((f) => `${f.kind}|${f.skill}`)).size;
}
