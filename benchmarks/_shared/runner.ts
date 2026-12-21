import { writeFileSync } from 'node:fs';
import { cpus } from 'node:os';
import { PerformanceObserver, performance } from 'node:perf_hooks';
import type { PerformanceEntry } from 'node:perf_hooks';

type GcGlobal = typeof globalThis & {
  gc?: () => void;
};

export interface BenchCaseSpec<TState> {
  readonly name: string;
  readonly baseline?: boolean;
  readonly allocIterations?: number;
  readonly setup: () => TState;
  readonly beforeEach?: (state: TState) => void;
  readonly fn: (state: TState) => number;
}

export interface PreparedBenchCase {
  readonly name: string;
  readonly baseline: boolean;
  readonly allocIterations: number | undefined;
  readonly hasBeforeEach: boolean;
  readonly runWarmup: (iterations: number) => void;
  readonly runTimed: (iterations: number) => bigint;
  readonly runAlloc: (iterations: number) => AllocSample;
}

export interface BenchSuiteOptions {
  readonly warmupMs?: number;
  readonly roundMs?: number;
  readonly rounds?: number;
  readonly defaultAllocIterations?: number;
}

export interface BenchSuite {
  readonly name: string;
  readonly cases: readonly PreparedBenchCase[];
  readonly options?: BenchSuiteOptions;
}

export interface BenchResult {
  readonly name: string;
  readonly baseline: boolean;
  readonly opsPerSec: number;
  readonly nsPerOp: number;
  readonly spreadPercent: number;
  readonly bytesPerOp: number | undefined;
  readonly gcTriggered: boolean;
  readonly vsBaseline: number;
}

interface AllocSample {
  readonly heapDeltaBytes: number;
  readonly allocStartMs: number;
  readonly finishGcCheck: () => readonly number[];
}

const DEFAULT_WARMUP_MS = 120;
const DEFAULT_ROUND_MS = 100;
const DEFAULT_ROUNDS = 9;
const DEFAULT_ALLOC_ITERATIONS = 10_000;
const MAX_CALIBRATED_ITERATIONS = 10_000_000;
const MIN_ZERO_ALLOC_THRESHOLD_BYTES_PER_OP = 0.25;

// Exported module-level sink prevents TurboFan dead-code elimination across suites.
export let __benchSink = 0;

let headerPrinted = false;
let calibratedMemUsageBytes = -1;

function getGcFn(): (() => void) | undefined {
  return (globalThis as GcGlobal).gc;
}

function yieldEventLoop(): Promise<void> {
  return new Promise((resolve) => {
    setImmediate(resolve);
  });
}

function calibrateMemUsageOverhead(gcFn: () => void): number {
  if (calibratedMemUsageBytes >= 0) {
    return calibratedMemUsageBytes;
  }

  // Warm up process.memoryUsage() internal structures before measuring its footprint.
  let warm = process.memoryUsage().heapUsed;
  __benchSink = (__benchSink + (warm | 0)) | 0;

  gcFn();
  const before = process.memoryUsage().heapUsed;
  const after = process.memoryUsage().heapUsed;
  warm = after - before;
  calibratedMemUsageBytes = warm > 0 ? warm : 0;
  return calibratedMemUsageBytes;
}

export function printEnvironmentHeader(): void {
  if (headerPrinted) {
    return;
  }
  headerPrinted = true;

  const cpuList = cpus();
  const cpuModel = cpuList.length > 0 ? cpuList[0].model.trim() : 'unknown CPU';
  const cpuThreads = cpuList.length;
  const gcStatus =
    getGcFn() !== undefined
      ? '--expose-gc enabled'
      : 'WARNING: --expose-gc missing (alloc checks skipped)';

  console.log('');
  console.log(
    `runtime: node ${process.version} (${process.platform}/${process.arch}) | cpu: ${cpuModel} (${cpuThreads} threads)`
  );
  console.log(`memory : ${gcStatus}`);
}

