import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { LRUCache } from 'jsus-store/cache';
import { LFUCache } from 'jsus-store/lfu-cache';
import { defineCase, runSuite } from './_shared/runner.js';

const CAPACITY = 1_024;
const KEY_POOL_SIZE = 3_072;
const OPS_PER_RUN = 5_000;
const HOT_SET_SIZE = 256;
const SCAN_BURST_SIZE = 768;

/**
 * Textbook O(1) LFU baseline using two Maps (`Map<K, Entry>` + `Map<freq, Set<K>>`).
 */
class TextbookSetLFU<K, V> {
  private readonly _cap: number;
  private readonly _keyMap = new Map<K, { value: V; freq: number }>();
  private readonly _freqMap = new Map<number, Set<K>>();
  private _minFreq = 0;

  constructor(cap: number) {
    this._cap = cap;
  }

  get size(): number {
    return this._keyMap.size;
  }

  get(key: K): V | undefined {
    const entry = this._keyMap.get(key);
    if (entry === undefined) {
      return undefined;
    }
    this._bump(key, entry);
    return entry.value;
  }

  set(key: K, value: V): void {
    const existing = this._keyMap.get(key);
    if (existing !== undefined) {
      existing.value = value;
      this._bump(key, existing);
      return;
    }

    if (this._keyMap.size === this._cap) {
      const minSet = this._freqMap.get(this._minFreq)!;
      const victim = minSet.values().next().value as K;
      minSet.delete(victim);
      if (minSet.size === 0) {
        this._freqMap.delete(this._minFreq);
      }
      this._keyMap.delete(victim);
    }

    this._keyMap.set(key, { value, freq: 1 });
    let set1 = this._freqMap.get(1);
    if (set1 === undefined) {
      set1 = new Set<K>();
      this._freqMap.set(1, set1);
    }
    set1.add(key);
    this._minFreq = 1;
  }

  sumValuesDescendingFreq(this: TextbookSetLFU<K, number>): number {
    const freqs = Array.from(this._freqMap.keys()).sort((a, b) => b - a);
    let sum = 0;
    for (let i = 0; i < freqs.length; i++) {
      const set = this._freqMap.get(freqs[i])!;
      for (const k of set) {
        sum += this._keyMap.get(k)!.value;
      }
    }
    return sum;
  }

  private _bump(key: K, entry: { value: V; freq: number }): void {
    const f = entry.freq;
    const oldSet = this._freqMap.get(f)!;
    oldSet.delete(key);
    if (oldSet.size === 0) {
      this._freqMap.delete(f);
      if (this._minFreq === f) {
        this._minFreq = f + 1;
      }
    }

    const nextFreq = f + 1;
    entry.freq = nextFreq;
    let nextSet = this._freqMap.get(nextFreq);
    if (nextSet === undefined) {
      nextSet = new Set<K>();
      this._freqMap.set(nextFreq, nextSet);
    }
    nextSet.add(key);
  }
}

interface IHeapLFUNode<K, V> {
  key: K;
  value: V;
  freq: number;
  tick: number;
  heapIdx: number;
}

/**
 * Classic pre-2010 O(log N) binary min-heap LFU baseline.
 */
class HeapLFU<K, V> {
  private readonly _cap: number;
  private readonly _map = new Map<K, IHeapLFUNode<K, V>>();
  private readonly _heap: IHeapLFUNode<K, V>[] = [];
  private _tick = 0;

  constructor(cap: number) {
    this._cap = cap;
  }

  get size(): number {
    return this._map.size;
  }

  get(key: K): V | undefined {
    const node = this._map.get(key);
    if (node === undefined) {
      return undefined;
    }
    node.freq++;
    node.tick = ++this._tick;
    this._siftDown(node.heapIdx);
    return node.value;
  }

  set(key: K, value: V): void {
    const existing = this._map.get(key);
    if (existing !== undefined) {
      existing.value = value;
      existing.freq++;
      existing.tick = ++this._tick;
      this._siftDown(existing.heapIdx);
      return;
    }

    if (this._heap.length === this._cap) {
      const victim = this._heap[0];
      this._map.delete(victim.key);
      victim.key = key;
      victim.value = value;
      victim.freq = 1;
      victim.tick = ++this._tick;
      this._map.set(key, victim);
      this._siftDown(0);
      return;
    }

    const idx = this._heap.length;
    const node: IHeapLFUNode<K, V> = {
      key,
      value,
      freq: 1,
      tick: ++this._tick,
      heapIdx: idx
    };
    this._heap.push(node);
    this._map.set(key, node);
    this._siftUp(idx);
  }

