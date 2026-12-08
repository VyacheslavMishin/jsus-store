// benchmarks/trie.bench.ts

import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { Trie } from 'jsus-store/trie';
import { defineCase, runSuite } from './_shared/runner.js';

const DICT_SIZE = 4_096;
const READ_OPS = 5_000;
const LPM_OPS = 2_000;
const PREFIX_QUERIES = 200;

interface NaiveTrieNode<V> {
  readonly children: Map<string, NaiveTrieNode<V>>;
  isEnd: boolean;
  value: V | undefined;
}

/**
 * Classic JS/npm object-node Trie baseline backed by per-node `Map<string, Node>`.
 */
class NaiveObjectTrie<V> {
  private readonly _root: NaiveTrieNode<V> = {
    children: new Map(),
    isEnd: false,
    value: undefined
  };

  set(key: string, value: V): void {
    let node = this._root;
    for (let i = 0; i < key.length; i++) {
      const ch = key[i];
      let child = node.children.get(ch);
      if (child === undefined) {
        child = { children: new Map(), isEnd: false, value: undefined };
        node.children.set(ch, child);
      }
      node = child;
    }
    node.isEnd = true;
    node.value = value;
  }

  get(key: string): V | undefined {
    let node = this._root;
    for (let i = 0; i < key.length; i++) {
      const child = node.children.get(key[i]);
      if (child === undefined) {
        return undefined;
      }
      node = child;
    }
    return node.isEnd ? node.value : undefined;
  }

  longestPrefixValueOf(input: string): V | undefined {
    let node = this._root;
    let best: V | undefined = node.isEnd ? node.value : undefined;
    for (let i = 0; i < input.length; i++) {
      const child = node.children.get(input[i]);
      if (child === undefined) {
        break;
      }
      node = child;
      if (node.isEnd) {
        best = node.value;
      }
    }
    return best;
  }

  countWithPrefix(prefix: string): number {
    let node = this._root;
    for (let i = 0; i < prefix.length; i++) {
      const child = node.children.get(prefix[i]);
      if (child === undefined) {
        return 0;
      }
      node = child;
    }
    return this._countSubtree(node);
  }

  keysWithPrefixEager(prefix: string): string[] {
    let node = this._root;
    for (let i = 0; i < prefix.length; i++) {
      const child = node.children.get(prefix[i]);
      if (child === undefined) {
        return [];
      }
      node = child;
    }
    const out: string[] = [];
    this._collectKeys(node, prefix, out);
    return out;
  }

  sumAllValues(this: NaiveObjectTrie<number>): number {
    return this._sumSubtree(this._root);
  }

  private _countSubtree(node: NaiveTrieNode<V>): number {
    let count = node.isEnd ? 1 : 0;
    for (const child of node.children.values()) {
      count += this._countSubtree(child);
    }
    return count;
  }

  private _collectKeys(
    node: NaiveTrieNode<V>,
    current: string,
    out: string[]
  ): void {
    if (node.isEnd) {
      out.push(current);
    }
    for (const [ch, child] of node.children) {
      this._collectKeys(child, current + ch, out);
    }
  }

  private _sumSubtree(node: NaiveTrieNode<number>): number {
    let sum = node.isEnd ? (node.value as number) : 0;
    for (const child of node.children.values()) {
      sum += this._sumSubtree(child);
    }
    return sum;
  }
}

function createHierarchicalKeys(count: number): string[] {
  const out = new Array<string>(count);
  for (let i = 0; i < count; i++) {
    const svc = i & 15; // 16 services
    const mod = (i >>> 4) & 7; // 8 modules
    const res = (i >>> 7) & 7; // 8 resources
    const item = i >>> 10; // 4 items
    out[i] = `svc_${svc}/mod_${mod}/resource_${res}/item_${item}`;
  }
  return out;
}

function createLpmInputs(keys: readonly string[], count: number): string[] {
  const out = new Array<string>(count);
  let seed = 0x9e3779b9;
  for (let i = 0; i < count; i++) {
    seed ^= seed << 13;
    seed ^= seed >>> 17;
    seed ^= seed << 5;
    const base = keys[(seed >>> 0) % keys.length];
    out[i] = `${base}/extra/subpath_${i & 31}`;
  }
  return out;
}

function createReadIndices(max: number, count: number): number[] {
  const out = new Array<number>(count);
  let seed = 0x517cc1b7;
  for (let i = 0; i < count; i++) {
    seed ^= seed << 13;
    seed ^= seed >>> 17;
    seed ^= seed << 5;
    out[i] = (seed >>> 0) % max;
  }
  return out;
}

function createPrefixQueries(count: number): string[] {
  const out = new Array<string>(count);
  for (let i = 0; i < count; i++) {
    const svc = i & 15;
    const mod = (i >>> 4) & 7;
    out[i] = (i & 3) === 0 ? `svc_${svc}/` : `svc_${svc}/mod_${mod}/`;
  }
  return out;
}

