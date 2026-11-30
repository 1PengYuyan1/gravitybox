import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { posix, win32 } from 'node:path';

export interface AntigravityLayout {
  appPath: string;
  executableName: string;
  executablePath: string;
  resourcesDir: string;
  asarPath: string;
  asarUnpackedPath: string;
  languageServerPath: string;
  infoPlistPath: string | null;
  codeResourcesPath: string | null;
}

export function isWindows(platform: NodeJS.Platform = process.platform): boolean {
  return platform === 'win32';
}

export function isMacOS(platform: NodeJS.Platform = process.platform): boolean {
  return platform === 'darwin';
}

export function isLinux(platform: NodeJS.Platform = process.platform): boolean {
  return platform === 'linux';
}

function pathFor(platform: NodeJS.Platform): typeof win32 | typeof posix {
  return platform === 'win32' ? win32 : posix;
}

/**
 * Default per-user application support / roaming data root.
 * - macOS: ~/Library/Application Support
 * - Linux: $XDG_CONFIG_HOME (fallback: ~/.config)
 * - Windows: %APPDATA% (fallback: <home>\AppData\Roaming)
 */
export function defaultAppSupportDir(
  home: string = homedir(),
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform,
): string {
  const p = pathFor(platform);
  if (platform === 'win32') {
    const appData = env.APPDATA?.trim();
    return appData || p.join(home, 'AppData', 'Roaming');
  }
  if (platform === 'linux') {
    const xdgConfig = env.XDG_CONFIG_HOME?.trim();
    if (xdgConfig && home === homedir()) return xdgConfig;
    return p.join(home, '.config');
  }
  return p.join(home, 'Library', 'Application Support');
}

/**
 * Default GravityBox persistent state directory.
 * - macOS: ~/Library/Application Support/GravityBox
 * - Linux: $XDG_DATA_HOME/GravityBox (fallback: ~/.local/share/GravityBox)
 * - Windows: %APPDATA%\GravityBox
 */
export function defaultGravityBoxStateDir(
  home: string = homedir(),
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform,
): string {
  const p = pathFor(platform);
  if (platform === 'linux') {
    const xdgData = env.XDG_DATA_HOME?.trim();
    if (xdgData && home === homedir()) return p.join(xdgData, 'GravityBox');
    return p.join(home, '.local', 'share', 'GravityBox');
  }
  return p.join(defaultAppSupportDir(home, env, platform), 'GravityBox');
}

/**
 * Default GravityBox cache directory.
 * - macOS: ~/Library/Caches/GravityBox
 * - Linux: $XDG_CACHE_HOME/GravityBox (fallback: ~/.cache/GravityBox)
 * - Windows: %LOCALAPPDATA%\GravityBox\Cache
 */
export function defaultGravityBoxCacheDir(
  home: string = homedir(),
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform,
): string {
  const p = pathFor(platform);
  if (platform === 'win32') {
    const localAppData = env.LOCALAPPDATA?.trim() || p.join(home, 'AppData', 'Local');
    return p.join(localAppData, 'GravityBox', 'Cache');
  }
  if (platform === 'linux') {
    const xdgCache = env.XDG_CACHE_HOME?.trim();
    if (xdgCache && home === homedir()) return p.join(xdgCache, 'GravityBox');
    return p.join(home, '.cache', 'GravityBox');
  }
  return p.join(home, 'Library', 'Caches', 'GravityBox');
}

/**
 * Default GravityBox log directory.
 * - macOS: ~/Library/Logs/GravityBox
 * - Linux: $XDG_STATE_HOME/GravityBox/logs (fallback: ~/.local/state/GravityBox/logs)
 * - Windows: %LOCALAPPDATA%\GravityBox\Logs
 */
export function defaultGravityBoxLogDir(
  home: string = homedir(),
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform,
): string {
  const p = pathFor(platform);
  if (platform === 'win32') {
    const localAppData = env.LOCALAPPDATA?.trim() || p.join(home, 'AppData', 'Local');
    return p.join(localAppData, 'GravityBox', 'Logs');
  }
  if (platform === 'linux') {
    const xdgState = env.XDG_STATE_HOME?.trim();
    if (xdgState && home === homedir()) return p.join(xdgState, 'GravityBox', 'logs');
    return p.join(home, '.local', 'state', 'GravityBox', 'logs');
  }
  return p.join(home, 'Library', 'Logs', 'GravityBox');
}

/**
 * Default Antigravity profile directory.
 * - macOS: ~/Library/Application Support/<name>
 * - Linux: ~/.config/<name>
 * - Windows: %APPDATA%\<name>
 */
export function defaultAntigravityProfileDir(
  home: string = homedir(),
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform,
  name: string = 'Antigravity',
): string {
  return pathFor(platform).join(defaultAppSupportDir(home, env, platform), name);
}