export function defineCase<TState>(spec: BenchCaseSpec<TState>): PreparedBenchCase {
  const { name, setup, beforeEach, fn } = spec;
  const baseline = spec.baseline === true;
  const allocIterations = spec.allocIterations;
  const state = setup();

  if (beforeEach === undefined) {
    return {
      name,
      baseline,
      allocIterations,
      hasBeforeEach: false,
      runWarmup(iterations: number): void {
        let sink = 0;
        for (let i = 0; i < iterations; i++) {
          sink = (sink + (fn(state) | 0)) & 0x3fffffff;
        }
        __benchSink = (__benchSink + sink) & 0x3fffffff;
      },
      runTimed(iterations: number): bigint {
        let sink = 0;
        const t0 = process.hrtime.bigint();
        for (let i = 0; i < iterations; i++) {
          sink = (sink + (fn(state) | 0)) & 0x3fffffff;
        }
        const t1 = process.hrtime.bigint();
        __benchSink = (__benchSink + sink) & 0x3fffffff;
        return t1 - t0;
      },
      runAlloc(iterations: number): AllocSample {
        const gcFn = getGcFn();
        if (gcFn === undefined) {
          return { heapDeltaBytes: 0, allocStartMs: 0, finishGcCheck: () => [] };
        }

        const overhead = calibrateMemUsageOverhead(gcFn);
        const collectedTimes: number[] = [];
        const observer = new PerformanceObserver((list) => {
          const entries = list.getEntries();
          for (let i = 0; i < entries.length; i++) {
            collectedTimes.push(entries[i].startTime);
          }
        });
        observer.observe({ entryTypes: ['gc'] });

        gcFn();
        observer.takeRecords();
        collectedTimes.length = 0;

        let sink = 0;
        const allocStartMs = performance.now();
        const heapBefore = process.memoryUsage().heapUsed;
        for (let i = 0; i < iterations; i++) {
          sink = (sink + (fn(state) | 0)) & 0x3fffffff;
        }
        const heapAfter = process.memoryUsage().heapUsed;

        __benchSink = (__benchSink + sink) & 0x3fffffff;
        const rawDelta = heapAfter - heapBefore - overhead;
        return {
          heapDeltaBytes: rawDelta > 0 ? rawDelta : 0,
          allocStartMs,
          finishGcCheck(): readonly number[] {
            const pending: readonly PerformanceEntry[] = observer.takeRecords();
            for (let i = 0; i < pending.length; i++) {
              collectedTimes.push(pending[i].startTime);
            }
            observer.disconnect();
            return collectedTimes;
          },
        };
      },
    };
  }

  return {
    name,
    baseline,
    allocIterations,
    hasBeforeEach: true,
    runWarmup(iterations: number): void {
      let sink = 0;
      for (let i = 0; i < iterations; i++) {
        beforeEach(state);
        sink = (sink + (fn(state) | 0)) & 0x3fffffff;
      }
      __benchSink = (__benchSink + sink) & 0x3fffffff;
    },
    runTimed(iterations: number): bigint {
      let sink = 0;
      let totalNs = 0n;
      for (let i = 0; i < iterations; i++) {
        beforeEach(state);
        const t0 = process.hrtime.bigint();
        sink = (sink + (fn(state) | 0)) & 0x3fffffff;
        const t1 = process.hrtime.bigint();
        totalNs += t1 - t0;
      }
      __benchSink = (__benchSink + sink) & 0x3fffffff;
      return totalNs;
    },
    runAlloc(iterations: number): AllocSample {
      const gcFn = getGcFn();
      if (gcFn === undefined) {
        return { heapDeltaBytes: 0, allocStartMs: 0, finishGcCheck: () => [] };
      }

      const overhead = calibrateMemUsageOverhead(gcFn);
      const collectedTimes: number[] = [];
      const observer = new PerformanceObserver((list) => {
        const entries = list.getEntries();
        for (let i = 0; i < entries.length; i++) {
          collectedTimes.push(entries[i].startTime);
        }
      });
      observer.observe({ entryTypes: ['gc'] });

      gcFn();
      observer.takeRecords();
      collectedTimes.length = 0;

      let sink = 0;
      const allocStartMs = performance.now();
      const heapBefore = process.memoryUsage().heapUsed;
      for (let i = 0; i < iterations; i++) {
        beforeEach(state);
        sink = (sink + (fn(state) | 0)) & 0x3fffffff;
      }
      const heapAfter = process.memoryUsage().heapUsed;

      __benchSink = (__benchSink + sink) & 0x3fffffff;
      const rawDelta = heapAfter - heapBefore - overhead;
      return {
        heapDeltaBytes: rawDelta > 0 ? rawDelta : 0,
        allocStartMs,
        finishGcCheck(): readonly number[] {
          const pending: readonly PerformanceEntry[] = observer.takeRecords();
          for (let i = 0; i < pending.length; i++) {
            collectedTimes.push(pending[i].startTime);
          }
          observer.disconnect();
          return collectedTimes;
        },
      };
    },
  };
}

