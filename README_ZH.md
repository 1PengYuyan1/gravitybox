<div align="center">
  <a href="https://github.com/Enzoo404/gravitybox">
    <img src="assets/master-1024.png" alt="GravityBox Logo" width="80" height="80" />
  </a>

  <h1>GravityBox</h1>

  <p>
    <strong>面向 Google Antigravity 的跨平台伴侣工具箱（macOS 原生主线 · Windows x64 Preview）</strong><br />
    零改包双语热适配 · 对话状态栏 HUD · 双周期配额与成本分析 · 多账号安全切换 · 可撤回缓存清理
  </p>

  <p>
    <a href="https://github.com/Enzoo404/gravitybox/releases/latest"><img src="https://img.shields.io/github/v/release/Enzoo404/gravitybox?style=flat-square&color=2563EB" alt="Latest Release"></a>
    <a href="https://github.com/Enzoo404/gravitybox/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/Enzoo404/gravitybox/ci.yml?branch=main&style=flat-square&logo=github&label=macOS%20CI" alt="macOS CI Status"></a>
    <a href="https://github.com/Enzoo404/gravitybox/actions/workflows/ci-windows.yml"><img src="https://img.shields.io/github/actions/workflow/status/Enzoo404/gravitybox/ci-windows.yml?branch=main&style=flat-square&logo=github&label=Windows%20CI" alt="Windows CI Status"></a>
    <img src="https://img.shields.io/badge/macOS-14%2B%20%C2%B7%20Apple%20Silicon-111827?style=flat-square&logo=apple&logoColor=white" alt="macOS 14+ Apple Silicon">
    <img src="https://img.shields.io/badge/Windows-10%2F11%20%C2%B7%20x64%20Preview-0078D4?style=flat-square&logo=windows&logoColor=white" alt="Windows 10/11 x64 Preview">
    <a href="./LICENSE"><img src="https://img.shields.io/badge/license-MIT-10B981?style=flat-square" alt="MIT License"></a>
  </p>

  <p>
    <a href="./README.md">English</a> · <b>简体中文</b>
  </p>

  <p>
    <a href="#核心功能">核心功能</a> ·
    <a href="#对话状态栏-hud">对话状态栏 HUD</a> ·
    <a href="#界面预览">界面预览</a> ·
    <a href="#平台与安装">平台与安装</a> ·
    <a href="#安全与隐私">安全与隐私</a> ·
    <a href="#架构与源码构建">源码构建</a>
  </p>
</div>

<br />

<div align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/screenshots/hero-dark.png" />
    <img src="assets/screenshots/hero.png" alt="GravityBox 主控制台与常驻菜单栏浮窗" width="100%" />
  </picture>
  <sub><em>macOS 原生主控制台与菜单栏浮窗（Swift 6 / AppKit，跟随深浅色模式）— Windows x64 端提供功能对等的 Tauri 2 / React 控制台与系统托盘浮窗</em></sub>
</div>

---

## 核心功能

> **100% 本地运行 · 不做 API 反代 · 不篡改 `app.asar` · 不劫持 OAuth · 零遥测**

**GravityBox**（`GravityBox v1.3.0`）是一款专为 **Google Antigravity** 官方正式版打造的轻量级、零侵入伴侣工具箱。通过 **对话框 HUD**、**菜单栏 / 系统托盘浮窗**（`⌘1/2/3`）与 **五页桌面主控制台** 三端协同，在不修改官方应用包的前提下，为你提供实时遥测、配额监控、等效费用核算、安全切号与双语热适配。

