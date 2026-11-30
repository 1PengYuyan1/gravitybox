<div align="center">
  <a href="https://github.com/Enzoo404/gravitybox">
    <img src="assets/master-1024.png" alt="GravityBox Logo" width="80" height="80" />
  </a>

  <h1>GravityBox</h1>

  <p>
    <strong>Cross-Platform Companion for Google Antigravity (macOS Apple Silicon · Windows x64 Preview)</strong><br />
    In-IDE Telemetry HUD &amp; KV Cache Hits · Dual-Window 5h/Weekly Quotas · Safe Local Account Switching · Zero-Patch Bilingual UI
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
    <a href="#overview">Overview</a> ·
    <a href="#platform-support">Platforms</a> ·
    <a href="#quick-start">Quick Start</a> ·
    <a href="#in-ide-telemetry-hud">Telemetry HUD</a> ·
    <a href="#console--workflows">Console &amp; Workflows</a> ·
    <a href="#installation--upgrades">Installation</a> ·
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
  <sub><em>macOS Native Console &amp; Menu Bar Panel (Swift 6 / AppKit, Light &amp; Dark) — Windows x64 ships a feature-parity Tauri 2 / React console &amp; system tray panel</em></sub>
</div>

---

## Overview

> **100% local execution · No API proxy · Never patches `app.asar` · No OAuth hijacking · Zero telemetry**

**GravityBox** (`GravityBox v1.3.0`) is a lightweight, privacy-first companion for the official stable release of **Google Antigravity**, covering **macOS** (Apple Silicon native prebuilt primary edition, plus local Intel `x86_64` source builds) and **Windows x64 (Preview)** (feature-parity desktop console & tray panel with ready-to-run installers and portable builds, community-maintained). All editions share a self-contained Node 22 engine and communicate exclusively via local loopback CDP and read-only SQLite transactions—never unpacking, modifying, or re-signing the official Antigravity application bundle.

| Capability | What It Solves |
| :--- | :--- |
| **In-IDE Telemetry HUD & KV Cache Hits** | Mounts a compact 3-capsule toolbar below each chat composer that adapts to Antigravity's native Light/Dark theme canvas, displaying turn time, TPS, token totals, KV cache hit rate, compaction state, and model context usage. |
| **Dual-Window 5h / Weekly Quotas** | Reads quotas exclusively from running local or SSH official `language_server` processes, separating **5-Hour** rolling limits from **Weekly** caps and standalone high-tier pools (e.g. `Gemini 4 Argon`), with a true zero-background **Manual Only** refresh mode. |
| **Safe Local Account Switching** | Supports zero-config session capture, batch JSON import/export (`0600` on macOS), one-click account privacy masking (`⇧⌘M` / `Ctrl+Shift+M`), silent recovery snapshot cleanup on account deletion, standby recommendations, non-invasive `agy` CLI token sync, and atomic 4-phase manual switching with rollback. |
| **Analytics, Output Speed & Effort Split** | Tracks historical API cost, custom calendar date ranges (adaptive 24h / daily / ISO-week / monthly trends), period-weighted streaming throughput (`tok/s`), and a sticky **By Model \| By Effort** toggle synced with the cost donut chart and **Request Log**. |
| **SSH Remote & Multi-Env Ledger** | Adapts Antigravity `2.33.0+` SSH remote windows over local CDP with zero external `ssh` calls—providing live HUD, read-only per-host quotas, bilingual UI, and a unified Local + SSH usage ledger with `Environment × Account` filtering. |
| **TUN-Free HTTP(S) Proxy** | Supports **Off**, automatic **System Proxy** (macOS / Windows settings), or **Manual** `http://` / `https://` endpoints without requiring a system TUN interface—injecting proxy variables into Antigravity, routing GravityBox outbound requests through the same proxy, and detecting shell overrides. |
| **Runtime Localization** | Dynamically toggles Antigravity UI between English and Simplified Chinese (`2.23.0`–`2.36.0` verified built-in dictionaries, optional opt-in pure-data dictionary hot-sync, plus adaptive fallback for newer releases) with zero binary patches. Prompts, chats, code, diffs, CSV viewports, LSP references, and notebook code/output regions remain untouched. |
| **Reversible Storage Trim** | Moves runtime caches and optional aged task logs (archiving ledgers before cleanup) to macOS Trash or Windows Recycle Bin (`IFileOperation`) with one-click undo, while locking credentials, workspaces, and active chats behind a strict allowlist. |

