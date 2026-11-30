<div align="center">
  <a href="https://github.com/Enzoo404/gravitybox">
    <img src="assets/master-1024.png" alt="GravityBox Logo" width="80" height="80" />
  </a>

  <h1>GravityBox</h1>

  <p>
    <strong>面向 Google Antigravity 的跨平台增强伴侣（macOS Apple Silicon 原生主线 · Windows x64 Preview）</strong><br />
    零改包双语适配 · 输入框 Telemetry HUD · 双周期配额账单 · 多账号安全切换 · 可撤回缓存瘦身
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
    <a href="#概览">概览</a> ·
    <a href="#平台支持与验收边界">平台支持</a> ·
    <a href="#快速上手">快速上手</a> ·
    <a href="#对话状态栏-hud">对话状态栏 HUD</a> ·
    <a href="#界面与核心机制">界面与机制</a> ·
    <a href="#安装与升级">安装与升级</a> ·
    <a href="#安全与隐私边界">安全边界</a> ·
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

## 概览

> **100% 本地运行 · 不做 API 反代 · 不篡改 `app.asar` · 不劫持 OAuth · 零遥测**

**GravityBox**（`GravityBox v1.3.0`）是一款专为 **Google Antigravity** 官方正式版打造的轻量级、零侵入、重隐私伴侣工具箱，覆盖 **macOS**（Apple Silicon 原生预构建主线，同时支持 Intel `x86_64` 本机源码构建）与 **Windows x64 (Preview)**（社区共建，提供功能对齐的桌面控制台、免编译安装与便携包）。各端共享同一套内置 Node 22 核心引擎，全程通过本机回环 CDP 与只读 SQLite 事务工作，绝不解包、篡改或重签名官方应用包。

| 核心能力 | 解决什么问题 |
| :--- | :--- |
| **零改包双语适配** | 运行时动态切换简体中文与英文界面（内置已验证词典覆盖 `2.23.0`–`2.36.0`，支持可选纯数据词典与指纹热同步，更高版本自动自适应兼容），同时严格保护对话内容、代码块、Diff、CSV 视口、LSP 引用与 Notebook 代码/输出区不被改动。 |
| **对话状态栏 (HUD)** | 在每个聊天输入框正下方嵌入三联遥测条，动态跟随 Antigravity 原生浅/深色主题色相，实时展示轮次用时、输出速度、Token 消耗、缓存命中率、压缩次数与上下文水位。 |
| **双周期与多池配额监控** | 仅从当前运行的本机或 SSH 官方 `language_server` 进程读取配额，将 **5 小时** 滚动限额、**每周** 限额与独立高阶池（如 `Gemini 4 Argon`）拆开展示，支持 **「仅手动」零后台刷新**。 |
| **多维度用量与输出速率** | 按时序官方单价核算等效 API 费用，支持双端日历自定义日期区间（24h / 按日 / ISO 周 / 按月自适应趋势）、区间加权输出速率（`tok/s`）及 **「按模型｜按思考档」** 吸顶切换与请求明细检索导出。 |
| **SSH 远程窗口与统一账本** | 无需调用外部 `ssh` 进程即可适配 Antigravity `2.33.0+` SSH 远程窗口（双语界面、实时 HUD、按主机只读配额），并将本机与 SSH 会话用量统一合账且支持「环境 × 账号」正交筛选。 |
| **免 TUN HTTP(S) 代理** | 支持 **关闭**、**自动跟随系统代理**（macOS / Windows 系统设置）或 **手动指定** `http://` / `https://` 代理地址，无需开启 TUN 模式即可为 Antigravity 注入代理环境变量、让 GravityBox 后台外联复用同一代理，并检测 Shell 覆盖冲突。 |
| **多账号、隐私遮挡与 CLI 同步** | 支持保存当前会话、JSON 批量导入与确认后备份导出（macOS 锁定 `0600`）、一键账号隐私遮挡（`⇧⌘M` / `Ctrl+Shift+M`）、删号静默清理切号恢复快照、低配额智能推荐、同源 `agy` CLI 凭据非侵入同步，以及四阶段原子安全切换与异常自动回滚。 |
| **可撤回缓存瘦身** | 仅清理无状态运行缓存与可选超期后台日志（清理前归档账单），统一移入 macOS 废纸篓或 Windows 回收站（`IFileOperation`）并支持一键原位还原，登录凭据与聊天正文受白名单隔离保护。 |