  private _siftUp(idx: number): void {
    const heap = this._heap;
    const item = heap[idx];
    while (idx > 0) {
      const parentIdx = (idx - 1) >> 1;
      const parent = heap[parentIdx];
      if (!HeapLFU._less(item, parent)) {
        break;
      }
      heap[idx] = parent;
      parent.heapIdx = idx;
      idx = parentIdx;
    }
    heap[idx] = item;
    item.heapIdx = idx;
  }

  private _siftDown(idx: number): void {
    const heap = this._heap;
    const n = heap.length;
    const item = heap[idx];
    while (true) {
      const left = (idx << 1) + 1;
      if (left >= n) {
        break;
      }
      let smallest = left;
      const right = left + 1;
      if (right < n && HeapLFU._less(heap[right], heap[left])) {
        smallest = right;
      }
      if (!HeapLFU._less(heap[smallest], item)) {
        break;
      }
      const child = heap[smallest];
      heap[idx] = child;
      child.heapIdx = idx;
      idx = smallest;
    }
    heap[idx] = item;
    item.heapIdx = idx;
  }

  private static _less<K, V>(a: IHeapLFUNode<K, V>, b: IHeapLFUNode<K, V>): boolean {
    return a.freq < b.freq || (a.freq === b.freq && a.tick < b.tick);
  }
}

function createKeyPool(count: number): string[] {
  const out = new Array<string>(count);
  for (let i = 0; i < count; i++) {
    out[i] = `k_${i}`;
  }
  return out;
}

function create8020Ops(count: number): number[] {
  const out = new Array<number>(count);
  let seed = 0x9e3779b9;
  for (let i = 0; i < count; i++) {
    seed ^= seed << 13;
    seed ^= seed >>> 17;
    seed ^= seed << 5;
    const r = (seed >>> 0) % 10;
    if (r < 8) {
      out[i] = (seed >>> 0) % 800;
    } else {
      out[i] = CAPACITY + ((seed >>> 0) % 1_024);
    }
  }
  return out;
}

function createHitOps(count: number): number[] {
  const out = new Array<number>(count);
  let seed = 0x517cc1b7;
  for (let i = 0; i < count; i++) {
    seed ^= seed << 13;
    seed ^= seed >>> 17;
    seed ^= seed << 5;
    out[i] = (seed >>> 0) % CAPACITY;
  }
  return out;
}

function createScanBurstOps(): number[] {
  // Repeat: 256 hot reads -> 768 sequential one-off scan keys (> CAPACITY=512!)
  const ops: number[] = [];
  for (let cycle = 0; cycle < 4; cycle++) {
    for (let h = 0; h < HOT_SET_SIZE; h++) {
      ops.push(h);
    }
    const base = HOT_SET_SIZE + cycle * SCAN_BURST_SIZE;
    for (let s = 0; s < SCAN_BURST_SIZE; s++) {
      ops.push(base + s);
    }
  }
  return ops;
}

function fillLFU(keys: readonly string[], count: number): LFUCache<string, number> {
  const cache = new LFUCache<string, number>(count);
  for (let i = 0; i < count; i++) {
    cache.set(keys[i], i + 1);
  }
  return cache;
}

function fillScatteredLFU(keys: readonly string[], count: number): LFUCache<string, number> {
  const cache = fillLFU(keys, count);
  for (let i = 0; i < count; i++) {
    const bumps = i & 63;
    for (let b = 0; b < bumps; b++) {
      cache.get(keys[i]);
    }
  }
  return cache;
}

function fillTextbook(keys: readonly string[], count: number): TextbookSetLFU<string, number> {
  const cache = new TextbookSetLFU<string, number>(count);
  for (let i = 0; i < count; i++) {
    cache.set(keys[i], i + 1);
  }
  return cache;
}

function fillScatteredTextbook(
  keys: readonly string[],
  count: number
): TextbookSetLFU<string, number> {
  const cache = fillTextbook(keys, count);
  for (let i = 0; i < count; i++) {
    const bumps = i & 63;
    for (let b = 0; b < bumps; b++) {
      cache.get(keys[i]);
    }
  }
  return cache;
}

function fillHeapLFU(keys: readonly string[], count: number): HeapLFU<string, number> {
  const cache = new HeapLFU<string, number>(count);
  for (let i = 0; i < count; i++) {
    cache.set(keys[i], i + 1);
  }
  return cache;
}