function calibrateIterations(
  benchCase: PreparedBenchCase,
  targetMs: number,
  minBatch: number
): number {
  let batch = minBatch;
  const targetNs = BigInt(Math.max(1, Math.round(targetMs))) * 1_000_000n;

  for (;;) {
    const elapsedNs = benchCase.runTimed(batch);
    if (elapsedNs >= targetNs || batch >= MAX_CALIBRATED_ITERATIONS) {
      if (elapsedNs <= 0n) {
        return batch;
      }
      const scaled = Number((BigInt(batch) * targetNs) / elapsedNs);
      if (scaled < 1) {
        return 1;
      }
      if (scaled > MAX_CALIBRATED_ITERATIONS) {
        return MAX_CALIBRATED_ITERATIONS;
      }
      return Math.round(scaled);
    }
    const nextBatch = batch * 4;
    batch = nextBatch > MAX_CALIBRATED_ITERATIONS ? MAX_CALIBRATED_ITERATIONS : nextBatch;
  }
}

function computeMedian(sortedAsc: readonly number[]): number {
  const len = sortedAsc.length;
  if (len === 0) {
    return 0;
  }
  const mid = len >>> 1;
  if ((len & 1) === 1) {
    return sortedAsc[mid];
  }
  return (sortedAsc[mid - 1] + sortedAsc[mid]) * 0.5;
}

function computeRmePercent(samples: readonly number[]): number {
  const n = samples.length;
  if (n < 2) {
    return 0;
  }

  let sum = 0;
  for (let i = 0; i < n; i++) {
    sum += samples[i];
  }
  const mean = sum / n;
  if (mean <= 0) {
    return 0;
  }

  let sqDiffSum = 0;
  for (let i = 0; i < n; i++) {
    const diff = samples[i] - mean;
    sqDiffSum += diff * diff;
  }
  const stdDev = Math.sqrt(sqDiffSum / (n - 1));
  const sem = stdDev / Math.sqrt(n);
  // 95% confidence margin (~1.96 sigma; conservative t-factor ~2.26 for small sample counts)
  const tFactor = n <= 10 ? 2.262 : 1.96;
  return (tFactor * sem * 100) / mean;
}

function formatOps(ops: number): string {
  return Math.round(ops).toLocaleString('en-US');
}

function formatLatency(nsPerOp: number): string {
  if (nsPerOp < 1_000) {
    return `${nsPerOp.toFixed(1)} ns`;
  }
  const us = nsPerOp / 1_000;
  if (us < 1_000) {
    return `${us.toFixed(2)} µs`;
  }
  const ms = us / 1_000;
  if (ms < 1_000) {
    return `${ms.toFixed(2)} ms`;
  }
  return `${(ms / 1_000).toFixed(2)} s`;
}