| 核心功能 | 能为你解决什么 |
| :--- | :--- |
| **对话状态栏 (HUD)** | 在每个聊天输入框下方嵌入随浅/深色主题自适应的三联遥测条（兼容 BTW 侧边提问分栏），实时展示轮次耗时、吐字速率（`tok/s`）、Token 总量、KV 缓存命中率、自动压缩次数与上下文水位。 |
| **零改包双语适配** | 运行时零重启切换简体中文与英文界面（内置 `2.23.0`–`2.36.0` 已验证词典，可选纯数据词典热同步），不改写 `app.asar`；对话正文、提示词、代码块、Diff 与终端均受保护，也可保持英文界面仅开启英文 HUD。 |
| **双周期与多池配额** | 仅从运行中的本机或 SSH 官方 `language_server` 读取配额（无云端轮询），将 **5 小时** 滚动限额、**每周** 限额与独立高阶池拆分展示，支持 **「仅手动」零后台刷新** 与低配额智能推荐。 |
| **成本、速率与思考档分析** | 只读 SQLite 账本核算等效 API 费用（可选同步公开定价表），支持区间加权输出速率（`tok/s`）、**「按模型｜按思考档」** 切换联动环图、双端日历自定义区间与请求明细导出（`#35`）。 |
| **安全切号与隐私遮挡** | 支持一键保存当前会话、JSON 批量导入导出、同源 `agy` CLI 凭据同步、`⇧⌘M` / `Ctrl+Shift+M` 一键界面脱敏（覆盖卡片/弹窗/报错/Toast），以及四阶段原子切号、删号快照清理与无强杀安全重启。 |
| **SSH 远程与统一账本** | 经本机 CDP 直接适配 Antigravity `2.33.0+` SSH 远程窗口（不调用外部 `ssh`），提供双语界面、实时 HUD、`本机 / SSH: <host>` 隔离配额及增量合账分析。 |
| **免 TUN 代理与安全清理** | 支持关闭、跟随系统或手动配置 `http(s)://` 代理（含 Shell 覆盖冲突检测）；按白名单清理无状态缓存至 macOS 废纸篓或 Windows 回收站并支持一键还原。 |

---

## 对话状态栏 (HUD)

<div align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/screenshots/hud-dark.png" />
    <img src="assets/screenshots/hud.png" alt="IDE 对话状态栏与向上展开卡片" width="94%" />
  </picture>
</div>

<br />

<div align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/screenshots/hud-capsules-dark.png" />
    <img src="assets/screenshots/hud-capsules.png" alt="IDE 输入框下方三枚常驻 HUD 胶囊特写" width="82%" />
  </picture>
</div>

| 位置 | 示例读数 | 说明 |
| :--- | :--- | :--- |
| **1. 对话与速度** | 灰 / 实心蓝 / 呼吸蓝圆点 + `3 轮 · 本轮 18s · 90 tok/s · 2` | 状态灯指示当前前台活动（**灰** 空闲/仅后台运行，**实心蓝** 思考/输出，**呼吸蓝** 工具调用），右侧展示轮次、当前轮耗时、吐字速度及并行子智能体数。 |
| **2. Token 与缓存** | `58.6M tok · 缓存命中 97%` | 当前会话（含关联子智能体）累计 Token 消耗与输入缓存复用比例。 |
| **3. 上下文水位** | 压缩徽章 (`1` / `2` / `3+`) + `Hydrogen` + 进度条 (`66%`) | 发生自动压缩后显现徽章；右侧显示当前模型简称与上下文水位（未返回精确容量时带 `~` 按参考上限估算）。 |

悬停或点击任意胶囊可向上展开明细卡片（`Esc` 或点击空白处收起）：

<table>
  <tr>
    <td width="33.3%" align="center">
      <b>对话统计</b><br /><br />
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="assets/screenshots/hud-card-session-dark.png" />
        <img src="assets/screenshots/hud-card-session.png" alt="对话统计明细卡片" width="100%" />
      </picture>
    </td>
    <td width="33.3%" align="center">
      <b>Token 用量</b><br /><br />
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="assets/screenshots/hud-card-tokens-dark.png" />
        <img src="assets/screenshots/hud-card-tokens.png" alt="Token 用量明细卡片" width="100%" />
      </picture>
    </td>
    <td width="33.3%" align="center">
      <b>当前上下文</b><br /><br />
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="assets/screenshots/hud-card-context-dark.png" />
        <img src="assets/screenshots/hud-card-context.png" alt="当前上下文与曾用模型上下文卡片" width="100%" />
      </picture>
    </td>
  </tr>
</table>

<details>
<summary>卡片指标补充与编排器上下文追踪</summary>

