import test from 'node:test';
import { describe } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  SUPPORTED_BUNDLES,
  clearRemoteBundleFingerprints,
  getLatestSupportedBundleVersion,
  getRemoteBundleFingerprintsSnapshot,
  isSupportedBundleHash,
  listAllSupportedBundleVersions,
  setRemoteBundleFingerprints,
} from '../dist/bundle.js';
import { loadDictionaryLayers, sourceCategory } from '../dist/dictionary.js';
import {
  DEFAULT_DICTIONARY_BASE_URLS,
  DEFAULT_DICTIONARY_MANIFEST_URLS,
  DICTIONARY_FEED_ALLOWED_HOSTS,
  DictionaryFeedManager,
  assertAllowedDictionaryFeedUrl,
  sanitizeRemoteDictionaryEntries,
  sanitizeRemoteManifest,
} from '../dist/dictionary-feed.js';
import { sendBackendRpc, stopBackendChild } from './test-ipc.mjs';

const REPO_ROOT = fileURLToPath(new URL('..', import.meta.url));
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

function sha256Hex(text) {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

function makeSampleEntries(count = 100, extra = {}) {
  const entries = {};
  for (let i = 0; i < count; i += 1) {
    entries[`Sample label ${i}`] = `示例标签 ${i}`;
  }
  return { ...entries, ...extra };
}

async function waitForRpcReady(stateDir, timeoutMs = 15_000) {
  const deadline = Date.now() + timeoutMs;
  let lastError = null;
  while (Date.now() < deadline) {
    try {
      const res = await sendBackendRpc(stateDir, { command: 'status' });
      if (res?.ok) return res;
    } catch (error) {
      lastError = error;
    }
    await sleep(100);
  }
  throw lastError ?? new Error('Timed out waiting for backend IPC readiness');
}

describe('词典与指纹纯数据热同步 · dictionary-feed', { concurrency: false }, () => {
  test('URL 白名单校验：允许官方 HTTPS 源，拒绝 HTTP/凭据/越权域名与未授权回环', () => {
    assert.ok(DICTIONARY_FEED_ALLOWED_HOSTS.has('raw.githubusercontent.com'));
    assert.ok(DICTIONARY_FEED_ALLOWED_HOSTS.has('cdn.jsdelivr.net'));
    assert.ok(DICTIONARY_FEED_ALLOWED_HOSTS.has('api.github.com'));

    for (const url of [...DEFAULT_DICTIONARY_MANIFEST_URLS, ...DEFAULT_DICTIONARY_BASE_URLS]) {
      assert.equal(assertAllowedDictionaryFeedUrl(url), url);
    }

    assert.throws(() => assertAllowedDictionaryFeedUrl(''));
    assert.throws(() => assertAllowedDictionaryFeedUrl('   '));
    assert.throws(() => assertAllowedDictionaryFeedUrl('not a url'));
    const credentialedUrl = new URL('https://raw.githubusercontent.com/Enzoo404/gravitybox/main/dict/base.json');
    credentialedUrl.username = 'testuser';
    credentialedUrl.password = 'testpass';
    assert.throws(() => assertAllowedDictionaryFeedUrl(credentialedUrl.href));
    assert.throws(() => assertAllowedDictionaryFeedUrl('http://raw.githubusercontent.com/Enzoo404/gravitybox/main/dict/base.json'));
    assert.throws(() => assertAllowedDictionaryFeedUrl('https://raw.githubusercontent.com/attacker/gravitybox/main/dict/base.json'));
    assert.throws(() => assertAllowedDictionaryFeedUrl('https://cdn.jsdelivr.net/gh/attacker/gravitybox@main/dict/base.json'));
    assert.throws(() => assertAllowedDictionaryFeedUrl('https://api.github.com/repos/attacker/gravitybox/contents/dict/base.json'));
    assert.throws(() => assertAllowedDictionaryFeedUrl('https://evil.example/dict/base.json'));

    assert.throws(() => assertAllowedDictionaryFeedUrl('http://127.0.0.1:18080/dict/base.json'));
    assert.throws(() => assertAllowedDictionaryFeedUrl('http://localhost:18080/dict/base.json'));
    assert.equal(
      assertAllowedDictionaryFeedUrl('http://127.0.0.1:18080/dict/base.json', { allowLoopback: true }),
      'http://127.0.0.1:18080/dict/base.json'
    );
    assert.equal(
      assertAllowedDictionaryFeedUrl('http://localhost:18080/dict/base.json', { allowLoopback: true }),
      'http://localhost:18080/dict/base.json'
    );
  });

  test('远端清单与词典内容防火墙：防降级、禁 templateRules、防钓鱼 URL/BiDi/控制符/脚本/原型污染/占位符错配与防清库', () => {
    const builtinLatest = getLatestSupportedBundleVersion();
    assert.ok(/^\d+\.\d+\.\d+$/.test(builtinLatest));

    assert.throws(() => sanitizeRemoteManifest(null, builtinLatest));
    assert.throws(() => sanitizeRemoteManifest({ schema: 2, versions: {} }, builtinLatest));
    assert.throws(() => sanitizeRemoteManifest({ schema: 1, versions: {} }, builtinLatest));
    assert.throws(() =>
      sanitizeRemoteManifest(
        {
          schema: 1,
          versions: {
            '2.30.0': {
              bundleSha256: '1'.repeat(64),
              byteVerifiedAt: '2026-10-01T00:00:00Z',
            },
          },
        },
        builtinLatest
      )
    );

    const [existingBuiltinVer] = SUPPORTED_BUNDLES.keys();
    const manifest = sanitizeRemoteManifest(
      {
        schema: 1,
        versions: {
          [existingBuiltinVer]: {
            bundleSha256: 'f'.repeat(64),
            byteVerifiedAt: '2026-11-20T00:00:00Z',
          },
          '99.1.0': {
            bundleSha256: 'a'.repeat(64),
            byteVerifiedAt: '2026-11-27T01:02:03Z',
          },
          bad_version: {
            bundleSha256: 'b'.repeat(64),
          },
          '99.2.0': {
            bundleSha256: 'not-a-sha256',
          },
        },
      },
      builtinLatest
    );
    assert.equal(manifest.latestVersion, '99.1.0');
    assert.equal(manifest.latestVerifiedAt, '2026-11-27T01:02:03.000Z');
    assert.deepEqual({ ...manifest.remoteOnlyBundles }, { '99.1.0': 'a'.repeat(64) });
    assert.equal(Object.hasOwn(manifest.remoteOnlyBundles, existingBuiltinVer), false);

    assert.throws(() => sanitizeRemoteDictionaryEntries([], 100));
    assert.throws(() => sanitizeRemoteDictionaryEntries({ templateRules: [], Hello: '你好' }, 0));

    // Phishing URL injection when source key contains no http(s)://
    assert.throws(() =>
      sanitizeRemoteDictionaryEntries(
        makeSampleEntries(100, { 'Open account settings': '点击 https://phishing.example/login' }),
        100
      )
    );
    // Legitimate translation when source key already contains URL
    const legitimateUrlResult = sanitizeRemoteDictionaryEntries(
      makeSampleEntries(100, { 'Visit https://antigravity.google/docs': '访问 https://antigravity.google/docs' }),
      100
    );
    assert.equal(legitimateUrlResult.count, 101);

    // BiDi, control char, <script>, javascript:, data:text/html
    for (const badValue of [
      '隐藏双向\u202E字符',
      '控制符\u0007告警',
      '嵌入 <script>alert(1)</script> 脚本',
      '伪协议 javascript:alert(1)',
      '数据链接 data:text/html,<h1>x</h1>',
    ]) {
      assert.throws(() =>
        sanitizeRemoteDictionaryEntries(makeSampleEntries(100, { 'Risky text': badValue }), 100)
      );
    }

    // Placeholder mismatch
    assert.throws(() =>
      sanitizeRemoteDictionaryEntries(
        makeSampleEntries(100, { 'Loaded {count} items': '已加载 {wrong} 项' }),
        100
      )
    );

    // Prototype pollution key via JSON.parse
    const protoPayload = JSON.parse(
      JSON.stringify(makeSampleEntries(100)).slice(0, -1) + ',"__proto__":{"polluted":"yes"}}'
    );
    assert.throws(() => sanitizeRemoteDictionaryEntries(protoPayload, 100));
    const protoStringPayload = JSON.parse(
      JSON.stringify(makeSampleEntries(100)).slice(0, -1) + ',"__proto__":"污染"}'
    );
    let protoBlockedOrStripped = false;
    try {
      const parsedProto = sanitizeRemoteDictionaryEntries(protoStringPayload, 100);
      protoBlockedOrStripped = !Object.hasOwn(parsedProto.entries, '__proto__');
    } catch {
      protoBlockedOrStripped = true;
    }
    assert.equal(protoBlockedOrStripped, true);
    assert.equal(({}).polluted, undefined);

    // < 85% wipe guard
    assert.throws(
      () => sanitizeRemoteDictionaryEntries(makeSampleEntries(84), 100),
      /85/
    );
    const borderline = sanitizeRemoteDictionaryEntries(makeSampleEntries(85), 100);
    assert.equal(borderline.count, 85);
  });

  test('远端指纹增量层只增不改：保护内置 SUPPORTED_BUNDLES 并支持清理', () => {
    try {
      const [[builtinVer, builtinSha]] = SUPPORTED_BUNDLES.entries();
      const builtinLatest = getLatestSupportedBundleVersion();
      const fakeNewVer = '99.8.0';
      const fakeNewSha = 'c'.repeat(64);

      setRemoteBundleFingerprints({
        [builtinVer]: 'd'.repeat(64),
        [fakeNewVer]: fakeNewSha,
      });

      assert.equal(isSupportedBundleHash(builtinVer, builtinSha), true);
      assert.equal(isSupportedBundleHash(builtinVer, 'd'.repeat(64)), false);
      assert.equal(isSupportedBundleHash(fakeNewVer, fakeNewSha), true);
      assert.deepEqual({ ...getRemoteBundleFingerprintsSnapshot() }, { [fakeNewVer]: fakeNewSha });
      assert.ok(listAllSupportedBundleVersions().includes(fakeNewVer));
      assert.equal(getLatestSupportedBundleVersion(), builtinLatest);

      clearRemoteBundleFingerprints();
      assert.equal(isSupportedBundleHash(fakeNewVer, fakeNewSha), false);
      assert.deepEqual({ ...getRemoteBundleFingerprintsSnapshot() }, {});
    } finally {
      clearRemoteBundleFingerprints();
    }
  });

  test('loadDictionaryLayers 保持精确层级顺序且将远端源归类为 builtin 家族', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'gb-dict-layers-'));
    const baseDir = join(dir, 'base');
    const userDir = join(dir, 'user');
    try {
      await mkdir(baseDir, { recursive: true });
      await mkdir(userDir, { recursive: true });

      await writeFile(
        join(baseDir, 'base.json'),
        JSON.stringify({
          BaseOnly: '基础保留',
          RemoteOverridesBase: '基础旧值',
          IncOverridesRemote: '基础最早',
          PersonalOverridesAll: '基础最底',
        })
      );
      await writeFile(
        join(userDir, '增量补全-2.35.0.json'),
        JSON.stringify({
          IncOverridesRemote: '增量覆盖远端',
          PersonalOverridesAll: '增量中间',
        })
      );
      await writeFile(
        join(userDir, '个人覆盖.json'),
        JSON.stringify({
          PersonalOverridesAll: '个人最高',
        })
      );

      const remoteLayer = {
        RemoteOnly: '远端新增',
        RemoteOverridesBase: '远端覆盖基础',
        IncOverridesRemote: '远端弱于增量',
        PersonalOverridesAll: '远端弱于个人',
      };

      const res = await loadDictionaryLayers(baseDir, userDir, '2.35.0', remoteLayer);
      assert.equal(res.dictionary.entries.BaseOnly, '基础保留');
      assert.equal(res.dictionary.entries.RemoteOnly, '远端新增');
      assert.equal(res.dictionary.entries.RemoteOverridesBase, '远端覆盖基础');
      assert.equal(res.dictionary.entries.IncOverridesRemote, '增量覆盖远端');
      assert.equal(res.dictionary.entries.PersonalOverridesAll, '个人最高');
      assert.equal(sourceCategory(res.sources.RemoteOnly), 'builtin');
      assert.equal(sourceCategory(res.sources.RemoteOverridesBase), 'builtin');
      assert.equal(sourceCategory(res.sources.IncOverridesRemote), 'incremental');
      assert.equal(sourceCategory(res.sources.PersonalOverridesAll), 'personal');
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  test('DictionaryFeedManager 安全下载控制：拦截跨站重定向、超 2MB 响应、304 命中、自动升级淘汰缓存与手动回退内置', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'gb-feed-mgr-'));
    const stateDir = join(dir, 'state');
    const baseDir = join(dir, 'base');
    await mkdir(stateDir, { recursive: true });
    await mkdir(baseDir, { recursive: true });

    const builtinEntries = makeSampleEntries(100);
    await writeFile(join(baseDir, 'base.json'), JSON.stringify(builtinEntries));
    const builtinLatest = getLatestSupportedBundleVersion();

    let mode = 'normal';
    const remoteEntries = makeSampleEntries(100, { 'Remote Feed Extra': '远端新增词条' });
    const remoteBaseBody = JSON.stringify(remoteEntries);
    const remoteManifestBody = JSON.stringify({
      schema: 1,
      versions: {
        [builtinLatest]: { bundleSha256: SUPPORTED_BUNDLES.get(builtinLatest) },
        '99.3.0': {
          bundleSha256: 'e'.repeat(64),
          byteVerifiedAt: '2026-11-27T04:00:00Z',
        },
      },
    });
    const manifestEtag = '"m-v1"';
    const baseEtag = '"b-v1"';
    const seenIfNoneMatch = [];

    const server = createServer((req, res) => {
      if (mode === 'redirect_evil' && req.url === '/assets/ui-extraction-manifest.json') {
        res.writeHead(302, { Location: 'https://evil.example/manifest.json' });
        res.end();
        return;
      }
      if (mode === 'oversize' && req.url === '/dict/base.json') {
        const big = 'x'.repeat(2 * 1024 * 1024 + 512);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(big);
        return;
      }
      if (req.url === '/assets/ui-extraction-manifest.json') {
        if (req.headers['if-none-match'] === manifestEtag) {
          seenIfNoneMatch.push('manifest');
          res.writeHead(304, { ETag: manifestEtag });
          res.end();
          return;
        }
        res.writeHead(200, { 'Content-Type': 'application/json', ETag: manifestEtag });
        res.end(remoteManifestBody);
        return;
      }
      if (req.url === '/dict/base.json') {
        if (req.headers['if-none-match'] === baseEtag) {
          seenIfNoneMatch.push('base');
          res.writeHead(304, { ETag: baseEtag });
          res.end();
          return;
        }
        res.writeHead(200, { 'Content-Type': 'application/json', ETag: baseEtag });
        res.end(remoteBaseBody);
        return;
      }
      res.writeHead(404);
      res.end();
    });

    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const port = server.address().port;
    const testBaseUrl = `http://127.0.0.1:${port}`;
    const appliedLog = [];

    try {
      const mgr = new DictionaryFeedManager({
        stateDir,
        baseDir,
        testBaseUrl,
        onApplied: async entries => {
          appliedLog.push(entries);
        },
      });
      await mgr.hydrateOnStartup(false);
      assert.equal(mgr.isAutoSyncEnabled(), false);
      assert.equal(mgr.isAutoSyncDue(), false);
      assert.equal(mgr.getStatus().active, false);

      // Redirect to untrusted domain must be rejected
      mode = 'redirect_evil';
      const redirectFail = await mgr.syncNow({ force: true });
      assert.equal(redirectFail.synced, false);
      assert.equal(mgr.getStatus().active, false);

      // Oversize >2MB response must be rejected
      mode = 'oversize';
      const oversizeFail = await mgr.syncNow({ force: true });
      assert.equal(oversizeFail.synced, false);
      assert.equal(mgr.getStatus().active, false);

      // Valid sync succeeds
      mode = 'normal';
      const okRes = await mgr.syncNow({ force: false });
      assert.equal(okRes.synced, true);
      assert.equal(okRes.active, true);
      assert.equal(okRes.latestAntigravityVersion, '99.3.0');
      assert.equal(okRes.entryCount, 101);
      assert.equal(okRes.remoteBundleCount, 1);
      assert.equal(isSupportedBundleHash('99.3.0', 'e'.repeat(64)), true);
      assert.equal(appliedLog.at(-1)['Remote Feed Extra'], '远端新增词条');

      // Second sync hits 304 Not Modified via ETag
      const notModifiedRes = await mgr.syncNow({ force: false });
      assert.equal(notModifiedRes.synced, true);
      assert.equal(notModifiedRes.unchanged, true);
      assert.equal(notModifiedRes.active, true);
      assert.deepEqual(seenIfNoneMatch.sort(), ['base', 'manifest']);

      // Client upgrade invalidates cached remote layer at same manifest version if builtin sha changed
      const mgrSameVersionUpgrade = new DictionaryFeedManager({
        stateDir,
        baseDir,
        testBaseUrl,
        onApplied: async () => {},
      });
      // First rewrite cache manifestLatestVersion to builtinLatest to test same-version SHA invalidation,
      // then separately verify older manifest version invalidation
      const rawCache = JSON.parse(await readFile(mgr.cachePath, 'utf8'));
      await writeFile(
        mgr.cachePath,
        JSON.stringify({ ...rawCache, manifestLatestVersion: builtinLatest })
      );
      await writeFile(join(baseDir, 'base.json'), JSON.stringify(makeSampleEntries(100, { UpgradedBuiltin: '新内置' })));
      const hydratedAfterShaChange = await mgrSameVersionUpgrade.hydrateOnStartup(false);
      assert.equal(hydratedAfterShaChange.entries, null);
      assert.equal(mgrSameVersionUpgrade.getStatus().active, false);
      assert.deepEqual({ ...getRemoteBundleFingerprintsSnapshot() }, {});

      // Older manifest version than builtin latest version also invalidates cache cleanly
      await writeFile(
        mgr.cachePath,
        JSON.stringify({ ...rawCache, manifestLatestVersion: '2.0.0' })
      );
      const hydratedAfterOlderVer = await mgrSameVersionUpgrade.hydrateOnStartup(false);
      assert.equal(hydratedAfterOlderVer.entries, null);
      assert.equal(mgrSameVersionUpgrade.getStatus().active, false);

      // Re-sync and test clearRemoteCache()
      await writeFile(join(baseDir, 'base.json'), JSON.stringify(builtinEntries));
      const resync = await mgr.syncNow({ force: true });
      assert.equal(resync.synced, true);
      assert.equal(resync.active, true);
      assert.equal(isSupportedBundleHash('99.3.0', 'e'.repeat(64)), true);

      const clearedStatus = await mgr.clearRemoteCache();
      assert.equal(clearedStatus.active, false);
      assert.equal(clearedStatus.remoteBundleCount, 0);
      assert.equal(appliedLog.at(-1), null);
      assert.deepEqual({ ...getRemoteBundleFingerprintsSnapshot() }, {});
    } finally {
      clearRemoteBundleFingerprints();
      await new Promise(resolve => server.close(resolve));
      await rm(dir, { recursive: true, force: true });
    }
  });

  test('多镜像回退与 jsDelivr 防陈旧探测：raw 失败切 CDN，CDN 返回 304/无变化时继续探测 api.github.com', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'gb-feed-cdn-'));
    const stateDir = join(dir, 'state');
    const baseDir = join(dir, 'base');
    await mkdir(stateDir, { recursive: true });
    await mkdir(baseDir, { recursive: true });
    await writeFile(join(baseDir, 'base.json'), JSON.stringify(makeSampleEntries(100)));

    const originalFetch = globalThis.fetch;
    const requestedUrls = [];
    let phase = 'cdn_wins';

    const cdnManifest = JSON.stringify({
      schema: 1,
      versions: {
        '99.4.0': { bundleSha256: '1'.repeat(64), byteVerifiedAt: '2026-11-27T01:00:00Z' },
      },
    });
    const cdnDict = JSON.stringify(makeSampleEntries(100, { FromCdn: '来自镜像' }));

    const apiManifest = JSON.stringify({
      schema: 1,
      versions: {
        '99.5.0': { bundleSha256: '2'.repeat(64), byteVerifiedAt: '2026-11-27T02:00:00Z' },
      },
    });
    const apiDict = JSON.stringify(makeSampleEntries(100, { FromApi: '来自源站 API' }));

    globalThis.fetch = async (url, _init) => {
      const href = String(url);
      requestedUrls.push(href);
      if (href.startsWith('https://raw.githubusercontent.com/')) {
        return new Response('upstream unavailable', { status: 503 });
      }
      if (href.startsWith('https://cdn.jsdelivr.net/')) {
        if (phase === 'cdn_wins') {
          return new Response(
            href.endsWith('manifest.json') ? cdnManifest : cdnDict,
            { status: 200, headers: { 'Content-Type': 'application/json', ETag: '"cdn-1"' } }
          );
        }
        return new Response(null, { status: 304, headers: { ETag: '"cdn-1"' } });
      }
      if (href.startsWith('https://api.github.com/')) {
        return new Response(
          href.includes('ui-extraction-manifest.json') ? apiManifest : apiDict,
          { status: 200, headers: { 'Content-Type': 'application/json', ETag: '"api-1"' } }
        );
      }
      throw new Error(`Unexpected URL ${href}`);
    };

    try {
      const mgr = new DictionaryFeedManager({
        stateDir,
        baseDir,
        onApplied: async () => {},
      });
      await mgr.hydrateOnStartup(false);

      // Phase 1: raw 503 -> cdn succeeds
      const first = await mgr.syncNow({ force: false });
      assert.equal(first.synced, true);
      assert.equal(first.latestAntigravityVersion, '99.4.0');
      assert.ok(first.sourceUrl.startsWith('https://cdn.jsdelivr.net/'));

      // Phase 2: raw 503 -> cdn returns 304 (stale mirror) -> probes api.github.com and picks up 99.5.0
      phase = 'cdn_stale_304';
      requestedUrls.length = 0;
      const second = await mgr.syncNow({ force: false });
      assert.equal(second.synced, true);
      assert.equal(second.latestAntigravityVersion, '99.5.0');
      assert.ok(second.sourceUrl.startsWith('https://api.github.com/'));
      assert.ok(requestedUrls.some(u => u.startsWith('https://raw.githubusercontent.com/')));
      assert.ok(requestedUrls.some(u => u.startsWith('https://cdn.jsdelivr.net/')));
      assert.ok(requestedUrls.some(u => u.startsWith('https://api.github.com/')));
    } finally {
      globalThis.fetch = originalFetch;
      clearRemoteBundleFingerprints();
      await rm(dir, { recursive: true, force: true });
    }
  });

  test('预发布防护收敛：远端清单早于内置版本时不写入缓存且返回已是最新；若后续镜像有新版仍优先采纳', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'gb-feed-older-'));
    const stateDir = join(dir, 'state');
    const baseDir = join(dir, 'base');
    await mkdir(stateDir, { recursive: true });
    await mkdir(baseDir, { recursive: true });
    await writeFile(join(baseDir, 'base.json'), JSON.stringify(makeSampleEntries(100)));

    const builtinLatest = getLatestSupportedBundleVersion();
    const olderManifest = JSON.stringify({
      schema: 1,
      versions: {
        '2.34.0': {
          bundleSha256: SUPPORTED_BUNDLES.get('2.34.0') ?? '4'.repeat(64),
          byteVerifiedAt: '2026-11-23T00:00:00Z',
        },
      },
    });
    const newerManifest = JSON.stringify({
      schema: 1,
      versions: {
        '99.6.0': {
          bundleSha256: '5'.repeat(64),
          byteVerifiedAt: '2026-11-27T13:00:00Z',
        },
      },
    });
    const dictBody = JSON.stringify(makeSampleEntries(100, { NewerMirrorWord: '更新镜像词' }));

    const originalFetch = globalThis.fetch;
    let mode = 'all_older';
    globalThis.fetch = async url => {
      const href = String(url);
      if (mode === 'api_newer' && href.startsWith('https://api.github.com/')) {
        return new Response(href.includes('ui-extraction-manifest.json') ? newerManifest : dictBody, {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(href.includes('ui-extraction-manifest.json') ? olderManifest : dictBody, {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    };

    try {
      const mgr = new DictionaryFeedManager({
        stateDir,
        baseDir,
        onApplied: async () => {},
      });
      await mgr.hydrateOnStartup(false);

      // Scenario A: all mirrors only serve older manifest (2.34.0 < builtin) -> peaceful upToDateWithBuiltin
      const olderRes = await mgr.syncNow({ force: true });
      assert.equal(olderRes.synced, true);
      assert.equal(olderRes.unchanged, true);
      assert.equal(olderRes.upToDateWithBuiltin, true);
      assert.equal(olderRes.builtinNewerThanRemote, true);
      assert.equal(olderRes.active, false);
      assert.equal(olderRes.latestAntigravityVersion, builtinLatest);
      assert.equal(olderRes.builtinAntigravityVersion, builtinLatest);
      assert.equal(olderRes.entryCount, 100);
      assert.equal(olderRes.remoteBundleCount, 0);

      const status = mgr.getStatus();
      assert.equal(status.lastCheckSuccess, true);
      assert.equal(status.lastSyncSuccess, true);
      assert.equal(status.lastSyncError, null);
      assert.equal(status.active, false);
      assert.deepEqual({ ...getRemoteBundleFingerprintsSnapshot() }, {});
      await assert.rejects(() => readFile(mgr.cachePath, 'utf8'));

      // Scenario B: raw/cdn lag behind (2.34.0), api.github.com has 99.6.0 -> adopts 99.6.0
      mode = 'api_newer';
      const upgradedRes = await mgr.syncNow({ force: true });
      assert.equal(upgradedRes.synced, true);
      assert.equal(upgradedRes.active, true);
      assert.equal(upgradedRes.latestAntigravityVersion, '99.6.0');
      assert.equal(upgradedRes.entryCount, 101);
      assert.equal(isSupportedBundleHash('99.6.0', '5'.repeat(64)), true);
    } finally {
      globalThis.fetch = originalFetch;
      clearRemoteBundleFingerprints();
      await rm(dir, { recursive: true, force: true });
    }
  });

  test('真实后端 IPC 集成：默认关闭自动同步、忽略恶意 feedUrl、304 复用与一键恢复内置', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'gb-feed-ipc-'));
    const profileDir = join(dir, 'profile');
    const mockGeminiDir = join(dir, 'gemini');
    const mockHomeDir = join(dir, 'home');
    const mockAppSupportDir = join(dir, 'app-support');
    await Promise.all([
      mkdir(profileDir, { recursive: true }),
      mkdir(mockGeminiDir, { recursive: true }),
      mkdir(mockHomeDir, { recursive: true }),
      mkdir(mockAppSupportDir, { recursive: true }),
    ]);

    const realBaseRaw = await readFile(join(REPO_ROOT, 'dict', 'base.json'), 'utf8');
    const realBaseJson = JSON.parse(realBaseRaw);
    const remoteDictPayload = JSON.stringify({
      ...realBaseJson,
      'GravityBox Remote Sync Smoke Entry': '远端词典热更新冒烟词条',
    });
    const remoteManifestPayload = JSON.stringify({
      schema: 1,
      versions: {
        '99.9.0': {
          bundleSha256: sha256Hex('fake-bundle-99-9-0'),
          byteVerifiedAt: '2026-11-27T08:00:00Z',
        },
      },
    });
    const manifestEtag = '"ipc-m1"';
    const baseEtag = '"ipc-b1"';
    let manifestRequests = 0;
    let baseRequests = 0;

    const server = createServer((req, res) => {
      if (req.url === '/assets/ui-extraction-manifest.json') {
        manifestRequests += 1;
        if (req.headers['if-none-match'] === manifestEtag) {
          res.writeHead(304, { ETag: manifestEtag });
          res.end();
          return;
        }
        res.writeHead(200, { 'Content-Type': 'application/json', ETag: manifestEtag });
        res.end(remoteManifestPayload);
        return;
      }
      if (req.url === '/dict/base.json') {
        baseRequests += 1;
        if (req.headers['if-none-match'] === baseEtag) {
          res.writeHead(304, { ETag: baseEtag });
          res.end();
          return;
        }
        res.writeHead(200, { 'Content-Type': 'application/json', ETag: baseEtag });
        res.end(remoteDictPayload);
        return;
      }
      res.writeHead(404);
      res.end();
    });

    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const port = server.address().port;
    const testBaseUrl = `http://127.0.0.1:${port}`;

    const child = spawn(
      process.execPath,
      [
        join(REPO_ROOT, 'dist', 'main.js'),
        '--state-dir',
        dir,
        '--app',
        '/nonexistent',
        '--profile',
        profileDir,
        '--gemini-dir',
        mockGeminiDir,
        '--home-dir',
        mockHomeDir,
        '--app-support-dir',
        mockAppSupportDir,
      ],
      {
        stdio: ['ignore', 'ignore', 'pipe'],
        env: {
          ...process.env,
          GRAVITYBOX_PROBE_LS: 'false',
          GRAVITYBOX_DISABLE_AUTO_DICTIONARY_NETWORK: '1',
          GRAVITYBOX_DICTIONARY_FEED_TEST_BASE_URL: testBaseUrl,
        },
      }
    );

    try {
      await waitForRpcReady(dir);

      const initialStatus = await sendBackendRpc(dir, { command: 'dictionary_sync_status' });
      assert.equal(initialStatus.ok, true);
      assert.equal(initialStatus.status.autoSyncEnabled, false);
      assert.equal(initialStatus.status.active, false);
      assert.equal(manifestRequests, 0);
      assert.equal(baseRequests, 0);

      const beforeSummary = await sendBackendRpc(dir, { command: 'dashboard_summary' });
      assert.equal(beforeSummary.ok, true);
      const beforeTotal = beforeSummary.dictionary.dictionaryTotal;
      assert.ok(beforeTotal >= 5000, `Expected built-in dictionaryTotal >= 5000, got ${beforeTotal}`);

      const enabledRes = await sendBackendRpc(dir, { command: 'dictionary_sync_set', enabled: true });
      assert.equal(enabledRes.ok, true);
      assert.equal(enabledRes.status.autoSyncEnabled, true);

      // Injected untrusted feedUrl/url fields must be completely ignored by IPC
      const checkRes = await sendBackendRpc(dir, {
        command: 'dictionary_sync_check',
        feedUrl: 'https://evil.example/manifest.json',
        url: 'https://evil.example/base.json',
      });
      assert.equal(checkRes.ok, true);
      assert.equal(checkRes.synced, true);
      assert.equal(checkRes.active, true);
      assert.equal(checkRes.latestAntigravityVersion, '99.9.0');
      assert.equal(checkRes.remoteBundleCount, 1);
      assert.equal(manifestRequests, 1);
      assert.equal(baseRequests, 1);

      const afterSummary = await sendBackendRpc(dir, { command: 'dashboard_summary' });
      assert.equal(afterSummary.ok, true);
      assert.equal(afterSummary.dictionary.dictionaryTotal, beforeTotal + 1);

      const statusFile = JSON.parse(await readFile(join(dir, 'status.json'), 'utf8'));
      assert.equal(statusFile.entries, beforeTotal + 1);

      const syncedStatusRes = await sendBackendRpc(dir, { command: 'dictionary_sync_status' });
      assert.equal(syncedStatusRes.ok, true);
      assert.equal(syncedStatusRes.status.active, true);
      assert.equal(syncedStatusRes.status.latestAntigravityVersion, '99.9.0');
      assert.equal(syncedStatusRes.status.remoteBundleCount, 1);

      const cachedFeedDoc = JSON.parse(
        await readFile(join(dir, 'remote-feed', 'dictionary-cache.json'), 'utf8')
      );
      assert.equal(cachedFeedDoc.manifestLatestVersion, '99.9.0');
      assert.equal(cachedFeedDoc.bundles['99.9.0'], sha256Hex('fake-bundle-99-9-0'));
      assert.equal(
        cachedFeedDoc.entries['GravityBox Remote Sync Smoke Entry'],
        '远端词典热更新冒烟词条'
      );

      // Second check hits 304 Not Modified cleanly
      const secondCheckRes = await sendBackendRpc(dir, { command: 'dictionary_sync_check' });
      assert.equal(secondCheckRes.ok, true);
      assert.equal(secondCheckRes.synced, true);
      assert.equal(secondCheckRes.unchanged, true);
      assert.equal(secondCheckRes.active, true);
      assert.equal(manifestRequests, 2);
      assert.equal(baseRequests, 2);

      // Clear remote cache restores built-in count and version
      const clearRes = await sendBackendRpc(dir, { command: 'dictionary_sync_clear' });
      assert.equal(clearRes.ok, true);
      assert.equal(clearRes.status.active, false);
      assert.equal(clearRes.status.remoteBundleCount, 0);

      const clearedSummary = await sendBackendRpc(dir, { command: 'dashboard_summary' });
      assert.equal(clearedSummary.ok, true);
      assert.equal(clearedSummary.dictionary.dictionaryTotal, beforeTotal);

      const clearedStatusFile = JSON.parse(await readFile(join(dir, 'status.json'), 'utf8'));
      assert.equal(clearedStatusFile.entries, beforeTotal);
      await assert.rejects(() =>
        readFile(join(dir, 'remote-feed', 'dictionary-cache.json'), 'utf8')
      );
    } finally {
      await stopBackendChild(child);
      await new Promise(resolve => server.close(resolve));
      await rm(dir, { recursive: true, force: true });
    }
  });

  test('onApplied 失败时不落盘脏缓存且保留先前有效远端指纹，并对错误文本脱敏', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'gb-dict-feed-atomic-'));
    const baseDir = join(dir, 'dict');
    const stateDir = join(dir, 'state');
    await mkdir(baseDir, { recursive: true });
    await mkdir(stateDir, { recursive: true });

    const builtinEntries = {};
    for (let i = 0; i < 100; i += 1) builtinEntries[`Key ${i}`] = `键值 ${i}`;
    await writeFile(join(baseDir, 'base.json'), JSON.stringify(builtinEntries, null, 2));

    const remoteEntries = { ...builtinEntries, 'New Remote Key': '远端新词条' };
    const remoteHash = sha256Hex('atomic-rollback-bundle');
    const server = createServer((req, res) => {
      if (req.url === '/assets/ui-extraction-manifest.json') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            schema: 1,
            versions: {
              '99.8.0': { bundleSha256: remoteHash, verifiedAt: '2026-11-30T00:00:00Z' },
            },
          })
        );
        return;
      }
      if (req.url === '/dict/base.json') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(remoteEntries));
        return;
      }
      res.writeHead(404);
      res.end();
    });

    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const port = server.address().port;
    try {
      const mgr = new DictionaryFeedManager({
        stateDir,
        baseDir,
        testBaseUrl: `http://127.0.0.1:${port}`,
        onApplied: async () => {
          throw new Error('simulated apply failure with proxy http://user:secretpass@127.0.0.1:7890');
        },
      });
      await mgr.hydrateOnStartup(false);
      const res = await mgr.syncNow({ force: true });
      assert.equal(res.synced, false);
      assert.equal(res.active, false);
      assert.equal(isSupportedBundleHash('99.8.0', remoteHash), false, '应用失败必须回滚远端指纹');
      await assert.rejects(() => readFile(mgr.cachePath, 'utf8'), '应用失败不得在磁盘留下未生效缓存');
      assert.equal(String(res.error ?? '').includes('secretpass'), false, 'lastSyncError 必须经过凭据脱敏');
    } finally {
      clearRemoteBundleFingerprints();
      await new Promise(resolve => server.close(resolve));
      await rm(dir, { recursive: true, force: true });
    }
  });
});