function formatBytesPerOp(bytesPerOp: number | undefined, gcTriggered: boolean): string {
  if (bytesPerOp === undefined) {
    return 'n/a';
  }
  const suffix = gcTriggered ? ' [GC!]' : '';
  if (bytesPerOp < MIN_ZERO_ALLOC_THRESHOLD_BYTES_PER_OP) {
    return `0 B/op${suffix}`;
  }
  if (bytesPerOp < 1_024) {
    return `${bytesPerOp.toFixed(1)} B/op${suffix}`;
  }
  const kb = bytesPerOp / 1_024;
  if (kb < 1_024) {
    return `${kb.toFixed(2)} KB/op${suffix}`;
  }
  return `${(kb / 1_024).toFixed(2)} MB/op${suffix}`;
}

function formatSpeedup(ratio: number, isBaseline: boolean): string {
  if (isBaseline) {
    return 'baseline';
  }
  return `${ratio.toFixed(2)}x`;
}

function printSuiteTable(suiteName: string, results: readonly BenchResult[]): void {
  const headers = ['case', 'ops/sec', 'time/op', '±%', 'alloc/op', 'vs base'] as const;
  const rows: string[][] = [];

  for (let i = 0; i < results.length; i++) {
    const r = results[i];
    rows.push([
      r.name,
      formatOps(r.opsPerSec),
      formatLatency(r.nsPerOp),
      `±${r.spreadPercent.toFixed(1)}%`,
      formatBytesPerOp(r.bytesPerOp, r.gcTriggered),
      formatSpeedup(r.vsBaseline, r.baseline),
    ]);
  }

  const widths: number[] = [
    headers[0].length,
    headers[1].length,
    headers[2].length,
    headers[3].length,
    headers[4].length,
    headers[5].length,
  ];

  for (let r = 0; r < rows.length; r++) {
    for (let c = 0; c < widths.length; c++) {
      if (rows[r][c].length > widths[c]) {
        widths[c] = rows[r][c].length;
      }
    }
  }

  const formatRow = (cells: readonly string[]): string => {
    const c0 = cells[0].padEnd(widths[0]);
    const c1 = cells[1].padStart(widths[1]);
    const c2 = cells[2].padStart(widths[2]);
    const c3 = cells[3].padStart(widths[3]);
    const c4 = cells[4].padStart(widths[4]);
    const c5 = cells[5].padStart(widths[5]);
    return `| ${c0} | ${c1} | ${c2} | ${c3} | ${c4} | ${c5} |`;
  };

  const separator =
    `|-${'-'.repeat(widths[0])}-|` +
    `-${'-'.repeat(widths[1])}:|` +
    `-${'-'.repeat(widths[2])}:|` +
    `-${'-'.repeat(widths[3])}:|` +
    `-${'-'.repeat(widths[4])}:|` +
    `-${'-'.repeat(widths[5])}:|`;

  console.log('');
  console.log(`=== ${suiteName} ===`);
  console.log(formatRow(headers));
  console.log(separator);
  for (let r = 0; r < rows.length; r++) {
    console.log(formatRow(rows[r]));
  }
}