- **对话统计**：拆分模型与工具累计耗时（合并并行工具重叠时间），展示全局平均与最近一步 TTFT / TPS 及子智能体运行步数。
- **Token 用量**：细分为未缓存输入、缓存读取、缓存写入与输出（支持时拆分 `思维链 / 回复`），按当时费率折算等效 API 费用（含未定价模型显示 `≥ $X`）与缓存节省。
- **当前上下文**：单行标题融合当前模型名与角色徽章（`规划` / `执行`），展示双色进度条（缓存复用 vs. 新增输入）、本步输出、模型历史峰值及统一 **曾用模型上下文** 列表（在截断/回退场景下保留历史编排器角色）。

</details>

---

## 界面预览

> *以下截图摄于已实机验收的 macOS 原生端（Swift 6 / AppKit）。Windows x64 (Preview) 已实现功能对等的五页控制台（总览 · 账号 · 用量 · 设置 · 关于）与系统托盘面板（各版本验收状态见 [`CHANGELOG.md`](./CHANGELOG.md)）。*

<table>
  <tr>
    <td width="50%" align="center">
      <b>总览</b><br /><br />
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="assets/screenshots/dark-overview.png" />
        <img src="assets/screenshots/overview.png" alt="GravityBox 总览看板" width="100%" />
      </picture>
    </td>
    <td width="50%" align="center">
      <b>账号</b><br /><br />
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="assets/screenshots/dark-accounts.png" />
        <img src="assets/screenshots/accounts.png" alt="GravityBox 账号管理" width="100%" />
      </picture>
    </td>
  </tr>
  <tr>
    <td width="50%" align="center">
      <b>用量与费用</b><br /><br />
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="assets/screenshots/dark-usage.png" />
        <img src="assets/screenshots/usage.png" alt="GravityBox 用量明细" width="100%" />
      </picture>
    </td>
    <td width="50%" align="center">
      <b>设置</b><br /><br />
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="assets/screenshots/dark-settings.png" />
        <img src="assets/screenshots/settings.png" alt="GravityBox 偏好设置" width="100%" />
      </picture>
    </td>
  </tr>
</table>

<details>
<summary>展开更多截图：常驻菜单栏浮窗、存储与维护、关于页面</summary>
<br />
<table>
  <tr>
    <td width="33.3%" align="center">
      <b>菜单栏 · 用量</b><br /><br />
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="assets/screenshots/dark-menubar.png" />
        <img src="assets/screenshots/menubar.png" alt="菜单栏用量浮窗" width="100%" />
      </picture>
    </td>
    <td width="33.3%" align="center">
      <b>菜单栏 · 配额</b><br /><br />
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="assets/screenshots/dark-menubar-quota.png" />
        <img src="assets/screenshots/menubar-quota.png" alt="菜单栏配额浮窗" width="100%" />
      </picture>
    </td>
    <td width="33.3%" align="center">
      <b>菜单栏 · 账号</b><br /><br />
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="assets/screenshots/dark-menubar-accounts.png" />
        <img src="assets/screenshots/menubar-accounts.png" alt="菜单栏账号浮窗" width="100%" />
      </picture>
    </td>
  </tr>
  <tr>
    <td colspan="2" align="center">
      <b>存储与维护（废纸篓清理与原位还原）</b><br /><br />
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="assets/screenshots/dark-maintenance.png" />
        <img src="assets/screenshots/maintenance.png" alt="存储与维护弹窗" width="90%" />
      </picture>
    </td>
    <td align="center">
      <b>关于与更新</b><br /><br />
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="assets/screenshots/dark-about.png" />
        <img src="assets/screenshots/about.png" alt="关于与更新" width="100%" />
      </picture>
    </td>
  </tr>
</table>
</details>

---

## 平台与安装

