<div align="center">
  <a href="https://github.com/Enzoo404/gravitybox">
    <img src="assets/master-1024.png" alt="GravityBox Logo" width="80" height="80" />
  </a>

  <h1>GravityBox</h1>

  <p>
    <strong>In-IDE Telemetry HUD, Quota Clarity &amp; Multi-Account Companion for Google Antigravity</strong><br />
    Live TPS &amp; KV Cache Hits · 5h/Weekly Quotas · API Cost &amp; Effort Analytics · Safe Account Switching · 100% Local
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
    <b>English</b> · <a href="./README_ZH.md">简体中文</a>
  </p>

  <p>
    <a href="#features">Features</a> ·
    <a href="#in-ide-telemetry-hud">Telemetry HUD</a> ·
    <a href="#console-previews">Console</a> ·
    <a href="#platforms--install">Install</a> ·
    <a href="#security--privacy">Security</a> ·
    <a href="#architecture--build">Build</a>
  </p>
</div>

<br />

<div align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/screenshots/en-hero-dark.png" />
    <img src="assets/screenshots/en-hero.png" alt="GravityBox Native Console and Menu Bar Floating Panel" width="100%" />
  </picture>
  <sub><em>macOS native console &amp; menu bar panel (Swift 6 / AppKit, Light &amp; Dark) — Windows x64 ships a feature-parity Tauri 2 / React console &amp; tray panel</em></sub>
</div>

---

## Features

> **100% local · Zero telemetry · Zero binary patches · No API proxy · Open source (MIT)**

**GravityBox** (`GravityBox v1.3.0`) brings real-time observability, quota clarity, and multi-account control to the official stable release of **Google Antigravity**. Across three surfaces—an **In-IDE HUD** beneath each chat composer, a **Menu Bar / System Tray Panel** (`⌘1/2/3`), and a **5-Page Desktop Console**—everything runs locally over loopback CDP and read-only SQLite without ever touching the official Antigravity application bundle.

| Feature | What It Gives You |
| :--- | :--- |
| **In-IDE Telemetry HUD** | Embeds a native-themed 3-capsule toolbar below every chat composer (including BTW side panes) displaying turn duration, `tok/s`, total tokens, KV cache hit rate, compactions, and live context fill—with upward breakdown popovers. |
| **5h & Weekly Quota Clarity** | Reads real-time **5-Hour**, **Weekly**, and standalone high-tier pools directly from local or SSH `language_server` processes (zero cloud API polling), with **Manual Only** zero-background mode and **Standby Advisor**. |
| **API Cost, Speed & Effort Analytics** | Read-only SQLite ledger tracks **Est. API Cost** (plus optional live pricing sync), weighted **Output Speed** (`tok/s`), **By Model \| By Effort** breakdowns synced with the cost chart, custom date ranges, and exportable **Request Logs**. |
| **Safe Account Switching & Masking** | Capture live sessions, batch-import/export JSON, sync `agy` CLI tokens, redact names and emails with one hotkey (`⇧⌘M` / `Ctrl+Shift+M`), and switch cleanly via 4-phase atomic rollback and graceful relaunch. |
| **SSH Remote & Unified Ledger** | Extends the live HUD, read-only per-host quotas, and incremental usage sync to Antigravity `2.33.0+` SSH remote windows over local CDP—without spawning external `ssh` processes. |
| **Proxy Forwarding (No TUN) & Storage Trim** | Inject system or manual `http(s)://` proxies into Antigravity without TUN mode (plus shell-override alerts), and move allowlisted runtime caches safely to Trash or Recycle Bin with one-click undo. |
| **Zero-Patch Bilingual UI** | Optional runtime switching between English and Simplified Chinese (`2.23.0`–`2.36.0` verified dictionaries + opt-in pure-data hot-sync) with zero binary changes—leaving prompts, code, diffs, and terminals untouched. |

---

## In-IDE Telemetry HUD

<div align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/screenshots/en-hud-dark.png" />
    <img src="assets/screenshots/en-hud.png" alt="In-IDE Telemetry HUD and Token Usage Popover" width="94%" />
  </picture>
</div>

<br />

<div align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/screenshots/en-hud-capsules-dark.png" />
    <img src="assets/screenshots/en-hud-capsules.png" alt="Close-up of the three always-on HUD capsules" width="82%" />
  </picture>
</div>