export async function runSuite(suite: BenchSuite): Promise<readonly BenchResult[]> {
  printEnvironmentHeader();

  const warmupMs = suite.options?.warmupMs ?? DEFAULT_WARMUP_MS;
  const roundMs = suite.options?.roundMs ?? DEFAULT_ROUND_MS;
  const rounds = suite.options?.rounds ?? DEFAULT_ROUNDS;
  const defaultAllocIters = suite.options?.defaultAllocIterations ?? DEFAULT_ALLOC_ITERATIONS;
  const hasGc = getGcFn() !== undefined;

  const rawMetrics: Array<{
    readonly name: string;
    readonly baseline: boolean;
    readonly opsPerSec: number;
    readonly nsPerOp: number;
    readonly spreadPercent: number;
    readonly bytesPerOp: number | undefined;
    readonly gcTriggered: boolean;
  }> = [];

  for (let i = 0; i < suite.cases.length; i++) {
    const benchCase = suite.cases[i];
    const minBatch = benchCase.hasBeforeEach ? 1 : 64;

    // 1. Warmup phase: stabilize TurboFan / Maglev & monomorphic ICs
    const warmupIters = calibrateIterations(benchCase, warmupMs, minBatch);
    benchCase.runWarmup(warmupIters);

    // 2. Calibrate round size for target round duration
    const roundIters = calibrateIterations(benchCase, roundMs, minBatch);

    // 3. Throughput phase: collect multiple rounds and compute median + RME
    const roundOps: number[] = [];
    for (let r = 0; r < rounds; r++) {
      const elapsedNs = benchCase.runTimed(roundIters);
      const elapsedSec = Number(elapsedNs) / 1e9;
      const ops = elapsedSec > 0 ? roundIters / elapsedSec : 0;
      roundOps.push(ops);
    }

    const sortedOps = roundOps.slice().sort((a, b) => a - b);
    const medianOps = computeMedian(sortedOps);
    const nsPerOp = medianOps > 0 ? 1e9 / medianOps : 0;
    const spreadPercent = computeRmePercent(roundOps);

    // 4. Allocation phase: gc() strictly before loop, measure raw heapUsed delta
    let bytesPerOp: number | undefined = undefined;
    let gcTriggered = false;
    if (hasGc) {
      const allocIters = benchCase.allocIterations ?? defaultAllocIters;
      const warmAllocIters = allocIters < 4_000 ? allocIters : 4_000;
      benchCase.runAlloc(warmAllocIters).finishGcCheck();
      const sample = benchCase.runAlloc(allocIters);
      await yieldEventLoop();
      const gcTimes = sample.finishGcCheck();

      for (let g = 0; g < gcTimes.length; g++) {
        if (gcTimes[g] >= sample.allocStartMs) {
          gcTriggered = true;
          break;
        }
      }
      bytesPerOp = allocIters > 0 ? sample.heapDeltaBytes / allocIters : 0;
    }

    rawMetrics.push({
      name: benchCase.name,
      baseline: benchCase.baseline,
      opsPerSec: medianOps,
      nsPerOp,
      spreadPercent,
      bytesPerOp,
      gcTriggered,
    });

    await yieldEventLoop();
  }

  // Resolve baseline ops/sec (explicit baseline flag, or fallback to first case)
  let baselineIdx = 0;
  for (let i = 0; i < rawMetrics.length; i++) {
    if (rawMetrics[i].baseline) {
      baselineIdx = i;
      break;
    }
  }
  const baseOps = rawMetrics.length > 0 ? rawMetrics[baselineIdx].opsPerSec : 0;

  const results: BenchResult[] = [];
  for (let i = 0; i < rawMetrics.length; i++) {
    const m = rawMetrics[i];
    const isBase = i === baselineIdx;
    const vsBaseline = baseOps > 0 ? m.opsPerSec / baseOps : 1;
    results.push({
      name: m.name,
      baseline: isBase,
      opsPerSec: m.opsPerSec,
      nsPerOp: m.nsPerOp,
      spreadPercent: m.spreadPercent,
      bytesPerOp: m.bytesPerOp,
      gcTriggered: m.gcTriggered,
      vsBaseline,
    });
  }

  printSuiteTable(suite.name, results);
  recordedSuites.push({
    name: suite.name,
    results,
  });
  return results;
}

interface RecordedSuiteReport {
  readonly name: string;
  readonly results: readonly BenchResult[];
}

const recordedSuites: RecordedSuiteReport[] = [];

export function saveBenchmarkReport(filePath: string): void {
  const cpuList = cpus();
  const payload = {
    generatedAt: new Date().toISOString(),
    environment: {
      node: process.version,
      platform: `${process.platform}/${process.arch}`,
      cpu: cpuList.length > 0 ? cpuList[0].model.trim() : 'unknown CPU',
      threads: cpuList.length,
      exposeGc: getGcFn() !== undefined,
    },
    suites: recordedSuites,
  };
  writeFileSync(filePath, JSON.stringify(payload, null, 2) + '\n', 'utf8');
}