| 目标平台 | 前端与隔离机制 | 获取与验收状态 |
| :--- | :--- | :--- |
| **macOS 14+ (Apple Silicon)** | Swift 6 / AppKit · UDS IPC · 钥匙串与 `0600` 文件 | **原生主线**：[GitHub Releases](https://github.com/Enzoo404/gravitybox/releases/latest) 提供预构建 `GravityBox-<version>-arm64.dmg` |
| **macOS 14+ (Intel `x86_64`)** | 同源原生 Swift 6 / AppKit 技术栈 | **本机源码构建**：在源码目录运行 `npm ci && npm run package:mac` |
| **Windows 10/11 (x64 · Preview)** | Tauri 2 / React 19 + Rust Win32 助手 · SID 鉴权 Named Pipe · 凭据管理器 | **社区预览版**：随社区验收附挂 `-setup.exe` 与便携 `.zip` 至 [Releases](https://github.com/Enzoo404/gravitybox/releases/latest)（免编译使用，各版状态见 [`CHANGELOG.md`](./CHANGELOG.md)） |

- **安装获取**：需配合官方正式版 **Antigravity** 使用。
  - **macOS (Apple Silicon)**：通过 Homebrew Cask 一键安装（或从 [Releases](https://github.com/Enzoo404/gravitybox/releases/latest) 下载 `arm64.dmg` 拖入 **Applications**），首次打开若被 Gatekeeper 拦截，执行一次放行命令即可（开源版采用本地签名）：
    ```bash
    brew install --cask enzoo404/tap/gravitybox
    xattr -cr /Applications/GravityBox.app
    ```
  - **Windows x64 (Preview)**：在 PowerShell 运行带 `.sha256` 校验的一键安装命令（或从 [Releases](https://github.com/Enzoo404/gravitybox/releases/latest) 下载 `-setup.exe` / 便携包 `.zip`；需系统 WebView2 运行时）：
    ```powershell
    irm https://raw.githubusercontent.com/Enzoo404/gravitybox/main/tools/install-win.ps1 | iex
    ```
- **启动连接**：打开 **GravityBox** 后点击 **「打开 Antigravity」**（或开启 **设置 → 启动时自动打开 Antigravity**）；若 `2.33.0+` 从外部直接启动且未开调试端口，点击横幅 **「安全重启以连接」** 即可优雅重连。
- **升级与卸载**：升级自动保留本地数据（macOS 位于 `~/Library/Application Support/GravityBox`，Windows 位于 `%APPDATA%\GravityBox`）；卸载直接退出并移除应用即可（官方 Antigravity 从未被修改）。

---

## 安全与隐私

| 安全原则 | 工程实现 |
| :--- | :--- |
| **零遥测与默认关闭外联** | 无第三方统计、云端配额直连或协议桥接；**更新检查**、**模型定价同步**与**纯数据词典热同步**均默认关闭且严禁下发可执行代码；配额设为「仅手动」时零后台轮询。 |
| **零修改官方包** | 仅通过本机回环（`127.0.0.1`）CDP 隔离世界与只读 SQLite 运行，绝不解包、篡改或重签名 Antigravity。 |
| **内容保护与本机隔离** | 输入框、对话正文、代码块、Diff、CSV 视口、LSP 引用、Notebook 与终端输出受保护；凭据与状态严格隔离于本机（macOS `0600`/钥匙串；Windows 凭据管理器 2560B 守卫与清零、256-bit Token + SID 鉴权 Named Pipe 及严格 CSP）。 |
| **隐私遮挡与非破坏性清理** | 一键脱敏界面昵称、邮箱与弹窗提示（`⇧⌘M` / `Ctrl+Shift+M`），删号同步清理关联恢复快照；缓存清理仅移入系统废纸篓 / 回收站（`IFileOperation`）并支持还原。详见 [`SECURITY.md`](./SECURITY.md)。 |

---

## 架构与源码构建

```mermaid
flowchart LR
  UI["桌面前端<br/>macOS: Swift 6 / AppKit · Win: Tauri 2 / React"] <-->|"macOS: UDS · Win: SID 鉴权 Named Pipe"| Core["核心引擎 (Node 22 / TypeScript)<br/>四阶段切号 · 只读 SQLite 账本 · 配额融合"]
  Core -->|"本机回环 CDP (零改包)"| IDE["官方正式版 Antigravity<br/>界面热汉化 · 对话状态栏 HUD"]
  Core -->|"只读快照 + 废纸篓 / 回收站还原"| Local["本机数据与凭据<br/>macOS App Support / Keychain · Win %APPDATA% / 凭据管理器"]
```

<details>
<summary>从源码构建与仓库目录结构（macOS / Windows）</summary>

依赖 **Node.js `>=22.15.0 <23`**，macOS 需 **Xcode Command Line Tools**，Windows 需 **Rust + MSVC + WebView2**（构建 `.exe` 安装包另需 NSIS）。完整研发与发布规范见 [`CONTRIBUTING.md`](./CONTRIBUTING.md) 与 [`PROJECT.md`](./PROJECT.md)。

```bash
git clone https://github.com/Enzoo404/gravitybox.git && cd gravitybox && npm ci
npm test                # 编译 TS、校验价格资产并运行单元/集成测试
npm run verify          # 全量发布门禁（TS + 单测 + 无头浏览器 E2E + Swift -O + 词典门禁）
npm run package:mac     # 按本机 macOS 架构（arm64 / x86_64）构建 .app 与 .dmg
npm run test:win        # 运行后端快测 + Win32 助手与 Tauri Rust 测试（Windows）
npm run package:win     # 构建 Windows 自包含 .zip（附加 --installer 生成 NSIS .exe）
```

```text
gravitybox/
├── native/       # Swift 6 / AppKit 主控制台、MenuFloatingPanel、双语运行时与更新器（macOS）
├── src/          # Node 22 / TypeScript 核心引擎（IPC、双语、四阶段切号、配额、SQLite 账本、HUD、platform/）
├── windows/      # 同仓隔离的 Windows x64 客户端（win-helper Rust Win32 助手 + Tauri 2 / React 桌面端）
├── runtime/      # CDP 注入脚本（DOM 增量翻译、保护守卫与双语 Telemetry HUD）
├── dict/         # 分层词典与本地覆盖配置
├── ui-strings/   # 各受支持正式版官方界面文案快照（2.23.0 – 2.36.0）
├── assets/       # 图标、i18n 语言包、模型目录、时序价格表与 Retina 实机截图
├── test/         # 单元/集成、无头 Chromium 回归、跨平台隔离及原生 Swift UI 测试套件
└── tools/        # 发布完整性校验、隐私/文档检查、打包脚本、冒烟测试与安装器脚本
```

</details>

---

## 常见问题

<details>
<summary><b>为什么切号前需要先退出 Antigravity？</b></summary>

Antigravity 运行时会持续持有 `state.vscdb` 与认证文件锁。GravityBox 会先确认优雅退出（绝不在后台强杀），再通过四阶段快照事务执行切换并在异常时原位回滚。

</details>

<details>
<summary><b>只想开启输入框 HUD，不汉化 Antigravity 可以吗？</b></summary>

可以。在 **设置 → 显示语言** 中选择 **English** 并保持 **对话状态栏** 开启，Antigravity 将保留原生英文界面并在输入框下方展示英文 HUD。

</details>

---

## 参与贡献、致谢与开源协议

请阅读 [`CONTRIBUTING.md`](./CONTRIBUTING.md)、[`CODE_OF_CONDUCT.md`](./CODE_OF_CONDUCT.md)、[`SECURITY.md`](./SECURITY.md) 与 [`CHANGELOG.md`](./CHANGELOG.md)，欢迎在 [GitHub Issues](https://github.com/Enzoo404/gravitybox/issues) 提交讨论。

**致谢**：贡献者 `@Agonie0v0`、`@lvyandev` 及 [`CHANGELOG.md`](./CHANGELOG.md) 中所有参与共建的开发者 · 感谢 [LINUX DO](https://linux.do/) 社区提供技术交流与开源分享平台。

<div align="center">
  <a href="https://star-history.com/#Enzoo404/gravitybox&Date">
    <img src="https://api.star-history.com/svg?repos=Enzoo404/gravitybox&type=Date" alt="Star History Chart" width="680" />
  </a>
</div>

<p align="center">
  <sub>基于 <a href="./LICENSE">MIT License</a> 开源 · 第三方许可见 <a href="./THIRD_PARTY_NOTICES.md">THIRD_PARTY_NOTICES.md</a> · 与 Google、Apple 或 Microsoft 官方无从属或背书关系。</sub>
</p>