---

## Platform Support

| Platform | Frontend & Helper | IPC & Credentials | Feature Parity & Distribution Status |
| :--- | :--- | :--- | :--- |
| **macOS 14+ (Apple Silicon `arm64`)** | Native **Swift 6 / AppKit** 5-page console & `MenuFloatingPanel` (`native/`) | Unix Domain Socket IPC · macOS Keychain & `0600` local files | **Primary Edition (Author-verified)**: Full 5-page console, HUD, quotas, usage analytics, proxy, account switching, and cache trim; prebuilt `GravityBox-<version>-arm64.dmg` via [GitHub Releases](https://github.com/Enzoo404/gravitybox/releases/latest) |
| **macOS 14+ (Intel `x86_64`)** | Same native **Swift 6 / AppKit** 5-page console & `MenuFloatingPanel` (`native/`) | Unix Domain Socket IPC · macOS Keychain & `0600` local files | **Local Source Build Support**: Same macOS feature set with host-architecture compilation, Mach-O validation, and architecture-safe updater; run `npm ci && npm run package:mac` to build a local `.app` and `.dmg` |
| **Windows 10/11 (x64 · Preview)** | **Tauri 2 / React 19** 5-page console & tray panel (`windows/app/`) + static Rust Win32 helper (`windows/win-helper/`) | Per-startup randomized Named Pipe (256-bit `authToken`, SID & integrity verified) · Windows Credential Manager (2560-byte cap & zeroization) | **Preview (Community-maintained & verified per release)**: Feature-parity 5-page console (`Overview · Accounts · Usage · Settings · About`), tray panel, HUD, SSH ledger, proxy, account switching, and Recycle Bin trim; prebuilt self-contained `-setup.exe` & portable `.zip` (**no user compilation required**) attached to [GitHub Releases](https://github.com/Enzoo404/gravitybox/releases/latest) upon community verification (see `CHANGELOG.md` for per-release status) |

---

## Quick Start

> Prebuilt macOS packages on GitHub Releases are currently Apple Silicon (`arm64`) only. Intel (`x86_64`) users can [verify and package a local build from source](#architecture--build).

### macOS (Primary · Apple Silicon / Intel Source Build)

1. **Quick Install (Recommended · Apple Silicon)**: Install via Homebrew Cask, then clear Gatekeeper quarantine once (or click **Open Anyway** in **System Settings → Privacy & Security**; open-source builds are ad-hoc signed, not Apple-notarized):
   ```bash
   brew install --cask enzoo404/tap/gravitybox
   xattr -cr /Applications/GravityBox.app
   ```
   - **Upgrade / Uninstall**: Upgrade with `brew upgrade --cask gravitybox` (preserves accounts & usage ledger); uninstall while keeping data via `brew uninstall --cask gravitybox`, or remove all local data with `brew uninstall --cask --zap gravitybox`.
   - **Alternative (Manual DMG)**: Download `GravityBox-<version>-arm64.dmg` from [GitHub Releases](https://github.com/Enzoo404/gravitybox/releases/latest) (Intel users can build locally via [Architecture & Build](#architecture--build)), drag **GravityBox.app** into **Applications**, and run `xattr -cr /Applications/GravityBox.app`.
2. **Launch & Connect**: Open **GravityBox** and start official `/Applications/Antigravity.app` from the sidebar/menu bar (`Open Antigravity`), or enable **Settings → Auto-Open Antigravity on Launch** so GravityBox stays in the menu bar and launches Antigravity with debugging enabled. If Antigravity `2.33.0+` was opened externally without a debugging port, click **Safe Relaunch to Connect** in the banner for a clean restart without force-killing active work.
3. **Use Across Three Surfaces**: Glance at the **HUD** below the composer while coding, click the **Menu Bar Panel** (`⌘1` / `⌘2` / `⌘3`) for instant checks across full-screen Spaces, or open the **Main Console** (`Overview · Accounts · Usage · Settings · About`).

### Windows x64 (Preview)

1. **Quick Verified Install (Recommended · PowerShell One-Liner)**: Run the self-contained snippet below in Windows PowerShell to query the latest official Release, verify the official download origin, **enforce local SHA-256 sidecar verification**, and launch the user-level installer (`%LOCALAPPDATA%\Programs\GravityBox`, no admin elevation needed):
   ```powershell
   & {
     $ErrorActionPreference = 'Stop'; $ProgressPreference = 'SilentlyContinue'
     if (-not [Environment]::Is64BitOperatingSystem) { throw 'GravityBox Windows requires 64-bit (x64) Windows.' }
     [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
     $rel = Invoke-RestMethod 'https://api.github.com/repos/Enzoo404/gravitybox/releases/latest' -Headers @{ 'User-Agent' = 'GravityBox-Installer' }
     $exe = $rel.assets | Where-Object { $_.name -match '^GravityBox-\d+\.\d+\.\d+-win-x64-setup\.exe$' } | Select-Object -First 1
     if (-not $exe) { throw "Latest release $($rel.tag_name) does not have a Windows installer attached yet. Check GitHub Releases or try again later." }
     $sha = $rel.assets | Where-Object { $_.name -eq "$($exe.name).sha256" } | Select-Object -First 1
     if (-not $sha) { throw "Missing checksum sidecar $($exe.name).sha256; installation aborted." }
     $prefix = 'https://github.com/Enzoo404/gravitybox/releases/download/'
     if (-not $exe.browser_download_url.StartsWith($prefix) -or -not $sha.browser_download_url.StartsWith($prefix)) { throw 'Untrusted download URL detected; installation aborted.' }
     $dir = Join-Path $env:TEMP ('gravitybox-install-' + [guid]::NewGuid().ToString('N').Substring(0,8))
     New-Item -ItemType Directory -Path $dir -Force | Out-Null
     try {
       $exePath = Join-Path $dir $exe.name; $shaPath = Join-Path $dir $sha.name
       Write-Host "Downloading $($exe.name)..."
       Invoke-WebRequest $exe.browser_download_url -OutFile $exePath -UseBasicParsing
       Invoke-WebRequest $sha.browser_download_url -OutFile $shaPath -UseBasicParsing
       $line = (Get-Content $shaPath -Raw).Trim()
       if ($line -notmatch '^([0-9a-fA-F]{64})\s+\*?(.+)$' -or $Matches[2].Trim() -ne $exe.name) { throw 'Invalid SHA-256 sidecar format or filename mismatch; installation aborted.' }
       $actual = (Get-FileHash $exePath -Algorithm SHA256).Hash.ToLowerInvariant()
       if ($actual -ne $Matches[1].ToLowerInvariant()) { Remove-Item $exePath -Force -ErrorAction SilentlyContinue; throw "SHA-256 mismatch (expected $($Matches[1]), got $actual); downloaded installer removed." }
       Write-Host "SHA-256 verified ($($actual.Substring(0,12))...); launching installer..."
       Start-Process -FilePath $exePath -Wait
     } finally { Remove-Item $dir -Recurse -Force -ErrorAction SilentlyContinue }
   }
   ```
   - **Alternative (Manual Download · No Building Required)**: Download the ready-to-use self-contained artifacts from [GitHub Releases](https://github.com/Enzoo404/gravitybox/releases/latest)—`GravityBox-<version>-win-x64-setup.exe` (user-level installer) or `GravityBox-<version>-win-x64.zip` (portable, extract and run). Both embed Node 22 and the Win32 helper (**no user compilation required**; [`tools/install-win.ps1`](tools/install-win.ps1) also supports `-Version` and `-Silent`).
2. **Launch & Connect**: Run `GravityBox.exe` (requires Windows 10/11 x64 and the system WebView2 runtime). Launch official stable **Antigravity** from the sidebar or system tray (`Open Antigravity`), or enable **Settings → Auto-Open Antigravity on Launch**. If Antigravity was started externally without a remote debugging port, use **Safe Relaunch to Connect** (GravityBox respects Windows UIPI / same-user SID boundaries and never silently `TerminateProcess`-kills the editor).
3. **Use Across Three Surfaces**: Inspect the **HUD** inside Antigravity, click the **System Tray Panel** for quick quota/usage/account checks, or open the **Main Console** (`Overview · Accounts · Usage · Settings · About`).

---

## In-IDE Telemetry HUD

The HUD embeds cleanly beneath every Antigravity composer—including isolated **BTW** side-question panes on `2.34.0+` (with cloned-prefix usage deduplicated)—without overlapping controls or taking keyboard focus.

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

| Segment | Readout & Indicators | Meaning |
| :--- | :--- | :--- |
| **1. Session & Speed** | `Gray` / `Solid Blue` / `Breathing Blue` dot + `3T · Turn 18s · 90 tok/s · 2` | Dot reflects foreground state (**Gray** idle/waiting or background-only subagents, **Solid Blue** streaming/thinking, **Breathing Blue** tool execution). Shows user turns, live turn elapsed time, output speed, and active subagent count. |
| **2. Tokens & Cache** | `58.6M tok · Cache Hit 97%` | Cumulative session + subagent token volume and prompt cache reuse share. |
| **3. Context Meter** | Badge (`1` / `2` / `3+`) + Model tag + Meter (`66%`) | Compaction count badge (hidden until compacted), short active model tag when switching or orchestrating, and context fill (`~` denotes reference estimate when upstream capacity is omitted). |

### Upward Detail Popovers

Hover over or click any capsule to inspect its breakdown (`Esc` or click outside to dismiss):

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
<summary>Popover field highlights &amp; Orchestrator context tracking</summary>

- **Session Stats**: Splits cumulative Model vs. Tool duration (with parallel tool intervals deduplicated), overall Avg TTFT/TPS, and latest foreground step TTFT/TPS plus subagent step totals.
- **Token Usage**: Breaks down Uncached Input, Cached Read, Cache Write, and Output (with `Reasoning / Reply` split when provided), plus step-locked equivalent API dollar spend (`≥ $X` when an unpriced model is present) and Cache Saved.
- **Current Context**: Single-line header with active role pill (`Exec` / `Plan`), two-color fill bar (Cached Context vs. New Uncached Input), latest step output, model peak context, and a unified **Prior Model Context** list with neutral frosted role pills and compaction counts—preserving historical Orchestrator planner/executor roles across conversation truncation via incremental `executor_metadata` scanning.

</details>

---

## Console & Workflows

> *Screenshots below showcase the verified macOS Swift 6 / AppKit edition. On Windows x64, the Tauri 2 / React desktop app implements a feature-parity 5-page console (`Overview · Accounts · Usage · Settings · About`) and system tray panel (real-machine verification and Windows screenshots are maintained with community contributors; see `CHANGELOG.md` for per-release acceptance status).*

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

### Key Behaviors in v1.3.0

- **Period-Weighted Output Speed (`tok/s`), Sticky By Model / By Effort Toggle & Custom Calendar Ranges (`#35`, thanks to `@Agonie0v0`)**: Computes period-weighted streaming throughput (`total output tokens / total streaming duration`) across all valid streaming samples in the active range (showing `--` on legacy records without duration, compactly formatting high-scale counts/spend while preserving exact values on hover/a11y), adds a sticky **By Model \| By Effort** control on **Usage** synced with both the cost donut chart and model rows (preserving untranslated English effort pills), and adds a conditional **Custom** date range bar with cross-platform calendar pickers (7-day default, up to 3660 days, adaptive 24h / daily / ISO-week / monthly trend buckets, 8-entry LRU cache, and read-only badge inheritance in **Request Log**).
- **Account Privacy Masking & Silent Delete Snapshot Cleanup**: Adds an inline pure-glyph eye toggle with subtle blink/fade motion (respecting Reduce Motion) next to account/section headers in **Overview**, **Accounts**, and the menu bar / tray panel, plus global shortcuts (`⇧⌘M` and the **View** menu on macOS; `Ctrl+Shift+M` on Windows). Masks nicknames (`first char + •••`) and emails across account cards, advisor banners, SSH companions, usage filters, request logs, switch/delete confirmations, accessibility labels, inline modal errors, and toasts—while keeping right-click raw email copy on macOS Overview and raw nicknames inside Rename inputs. Deleting an account automatically purges matching recovery credentials and snapshots in `account-switch-journal-stable.json` (including `go-keyring-base64:` payloads and double-Base64 Protobuf `userStatus` rows while protecting interrupted transactions) and stops writing `accounts-removed/` archives while clearing legacy entries for that account.
- **macOS Intel (`x86_64`) Source Build & Architecture-Safe Updater**: Derives Swift target triples, Mach-O single-architecture `lipo` assertions (main app + embedded Node), pinned headless test browser downloads (`mac-arm64` / `mac-x64`), and copyable About environment architecture labels from host architecture; in-app updates only accept packages matching the running build architecture. *(GitHub Releases distributes Apple Silicon `arm64` DMGs; Intel users build locally from source.)*
- **Auto-Open, Process Isolation & Safe Relaunch**: Enabling **Settings → Auto-Open Antigravity on Launch** keeps GravityBox in the menu bar / system tray and launches Antigravity with `--remote-debugging-port=0`; when Antigravity was opened without a debugging port, **Safe Relaunch to Connect** performs a graceful exit and reconnect (respecting Windows UIPI / same-user SID boundaries without force-killing), while isolating `chrome_crashpad_handler` and detached daemons (`language_server` / `sidecar`) during switching and maintenance.
- **Zero-SSH Remote Windows & Unified Local + SSH Ledger**: Adapts Antigravity `2.33.0+` SSH remote windows over local CDP without spawning external `ssh` processes—delivering bilingual UI, live HUD, isolated read-only `Local / SSH: <host>` quota views, and active-SSH safety reminders. Incrementally syncs remote usage into the local read-only SQLite ledger (deduplicated by trajectory ID with timeline attribution), surfacing `Local % · SSH %` splits and `Environment × Account` filters.
- **Pure-Data Dictionary Hot-Sync, Adaptive-Theme HUD, `2.36.0` Parity & View Guards**: Adds an opt-in **Auto-Sync UI Dictionary** toggle under **Settings → Refresh & Sync** (fetches pure-data dictionary and bundle manifests exclusively from official read-only repo endpoints—never executable code); adapts Telemetry HUD cards to Antigravity's native Light/Dark theme hues, tracks `2.34.0+` BTW side-question panes with cloned-prefix deduplication, isolates hidden sub-tabs and `2.36.0` floating composers, supports `2.36.0` dictionaries and `/feeds` routes (with adaptive fallback for newer releases), strengthens entity/user-content guards across code/diffs/CSV/LSP/notebooks, and adds `GPUPersistentCache` to safe cache cleanup.
- **TUN-Free HTTP / HTTPS Proxy Support**: Choose **Off**, **Follow System Proxy**, or **Manual** `http://` / `https://` proxy in **Settings** (PAC and SOCKS5 are not supported). Injects `HTTP_PROXY` / `HTTPS_PROXY` / `NO_PROXY` into Antigravity without needing a TUN mode, reuses the configured proxy for GravityBox outbound requests, and detects proxy mismatches or shell overrides.
- **JSON Account Management, `agy` CLI Sync & Local-Only / Manual-Only Quotas**: Save the live account, batch-import JSON files/directories (deduplicated by email), or export confirmed backups (`0600` on macOS); switching and rollback sync existing `antigravity-oauth-token` and `jetski-standalone-oauth-token` CLI credentials without touching `@google/gemini-cli`. Direct cloud quota API calls have been completely retired: quotas are observed solely from running local or SSH official `language_server` processes across 6 refresh intervals (`Manual Only` / `5` / `10` / `15` / `30` / `60 min`), with **Manual Only** enforcing true zero background polling; standby accounts refresh upon switching back and mark passed resets as **Est. Reset** for **Standby Advisor**.
- **Thinking-Variant Folding, Live Pricing Feed & Independent Language/HUD Control**: Overview and tray summaries fold `-low` through `-max` and `-tiered` variants under each base model (preserving raw names in **Request Log**); supports live catalog updates via GitHub Raw / jsDelivr with `ETag` and SHA-256 verification, and hot-switches `Follow System` / `English` / `简体中文` while allowing Antigravity to stay in English with the English HUD enabled.

---

## Installation & Upgrades

- **macOS (Primary)**: Requires macOS 14 (Sonoma) or later and official stable `/Applications/Antigravity.app` (Insiders is neither supported nor altered). Zero external runtime dependencies.
  - **Homebrew Cask (Recommended · Apple Silicon)**: Install with `brew install --cask enzoo404/tap/gravitybox` and upgrade with `brew upgrade --cask gravitybox` (preserves user data); run `xattr -cr /Applications/GravityBox.app` if Gatekeeper blocks first launch.
  - **Manual DMG & Checksum**: Quit GravityBox and drag the new app over `/Applications/GravityBox.app` (or enable **Auto-Check Updates** in **About**, off by default); optional checksum check: `shasum -a 256 -c GravityBox-<version>-arm64.dmg.sha256`.
  - GitHub Releases provides the Apple Silicon (`arm64`) DMG. On Intel (`x86_64`), run `npm ci && npm run package:mac` from source, then install the resulting local DMG; to upgrade on Intel, rebuild from the newer source.
- **Windows x64 (Preview)**: Requires Windows 10/11 x64, system WebView2 runtime, and official stable Antigravity.
  - **Verified PowerShell Install (Recommended)**: Use the snippet in [Quick Start](#windows-x64-preview) or [`tools/install-win.ps1`](tools/install-win.ps1) to fetch the official installer and enforce `.sha256` verification before launch; re-running upgrades in place while preserving user data.
  - **Manual Download & Checksum**: Prebuilt self-contained artifacts (`GravityBox-<version>-win-x64-setup.exe` and portable `GravityBox-<version>-win-x64.zip` with `.sha256` sidecars) are distributed via [GitHub Releases](https://github.com/Enzoo404/gravitybox/releases/latest)—**end users do not need to build from source**; optional check: `Get-FileHash GravityBox-<version>-win-x64.zip -Algorithm SHA256`.
- **Persistent User Data**:
  - macOS: `~/Library/Application Support/GravityBox` (caches in `~/Library/Caches/GravityBox`)
  - Windows: `%APPDATA%\GravityBox` (caches in `%LOCALAPPDATA%\GravityBox\Cache`, logs in `%LOCALAPPDATA%\GravityBox\Logs`)

---

## Security & Privacy

| Guarantee | Mechanism |
| :--- | :--- |
| **Zero Telemetry & Opt-In Outbound Only** | No analytics SDKs, crash reporting, direct cloud quota polling, or protocol bridges. All three controlled read-only outbound features (**update checks**, **pricing feed sync**, and **pure-data dictionary hot-sync**) default to Off and never download executable code; **Manual Only** quota mode performs zero background polling. |
| **Untouched Official App** | Runs via local loopback (`127.0.0.1`) CDP isolated worlds; never unpacks or alters the official Antigravity bundle or executable. |
| **Protected User Content** | Composers, drafts, chat history, code blocks, diffs, CSV viewports, LSP references, notebook code/outputs, terminal logs, and workspace names are excluded by DOM allowlists/guards. |
| **Scoped Local Storage & IPC** | **macOS**: `~/Library/Application Support/GravityBox` (`0700`/`0600`), Keychain, and Unix Domain Socket IPC.<br/>**Windows**: `%APPDATA%\GravityBox`, Credential Manager (2560-byte guard & buffer zeroization), randomized Named Pipe with 256-bit `authToken` + same-user SID / integrity verification, strict Tauri CSP / URL allowlist, `IFileOperation` Recycle Bin guards, and UIPI-compliant graceful close. |
| **UI Masking & Delete Cleanup** | One-click privacy masking hides nicknames, emails, alerts/toasts, confirmations, and accessibility labels across surfaces. Deleting an account purges matching switch recovery credentials/snapshots and legacy `accounts-removed/` archives while never writing new deletion copies. |

---

## Architecture & Build

```mermaid
flowchart LR
  UI["Desktop UI<br/>macOS: Swift 6 / AppKit · Win: Tauri 2 / React"] <-->|"macOS: UDS · Win: SID-Verified Named Pipe"| Core["Core Engine (Node 22 / TypeScript)<br/>4-Phase Switch · SQLite Ledger · Quota Fusion"]
  Core -->|"Loopback CDP (Zero Binary Mod)"| IDE["Official Antigravity Stable<br/>Runtime i18n · Telemetry HUD"]
  Core -->|"Read-Only SQLite + Trash / Recycle Bin"| Local["Local App Data & Credentials<br/>macOS App Support / Keychain · Win %APPDATA% / CredMan"]
```

- **macOS Build**: Requires Xcode Command Line Tools and Node.js `>=22.15.0 <23` matching the build architecture (`arm64` or `x64`). Run `node tools/setup-test-browser.mjs` to prepare the pinned headless browser, or provide `CHROME_BIN`.
- **Windows Build**: Requires Windows 10/11 x64, Node.js `>=22.15.0 <23`, Rust (`cargo` / `rustc`), MSVC & WebView2 build tools (plus NSIS for `-setup.exe`). Maintainers/CI also produce prebuilt Windows artifacts via the manual `Package Windows (Artifact Only)` workflow.

```bash
git clone https://github.com/Enzoo404/gravitybox.git
cd gravitybox
npm ci

npm test                # Build TS, verify pricing parity, and run unit/integration suites
npm run check:swift     # Typecheck Swift 6 AppKit UI and test harness (macOS)
npm run verify          # Full gate: TS, tests, headless browser CDP E2E, Swift -O (macOS), dict gates
npm run package:mac     # Build .app and .dmg for the local macOS architecture (arm64 / x86_64)
npm run smoke:mac       # Smoke-test packaged macOS DMG checksum, app layout/signing & UDS IPC
npm run test:win        # Run backend fast tests + Win32 helper & Tauri Rust tests (Windows)
npm run package:win     # Build self-contained Windows .zip (pass --installer for NSIS .exe)
npm run smoke:win       # Smoke-test Windows portable/installer package & Named Pipe IPC (Windows)
```

<details>
<summary>Repository layout</summary>

```text
gravitybox/
├── native/       # Swift 6 / AppKit console, MenuFloatingPanel, L10n runtime, updater (macOS)
├── src/          # Node 22 / TypeScript backend (IPC, i18n, atomic switch, quota, SQLite ledger, HUD, platform/)
├── windows/      # Co-located Windows x64 client (win-helper Rust Win32 helper + Tauri 2 / React app)
├── runtime/      # CDP isolated-world scripts (DOM localization engine, guards, Telemetry HUD)
├── dict/         # Layered bilingual dictionaries and custom overrides
├── ui-strings/   # Versioned official bundle extraction snapshots (2.23.0 – 2.36.0)
├── assets/       # Icons, i18n JSON packs, model catalog, pricing feed, macOS Retina screenshots
├── test/         # Unit, integration, headless Chromium E2E, cross-platform & Swift UI layout suites
└── tools/        # Release integrity, privacy check, docs parity, screenshot, DMG & Windows packaging scripts
```

</details>

---

## FAQ

<details>
<summary><b>Why must Antigravity be closed before switching accounts?</b></summary>

Antigravity holds live SQLite (`state.vscdb`) and credential locks while running. Force-killing or overwriting files underneath an active instance risks database corruption or lost drafts. GravityBox checks for a clean exit first (using graceful close only), writes via a 4-phase snapshot transaction, and rolls back automatically on failure—requiring user confirmation every time.

</details>

<details>
<summary><b>Can I use only the Telemetry HUD without translating the IDE?</b></summary>

Yes. Set **Settings → Display Language** to **English** and keep **Session HUD** enabled. Both GravityBox and Antigravity stay in English while displaying the English HUD beneath the chat composer.

</details>

<details>
<summary><b>How do I uninstall GravityBox?</b></summary>

Quit GravityBox (Antigravity requires no cleanup because its files are never altered):
- **macOS**: Move `/Applications/GravityBox.app` to Trash, and optionally remove `~/Library/Application Support/GravityBox`.
- **Windows**: Run the uninstaller (or delete the portable `GravityBox` folder), and optionally remove `%APPDATA%\GravityBox` and `%LOCALAPPDATA%\GravityBox`.

</details>

---

## Contributing, Acknowledgements & License

See [CONTRIBUTING.md](./CONTRIBUTING.md), [CODE_OF_CONDUCT.md](./CODE_OF_CONDUCT.md), [SECURITY.md](./SECURITY.md), and [CHANGELOG.md](./CHANGELOG.md). Feedback and bug reports are welcome via [GitHub Issues](https://github.com/Enzoo404/gravitybox/issues).

**Acknowledgements**:
- **Contributors**: `@Agonie0v0`, `@lvyandev`
- **Community**: Thanks to [LINUX DO](https://linux.do/) for providing an open-source sharing and technical discussion platform.

<div align="center">
  <a href="https://star-history.com/#Enzoo404/gravitybox&Date">
    <img src="https://api.star-history.com/svg?repos=Enzoo404/gravitybox&type=Date" alt="Star History Chart" width="680" />
  </a>
</div>

<p align="center">
  <sub>Released under the <a href="./LICENSE">MIT License</a> · Third-party notices in <a href="./THIRD_PARTY_NOTICES.md">THIRD_PARTY_NOTICES.md</a> · Not affiliated with or endorsed by Google, Apple, or Microsoft.</sub>
</p>