/**
 * Default trash / fallback quarantine directory.
 * - macOS: ~/.Trash
 * - Linux: $XDG_DATA_HOME/Trash/files (fallback: ~/.local/share/Trash/files)
 * - Windows: %LOCALAPPDATA%\GravityBox\Cache\maintenance-trash
 *   (actual Recycle Bin deletion on Windows uses moveToSystemTrash)
 */
export function defaultTrashDir(
  home: string = homedir(),
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform,
): string {
  const p = pathFor(platform);
  if (platform === 'win32') {
    return p.join(defaultGravityBoxCacheDir(home, env, platform), 'maintenance-trash');
  }
  if (platform === 'linux') {
    const xdgData = env.XDG_DATA_HOME?.trim();
    if (xdgData && home === homedir()) return p.join(xdgData, 'Trash', 'files');
    return p.join(home, '.local', 'share', 'Trash', 'files');
  }
  return p.join(home, '.Trash');
}

/** Candidate Linux Antigravity installation directories in priority order. */
export function linuxAntigravityAppCandidates(
  home: string = homedir(),
  env: NodeJS.ProcessEnv = process.env,
): string[] {
  const candidates: string[] = [];
  const envPath = env.GRAVITYBOX_APP_PATH?.trim();
  if (envPath) candidates.push(envPath);
  candidates.push(
    posix.join(home, '.local', 'share', 'antigravity'),
    '/usr/share/antigravity',
    '/opt/Antigravity',
    '/opt/antigravity',
    '/usr/lib/antigravity',
  );
  return Array.from(new Set(candidates));
}

/**
 * Candidate parent directories where Antigravity may be installed.
 * - macOS: ['/Applications']
 * - Linux: ['/usr/share', '/opt', '/usr/lib', '~/.local/share']
 * - Windows: [%LOCALAPPDATA%\Programs, %ProgramFiles%]
 */
export function defaultAntigravityInstallDirs(
  home: string = homedir(),
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform,
): string[] {
  if (platform === 'linux') {
    return Array.from(new Set([
      posix.join(home, '.local', 'share'),
      '/usr/share',
      '/opt',
      '/usr/lib',
    ]));
  }
  if (platform !== 'win32') {
    return ['/Applications'];
  }
  const p = win32;
  const localAppData = env.LOCALAPPDATA?.trim() || p.join(home, 'AppData', 'Local');
  const programFiles = env.ProgramFiles?.trim() || env.PROGRAMFILES?.trim() || 'C:\\Program Files';
  const raw = [p.join(localAppData, 'Programs'), programFiles];
  const seen = new Set<string>();
  const dirs: string[] = [];
  for (const dir of raw) {
    if (!dir) continue;
    const key = normalizePathForCompare(dir, 'win32');
    if (!seen.has(key)) {
      seen.add(key);
      dirs.push(dir);
    }
  }
  return dirs;
}

/**
 * Default Antigravity installation path.
 * - macOS: /Applications/Antigravity.app
 * - Linux: probes ~/.local/share/antigravity -> /usr/share/antigravity -> /opt/Antigravity -> /opt/antigravity -> /usr/lib/antigravity
 * - Windows: probes %LOCALAPPDATA%\Programs\Antigravity -> %ProgramFiles%\Antigravity
 */
export function defaultAntigravityAppPath(
  home: string = homedir(),
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform,
  existsFn: (path: string) => boolean = existsSync,
): string {
  if (platform === 'linux') {
    const candidates = linuxAntigravityAppCandidates(home, env);
    for (const candidate of candidates) {
      if (existsFn(posix.join(candidate, 'resources', 'app.asar'))) {
        return candidate;
      }
    }
    return candidates[0] ?? posix.join(home, '.local', 'share', 'antigravity');
  }
  if (platform !== 'win32') {
    return '/Applications/Antigravity.app';
  }
  const dirs = defaultAntigravityInstallDirs(home, env, 'win32');
  const candidates = dirs.map((dir) => win32.join(dir, 'Antigravity'));
  for (const candidate of candidates) {
    if (existsFn(win32.join(candidate, 'Antigravity.exe'))) {
      return candidate;
    }
  }
  for (const candidate of candidates) {
    if (existsFn(candidate)) {
      return candidate;
    }
  }
  return candidates[0] ?? win32.join(home, 'AppData', 'Local', 'Programs', 'Antigravity');
}

/** True if `appPath` uses macOS `.app` bundle layout (`Contents/Resources/app.asar`). */
export function isMacAppBundlePath(appPath: string): boolean {
  return appPath.endsWith('.app')
    || existsSync(posix.join(appPath, 'Contents', 'Info.plist'))
    || existsSync(posix.join(appPath, 'Contents', 'Resources'));
}

/**
 * Resolve internal Antigravity bundle layout for macOS (.app), Linux Electron dir, or Windows install dir.
 */
