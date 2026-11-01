import { FolderTree } from "lucide-react";
import claude from "./assets/runtimes/claude.svg?raw";
import codex from "./assets/runtimes/codex.svg?raw";
import kiro from "./assets/runtimes/kiro.svg?raw";
import hermes from "./assets/runtimes/hermes.svg?raw";
import { Runtime } from "./api";

/** 运行时名 → 官方图标(本地打包的 SVG,可信内容) */
const ICONS: Record<string, string> = { claude, codex, kiro, hermes };

/** 共享 .agents 目录不属于某一个产品,用通用的目录树图标 */
export function RuntimeIcon(props: { rt: Pick<Runtime, "name" | "label" | "dir" | "shared">; size?: number; withName?: boolean }) {
  const { rt, size = 16 } = props;
  const svg = ICONS[rt.name];
  const tip = `${rt.label}${rt.shared ? "(共享目录,多个工具都读)" : ""}\n${rt.dir.replace(/^\/Users\/[^/]+/, "~")}`;
  return (
    <span className="rt-icon" data-tip={props.withName ? undefined : tip}>
      {svg ? (
        <span className="rt-svg" style={{ width: size, height: size }} dangerouslySetInnerHTML={{ __html: svg }} />
      ) : (
        <FolderTree size={size} className="rt-generic" />
      )}
      {props.withName && <span className="rt-label">{rt.label}</span>}
    </span>
  );
}
