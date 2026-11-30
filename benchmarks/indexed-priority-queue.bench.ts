import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { IndexedPriorityQueue } from 'jsus-store/indexed-priority-queue';
import { QuadHeap } from 'jsus-store/quad-heap';
import { defineCase, runSuite } from './_shared/runner.js';

const DIJKSTRA_V = 2_000;
const DIJKSTRA_DEGREE = 6; // E = 12,000 directed edges
const TTL_SIZE = 4_096;
const TTL_OPS = 10_000;
const WORKER_COUNT = 1_024;
const WORKER_OPS = 20_000;
const BUILD_SIZE = 20_000;

interface IGraph {
  readonly vCount: number;
  readonly head: Int32Array;
  readonly to: Int32Array;
  readonly weight: Float64Array;
  readonly next: Int32Array;
}

interface IHeapNode {
  readonly key: number;
  readonly prio: number;
}

const cmpHeapNode = (a: IHeapNode, b: IHeapNode): number => a.prio - b.prio;

function createSparseGraph(vCount: number, degree: number): IGraph {
  const eCount = vCount * degree;
  const head = new Int32Array(vCount).fill(-1);
  const to = new Int32Array(eCount);
  const weight = new Float64Array(eCount);
  const next = new Int32Array(eCount);

  let seed = 0x9e3779b9;
  const rand = (): number => {
    seed ^= seed << 13;
    seed ^= seed >>> 17;
    seed ^= seed << 5;
    return seed >>> 0;
  };

  let edgeIdx = 0;
  for (let u = 0; u < vCount; u++) {
    for (let d = 0; d < degree; d++) {
      // Mix short local hops and long random shortcuts to trigger heavy relaxations
      const v =
        d === 0
          ? (u + 1) % vCount
          : (u + 1 + (rand() % (vCount - 1))) % vCount;
      const w = 1 + (rand() % 1_000);
      to[edgeIdx] = v;
      weight[edgeIdx] = w;
      next[edgeIdx] = head[u];
      head[u] = edgeIdx;
      edgeIdx++;
    }
  }

  return { vCount, head, to, weight, next };
}

function createEntries(count: number): [number, number][] {
  const out = new Array<[number, number]>(count);
  let seed = 0x517cc1b7;
  for (let i = 0; i < count; i++) {
    seed ^= seed << 13;
    seed ^= seed >>> 17;
    seed ^= seed << 5;
    out[i] = [i, (seed >>> 0) % 100_000];
  }
  return out;
}

function createOpsSequence(count: number, keyRange: number): Uint32Array {
  const out = new Uint32Array(count);
  let seed = 0x85ebca6b;
  for (let i = 0; i < count; i++) {
    seed ^= seed << 13;
    seed ^= seed >>> 17;
    seed ^= seed << 5;
    out[i] = seed >>> 0;
  }
  for (let i = 0; i < count; i++) {
    out[i] = out[i] % (keyRange * 4);
  }
  return out;
}