| Capsule | Example Readout | What It Shows |
| :--- | :--- | :--- |
| **1. Session & Speed** | `Gray` / `Solid Blue` / `Breathing Blue` dot + `3T · Turn 18s · 90 tok/s · 2` | Foreground state (**Gray** idle/background-only, **Solid Blue** thinking/streaming, **Breathing Blue** tool call), user turns, turn elapsed time, output speed, and active subagents. |
| **2. Tokens & Cache** | `58.6M tok · CacheHit 97%` | Cumulative session + subagent token volume and prompt cache reuse ratio. |
| **3. Context Meter** | Badge (`1` / `2` / `3+`) + `Hydrogen` + Meter (`66%`) | Optional compaction count badge (appears once compacted), active model tag, and live context fill (`~` marks an estimate when capacity is omitted). |

Hover or click any capsule to inspect its upward breakdown (`Esc` or click outside to dismiss):

<table>
  <tr>
    <td width="33.3%" align="center">
      <b>Session Stats</b><br /><br />
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="assets/screenshots/en-hud-card-session-dark.png" />
        <img src="assets/screenshots/en-hud-card-session.png" alt="Session Stats Popover" width="100%" />
      </picture>
    </td>
    <td width="33.3%" align="center">
      <b>Token Usage</b><br /><br />
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="assets/screenshots/en-hud-card-tokens-dark.png" />
        <img src="assets/screenshots/en-hud-card-tokens.png" alt="Token Usage Popover" width="100%" />
      </picture>
    </td>
    <td width="33.3%" align="center">
      <b>Current Context</b><br /><br />
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="assets/screenshots/en-hud-card-context-dark.png" />
        <img src="assets/screenshots/en-hud-card-context.png" alt="Current Context Popover with Prior Model Context" width="100%" />
      </picture>
    </td>
  </tr>
</table>

<details>
<summary>Popover breakdown &amp; Orchestrator context tracking</summary>

- **Session Stats**: Splits Model vs. Tool duration (concurrent tool intervals deduplicated), overall Avg TTFT/TPS, latest step TTFT/TPS, and subagent step counts.
- **Token Usage**: Breaks down Uncached Input, Cached Read, Cache Write, and Output (`Reasoning / Reply` split when available), plus step-locked API dollar spend (`≥ $X` when an unpriced model is present) and Cache Saved.
- **Current Context**: Single-line header with role pill (`Exec` / `Plan`), two-color fill bar (Cached vs. Uncached Input), latest step output, model peak context, and a unified **Prior Model Context** list preserving historical Orchestrator roles across truncation.

</details>

---

## Console Previews

> *Screenshots show the verified macOS Swift 6 / AppKit primary edition. Windows x64 (Preview) ships a feature-parity Tauri 2 / React 19 5-page console (`Overview · Accounts · Usage · Settings · About`) and system tray panel (see [`CHANGELOG.md`](./CHANGELOG.md) for per-release verification status).*

<table>
  <tr>
    <td width="50%" align="center">
      <b>Overview</b><br /><br />
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="assets/screenshots/en-dark-overview.png" />
        <img src="assets/screenshots/en-overview.png" alt="GravityBox Overview" width="100%" />
      </picture>
    </td>
    <td width="50%" align="center">
      <b>Accounts</b><br /><br />
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="assets/screenshots/en-dark-accounts.png" />
        <img src="assets/screenshots/en-accounts.png" alt="GravityBox Accounts" width="100%" />
      </picture>
    </td>
  </tr>
  <tr>
    <td width="50%" align="center">
      <b>Usage &amp; API Cost</b><br /><br />
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="assets/screenshots/en-dark-usage.png" />
        <img src="assets/screenshots/en-usage.png" alt="GravityBox Usage" width="100%" />
      </picture>
    </td>
    <td width="50%" align="center">
      <b>Settings</b><br /><br />
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="assets/screenshots/en-dark-settings.png" />
        <img src="assets/screenshots/en-settings.png" alt="GravityBox Settings" width="100%" />
      </picture>
    </td>
  </tr>
</table>

