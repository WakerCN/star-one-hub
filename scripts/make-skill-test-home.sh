#!/bin/sh
# 构建隔离的 skill 测试 HOME：复制 ~/.cc-switch 与五端目录（链接改指向副本），并迁移到 runtime 作用域
set -eu
T=${1:-/private/tmp/rtscope2}
case "$T" in /private/tmp/*) ;; *) echo "只允许 /private/tmp 下" >&2; exit 1 ;; esac
rm -rf "$T"; mkdir -p "$T/.cc-switch"
cp -R "$HOME/.cc-switch/skills" "$HOME/.cc-switch/skill-profiles" "$T/.cc-switch/"
for d in agents claude kiro codex hermes; do
  src="$HOME/.$d/skills"; dst="$T/.$d/skills"; mkdir -p "$dst"
  sed "s#$HOME/.cc-switch#$T/.cc-switch#" "$src/.cc-switch-managed" > "$dst/.cc-switch-managed"
  for e in $(ls -A "$src"); do
    case "$e" in .cc-switch-managed) continue ;; esac
    if [ -L "$src/$e" ]; then ln -s "$(readlink "$src/$e" | sed "s#$HOME/.cc-switch#$T/.cc-switch#")" "$dst/$e"
    elif [ -d "$src/$e" ]; then mkdir "$dst/$e"; [ -f "$src/$e/SKILL.md" ] && cp "$src/$e/SKILL.md" "$dst/$e/"; fi
  done
done
HOME="$T" sh "$T/.cc-switch/skill-profiles/sync-profile.sh" runtime all >/dev/null
echo "$T"