export async function runIndexedPriorityQueueBenchmarks(): Promise<void> {
  await runSuite({
    name: `IPQ — Dijkstra Shortest Path (V = ${DIJKSTRA_V}, E = ${DIJKSTRA_V * DIJKSTRA_DEGREE})`,
    cases: [
      defineCase({
        name: 'Map + linear min scan (baseline)',
        baseline: true,
        allocIterations: 5,
        setup: () => ({
          graph: createSparseGraph(DIJKSTRA_V, DIJKSTRA_DEGREE),
          dist: new Float64Array(DIJKSTRA_V),
          open: new Map<number, number>()
        }),
        fn(s) {
          const { graph, dist, open } = s;
          const { head, to, weight, next } = graph;
          dist.fill(Infinity);
          open.clear();

          dist[0] = 0;
          open.set(0, 0);

          while (open.size > 0) {
            let bestU = -1;
            let bestD = Infinity;
            for (const [k, d] of open) {
              if (d < bestD) {
                bestD = d;
                bestU = k;
              }
            }
            open.delete(bestU);

            for (let e = head[bestU]; e !== -1; e = next[e]) {
              const v = to[e];
              const alt = bestD + weight[e];
              if (alt < dist[v]) {
                dist[v] = alt;
                open.set(v, alt);
              }
            }
          }

          return dist[DIJKSTRA_V - 1];
        }
      }),
      defineCase({
        name: 'QuadHeap + lazy deletion (duplicate entries)',
        allocIterations: 20,
        setup: () => ({
          graph: createSparseGraph(DIJKSTRA_V, DIJKSTRA_DEGREE),
          dist: new Float64Array(DIJKSTRA_V),
          heap: new QuadHeap<IHeapNode>(cmpHeapNode, DIJKSTRA_V * 4)
        }),
        fn(s) {
          const { graph, dist, heap } = s;
          const { head, to, weight, next } = graph;
          dist.fill(Infinity);
          heap.clear();

          dist[0] = 0;
          heap.push({ key: 0, prio: 0 });

          while (!heap.isEmpty) {
            const top = heap.unsafePop();
            const u = top.key;
            const d = top.prio;
            if (d > dist[u]) {
              continue;
            }

            for (let e = head[u]; e !== -1; e = next[e]) {
              const v = to[e];
              const alt = d + weight[e];
              if (alt < dist[v]) {
                dist[v] = alt;
                heap.push({ key: v, prio: alt });
              }
            }
          }

          return dist[DIJKSTRA_V - 1];
        }
      }),
      defineCase({
        name: 'IndexedPriorityQueue: get() + set() + pop() [tuple + 2 lookups]',
        allocIterations: 20,
        setup: () => ({
          graph: createSparseGraph(DIJKSTRA_V, DIJKSTRA_DEGREE),
          dist: new Float64Array(DIJKSTRA_V),
          pq: new IndexedPriorityQueue<number, number>(undefined, DIJKSTRA_V)
        }),
        fn(s) {
          const { graph, dist, pq } = s;
          const { head, to, weight, next } = graph;
          dist.fill(Infinity);
          pq.clear();

          dist[0] = 0;
          pq.set(0, 0);

          while (!pq.isEmpty) {
            const [u, d] = pq.pop()!;
            for (let e = head[u]; e !== -1; e = next[e]) {
              const v = to[e];
              const alt = d + weight[e];
              if (alt < dist[v]) {
                dist[v] = alt;
                pq.set(v, alt);
              }
            }
          }

          return dist[DIJKSTRA_V - 1];
        }
      }),
      defineCase({
        name: 'IndexedPriorityQueue: pushOrPromote() + unsafePopKey() [0 B/op]',
        allocIterations: 50,
        setup: () => ({
          graph: createSparseGraph(DIJKSTRA_V, DIJKSTRA_DEGREE),
          dist: new Float64Array(DIJKSTRA_V),
          pq: new IndexedPriorityQueue<number, number>(undefined, DIJKSTRA_V)
        }),
        fn(s) {
          const { graph, dist, pq } = s;
          const { head, to, weight, next } = graph;
          dist.fill(Infinity);
          pq.clear();

          dist[0] = 0;
          pq.push(0, 0);

          while (!pq.isEmpty) {
            const d = pq.unsafePeekValue();
            const u = pq.unsafePopKey();
            for (let e = head[u]; e !== -1; e = next[e]) {
              const v = to[e];
              const alt = d + weight[e];
              if (alt < dist[v]) {
                dist[v] = alt;
                pq.pushOrPromote(v, alt);
              }
            }
          }

          return dist[DIJKSTRA_V - 1];
        }
      })
    ]
  });

  await runSuite({
    name: `IPQ — TTL / Timer Reschedule Churn (N = ${TTL_SIZE}, ${TTL_OPS} ops)`,
    cases: [
      defineCase({
        name: 'Map linear min scan + set/delete (baseline)',
        baseline: true,
        allocIterations: 3,
        setup: () => {
          const entries = createEntries(TTL_SIZE);
          const map = new Map<number, number>(entries);
          return {
            map,
            ops: createOpsSequence(TTL_OPS, TTL_SIZE),
            clock: 100_000
          };
        },
        fn(s) {
          const { map, ops } = s;
          let clock = s.clock;
          let sum = 0;

          for (let i = 0; i < ops.length; i++) {
            const packed = ops[i];
            const op = packed & 3;
            const key = packed >>> 2;
            clock++;

            if (op < 2) {
              // 50% sliding TTL update
              map.set(key, clock + (i & 1023));
            } else if (op === 2) {
              // 25% delete + insert replacement key
              map.delete(key);
              map.set(key, clock + (i & 511));
            } else {
              // 25% expire earliest + re-insert
              let minK = 0;
              let minV = Infinity;
              for (const [k, v] of map) {
                if (v < minV) {
                  minV = v;
                  minK = k;
                }
              }
              map.delete(minK);
              map.set(minK, clock + 500);
              sum += minK;
            }
          }

          s.clock = clock;
          return sum;
        }
      }),
      defineCase({
        name: 'QuadHeap + Map lazy deletion (stale tombstones)',
        allocIterations: 20,
        setup: () => {
          const entries = createEntries(TTL_SIZE);
          const active = new Map<number, number>(entries);
          const heap = new QuadHeap<IHeapNode>(cmpHeapNode, TTL_SIZE * 4);
          for (let i = 0; i < entries.length; i++) {
            heap.push({ key: entries[i][0], prio: entries[i][1] });
          }
          return {
            active,
            heap,
            ops: createOpsSequence(TTL_OPS, TTL_SIZE),
            clock: 100_000
          };
        },
        fn(s) {
          const { active, heap, ops } = s;
          let clock = s.clock;
          let sum = 0;

          for (let i = 0; i < ops.length; i++) {
            const packed = ops[i];
            const op = packed & 3;
            const key = packed >>> 2;
            clock++;

            if (op < 2) {
              const exp = clock + (i & 1023);
              active.set(key, exp);
              heap.push({ key, prio: exp });
            } else if (op === 2) {
              const exp = clock + (i & 511);
              active.set(key, exp);
              heap.push({ key, prio: exp });
            } else {
              while (!heap.isEmpty) {
                const top = heap.unsafePop();
                if (active.get(top.key) === top.prio) {
                  const exp = clock + 500;
                  active.set(top.key, exp);
                  heap.push({ key: top.key, prio: exp });
                  sum += top.key;
                  break;
                }
              }
            }

            // Periodic compaction to prevent unbounded tombstone growth across benchmark runs
            if (heap.size > TTL_SIZE * 4) {
              heap.clear();
              for (const [k, p] of active) {
                heap.push({ key: k, prio: p });
              }
            }
          }

          s.clock = clock;
          return sum;
        }
      }),
      defineCase({
        name: 'IndexedPriorityQueue: set() / delete()+push() / unsafePopKey()',
        allocIterations: 50,
        setup: () => {
          const entries = createEntries(TTL_SIZE);
          const pq = IndexedPriorityQueue.from<number, number>(entries);
          return {
            pq,
            ops: createOpsSequence(TTL_OPS, TTL_SIZE),
            clock: 100_000
          };
        },
        fn(s) {
          const { pq, ops } = s;
          let clock = s.clock;
          let sum = 0;

          for (let i = 0; i < ops.length; i++) {
            const packed = ops[i];
            const op = packed & 3;
            const key = packed >>> 2;
            clock++;

            if (op < 2) {
              pq.set(key, clock + (i & 1023));
            } else if (op === 2) {
              pq.delete(key);
              pq.push(key, clock + (i & 511));
            } else {
              const minK = pq.unsafePopKey();
              pq.push(minK, clock + 500);
              sum += minK;
            }
          }

          s.clock = clock;
          return sum;
        }
      })
    ]
  });

  await runSuite({
    name: `IPQ — Top Reschedule / Load Balancer (N = ${WORKER_COUNT}, ${WORKER_OPS} ops)`,
    cases: [
      defineCase({
        name: 'Map linear min scan + set (baseline)',
        baseline: true,
        allocIterations: 5,
        setup: () => new Map<number, number>(createEntries(WORKER_COUNT)),
        fn(map) {
          let sum = 0;
          for (let i = 0; i < WORKER_OPS; i++) {
            let minK = 0;
            let minV = Infinity;
            for (const [k, v] of map) {
              if (v < minV) {
                minV = v;
                minK = k;
              }
            }
            map.set(minK, minV + 1 + (i & 63));
            sum += minK;
          }
          return sum;
        }
      }),
      defineCase({
        name: 'IndexedPriorityQueue: unsafePopKey() + push()',
        allocIterations: 50,
        setup: () => IndexedPriorityQueue.from<number, number>(createEntries(WORKER_COUNT)),
        fn(pq) {
          let sum = 0;
          for (let i = 0; i < WORKER_OPS; i++) {
            const v = pq.unsafePeekValue();
            const k = pq.unsafePopKey();
            pq.push(k, v + 1 + (i & 63));
            sum += k;
          }
          return sum;
        }
      }),
      defineCase({
        name: 'IndexedPriorityQueue: unsafeUpdateTopValue() [0 map lookups]',
        allocIterations: 100,
        setup: () => IndexedPriorityQueue.from<number, number>(createEntries(WORKER_COUNT)),
        fn(pq) {
          let sum = 0;
          for (let i = 0; i < WORKER_OPS; i++) {
            const k = pq.unsafePeekKey();
            const v = pq.unsafePeekValue();
            pq.unsafeUpdateTopValue(v + 1 + (i & 63));
            sum += k;
          }
          return sum;
        }
      })
    ]
  });

  await runSuite({
    name: `IPQ — Non-Destructive Sorted Snapshot (N = ${BUILD_SIZE})`,
    cases: [
      defineCase({
        name: 'Map: Array.from(map).sort() (baseline)',
        baseline: true,
        allocIterations: 10,
        setup: () => new Map<number, number>(createEntries(BUILD_SIZE)),
        fn(map) {
          const sorted = Array.from(map).sort((a, b) => a[1] - b[1]);
          let sum = 0;
          for (let i = 0; i < sorted.length; i++) {
            sum += sorted[i][0];
          }
          return sum;
        }
      }),
      defineCase({
        name: 'IndexedPriorityQueue: toSortedArray() [raw 4-ary bounce, no Map]',
        allocIterations: 10,
        setup: () => IndexedPriorityQueue.from<number, number>(createEntries(BUILD_SIZE)),
        fn(pq) {
          const sorted = pq.toSortedArray();
          let sum = 0;
          for (let i = 0; i < sorted.length; i++) {
            sum += sorted[i][0];
          }
          return sum;
        }
      })
    ]
  });

  await runSuite({
    name: `IPQ — Build (Dedup) + Full Sorted Drain (N = ${BUILD_SIZE})`,
    cases: [
      defineCase({
        name: 'Map: clear() + fill + Array.from(map).sort() (baseline)',
        baseline: true,
        allocIterations: 10,
        setup: () => ({
          entries: createEntries(BUILD_SIZE),
          map: new Map<number, number>()
        }),
        fn(s) {
          const { map, entries } = s;
          map.clear();
          for (let i = 0; i < entries.length; i++) {
            const e = entries[i];
            map.set(e[0], e[1]);
          }
          const sorted = Array.from(map).sort((a, b) => a[1] - b[1]);
          let sum = 0;
          for (let i = 0; i < sorted.length; i++) {
            sum += sorted[i][0];
          }
          return sum;
        }
      }),
      defineCase({
        name: 'IndexedPriorityQueue: clear() + extend() + drainKeysIterator().reset()',
        allocIterations: 20,
        setup: () => {
          const entries = createEntries(BUILD_SIZE);
          const pq = new IndexedPriorityQueue<number, number>(undefined, BUILD_SIZE);
          return {
            entries,
            pq,
            drainIt: pq.drainKeysIterator()
          };
        },
        fn(s) {
          const { pq, entries, drainIt } = s;
          pq.clear();
          pq.extend(entries);
          drainIt.reset();
          let sum = 0;
          let step = drainIt.next();
          while (!step.done) {
            sum += step.value;
            step = drainIt.next();
          }
          return sum;
        }
      })
    ]
  });

  await runSuite({
    name: `IPQ — Non-Destructive Traversal (N = ${TTL_SIZE})`,
    cases: [
      defineCase({
        name: 'Map: for (const [k, v] of map) (baseline)',
        baseline: true,
        allocIterations: 2_000,
        setup: () => new Map<number, number>(createEntries(TTL_SIZE)),
        fn(map) {
          let sum = 0;
          for (const [k, v] of map) {
            sum += k + v;
          }
          return sum;
        }
      }),
      defineCase({
        name: 'IndexedPriorityQueue: iterator() + reset() [0 B/op]',
        allocIterations: 2_000,
        setup: () => IndexedPriorityQueue.from<number, number>(createEntries(TTL_SIZE)).iterator(),
        fn(iter) {
          iter.reset();
          let sum = 0;
          let step = iter.next();
          while (!step.done) {
            const pair = step.value;
            sum += pair[0] + pair[1];
            step = iter.next();
          }
          return sum;
        }
      }),
      defineCase({
        name: 'IndexedPriorityQueue: keys() + reset() [0 B/op]',
        allocIterations: 2_000,
        setup: () => IndexedPriorityQueue.from<number, number>(createEntries(TTL_SIZE)).keys(),
        fn(iter) {
          iter.reset();
          let sum = 0;
          let step = iter.next();
          while (!step.done) {
            sum += step.value;
            step = iter.next();
          }
          return sum;
        }
      }),
      defineCase({
        name: 'IndexedPriorityQueue: values() + reset() [0 B/op]',
        allocIterations: 2_000,
        setup: () => IndexedPriorityQueue.from<number, number>(createEntries(TTL_SIZE)).values(),
        fn(iter) {
          iter.reset();
          let sum = 0;
          let step = iter.next();
          while (!step.done) {
            sum += step.value;
            step = iter.next();
          }
          return sum;
        }
      })
    ]
  });
}

const entryHref = process.argv[1] !== undefined ? pathToFileURL(resolve(process.argv[1])).href : '';
if (import.meta.url === entryHref) {
  await runIndexedPriorityQueueBenchmarks();
}