function fillTrie(keys: readonly string[]): Trie<number> {
  const trie = new Trie<number>();
  for (let i = 0; i < keys.length; i++) {
    trie.set(keys[i], i + 1);
  }
  return trie;
}

function fillNaiveTrie(keys: readonly string[]): NaiveObjectTrie<number> {
  const trie = new NaiveObjectTrie<number>();
  for (let i = 0; i < keys.length; i++) {
    trie.set(keys[i], i + 1);
  }
  return trie;
}

function fillNativeMap(keys: readonly string[]): Map<string, number> {
  const map = new Map<string, number>();
  for (let i = 0; i < keys.length; i++) {
    map.set(keys[i], i + 1);
  }
  return map;
}

export async function runTrieBenchmarks(): Promise<void> {
  await runSuite({
    name: `Trie — Bulk Build / Insert (${DICT_SIZE} hierarchical keys)`,
    cases: [
      defineCase({
        name: 'NaiveObjectTrie (Map per node): set()',
        baseline: true,
        allocIterations: 5,
        setup: () => createHierarchicalKeys(DICT_SIZE),
        fn(keys) {
          const trie = fillNaiveTrie(keys);
          return trie.get(keys[0]) ?? 0;
        }
      }),
      defineCase({
        name: 'Trie (jsus-store SoA LCRS): set()',
        allocIterations: 10,
        setup: () => createHierarchicalKeys(DICT_SIZE),
        fn(keys) {
          const trie = fillTrie(keys);
          return trie.size;
        }
      })
    ]
  });

  await runSuite({
    name: `Trie — Exact Lookup get() (${DICT_SIZE} keys, ${READ_OPS} hits)`,
    cases: [
      defineCase({
        name: 'NaiveObjectTrie (Map per node): get()',
        baseline: true,
        allocIterations: 100,
        setup: () => {
          const keys = createHierarchicalKeys(DICT_SIZE);
          return {
            keys,
            ops: createReadIndices(DICT_SIZE, READ_OPS),
            trie: fillNaiveTrie(keys)
          };
        },
        fn(s) {
          const { keys, ops, trie } = s;
          let sum = 0;
          for (let i = 0; i < ops.length; i++) {
            const v = trie.get(keys[ops[i]]);
            if (v !== undefined) sum += v;
          }
          return sum;
        }
      }),
      defineCase({
        name: 'Trie (jsus-store SoA LCRS): get()',
        allocIterations: 100,
        setup: () => {
          const keys = createHierarchicalKeys(DICT_SIZE);
          return {
            keys,
            ops: createReadIndices(DICT_SIZE, READ_OPS),
            trie: fillTrie(keys)
          };
        },
        fn(s) {
          const { keys, ops, trie } = s;
          let sum = 0;
          for (let i = 0; i < ops.length; i++) {
            const v = trie.get(keys[ops[i]]);
            if (v !== undefined) sum += v;
          }
          return sum;
        }
      }),
      defineCase({
        name: 'Native Map<string, number>: get() [reference]',
        allocIterations: 200,
        setup: () => {
          const keys = createHierarchicalKeys(DICT_SIZE);
          return {
            keys,
            ops: createReadIndices(DICT_SIZE, READ_OPS),
            map: fillNativeMap(keys)
          };
        },
        fn(s) {
          const { keys, ops, map } = s;
          let sum = 0;
          for (let i = 0; i < ops.length; i++) {
            const v = map.get(keys[ops[i]]);
            if (v !== undefined) sum += v;
          }
          return sum;
        }
      })
    ]
  });

  await runSuite({
    name: `Trie — Longest Prefix Match (${DICT_SIZE} routes, ${LPM_OPS} lookups)`,
    cases: [
      defineCase({
        name: 'Native Map: slice() + get() loop',
        baseline: true,
        allocIterations: 10,
        setup: () => {
          const keys = createHierarchicalKeys(DICT_SIZE);
          return {
            inputs: createLpmInputs(keys, LPM_OPS),
            map: fillNativeMap(keys)
          };
        },
        fn(s) {
          const { inputs, map } = s;
          let sum = 0;
          for (let i = 0; i < inputs.length; i++) {
            const input = inputs[i];
            for (let len = input.length; len >= 0; len--) {
              const v = map.get(len === input.length ? input : input.slice(0, len));
              if (v !== undefined) {
                sum += v;
                break;
              }
            }
          }
          return sum;
        }
      }),
      defineCase({
        name: 'NaiveObjectTrie: longestPrefixValueOf()',
        allocIterations: 50,
        setup: () => {
          const keys = createHierarchicalKeys(DICT_SIZE);
          return {
            inputs: createLpmInputs(keys, LPM_OPS),
            trie: fillNaiveTrie(keys)
          };
        },
        fn(s) {
          const { inputs, trie } = s;
          let sum = 0;
          for (let i = 0; i < inputs.length; i++) {
            const v = trie.longestPrefixValueOf(inputs[i]);
            if (v !== undefined) sum += v;
          }
          return sum;
        }
      }),
      defineCase({
        name: 'Trie (jsus-store): longestPrefixValueOf() [0 B/op]',
        allocIterations: 100,
        setup: () => {
          const keys = createHierarchicalKeys(DICT_SIZE);
          return {
            inputs: createLpmInputs(keys, LPM_OPS),
            trie: fillTrie(keys)
          };
        },
        fn(s) {
          const { inputs, trie } = s;
          let sum = 0;
          for (let i = 0; i < inputs.length; i++) {
            const v = trie.longestPrefixValueOf(inputs[i]);
            if (v !== undefined) sum += v;
          }
          return sum;
        }
      })
    ]
  });

  await runSuite({
    name: `Trie — Prefix Count & Top-5 Autocomplete (${DICT_SIZE} keys, ${PREFIX_QUERIES} queries)`,
    cases: [
      defineCase({
        name: 'Native Map: full startsWith() scan (count)',
        baseline: true,
        allocIterations: 5,
        setup: () => {
          const keys = createHierarchicalKeys(DICT_SIZE);
          return {
            queries: createPrefixQueries(PREFIX_QUERIES),
            map: fillNativeMap(keys)
          };
        },
        fn(s) {
          const { queries, map } = s;
          let total = 0;
          for (let i = 0; i < queries.length; i++) {
            const p = queries[i];
            for (const k of map.keys()) {
              if (k.startsWith(p)) total++;
            }
          }
          return total;
        }
      }),
      defineCase({
        name: 'NaiveObjectTrie: eager keysWithPrefixEager()',
        allocIterations: 10,
        setup: () => {
          const keys = createHierarchicalKeys(DICT_SIZE);
          return {
            queries: createPrefixQueries(PREFIX_QUERIES),
            trie: fillNaiveTrie(keys)
          };
        },
        fn(s) {
          const { queries, trie } = s;
          let total = 0;
          for (let i = 0; i < queries.length; i++) {
            const matches = trie.keysWithPrefixEager(queries[i]);
            total += matches.length < 5 ? matches.length : 5;
          }
          return total;
        }
      }),
      defineCase({
        name: 'Trie (jsus-store): countWithPrefix() [O(|p|), 0 B/op]',
        allocIterations: 500,
        setup: () => {
          const keys = createHierarchicalKeys(DICT_SIZE);
          return {
            queries: createPrefixQueries(PREFIX_QUERIES),
            trie: fillTrie(keys)
          };
        },
        fn(s) {
          const { queries, trie } = s;
          let total = 0;
          for (let i = 0; i < queries.length; i++) {
            total += trie.countWithPrefix(queries[i]);
          }
          return total;
        }
      }),
      defineCase({
        name: 'Trie (jsus-store): keysWithPrefix() [lazy take 5]',
        allocIterations: 100,
        setup: () => {
          const keys = createHierarchicalKeys(DICT_SIZE);
          return {
            queries: createPrefixQueries(PREFIX_QUERIES),
            trie: fillTrie(keys)
          };
        },
        fn(s) {
          const { queries, trie } = s;
          let total = 0;
          for (let i = 0; i < queries.length; i++) {
            const it = trie.keysWithPrefix(queries[i]);
            for (let k = 0; k < 5; k++) {
              const step = it.next();
              if (step.done) break;
              total += step.value.length;
            }
          }
          return total;
        }
      })
    ]
  });

  await runSuite({
    name: `Trie — Read-Only Traversal (${DICT_SIZE} keys)`,
    cases: [
      defineCase({
        name: 'NaiveObjectTrie: recursive sumAllValues()',
        baseline: true,
        allocIterations: 50,
        setup: () => fillNaiveTrie(createHierarchicalKeys(DICT_SIZE)),
        fn(trie) {
          return trie.sumAllValues();
        }
      }),
      defineCase({
        name: 'Trie (jsus-store): values() + reset() [0 B/op]',
        allocIterations: 200,
        setup: () => fillTrie(createHierarchicalKeys(DICT_SIZE)).values(),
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
        name: 'Trie (jsus-store): valuesWithPrefix("svc_0/") + reset() [0 B/op]',
        allocIterations: 1_000,
        setup: () =>
          fillTrie(createHierarchicalKeys(DICT_SIZE)).valuesWithPrefix('svc_0/'),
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
        name: 'Trie (jsus-store): for (const entry of trie)',
        allocIterations: 50,
        setup: () => fillTrie(createHierarchicalKeys(DICT_SIZE)),
        fn(trie) {
          let sum = 0;
          for (const entry of trie) {
            sum += entry[1];
          }
          return sum;
        }
      })
    ]
  });
}

const entryHref =
  process.argv[1] !== undefined ? pathToFileURL(resolve(process.argv[1])).href : '';
if (import.meta.url === entryHref) {
  await runTrieBenchmarks();
}