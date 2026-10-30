# 星一枢 · StarOne Hub

macOS 菜单栏应用,统一管理本地常驻服务(本地代理、后台守护进程等)。用来解决「AI 工具经常创建各种常驻进程、每次重启都要手动拉起、时间一长就忘了它们在不在跑」的问题。

## 功能

- **菜单栏常驻**:托盘图标用颜色汇总所有服务的整体健康度
  - 绿:该常驻的都在跑
  - 黄:有停着的(但不是自启项)
  - 红:设为自启的服务挂了
  - 蓝:有服务正在启动/停止中
- **一处管理多个服务**:启动 / 停止 / 重启 / 看日志
- **过渡态可见**:启停过程中圆点脉冲、按钮转圈并禁用,防止重复操作
- **两种服务类型**
  - `launchd`:交给 macOS launchd 托管,支持开机自启、崩溃自动重启
  - `script`:直接执行启动/停止脚本,配合自定义探活命令
- **探活方式**:TCP 端口连通性、`launchctl list` 是否加载、自定义命令输出匹配
- **删除与撤销**:界面上删除服务时可同时停止并清理 launchd plist,8 秒内可撤销,删除前配置备份为 `services.json.bak`
- **配置即文件**:所有服务定义在 `~/.localhub/services.json`,应用内可直接编辑

## 技术栈

- [Tauri 2](https://tauri.app/)(Rust 后端 + WebView 前端)
- React + TypeScript + Vite
- 图标使用 [Lucide](https://lucide.dev/)(`lucide-react`)
- 后端阻塞 IO 走 `spawn_blocking`,不阻塞 UI 主线程

## 配置

服务定义放在 `~/.localhub/services.json`,日志写到 `~/.localhub/logs/`。示例:

```json
{
  "services": [
    {
      "id": "my-proxy",
      "name": "本地代理",
      "type": "launchd",
      "port": 8788,
      "autostart": true,
      "launchd": {
        "label": "com.example.my-proxy",
        "program": "/usr/bin/python3",
        "args": ["/path/to/proxy.py"],
        "env": { "PROXY_PORT": "8788" },
        "keepAlive": true,
        "runAtLoad": true
      }
    },
    {
      "id": "my-daemon",
      "name": "后台守护",
      "type": "script",
      "port": 3000,
      "autostart": false,
      "start": "~/scripts/start.command",
      "stop": "~/scripts/stop.command",
      "healthCheck": "cmd",
      "statusCmd": "some-cli status",
      "statusOkPattern": "running"
    }
  ]
}
```

## 开发

```bash
pnpm install
pnpm tauri dev      # 开发调试
pnpm tauri build    # 打包生成 .app / .dmg
```

产物在 `src-tauri/target/release/bundle/`。

## 环境要求

- macOS(arm64 / Apple Silicon 已验证)
- Node.js + pnpm
- Rust 工具链
- Xcode Command Line Tools