export function antigravityLayout(
  appPath: string,
  platform: NodeJS.Platform = process.platform,
): AntigravityLayout {
  if (platform === 'win32') {
    const p = win32;
    const resourcesDir = p.join(appPath, 'resources');
    return {
      appPath,
      executableName: 'Antigravity.exe',
      executablePath: p.join(appPath, 'Antigravity.exe'),
      resourcesDir,
      asarPath: p.join(resourcesDir, 'app.asar'),
      asarUnpackedPath: p.join(resourcesDir, 'app.asar.unpacked'),
      languageServerPath: p.join(resourcesDir, 'bin', 'language_server.exe'),
      infoPlistPath: null,
      codeResourcesPath: null,
    };
  }
  const p = posix;
  if (platform === 'linux' && !isMacAppBundlePath(appPath)) {
    const resourcesDir = p.join(appPath, 'resources');
    const lowerExec = p.join(appPath, 'antigravity');
    const upperExec = p.join(appPath, 'Antigravity');
    const executableName = existsSync(lowerExec) ? 'antigravity' : (existsSync(upperExec) ? 'Antigravity' : 'antigravity');
    return {
      appPath,
      executableName,
      executablePath: p.join(appPath, executableName),
      resourcesDir,
      asarPath: p.join(resourcesDir, 'app.asar'),
      asarUnpackedPath: p.join(resourcesDir, 'app.asar.unpacked'),
      languageServerPath: p.join(resourcesDir, 'bin', 'language_server'),
      infoPlistPath: null,
      codeResourcesPath: null,
    };
  }
  const resourcesDir = p.join(appPath, 'Contents', 'Resources');
  return {
    appPath,
    executableName: 'Antigravity',
    executablePath: p.join(appPath, 'Contents', 'MacOS', 'Antigravity'),
    resourcesDir,
    asarPath: p.join(resourcesDir, 'app.asar'),
    asarUnpackedPath: p.join(resourcesDir, 'app.asar.unpacked'),
    languageServerPath: p.join(resourcesDir, 'bin', 'language_server'),
    infoPlistPath: p.join(appPath, 'Contents', 'Info.plist'),
    codeResourcesPath: p.join(appPath, 'Contents', '_CodeSignature', 'CodeResources'),
  };
}

/** Resolve platform path to `lsof`. */
export function resolveLsofBinary(platform: NodeJS.Platform = process.platform): string {
  if (platform === 'linux') {
    if (existsSync('/usr/bin/lsof')) return '/usr/bin/lsof';
    if (existsSync('/usr/sbin/lsof')) return '/usr/sbin/lsof';
    return 'lsof';
  }
  return '/usr/sbin/lsof';
}

/** Resolve platform path to `ps`. */
export function resolvePsBinary(): string {
  if (existsSync('/bin/ps')) return '/bin/ps';
  if (existsSync('/usr/bin/ps')) return '/usr/bin/ps';
  return 'ps';
}

/**
 * Normalize a filesystem path for cross-platform comparisons.
 * - Windows: strips extended-length prefix, normalizes separators to '/', strips trailing slash
 *   (except drive/UNC root), and lowercases.
 * - macOS / POSIX: normalizes with posix semantics and strips trailing slash (except '/').
 */
export function normalizePathForCompare(
  p: string,
  platform: NodeJS.Platform = process.platform,
): string {
  if (!p) return '';
  if (platform === 'win32') {
    let cleaned = p;
    if (/^\\\\\?\\UNC\\/i.test(cleaned)) {
      cleaned = '\\\\' + cleaned.slice(8);
    } else if (/^\/\/\?\/UNC\//i.test(cleaned)) {
      cleaned = '//' + cleaned.slice(8);
    } else if (/^\\\\\?\\/.test(cleaned) || /^\/\/\?\//.test(cleaned)) {
      cleaned = cleaned.slice(4);
    }
    let normalized = win32.normalize(cleaned).replaceAll('\\', '/');
    while (normalized.length > 1 && normalized.endsWith('/')) {
      if (/^[a-zA-Z]:\/$/.test(normalized)) break;
      normalized = normalized.slice(0, -1);
    }
    return normalized.toLowerCase();
  }
  let normalized = posix.normalize(p);
  while (normalized.length > 1 && normalized.endsWith('/')) {
    normalized = normalized.slice(0, -1);
  }
  return normalized;
}

/**
 * Compare two paths for equality using platform-appropriate normalization.
 */
export function pathsEqual(
  a: string,
  b: string,
  platform: NodeJS.Platform = process.platform,
): boolean {
  if (!a || !b) return false;
  return normalizePathForCompare(a, platform) === normalizePathForCompare(b, platform);
}

/**
 * Check whether `child` is strictly inside `parent` (not equal to `parent`).
 * Safe against separator differences, Windows case differences, and prefix collisions.
 */
export function isPathUnder(
  child: string,
  parent: string,
  platform: NodeJS.Platform = process.platform,
): boolean {
  const normChild = normalizePathForCompare(child, platform);
  const normParent = normalizePathForCompare(parent, platform);
  if (!normChild || !normParent || normChild === normParent) return false;
  const prefix = normParent.endsWith('/') ? normParent : `${normParent}/`;
  return normChild.startsWith(prefix);
}