<details>
<summary>More previews: Menu Bar Floating Panel, Storage Maintenance, and About</summary>
<br />
<table>
  <tr>
    <td width="33.3%" align="center">
      <b>Menu Bar · Usage</b><br /><br />
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="assets/screenshots/en-dark-menubar.png" />
        <img src="assets/screenshots/en-menubar.png" alt="Menu Bar Usage" width="100%" />
      </picture>
    </td>
    <td width="33.3%" align="center">
      <b>Menu Bar · Quota</b><br /><br />
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="assets/screenshots/en-dark-menubar-quota.png" />
        <img src="assets/screenshots/en-menubar-quota.png" alt="Menu Bar Quota" width="100%" />
      </picture>
    </td>
    <td width="33.3%" align="center">
      <b>Menu Bar · Accounts</b><br /><br />
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="assets/screenshots/en-dark-menubar-accounts.png" />
        <img src="assets/screenshots/en-menubar-accounts.png" alt="Menu Bar Accounts" width="100%" />
      </picture>
    </td>
  </tr>
  <tr>
    <td colspan="2" align="center">
      <b>Storage &amp; Maintenance (Trash + Undo)</b><br /><br />
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="assets/screenshots/en-dark-maintenance.png" />
        <img src="assets/screenshots/en-maintenance.png" alt="Storage Maintenance" width="90%" />
      </picture>
    </td>
    <td align="center">
      <b>About &amp; Updates</b><br /><br />
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="assets/screenshots/en-dark-about.png" />
        <img src="assets/screenshots/en-about.png" alt="About GravityBox" width="100%" />
      </picture>
    </td>
  </tr>
</table>
</details>

---

## Platforms & Install

