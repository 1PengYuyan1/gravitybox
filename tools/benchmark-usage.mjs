import { mkdtemp, rm, writeFile, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { performance, monitorEventLoopDelay } from 'node:perf_hooks';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { UsageLedger } from '../dist/usage-ledger.js';
import { UsageStatsManager } from '../dist/usage.js';

export function parseBenchmarkArgs(argv = process.argv.slice(2)) {
  const counts = [];
  let outPath = null;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--out') {
      const next = argv[i + 1];
      if (next === undefined || next === '' || next.startsWith('--')) {
        throw new Error('参数 --out 缺少有效输出路径');
      }
      outPath = next;
      i += 1;
      continue;
    }
    if (arg.startsWith('--out=')) {
      const val = arg.slice('--out='.length);
      if (!val || val.startsWith('--')) {
        throw new Error('参数 --out 缺少有效输出路径');
      }
      outPath = val;
      continue;
    }
    if (arg.startsWith('-')) {
      throw new Error(`不支持的参数：${arg}`);
    }
    if (/^\d+$/.test(arg)) {
      const parsed = Number(arg);
      if (!Number.isSafeInteger(parsed) || parsed <= 0) {
        throw new Error(`无效的压测条数：${arg}`);
      }
      counts.push(parsed);
      continue;
    }
    throw new Error(`无效的参数：${arg}`);
  }
  if (!counts.length) counts.push(10000, 100000, 1000000);
  return { counts, outPath };
}

async function main() {
  const { counts, outPath } = parseBenchmarkArgs(process.argv.slice(2));
  const results = [];
  for (const count of counts) {
    const directory = await mkdtemp(join(tmpdir(), 'gb-ledger-benchmark-'));
    const delay = monitorEventLoopDelay({ resolution: 10 });
    try {
      const ledger = new UsageLedger(directory), now = Math.floor(Date.now() / 1000), batchSize = 5000;
      delay.enable();
      const start = performance.now();
      for (let offset = 0; offset < count; offset += batchSize) {
        const batch = Array.from({ length: Math.min(batchSize, count - offset) }, (_, j) => {
          const index = offset + j;
          return { event_key: index.toString(16).padStart(64, '0'), source_id: 'benchmark', generation_index: index, model: 'benchmark-model', input_tokens: 1, output_tokens: 2, cached_tokens: 3, total_tokens: 6, timestamp_seconds: now - 3, account_confidence: 'unknown' };
        });
        await ledger.save(batch);
      }
      const seededMs = performance.now() - start;
      const manager = new UsageStatsManager({ stateDir: directory, geminiDir: join(directory, 'absent') });
      await manager.savePricingTable({ 'benchmark-model': { model: 'benchmark-model', input: 1, output: 2, cached: 0.1 } });
      const scanStart = performance.now(), report = await manager.getUsageSummary(true), summaryMs = performance.now() - scanStart;
      if (report.all_time.totals.request_count !== count || report.all_time.totals.total_tokens !== 6 * count) throw Error('Benchmark totals mismatch');
      const pageStart = performance.now(), page = await manager.getUsageEvents('all', '', 0, 500, report.snapshot_id), pageMs = performance.now() - pageStart;
      if (page.total !== count || page.rows.length !== Math.min(500, count)) throw Error('Benchmark pagination mismatch');
      const sizeBefore = (await stat(ledger.path)).size;
      const updateStart = performance.now();
      await ledger.save([{ event_key: 'f'.repeat(64), source_id: 'benchmark', generation_index: count, model: 'benchmark-model', input_tokens: 1, output_tokens: 2, cached_tokens: 3, total_tokens: 6, timestamp_seconds: now - 2 }]);
      const updateMs = performance.now() - updateStart;
      const oldPage = await manager.getUsageEvents('all', '', 0, 500, report.snapshot_id);
      if (oldPage.total !== count) throw Error('Pinned revision changed after append');
      results.push({ count, seededMs, summaryMs, pageMs, oneEventUpdateMs: updateMs, mainRssMb: process.memoryUsage().rss / 1048576, mainHeapMb: process.memoryUsage().heapUsed / 1048576, eventLoopMaxMs: delay.max / 1e6, indexBytesBeforeUpdate: sizeBefore, indexBytesAfterUpdate: (await stat(ledger.path)).size, correct: true });
      console.log(JSON.stringify(results.at(-1)));
    } finally {
      try { delay.disable(); } catch {}
      await rm(directory, { recursive: true, force: true });
    }
  }
  if (outPath) await writeFile(outPath, JSON.stringify(results, null, 2));
}

function isDirectEntry() {
  if (typeof process.argv[1] !== 'string') return false;
  if (process.platform === 'win32') {
    return resolve(process.argv[1]).toLowerCase() === resolve(fileURLToPath(import.meta.url)).toLowerCase();
  }
  return import.meta.url === pathToFileURL(process.argv[1]).href;
}

if (isDirectEntry()) {
  main().catch((error) => {
    console.error(`[benchmark-usage] ${error?.message ?? error}`);
    process.exitCode = 1;
  });
}
