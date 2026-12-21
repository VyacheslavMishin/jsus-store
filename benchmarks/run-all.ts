import { resolve } from 'node:path';
import { __benchSink, printEnvironmentHeader, saveBenchmarkReport } from './_shared/runner.js';
import { runArrayBenchmarks } from './array.bench.js';
import { runCacheBenchmarks } from './lru-cache.bench.js';
import { runPipelineBenchmarks } from './pipeline.bench.js';
import { runRingDequeBenchmarks } from './ring-deque.bench.js';
import { runSortingBenchmarks } from './sorting.bench.js';
import {runCombinatorsBenchmarks} from "./combinators.bench.js";
import {runBiMapBenchmarks} from "./bi-map.bench.js";
import {runMultiMapBenchmarks} from "./multi-map.bench.js";
import {runBitSetBenchmarks} from "./bit-set.bench.js";
import {runDisjointSetBenchmarks} from "./disjoint-set.bench.js";
import {runBinaryHeapBenchmarks} from "./binary-heap.bench.js";
import {runQuadHeapBenchmarks} from "./quad-heap.bench.js";
import {runIndexedPriorityQueueBenchmarks} from "./indexed-priority-queue.bench.js";
import {runLFUCacheBenchmarks} from "./lfu-cache.bench.js";
import {runTwoQCacheBenchmarks} from "./two-q-cache.bench.js";
import {runSLRUCacheBenchmarks} from "./slru-cache.bench.js";
import {runTTLCacheBenchmarks} from "./ttl-cache.bench.js";
import {runTrieBenchmarks} from "./trie.bench.js";
import {runRedBlackTreeMapBenchmarks} from "./red-black-tree-map.bench.js";
import {runBTreeMapBenchmarks} from "./btree-map.bench.js";
import {runRadixTreeBenchmarks} from "./radix-tree.bench.js";
import {runDirectedGraphBenchmarks} from "./directed-graph.bench.js";
import {runGraphBenchmarks} from "./graph.bench.js";
import {runGraphAlgorithmsBenchmarks} from "./graph-algorithms.bench.js";
import {runAsyncTaskQueueBenchmarks} from "./async-task-queue.bench.js";
import {runAsyncRingChannelBenchmarks} from "./async-ring-channel.bench.js";
import {runRequestBatcherBenchmarks} from "./request-batcher.bench.js";
import {runParsingBenchmarks} from "./parsing.bench.js";

interface BenchModule {
  readonly id: string;
  readonly run: () => Promise<void>;
}

const MODULES: readonly BenchModule[] = [
  { id: 'array', run: runArrayBenchmarks },
  { id: 'ring-deque', run: runRingDequeBenchmarks },
  { id: 'pipeline', run: runPipelineBenchmarks },
  { id: 'sorting', run: runSortingBenchmarks },
  { id: 'lru-cache', run: runCacheBenchmarks },
  { id: 'lfu-cache', run: runLFUCacheBenchmarks },
  { id: 'two-q-cache', run: runTwoQCacheBenchmarks },
  { id: 'slru-cache', run: runSLRUCacheBenchmarks },
  { id: 'ttl-cache', run: runTTLCacheBenchmarks },
  { id: 'combinators', run: runCombinatorsBenchmarks },
  { id: 'bi-map', run: runBiMapBenchmarks },
  { id: 'multi-map', run: runMultiMapBenchmarks },
  { id: 'bit-set', run: runBitSetBenchmarks },
  { id: 'disjoint-set', run: runDisjointSetBenchmarks },
  { id: 'binary-heap', run: runBinaryHeapBenchmarks },
  { id: 'quad-heap', run: runQuadHeapBenchmarks },
  { id: 'indexed-priority-queue', run: runIndexedPriorityQueueBenchmarks },
  { id: 'trie', run: runTrieBenchmarks },
  { id: 'radix-tree', run: runRadixTreeBenchmarks },
  { id: 'red-black-tree-map', run: runRedBlackTreeMapBenchmarks },
  { id: 'btree-map', run: runBTreeMapBenchmarks },
  { id: 'directed-graph', run: runDirectedGraphBenchmarks },
  { id: 'graph', run: runGraphBenchmarks },
  { id: 'graph-algorithms', run: runGraphAlgorithmsBenchmarks },
  { id: 'async-task-queue', run: runAsyncTaskQueueBenchmarks },
  { id: 'async-ring-channel', run: runAsyncRingChannelBenchmarks },
  { id: 'request-batcher', run: runRequestBatcherBenchmarks },
  { id: 'parsing', run: runParsingBenchmarks },
];

function parseFilter(args: readonly string[]): readonly string[] | undefined {
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg.startsWith('--filter=')) {
      const raw = arg.slice('--filter='.length).trim();
      if (raw.length === 0) return undefined;
      return raw
        .split(',')
        .map((s) => s.trim().toLowerCase())
        .filter((s) => s.length > 0);
    }
    if (arg === '--filter' && i + 1 < args.length) {
      const raw = args[i + 1].trim();
      if (raw.length === 0) return undefined;
      return raw
        .split(',')
        .map((s) => s.trim().toLowerCase())
        .filter((s) => s.length > 0);
    }
  }
  return undefined;
}

function matchesFilter(id: string, filters: readonly string[]): boolean {
  const lower = id.toLowerCase();
  for (let i = 0; i < filters.length; i++) {
    if (lower.includes(filters[i])) {
      return true;
    }
  }
  return false;
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);

  if (args.includes('--list')) {
    console.log('Available benchmark suites:');
    for (let i = 0; i < MODULES.length; i++) {
      console.log(`  - ${MODULES[i].id}`);
    }
    return;
  }

  const filters = parseFilter(args);
  const selected =
    filters === undefined
      ? MODULES
      : MODULES.filter((mod) => matchesFilter(mod.id, filters));

  if (selected.length === 0) {
    console.error(`No benchmark suites matched filter: ${filters?.join(', ') ?? ''}`);
    console.error(`Available: ${MODULES.map((m) => m.id).join(', ')}`);
    process.exitCode = 1;
    return;
  }

  printEnvironmentHeader();
  const tStart = process.hrtime.bigint();

  for (let i = 0; i < selected.length; i++) {
    await selected[i].run();
  }

  const elapsedSec = Number(process.hrtime.bigint() - tStart) / 1e9;
  console.log('');
  console.log(`Completed ${selected.length} suite group(s) in ${elapsedSec.toFixed(2)}s`);

  if (filters === undefined || args.includes('--save')) {
    const outPath = resolve(process.cwd(), 'benchmarks', 'results.json');
    saveBenchmarkReport(outPath);
    console.log(`Saved benchmark snapshot to ${outPath}`);
  }

  if (__benchSink === Number.MIN_SAFE_INTEGER) {
    console.log(__benchSink);
  }
}

await main();