| Platform | Stack & Credential Isolation | Distribution Status |
| :--- | :--- | :--- |
| **macOS 14+ (Apple Silicon)** | Swift 6 / AppKit · UDS IPC · Keychain & `0600` files | **Primary Edition**: Prebuilt `GravityBox-<version>-arm64.dmg` on [GitHub Releases](https://github.com/Enzoo404/gravitybox/releases/latest) |
| **macOS 14+ (Intel `x86_64`)** | Same native Swift 6 / AppKit stack | **Local Source Build**: Build and package natively via `npm ci && npm run package:mac` |
| **Windows 10/11 (x64 · Preview)** | Tauri 2 / React 19 + Rust Win32 helper · SID-verified Named Pipe · Credential Manager | **Community Preview**: Prebuilt `-setup.exe` & portable `.zip` attached to [Releases](https://github.com/Enzoo404/gravitybox/releases/latest) upon community verification (see [`CHANGELOG.md`](./CHANGELOG.md)) |

- **Install**: Requires the official stable **Antigravity** app.
  - **macOS (Apple Silicon)**: Install via Homebrew Cask (or download `arm64.dmg` from [Releases](https://github.com/Enzoo404/gravitybox/releases/latest) and drag to **Applications**), then clear Gatekeeper once (ad-hoc signed):
    ```bash
    brew install --cask enzoo404/tap/gravitybox
    xattr -cr /Applications/GravityBox.app
    ```
  - **Windows x64 (Preview)**: Run the `.sha256`-verified PowerShell installer (or download `-setup.exe` / portable `.zip` from [Releases](https://github.com/Enzoo404/gravitybox/releases/latest); requires the system WebView2 runtime):
    ```powershell
    irm https://raw.githubusercontent.com/Enzoo404/gravitybox/main/tools/install-win.ps1 | iex
    ```
- **Connect**: Open **GravityBox** and click **Open Antigravity** (or enable **Settings → Auto-Open Antigravity on Launch**). If Antigravity `2.33.0+` was launched externally without a debug port, click **Safe Relaunch to Connect** for a graceful restart.
- **Upgrade & Uninstall**: Upgrades keep your local data (`~/Library/Application Support/GravityBox` on macOS; `%APPDATA%\GravityBox` on Windows). To uninstall, quit and remove GravityBox—official Antigravity files are never touched.

---

## Security & Privacy

| Guarantee | Mechanism |
| :--- | :--- |
| **Zero Telemetry & Opt-In Outbound** | No analytics SDKs, cloud quota polling, or protocol bridges. Update checks, pricing sync, and pure-data dictionary hot-sync all default to **Off** and never fetch executable code; **Manual Only** quota mode performs zero background polling. |
| **Untouched Official Bundle** | Operates strictly via loopback (`127.0.0.1`) CDP isolated worlds and read-only SQLite; never unpacks, patches, or re-signs Antigravity. |
| **Content & Storage Isolation** | Prompts, chats, code, diffs, CSVs, LSP refs, notebooks, and terminals are guarded from modification. Credentials stay local (`0600` & Keychain on macOS; Credential Manager with 2560-byte guard/zeroization, 256-bit token/SID-verified Named Pipe, and strict Tauri CSP on Windows). |
| **Privacy Masking & Safe Cleanup** | One-click masking (`⇧⌘M` / `Ctrl+Shift+M`) redacts UI and alerts; deleting an account purges matching recovery snapshots; cleanup moves only allowlisted caches to Trash / Recycle Bin (`IFileOperation`) with undo. See [`SECURITY.md`](./SECURITY.md). |

---

## Architecture & Build

```mermaid
flowchart LR
  UI["Desktop UI<br/>macOS: Swift 6 / AppKit · Win: Tauri 2 / React"] <-->|"macOS: UDS · Win: SID-Verified Named Pipe"| Core["Core Engine (Node 22 / TypeScript)<br/>4-Phase Switch · SQLite Ledger · Quota Fusion"]
  Core -->|"Loopback CDP (Zero Binary Mod)"| IDE["Official Antigravity Stable<br/>Telemetry HUD · Runtime i18n"]
  Core -->|"Read-Only SQLite + Trash / Recycle Bin"| Local["Local App Data & Credentials<br/>macOS App Support / Keychain · Win %APPDATA% / CredMan"]
```

<details>
<summary>Building from source &amp; repository layout (macOS / Windows)</summary>

Requires **Node.js `>=22.15.0 <23`**, **Xcode Command Line Tools** on macOS, or **Rust + MSVC + WebView2** (plus NSIS for `-setup.exe`) on Windows. See [`CONTRIBUTING.md`](./CONTRIBUTING.md) and [`PROJECT.md`](./PROJECT.md) for full developer docs.

```bash
git clone https://github.com/Enzoo404/gravitybox.git && cd gravitybox && npm ci
npm test                # Build TS, verify pricing parity, and run unit/integration suites
npm run verify          # Full gate: TS, tests, headless Chromium E2E, Swift -O (macOS), dict gates
npm run package:mac     # Build .app and .dmg for local macOS architecture (arm64 / x86_64)
npm run test:win        # Backend fast tests + Win32 helper & Tauri Rust tests (Windows)
npm run package:win     # Self-contained Windows .zip (pass --installer for NSIS .exe)
```

```text
gravitybox/
├── native/       # Swift 6 / AppKit console, MenuFloatingPanel, L10n runtime, updater (macOS)
├── src/          # Node 22 / TypeScript core (IPC, i18n, 4-phase switch, quota, SQLite ledger, HUD, platform/)
├── windows/      # Co-located Windows x64 client (win-helper Rust Win32 helper + Tauri 2 / React app)
├── runtime/      # CDP isolated-world scripts (Telemetry HUD, DOM localization, content guards)
├── dict/         # Layered bilingual dictionaries and custom overrides
├── ui-strings/   # Official bundle extraction snapshots (2.23.0 – 2.36.0)
├── assets/       # Icons, i18n JSON packs, model catalog, pricing feed, Retina screenshots
├── test/         # Unit, integration, headless Chromium E2E, cross-platform & Swift UI tests
└── tools/        # Integrity, privacy/docs checks, packaging, smoke tests, installer scripts
```

</details>

---

## FAQ

<details>
<summary><b>Why must Antigravity be closed before switching accounts?</b></summary>

Antigravity holds live `state.vscdb` SQLite and credential locks while running. GravityBox verifies a graceful exit first (never force-killing active work), executes a 4-phase snapshot transaction, and rolls back automatically on failure.

</details>

<details>
<summary><b>Does GravityBox alter Antigravity or change my IDE language?</b></summary>

No. Official binaries are never modified, and GravityBox defaults to your system language—so English systems stay completely in English with the English Telemetry HUD. Opt-in Simplified Chinese switching is available anytime under **Settings → Display Language**.

</details>

---

## Contributing, Acknowledgements & License

See [`CONTRIBUTING.md`](./CONTRIBUTING.md), [`CODE_OF_CONDUCT.md`](./CODE_OF_CONDUCT.md), [`SECURITY.md`](./SECURITY.md), and [`CHANGELOG.md`](./CHANGELOG.md). Feedback is welcome via [GitHub Issues](https://github.com/Enzoo404/gravitybox/issues).

**Acknowledgements**: Contributors `@Agonie0v0`, `@lvyandev`, and everyone in [`CHANGELOG.md`](./CHANGELOG.md) · Community support from [LINUX DO](https://linux.do/).

<div align="center">
  <a href="https://star-history.com/#Enzoo404/gravitybox&Date">
    <img src="https://api.star-history.com/svg?repos=Enzoo404/gravitybox&type=Date" alt="Star History Chart" width="680" />
  </a>
</div>

<p align="center">
  <sub>Released under the <a href="./LICENSE">MIT License</a> · Third-party notices in <a href="./THIRD_PARTY_NOTICES.md">THIRD_PARTY_NOTICES.md</a> · Not affiliated with or endorsed by Google, Apple, or Microsoft.</sub>
</p>