---

## 平台支持与验收边界

| 目标平台 | 前端与系统助手 | IPC 与凭据机制 | 分发产物与验收状态 |
| :--- | :--- | :--- | :--- |
| **macOS 14+ (Apple Silicon `arm64`)** | 原生 **Swift 6 / AppKit** 五页主控制台与 `MenuFloatingPanel`（`native/`） | Unix Domain Socket IPC · macOS 钥匙串与 `0600` 本地文件 | **原生主线（作者已实机验收）**：通过 [GitHub Releases](https://github.com/Enzoo404/gravitybox/releases/latest) 直接下载预构建 `GravityBox-<version>-arm64.dmg` |
| **macOS 14+ (Intel `x86_64`)** | 同源原生 **Swift 6 / AppKit** 五页主控制台与 `MenuFloatingPanel`（`native/`） | Unix Domain Socket IPC · macOS 钥匙串与 `0600` 本地文件 | **本机源码构建支持**：按宿主架构构建校验并提供防跨架构误装保护，源码目录运行 `npm ci && npm run package:mac` 即可生成本机 `.app` 与 `.dmg` |
| **Windows 10/11 (x64 · Preview)** | **Tauri 2 / React 19** 五页控制台与系统托盘面板（`windows/app/`）+ 静态链接 Rust Win32 助手（`windows/win-helper/`） | 每启动随机 Named Pipe（256-bit `authToken`、同用户 SID 与完整性校验）· Windows Credential Manager（2560 字节容量边界与内存清零） | **Preview（社区共建 · 跟进真机验收）**：功能对齐 macOS 五页控制台（总览 · 账号 · 用量 · 设置 · 关于）、托盘浮窗、HUD、SSH 合账、代理、切号与回收站清理；通过 [GitHub Releases](https://github.com/Enzoo404/gravitybox/releases/latest) 随社区验收附挂预构建自包含 `-setup.exe` 与便携 `.zip`（免编译开箱即用，各版本具体验收状态见 `CHANGELOG.md`） |

---

## 快速上手

> GitHub Releases 的 macOS 预构建包目前仅面向 Apple Silicon（`arm64`）。Intel（`x86_64`）用户可[从源码在本机验证并打包](#架构与源码构建)。

### macOS（原生主线 · Apple Silicon / Intel 源码构建）

1. **快捷安装（推荐 · Apple Silicon）**：通过 Homebrew Cask 一键安装（因开源版本未经过 Apple 付费公证，首次运行前执行一次放行命令即可，也可在「系统设置 → 隐私与安全性」点击仍要打开）：
   ```bash
   brew install --cask enzoo404/tap/gravitybox
   xattr -cr /Applications/GravityBox.app
   ```
   - **后续升级**：`brew upgrade --cask gravitybox`（保留本地账号与用量数据；卸载保留数据用 `brew uninstall --cask gravitybox`，彻底清理数据用 `brew uninstall --cask --zap gravitybox`）。
   - **备选：手动下载 DMG**：前往 [GitHub Releases](https://github.com/Enzoo404/gravitybox/releases/latest) 获取最新 `GravityBox-<version>-arm64.dmg`（Intel 用户见下方[源码构建](#架构与源码构建)），将 **GravityBox.app** 拖入 **Applications**，随后执行 `xattr -cr /Applications/GravityBox.app`。
2. **启动并连接**：打开 **GravityBox**，通过侧栏或菜单栏点击 **「打开 Antigravity」**，或在 **设置 → 启动时自动打开 Antigravity** 开启后，打开 GravityBox 自动驻留菜单栏并拉起带调试端口的 Antigravity。若 `2.33.0+` 客户端是从外部直接启动且未开启调试端口，面板会弹出「未开启调试端口」横幅，点击 **「安全重启以连接」** 即可直接优雅重启并挂载（不在后台强杀进程）。
3. **日常协作**：写代码时直接看输入框下方 **HUD**；查额度/快速切号直接唤起 **菜单栏浮窗**（支持 `⌘1/2/3` 快捷键与全屏跨空间展示）；深度分析与整理打开 **主控制台**（总览 · 账号 · 用量 · 设置 · 关于）。

### Windows x64 (Preview)

1. **快捷安全安装（推荐 · PowerShell 一键校验并安装）**：在 Windows PowerShell 中运行以下自包含命令，自动查询最新官方 Release、核验官方下载地址并**强制比对本地 SHA-256 校验文件**通过后启动用户级安装器（默认安装到 `%LOCALAPPDATA%\Programs\GravityBox`，无需管理员权限）：
   ```powershell
   & {
     $ErrorActionPreference = 'Stop'; $ProgressPreference = 'SilentlyContinue'
     if (-not [Environment]::Is64BitOperatingSystem) { throw 'GravityBox Windows 仅支持 64 位 (x64) 系统。' }
     [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
     $rel = Invoke-RestMethod 'https://api.github.com/repos/Enzoo404/gravitybox/releases/latest' -Headers @{ 'User-Agent' = 'GravityBox-Installer' }
     $exe = $rel.assets | Where-Object { $_.name -match '^GravityBox-\d+\.\d+\.\d+-win-x64-setup\.exe$' } | Select-Object -First 1
     if (-not $exe) { throw "最新正式版 $($rel.tag_name) 暂未附挂 Windows 安装包，请前往 GitHub Releases 查看或稍后再试。" }
     $sha = $rel.assets | Where-Object { $_.name -eq "$($exe.name).sha256" } | Select-Object -First 1
     if (-not $sha) { throw "缺少校验文件 $($exe.name).sha256，已中止安装。" }
     $prefix = 'https://github.com/Enzoo404/gravitybox/releases/download/'
     if (-not $exe.browser_download_url.StartsWith($prefix) -or -not $sha.browser_download_url.StartsWith($prefix)) { throw '检测到非官方下载地址，已中止安装。' }
     $dir = Join-Path $env:TEMP ('gravitybox-install-' + [guid]::NewGuid().ToString('N').Substring(0,8))
     New-Item -ItemType Directory -Path $dir -Force | Out-Null
     try {
       $exePath = Join-Path $dir $exe.name; $shaPath = Join-Path $dir $sha.name
       Write-Host "正在下载 $($exe.name)..."
       Invoke-WebRequest $exe.browser_download_url -OutFile $exePath -UseBasicParsing
       Invoke-WebRequest $sha.browser_download_url -OutFile $shaPath -UseBasicParsing
       $line = (Get-Content $shaPath -Raw).Trim()
       if ($line -notmatch '^([0-9a-fA-F]{64})\s+\*?(.+)$' -or $Matches[2].Trim() -ne $exe.name) { throw 'SHA-256 校验文件格式或文件名不匹配，已中止安装。' }
       $actual = (Get-FileHash $exePath -Algorithm SHA256).Hash.ToLowerInvariant()
       if ($actual -ne $Matches[1].ToLowerInvariant()) { Remove-Item $exePath -Force -ErrorAction SilentlyContinue; throw "SHA-256 校验失败（期望 $($Matches[1])，实际 $actual），已删除安装包。" }
       Write-Host "SHA-256 校验通过 ($($actual.Substring(0,12))...)，正在启动安装器..."
       Start-Process -FilePath $exePath -Wait
     } finally { Remove-Item $dir -Recurse -Force -ErrorAction SilentlyContinue }
   }
   ```
   - **备选：手动下载（无需自行打包构建）**：前往 [GitHub Releases](https://github.com/Enzoo404/gravitybox/releases/latest) 直接下载开箱即用的自包含产物——`GravityBox-<version>-win-x64-setup.exe`（用户级安装程序）或 `GravityBox-<version>-win-x64.zip`（便携包，解压即用），已内置 Node 22 与 Win32 助手，**普通用户无需自行编译**（也可下载仓库内 [`tools/install-win.ps1`](tools/install-win.ps1) 支持 `-Version` 与 `-Silent` 参数）。
2. **启动并连接**：运行 `GravityBox.exe`（需 Windows 10/11 x64 及系统 WebView2 运行时）。通过侧栏或系统托盘菜单点击 **「打开 Antigravity」**，或开启 **设置 → 启动时自动打开 Antigravity**。若外部启动的 Antigravity 未开启调试端口，点击横幅 **「安全重启以连接」** 即可优雅重启（严格遵守 Windows UIPI 与同用户 SID 边界，绝不静默调用 `TerminateProcess` 强杀官方编辑器）。
3. **日常协作**：在 Antigravity 内直接查看 **HUD**；点击 **系统托盘浮窗** 快速浏览额度、用量与切换账号；打开 **主控制台**（总览 · 账号 · 用量 · 设置 · 关于）进行多账号与账单管理。

---

## 对话状态栏 (HUD)

HUD 挂载于每个 Antigravity 对话输入框下方（含 `2.34.0+` 的 BTW 侧边提问独立分栏，且自动去重克隆前缀用量），支持分栏独立状态且不抢占输入焦点。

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
| **1. 对话与速度** | 灰 / 实心蓝 / 呼吸蓝圆点 + `3 轮 · 本轮 18s · 90 tok/s · 2` | 状态灯指示当前前台活动（**灰** 空闲或仅后台子智能体运行，**实心蓝** 模型思考/输出，**呼吸蓝** 工具调用）；右侧依次为轮次、当前轮用时、平均吐字速度及并行子智能体数量。 |
| **2. Token 与缓存** | `58.6M tok · 缓存命中 97%` | 本会话（含关联子智能体）累计消耗总 Token 及输入缓存复用比例。 |
| **3. 上下文水位** | 压缩徽章 (`1` / `2` / `3+`) + 模型短标 + 进度条 (`66%`) | 发生自动压缩后才显现对应颜色角标；多模型或编排场景显示当前模型简称；未返回精确容量时带 `~` 按参考上限估算。 |

### 向上展开详情卡片

悬停或点击任意胶囊可弹出明细卡片（`Esc` 或点击空白处收起）：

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

- **对话统计**：拆分模型与工具累计耗时（自动合并并行工具重叠时间），展示全局平均与最近一步的 TTFT / TPS，以及子智能体运行步数。
- **Token 用量**：细分为未缓存输入、缓存读取、缓存写入与输出（模型支持时自动拆分 `思维链 / 回复`），并按当时生效费率折算等效 API 费用与缓存节省金额（含未公开定价模型时显示 `≥ $X`）。
- **当前上下文**：单行标题融合当前模型名与角色徽章（`规划` / `执行`），配合双色进度条（缓存复用 vs. 本步新增输入）、本步输出与模型历史峰值，并以统一磨砂中性灰胶囊在 **曾用模型上下文** 列表展示切换过的模型水位与压缩次数（通过 `executor_metadata` 增量扫描在对话回退/截断场景下保留历史编排器角色）。

</details>

---

## 界面与核心机制

> *以下截图摄于已实机验收的 macOS 原生端（Swift 6 / AppKit）。Windows x64 端（Tauri 2 / React）已同步实现功能对等的五页主控制台（总览 · 账号 · 用量 · 设置 · 关于）与系统托盘面板（由社区维护者跟进真机验收与后续实机截图补充，各版本验收状态见 `CHANGELOG.md`）。*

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

### v1.3.0 核心机制说明

- **区间加权输出速率（`tok/s`）、「按模型｜按思考档」与自定义日历区间（`#35`，致谢 `@Agonie0v0`）**：依托本地/SSH 会话投影的流式耗时字段，按所选时间区间全部有效流式样本计算 `总输出 Token / 总流式耗时` 加权输出速率（历史缺失记录显示 `--`，高量级计数与金额自动紧凑格式化并在悬停/辅助功能保留精确值），并附带至模型列表与请求明细；总览与托盘保持基座模型折叠，用量页吸顶上下文栏提供 **「按模型｜按思考档」** 分段切换并联动费用环图（原样保留 `Minimal`～`Max` / `Thinking` 英文徽章）；新增「自定义」时间范围与双端 Apple 风格日历选择器（上限 3660 天，单日 24h / 2–60 天按日 / 61–270 天按 ISO 周 / >270 天按月自适应分桶，8 组 LRU 缓存，明细弹窗只读继承）。
- **账号信息隐私遮挡与删号快照静默清理**：在 **总览**、**账号** 与菜单栏 / 托盘浮窗旁提供纯图标小眼睛一键切换与眨眼/淡入动效（遵守系统减少动态效果设置），支持全局快捷键（macOS `⇧⌘M` 与「显示」菜单项，Windows `Ctrl+Shift+M`）；同步脱敏昵称（`首字 + •••`）与邮箱，覆盖账号卡片、推荐横幅、SSH 伴随行、用量筛选下拉框、请求明细、切号/删号确认弹窗、辅助功能标签、弹窗内联报错及全局 Toast 提示（总览页右键仍可复制完整原邮箱，重命名输入框保留原昵称）。删除账号时后台自动清空 `account-switch-journal-stable.json` 中命中该账号的切号凭据与文件快照（含 `go-keyring-base64:` 与双层 Base64 Protobuf `userStatus`，中断待恢复事务跳过保护），停止写入 `accounts-removed/` 并清理对应历史留档。
- **macOS Intel (`x86_64`) 本地源码构建与更新架构保护**：按宿主架构统一解析 Swift 编译目标，支持 `lipo` 单架构一致性校验（主程序与内置 Node）、按架构下载无头测试浏览器及关于页右键复制环境架构标签；应用内更新仅接受当前编译架构安装包防止跨架构误装（GitHub Releases 仅自动分发 `arm64` 成品，Intel 端由本机源码验证打包）。
- **启动自动连接、进程隔离与无强杀安全重启**：开启 **设置 → 启动时自动打开 Antigravity** 后，打开 GravityBox 自动静默驻留菜单栏 / 系统托盘并拉起带 `--remote-debugging-port=0` 的 Antigravity；外部直接启动未开调试端口时通过 **「安全重启以连接」** 优雅退出重连（Windows 端严格遵循 UIPI / 同用户 SID 边界，不后台强杀），并在切号、回滚与维护期间隔离 `chrome_crashpad_handler` 及已脱离主进程树的后台守护进程（`language_server` / `sidecar`）。
- **SSH 远程窗口零外部 `ssh` 适配与本机 + SSH 统一账本**：经本机 CDP 通道直接适配 Antigravity `2.33.0+` SSH 远程窗口（不拉起外部 `ssh` 进程），提供双语热适配、实时 HUD、与本机隔离的 `本机 / SSH: <host>` 只读配额查看及活跃 SSH 保护提醒；增量同步远端会话至本地只读 SQLite 账本（按轨迹 ID 去重、按时间线归属账号），提供合并总览、`本机 % · SSH %` 占比条与「环境 × 账号」正交筛选。
- **纯数据词典热同步、自适应主题 HUD、`2.36.0` 适配与防误译保护**：在 **设置 → 刷新与同步** 下新增默认关闭的 **自动同步汉化词典**（仅从官方仓只读路径拉取纯数据词典与版本指纹，严禁下发可执行代码）；HUD 卡片动态跟随 Antigravity 原生浅/深色主题色相，独立观测 `2.34.0+` BTW 侧边提问分栏并去重克隆前缀用量，隔离隐藏子标签与 `2.36.0` 浮动输入宿主；完整覆盖 `2.36.0` 词典与 `/feeds` 路由（更高版本自适应兼容），补强实体名与代码/Diff/CSV/LSP/Notebook 防误译保护，无损缓存清理新增 `GPUPersistentCache`。
- **免 TUN HTTP / HTTPS 网络代理**：在 **设置** 中选择 **关闭**、**跟随系统代理** 或 **手动配置** `http://` / `https://` 代理（不支持 PAC 与 SOCKS5），无需开启 TUN 模式即可在启动 Antigravity 时自动注入 `HTTP_PROXY` / `HTTPS_PROXY` / `NO_PROXY`、让受控外联复用同一代理，并实时检测代理不匹配或 Shell 覆盖冲突。
- **JSON 批量管理、`agy` CLI 同步与纯本地/「仅手动」配额刷新**：集成保存当前账号、JSON 批量导入（按邮箱去重）与确认后备份导出（macOS 锁定 `0600`），切号与回滚时非侵入同步同源 `antigravity-oauth-token` 与 `jetski-standalone-oauth-token`（不干扰 `@google/gemini-cli`）。现已彻底退役云端直连配额接口，配额仅从运行中的本机或 SSH 官方 `language_server` 实时读取；刷新间隔保留 6 档（仅手动 / 5 / 10 / 15 / 30 / 60 分钟），选择 **「仅手动」** 时实现真正零后台定时刷新，备用账号在切回后自动同步最新余额（已过重置时间标示 **「预计已重置」** 供智能推荐参考）。
- **思考档位折叠、价格表热同步与独立双语/HUD 开关**：总览与托盘自动合并同一基座模型的 `-low`～`-max` / `-tiered` 变体（请求明细保留原始标识）；支持通过 GitHub Raw / jsDelivr 在线热同步公开定价表（带 `ETag` 与 SHA-256 校验）；在设置或浮窗随时热切换 **跟随系统 / 简体中文 / English**，切回官方英文时仍可独立保持英文 HUD。

---

## 安装与升级

- **macOS（原生主线）**：macOS 14 (Sonoma) 或更高版本、官方正式版 `/Applications/Antigravity.app`（不支持也不干扰 Insiders 预览版），内置运行环境、零外部依赖。
  - **Homebrew Cask（推荐，Apple Silicon）**：安装 `brew install --cask enzoo404/tap/gravitybox`，升级 `brew upgrade --cask gravitybox`（保留本地数据）；首次安装或升级后若被 Gatekeeper 拦截，执行 `xattr -cr /Applications/GravityBox.app`。
  - **手动 DMG 与校验**：退出旧版 GravityBox 后将新版拖入 `/Applications` 替换，或在 **关于** 页检查更新（默认关闭后台检查）；可选 SHA-256 校验：`shasum -a 256 -c GravityBox-<version>-arm64.dmg.sha256`。
  - GitHub Releases 提供 Apple Silicon（`arm64`）DMG；Intel（`x86_64`）用户在源码目录运行 `npm ci && npm run package:mac`，再安装本地产出的 DMG（升级时拉取新版源码重新构建）。
- **Windows x64 (Preview)**：Windows 10/11 x64（需系统 WebView2 运行时）及官方正式版 Antigravity。
  - **PowerShell 一键安全安装（推荐）**：见上方[快速上手](#windows-x64-preview)或使用仓库 [`tools/install-win.ps1`](tools/install-win.ps1)，自动拉取官方安装器并强制完成 `.sha256` 校验后再运行；重复执行即可覆盖升级并保留用户数据。
  - **手动下载与校验**：通过 [GitHub Releases](https://github.com/Enzoo404/gravitybox/releases/latest) 获取自包含安装版（`GravityBox-<version>-win-x64-setup.exe`）与便携版（`GravityBox-<version>-win-x64.zip`，均附 `.sha256` 校验文件），**普通用户无需自行编译打包**；手动校验：`Get-FileHash GravityBox-<version>-win-x64.zip -Algorithm SHA256`。
- **本地数据与缓存路径**：
  - macOS：状态库 `~/Library/Application Support/GravityBox`（缓存位于 `~/Library/Caches/GravityBox`）
  - Windows：状态库 `%APPDATA%\GravityBox`（缓存位于 `%LOCALAPPDATA%\GravityBox\Cache`，日志位于 `%LOCALAPPDATA%\GravityBox\Logs`）

---

## 安全与隐私边界

| 安全原则 | 工程实现 |
| :--- | :--- |
| **零遥测与三类默认关闭外联** | 无第三方统计或崩溃上报 SDK，无后台云端配额直连或协议桥接；**更新检查**、**模型价格同步**与**纯数据词典热同步**三类公开只读外联均默认关闭，严禁下发可执行代码；配额设为「仅手动」时零后台定时刷新。 |
| **不改动官方包** | 仅通过本机回环（`127.0.0.1`）CDP 隔离世界运行，不解包、不改写、不重签名官方 Antigravity 安装包或可执行文件。 |
| **用户内容隔离** | 输入框草稿、对话正文、代码块、Diff、CSV 视口、LSP 引用、Notebook 代码/输出区、终端输出、文件名与项目名由 DOM 选择器与白名单严格隔离。 |
| **本机隔离存储与 IPC 鉴权** | **macOS**：`~/Library/Application Support/GravityBox`（`0700`/`0600`）、Keychain 与 Unix Domain Socket IPC。<br/>**Windows**：`%APPDATA%\GravityBox`、Windows Credential Manager（2560 字节守卫与内存清零）、带 256-bit `authToken` 及同用户 SID/完整性校验的随机 Named Pipe、最小权限 Tauri CSP/URL 白名单、`IFileOperation` 回收站路径守卫及 UIPI 优雅退出边界。 |
| **隐私遮挡与删号清理** | 支持一键脱敏界面昵称、邮箱、确认框、报错/Toast 与辅助功能标签；删除账号时自动清理关联切号恢复凭据/快照及历史 `accounts-removed/` 留档，且不再写入新留档副本。 |

---

## 架构与源码构建

```mermaid
flowchart LR
  UI["桌面前端<br/>macOS: Swift 6 / AppKit · Win: Tauri 2 / React"] <-->|"macOS: UDS · Win: SID 鉴权 Named Pipe"| Core["核心引擎 (Node 22 / TypeScript)<br/>四阶段切号 · 只读 SQLite 账本 · 配额融合"]
  Core -->|"本机回环 CDP (零改包)"| IDE["官方正式版 Antigravity<br/>界面热汉化 · 对话状态栏 HUD"]
  Core -->|"只读快照 + 废纸篓 / 回收站还原"| Local["本机数据与凭据<br/>macOS App Support / Keychain · Win %APPDATA% / 凭据管理器"]
```

- **macOS 构建依赖**：Xcode Command Line Tools 与匹配构建架构（`arm64` 或 `x64`）的 Node.js `>=22.15.0 <23`。运行 `node tools/setup-test-browser.mjs` 准备固定版本的无头浏览器，也可指定 `CHROME_BIN`。
- **Windows 构建依赖**：Windows 10/11 x64、Node.js `>=22.15.0 <23`、Rust（`cargo` / `rustc`）、MSVC 与 WebView2 构建工具（构建 `.exe` 安装包另需 NSIS）。维护者与 CI 亦可通过手动运行 `Package Windows (Artifact Only)` 工作流直接产出预构建 Windows 测试包。

```bash
git clone https://github.com/Enzoo404/gravitybox.git
cd gravitybox
npm ci

npm test                # 编译 TS、校验价格资产并运行单元/集成测试
npm run check:swift     # Swift 6 AppKit 编译与布局检查（macOS）
npm run verify          # 全量发布门禁（TS + 单测 + 无头浏览器 E2E + Swift -O + 词典门禁）
npm run package:mac     # 按本机 macOS 架构（arm64 / x86_64）构建 .app 与 .dmg
npm run smoke:mac       # 校验已打包 macOS DMG 哈希、App 布局/签名与 UDS IPC 闭环
npm run test:win        # 运行后端快测 + Win32 助手与 Tauri Rust 测试（Windows）
npm run package:win     # 构建 Windows 自包含 .zip（附加 --installer 生成 NSIS .exe）
npm run smoke:win       # 校验 Windows 便携包/安装器与 Named Pipe IPC 闭环（Windows）
```

<details>
<summary>仓库目录结构</summary>

```text
gravitybox/
├── native/       # Swift 6 / AppKit 主控制台、MenuFloatingPanel、双语运行时与更新器（macOS）
├── src/          # TypeScript 核心引擎（IPC、双语控制、四阶段切号、配额融合、SQLite 账本、HUD、platform/）
├── windows/      # 同仓隔离的 Windows x64 客户端（win-helper Rust Win32 助手 + Tauri 2 / React 桌面端）
├── runtime/      # CDP 注入脚本（DOM 增量翻译、保护守卫与双语 Telemetry HUD）
├── dict/         # 分层词典与本地覆盖配置
├── ui-strings/   # 各受支持正式版官方界面文案快照（2.23.0 – 2.36.0）
├── assets/       # 图标、i18n 语言包、模型目录、时序价格表与 macOS Retina 实机截图
├── test/         # 单元/集成、无头 Chromium 浏览器回归、跨平台隔离及原生 Swift UI 测试套件
└── tools/        # 发布完整性校验、隐私扫描、文档检查、截图生成、DMG 与 Windows 打包脚本
```

</details>

---

## 常见问题

<details>
<summary><b>为什么切号前需要先退出 Antigravity？</b></summary>

Antigravity 运行时会持续持有本地 SQLite（`state.vscdb`）与认证文件锁，后台强杀或覆写运行中的数据库文件存在损库与草稿丢失风险。GravityBox 先确认安全退出（仅使用优雅关闭），再执行四阶段快照切换并在异常时原位回滚，切号动作始终由你确认。

</details>

<details>
<summary><b>只想开启输入框 HUD，不汉化 Antigravity 可以吗？</b></summary>

可以。在 **设置 → 显示语言** 中选择 **English**，同时保持 **对话状态栏** 开关开启，Antigravity 将保持原生英文界面并在输入框下方展示英文 HUD。

</details>

<details>
<summary><b>如何卸载 GravityBox？</b></summary>

退出 GravityBox（官方 Antigravity 从未被修改过，无需额外还原）：
- **macOS**：将 `/Applications/GravityBox.app` 移入废纸篓即可；如无需保留历史账单与账号配置，再删除 `~/Library/Application Support/GravityBox`。
- **Windows**：运行卸载程序（或删除便携目录），如无需保留历史账单与账号配置，再删除 `%APPDATA%\GravityBox` 与 `%LOCALAPPDATA%\GravityBox`。

</details>

---

## 参与贡献、致谢与开源协议

提交代码或反馈请先阅读 [CONTRIBUTING.md](./CONTRIBUTING.md)、[CODE_OF_CONDUCT.md](./CODE_OF_CONDUCT.md)、[SECURITY.md](./SECURITY.md) 与 [CHANGELOG.md](./CHANGELOG.md)，欢迎在 [GitHub Issues](https://github.com/Enzoo404/gravitybox/issues) 提交讨论。

**致谢**：
- **贡献者**：`@Agonie0v0`、`@lvyandev`
- **交流社区**：感谢 [LINUX DO](https://linux.do/) 社区提供技术交流与开源分享平台。

<div align="center">
  <a href="https://star-history.com/#Enzoo404/gravitybox&Date">
    <img src="https://api.star-history.com/svg?repos=Enzoo404/gravitybox&type=Date" alt="Star History Chart" width="680" />
  </a>
</div>

<p align="center">
  <sub>基于 <a href="./LICENSE">MIT License</a> 开源 · 第三方许可见 <a href="./THIRD_PARTY_NOTICES.md">THIRD_PARTY_NOTICES.md</a> · 与 Google、Apple 或 Microsoft 官方无从属或背书关系。</sub>
</p>