export async function runLFUCacheBenchmarks(): Promise<void> {
  await runSuite({
    name: `LFUCache — 80% Hit / 20% Miss+Eviction (capacity = ${CAPACITY}, ${OPS_PER_RUN} ops)`,
    cases: [
      defineCase({
        name: 'Textbook Map+Set LFU: get() / set()',
        baseline: true,
        allocIterations: 20,
        setup: () => {
          const keys = createKeyPool(KEY_POOL_SIZE);
          return {
            keys,
            ops: create8020Ops(OPS_PER_RUN),
            cache: fillTextbook(keys, CAPACITY)
          };
        },
        fn(s) {
          const { keys, ops, cache } = s;
          let sum = 0;
          for (let i = 0; i < ops.length; i++) {
            const key = keys[ops[i]];
            const val = cache.get(key);
            if (val !== undefined) {
              sum += val;
            } else {
              cache.set(key, i + 1);
              sum += i + 1;
            }
          }
          return sum;
        }
      }),
      defineCase({
        name: 'Binary-Heap O(log N) LFU: get() / set()',
        allocIterations: 20,
        setup: () => {
          const keys = createKeyPool(KEY_POOL_SIZE);
          return {
            keys,
            ops: create8020Ops(OPS_PER_RUN),
            cache: fillHeapLFU(keys, CAPACITY)
          };
        },
        fn(s) {
          const { keys, ops, cache } = s;
          let sum = 0;
          for (let i = 0; i < ops.length; i++) {
            const key = keys[ops[i]];
            const val = cache.get(key);
            if (val !== undefined) {
              sum += val;
            } else {
              cache.set(key, i + 1);
              sum += i + 1;
            }
          }
          return sum;
        }
      }),
      defineCase({
        name: 'LFUCache (jsus-store): get() / set()',
        allocIterations: 100,
        setup: () => {
          const keys = createKeyPool(KEY_POOL_SIZE);
          return {
            keys,
            ops: create8020Ops(OPS_PER_RUN),
            cache: fillLFU(keys, CAPACITY)
          };
        },
        fn(s) {
          const { keys, ops, cache } = s;
          let sum = 0;
          for (let i = 0; i < ops.length; i++) {
            const key = keys[ops[i]];
            const val = cache.get(key);
            if (val !== undefined) {
              sum += val;
            } else {
              cache.set(key, i + 1);
              sum += i + 1;
            }
          }
          return sum;
        }
      })
    ]
  });

  await runSuite({
    name: `LFUCache — 100% Cache Hit / Frequency Climb (capacity = ${CAPACITY}, ${OPS_PER_RUN} reads)`,
    cases: [
      defineCase({
        name: 'Textbook Map+Set LFU: get()',
        baseline: true,
        allocIterations: 20,
        setup: () => {
          const keys = createKeyPool(CAPACITY);
          return {
            keys,
            ops: createHitOps(OPS_PER_RUN),
            cache: fillTextbook(keys, CAPACITY)
          };
        },
        fn(s) {
          const { keys, ops, cache } = s;
          let sum = 0;
          for (let i = 0; i < ops.length; i++) {
            const val = cache.get(keys[ops[i]]);
            if (val !== undefined) sum += val;
          }
          return sum;
        }
      }),
      defineCase({
        name: 'Binary-Heap O(log N) LFU: get()',
        allocIterations: 100,
        setup: () => {
          const keys = createKeyPool(CAPACITY);
          return {
            keys,
            ops: createHitOps(OPS_PER_RUN),
            cache: fillHeapLFU(keys, CAPACITY)
          };
        },
        fn(s) {
          const { keys, ops, cache } = s;
          let sum = 0;
          for (let i = 0; i < ops.length; i++) {
            const val = cache.get(keys[ops[i]]);
            if (val !== undefined) sum += val;
          }
          return sum;
        }
      }),
      defineCase({
        name: 'LFUCache (jsus-store): get()',
        allocIterations: 100,
        setup: () => {
          const keys = createKeyPool(CAPACITY);
          return {
            keys,
            ops: createHitOps(OPS_PER_RUN),
            cache: fillLFU(keys, CAPACITY)
          };
        },
        fn(s) {
          const { keys, ops, cache } = s;
          let sum = 0;
          for (let i = 0; i < ops.length; i++) {
            const val = cache.get(keys[ops[i]]);
            if (val !== undefined) sum += val;
          }
          return sum;
        }
      }),
      defineCase({
        name: 'LFUCache (jsus-store): peek() [no freq update]',
        allocIterations: 200,
        setup: () => {
          const keys = createKeyPool(CAPACITY);
          return {
            keys,
            ops: createHitOps(OPS_PER_RUN),
            cache: fillLFU(keys, CAPACITY)
          };
        },
        fn(s) {
          const { keys, ops, cache } = s;
          let sum = 0;
          for (let i = 0; i < ops.length; i++) {
            const val = cache.peek(keys[ops[i]]);
            if (val !== undefined) sum += val;
          }
          return sum;
        }
      })
    ]
  });

  await runSuite({
    name: `LFUCache — 100% Miss / Constant Eviction (capacity = ${CAPACITY}, ${OPS_PER_RUN} sets)`,
    cases: [
      defineCase({
        name: 'Textbook Map+Set LFU: set()',
        baseline: true,
        allocIterations: 5,
        setup: () => {
          const keys = createKeyPool(KEY_POOL_SIZE);
          return { keys, cache: fillTextbook(keys, CAPACITY), cursor: 0 };
        },
        fn(s) {
          const { keys, cache } = s;
          let cur = s.cursor;
          for (let i = 0; i < OPS_PER_RUN; i++) {
            cache.set(keys[CAPACITY + (cur & 2_047)], i);
            cur++;
          }
          s.cursor = cur & 2_047;
          return cache.size;
        }
      }),
      defineCase({
        name: 'LFUCache (jsus-store): set() [in-place reuse, 0 B/op]',
        allocIterations: 10,
        setup: () => {
          const keys = createKeyPool(KEY_POOL_SIZE);
          return { keys, cache: fillLFU(keys, CAPACITY), cursor: 0 };
        },
        fn(s) {
          const { keys, cache } = s;
          let cur = s.cursor;
          for (let i = 0; i < OPS_PER_RUN; i++) {
            cache.set(keys[CAPACITY + (cur & 2_047)], i);
            cur++;
          }
          s.cursor = cur & 2_047;
          return cache.size;
        }
      })
    ]
  });

  await runSuite({
    name: `LFUCache — Ordered Priority Traversal (maxFreq -> minFreq, capacity = ${CAPACITY})`,
    cases: [
      defineCase({
        name: 'Textbook Map+Set LFU: sort freq keys + iterate',
        baseline: true,
        allocIterations: 500,
        setup: () => fillScatteredTextbook(createKeyPool(CAPACITY), CAPACITY),
        fn(cache) {
          return cache.sumValuesDescendingFreq();
        }
      }),
      defineCase({
        name: 'LFUCache: values() + reset() [0 B/op]',
        allocIterations: 5_000,
        setup: () => fillScatteredLFU(createKeyPool(CAPACITY), CAPACITY).values(),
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
        name: 'LFUCache: for (const entry of cache)',
        allocIterations: 200,
        setup: () => fillScatteredLFU(createKeyPool(CAPACITY), CAPACITY),
        fn(cache) {
          let sum = 0;
          for (const entry of cache) {
            sum += entry[1];
          }
          return sum;
        }
      })
    ]
  });

  await runSuite({
    name: `LFUCache vs LRUCache — Hot Set (${HOT_SET_SIZE}) + Scan Burst (${SCAN_BURST_SIZE}), cap = 512`,
    cases: [
      defineCase({
        name: 'LRUCache(512): hot set washed out by scan bursts',
        baseline: true,
        allocIterations: 50,
        setup: () => {
          const poolSize = HOT_SET_SIZE + 4 * SCAN_BURST_SIZE;
          const keys = createKeyPool(poolSize);
          const cache = new LRUCache<string, number>(512);
          for (let i = 0; i < HOT_SET_SIZE; i++) {
            cache.set(keys[i], i + 1);
          }
          return { keys, ops: createScanBurstOps(), cache };
        },
        fn(s) {
          const { keys, ops, cache } = s;
          let hits = 0;
          for (let i = 0; i < ops.length; i++) {
            const key = keys[ops[i]];
            const val = cache.get(key);
            if (val !== undefined) {
              hits++;
            } else {
              cache.set(key, i + 1);
            }
          }
          return hits;
        }
      }),
      defineCase({
        name: 'LFUCache(512): hot set protected across scan bursts',
        allocIterations: 50,
        setup: () => {
          const poolSize = HOT_SET_SIZE + 4 * SCAN_BURST_SIZE;
          const keys = createKeyPool(poolSize);
          const cache = new LFUCache<string, number>(512);
          for (let r = 0; r < 4; r++) {
            for (let i = 0; i < HOT_SET_SIZE; i++) {
              cache.set(keys[i], i + 1);
            }
          }
          return { keys, ops: createScanBurstOps(), cache };
        },
        fn(s) {
          const { keys, ops, cache } = s;
          let hits = 0;
          for (let i = 0; i < ops.length; i++) {
            const key = keys[ops[i]];
            const val = cache.get(key);
            if (val !== undefined) {
              hits++;
            } else {
              cache.set(key, i + 1);
            }
          }
          return hits;
        }
      })
    ]
  });
}

const entryHref =
  process.argv[1] !== undefined ? pathToFileURL(resolve(process.argv[1])).href : '';
if (import.meta.url === entryHref) {
  await runLFUCacheBenchmarks();
}