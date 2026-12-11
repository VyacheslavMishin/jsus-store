// benchmarks/radix-tree.bench.ts

import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { RadixTree } from 'jsus-store/radix-tree';
import { Trie } from 'jsus-store/trie';
import { defineCase, runSuite } from './_shared/runner.js';

const DICT_SIZE = 4_096;
const LARGE_SIZE = 65_536;
const READ_OPS = 5_000;
const LARGE_READ_OPS = 10_000;
const LPM_OPS = 2_000;
const PREFIX_QUERIES = 200;
const CHURN_OPS = 1_000;

interface NaiveRadixNode<V> {
  edge: string;
  readonly children: Map<string, NaiveRadixNode<V>>;
  isEnd: boolean;
  value: V | undefined;
}

/**
 * Classic JS/npm object-node RadixTree baseline backed by per-node `Map<string, Node>`,
 * `String.prototype.slice`, and `startsWith`, with PATRICIA split/coalesce.
 */
class NaiveObjectRadixTree<V> {
  private readonly _root: NaiveRadixNode<V> = {
    edge: '',
    children: new Map(),
    isEnd: false,
    value: undefined
  };

  set(key: string, value: V): void {
    let node = this._root;
    let pos = 0;
    const len = key.length;

    while (pos < len) {
      const ch = key[pos];
      const child = node.children.get(ch);
      if (child === undefined) {
        node.children.set(ch, {
          edge: key.slice(pos),
          children: new Map(),
          isEnd: true,
          value
        });
        return;
      }

      const edge = child.edge;
      const eLen = edge.length;
      const rem = len - pos;
      const cmpLen = rem < eLen ? rem : eLen;
      let j = 1;
      while (j < cmpLen && edge.charCodeAt(j) === key.charCodeAt(pos + j)) {
        j++;
      }

      if (j < eLen) {
        const isSplitEnd = pos + j === len;
        const mid: NaiveRadixNode<V> = {
          edge: edge.slice(0, j),
          children: new Map(),
          isEnd: isSplitEnd,
          value: isSplitEnd ? value : undefined
        };
        child.edge = edge.slice(j);
        mid.children.set(child.edge[0], child);
        node.children.set(ch, mid);

        if (!isSplitEnd) {
          const tail = key.slice(pos + j);
          mid.children.set(tail[0], {
            edge: tail,
            children: new Map(),
            isEnd: true,
            value
          });
        }
        return;
      }

      pos += eLen;
      node = child;
    }

    node.isEnd = true;
    node.value = value;
  }

  get(key: string): V | undefined {
    let node = this._root;
    let pos = 0;
    const len = key.length;

    while (pos < len) {
      const child = node.children.get(key[pos]);
      if (child === undefined) {
        return undefined;
      }
      const eLen = child.edge.length;
      if (len - pos < eLen || !key.startsWith(child.edge, pos)) {
        return undefined;
      }
      pos += eLen;
      node = child;
    }

    return node.isEnd ? node.value : undefined;
  }

  delete(key: string): boolean {
    const parents: NaiveRadixNode<V>[] = [];
    const keys: string[] = [];
    let node = this._root;
    let pos = 0;
    const len = key.length;

    while (pos < len) {
      const ch = key[pos];
      const child = node.children.get(ch);
      if (child === undefined) {
        return false;
      }
      const eLen = child.edge.length;
      if (len - pos < eLen || !key.startsWith(child.edge, pos)) {
        return false;
      }
      parents.push(node);
      keys.push(ch);
      pos += eLen;
      node = child;
    }

    if (!node.isEnd) {
      return false;
    }
    node.isEnd = false;
    node.value = undefined;

    if (node.children.size === 0 && parents.length > 0) {
      const parent = parents[parents.length - 1];
      parent.children.delete(keys[keys.length - 1]);
      if (
        parents.length > 1 &&
        !parent.isEnd &&
        parent.children.size === 1
      ) {
        const onlyChild = parent.children.values().next().value!;
        onlyChild.edge = parent.edge + onlyChild.edge;
        const grandParent = parents[parents.length - 2];
        grandParent.children.set(keys[keys.length - 2], onlyChild);
      }
    } else if (parents.length > 0 && node.children.size === 1) {
      const onlyChild = node.children.values().next().value!;
      onlyChild.edge = node.edge + onlyChild.edge;
      const parent = parents[parents.length - 1];
      parent.children.set(keys[keys.length - 1], onlyChild);
    }

    return true;
  }

  longestPrefixValueOf(input: string): V | undefined {
    let node = this._root;
    let best: V | undefined = node.isEnd ? node.value : undefined;
    let pos = 0;
    const len = input.length;

    while (pos < len) {
      const child = node.children.get(input[pos]);
      if (child === undefined) {
        break;
      }
      const eLen = child.edge.length;
      if (len - pos < eLen || !input.startsWith(child.edge, pos)) {
        break;
      }
      pos += eLen;
      node = child;
      if (node.isEnd) {
        best = node.value;
      }
    }

    return best;
  }

  countWithPrefix(prefix: string): number {
    const anchor = this._findAnchor(prefix);
    return anchor === undefined ? 0 : this._countSubtree(anchor);
  }

  keysWithPrefixEager(prefix: string): string[] {
    let node = this._root;
    let pos = 0;
    const len = prefix.length;
    let built = '';

    while (pos < len) {
      const child = node.children.get(prefix[pos]);
      if (child === undefined) {
        return [];
      }
      const edge = child.edge;
      const rem = len - pos;
      if (rem <= edge.length) {
        if (!edge.startsWith(prefix.slice(pos))) {
          return [];
        }
        built += edge;
        node = child;
        const out: string[] = [];
        this._collectKeys(node, built, out);
        return out;
      }
      if (!prefix.startsWith(edge, pos)) {
        return [];
      }
      built += edge;
      pos += edge.length;
      node = child;
    }

    const out: string[] = [];
    this._collectKeys(node, built, out);
    return out;
  }

  sumAllValues(this: NaiveObjectRadixTree<number>): number {
    return this._sumSubtree(this._root);
  }

  private _findAnchor(prefix: string): NaiveRadixNode<V> | undefined {
    let node = this._root;
    let pos = 0;
    const len = prefix.length;

    while (pos < len) {
      const child = node.children.get(prefix[pos]);
      if (child === undefined) {
        return undefined;
      }
      const edge = child.edge;
      const rem = len - pos;
      if (rem <= edge.length) {
        return edge.startsWith(prefix.slice(pos)) ? child : undefined;
      }
      if (!prefix.startsWith(edge, pos)) {
        return undefined;
      }
      pos += edge.length;
      node = child;
    }

    return node;
  }

  private _countSubtree(node: NaiveRadixNode<V>): number {
    let count = node.isEnd ? 1 : 0;
    for (const child of node.children.values()) {
      count += this._countSubtree(child);
    }
    return count;
  }

  private _collectKeys(
    node: NaiveRadixNode<V>,
    current: string,
    out: string[]
  ): void {
    if (node.isEnd) {
      out.push(current);
    }
    for (const child of node.children.values()) {
      this._collectKeys(child, current + child.edge, out);
    }
  }

  private _sumSubtree(node: NaiveRadixNode<number>): number {
    let sum = node.isEnd ? (node.value as number) : 0;
    for (const child of node.children.values()) {
      sum += this._sumSubtree(child);
    }
    return sum;
  }
}

function createRouteKeys(count: number): string[] {
  const out = new Array<string>(count);
  if (count <= 4_096) {
    for (let i = 0; i < count; i++) {
      const svc = i & 15;
      const mod = (i >>> 4) & 7;
      const res = (i >>> 7) & 7;
      const item = i >>> 10;
      out[i] =
        `https://api.internal/v1/services/svc_${svc}/modules/mod_${mod}/resources/res_${res}/items/item_${item}`;
    }
    return out;
  }

  for (let i = 0; i < count; i++) {
    const svc = i & 31;
    const mod = (i >>> 5) & 15;
    const res = (i >>> 9) & 15;
    const item = i >>> 13;
    out[i] =
      `https://api.internal/v1/services/svc_${svc}/modules/mod_${mod}/resources/res_${res}/items/item_${item}`;
  }
  return out;
}

function createShuffledRouteKeys(count: number): string[] {
  const keys = createRouteKeys(count);
  let seed = 0xdeadbeef;
  for (let i = keys.length - 1; i > 0; i--) {
    seed ^= seed << 13;
    seed ^= seed >>> 17;
    seed ^= seed << 5;
    const j = (seed >>> 0) % (i + 1);
    const tmp = keys[i];
    keys[i] = keys[j];
    keys[j] = tmp;
  }
  return keys;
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
    // Mix mid-edge prefixes ('/modu') and segment boundary prefixes
    out[i] =
      (i & 3) === 0
        ? `https://api.internal/v1/services/svc_${svc}/modu`
        : `https://api.internal/v1/services/svc_${svc}/modules/mod_${mod}/`;
  }
  return out;
}

function fillRadixTree(
  keys: readonly string[],
  prealloc = false
): RadixTree<number> {
  const tree = prealloc
    ? new RadixTree<number>({ initialCapacity: keys.length * 2 })
    : new RadixTree<number>();
  for (let i = 0; i < keys.length; i++) {
    tree.set(keys[i], i + 1);
  }
  return tree;
}

function fillTrie(keys: readonly string[]): Trie<number> {
  const trie = new Trie<number>();
  for (let i = 0; i < keys.length; i++) {
    trie.set(keys[i], i + 1);
  }
  return trie;
}

function fillNaiveRadixTree(
  keys: readonly string[]
): NaiveObjectRadixTree<number> {
  const tree = new NaiveObjectRadixTree<number>();
  for (let i = 0; i < keys.length; i++) {
    tree.set(keys[i], i + 1);
  }
  return tree;
}

function fillNativeMap(keys: readonly string[]): Map<string, number> {
  const map = new Map<string, number>();
  for (let i = 0; i < keys.length; i++) {
    map.set(keys[i], i + 1);
  }
  return map;
}

export async function runRadixTreeBenchmarks(): Promise<void> {
  await runSuite({
    name: `RadixTree — Bulk Build / Insert (${DICT_SIZE} hierarchical routes)`,
    cases: [
      defineCase({
        name: 'NaiveObjectRadixTree (Map + slice): set()',
        baseline: true,
        allocIterations: 5,
        setup: () => createRouteKeys(DICT_SIZE),
        fn(keys) {
          const tree = fillNaiveRadixTree(keys);
          return tree.get(keys[0]) ?? 0;
        }
      }),
      defineCase({
        name: 'Trie (jsus-store SoA LCRS): set()',
        allocIterations: 5,
        setup: () => createRouteKeys(DICT_SIZE),
        fn(keys) {
          const trie = fillTrie(keys);
          return trie.size;
        }
      }),
      defineCase({
        name: 'RadixTree (jsus-store 5-buf AoSoA, dynamic): set()',
        allocIterations: 10,
        setup: () => createRouteKeys(DICT_SIZE),
        fn(keys) {
          const tree = fillRadixTree(keys, false);
          return tree.size;
        }
      }),
      defineCase({
        name: 'RadixTree (jsus-store 5-buf AoSoA, prealloc): set()',
        allocIterations: 10,
        setup: () => createRouteKeys(DICT_SIZE),
        fn(keys) {
          const tree = fillRadixTree(keys, true);
          return tree.size;
        }
      })
    ]
  });

  await runSuite({
    name: `RadixTree — Exact Lookup get() (${DICT_SIZE} routes, ${READ_OPS} hits)`,
    cases: [
      defineCase({
        name: 'NaiveObjectRadixTree (Map + startsWith): get()',
        baseline: true,
        allocIterations: 100,
        setup: () => {
          const keys = createRouteKeys(DICT_SIZE);
          return {
            keys,
            ops: createReadIndices(DICT_SIZE, READ_OPS),
            tree: fillNaiveRadixTree(keys)
          };
        },
        fn(s) {
          const { keys, ops, tree } = s;
          let sum = 0;
          for (let i = 0; i < ops.length; i++) {
            const v = tree.get(keys[ops[i]]);
            if (v !== undefined) sum += v;
          }
          return sum;
        }
      }),
      defineCase({
        name: 'Trie (jsus-store SoA LCRS): get()',
        allocIterations: 100,
        setup: () => {
          const keys = createRouteKeys(DICT_SIZE);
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
        name: 'RadixTree (jsus-store 5-buf AoSoA): get() [0 B/op]',
        allocIterations: 100,
        setup: () => {
          const keys = createRouteKeys(DICT_SIZE);
          return {
            keys,
            ops: createReadIndices(DICT_SIZE, READ_OPS),
            tree: fillRadixTree(keys)
          };
        },
        fn(s) {
          const { keys, ops, tree } = s;
          let sum = 0;
          for (let i = 0; i < ops.length; i++) {
            const v = tree.get(keys[ops[i]]);
            if (v !== undefined) sum += v;
          }
          return sum;
        }
      }),
      defineCase({
        name: 'Native Map<string, number>: get() [reference]',
        allocIterations: 200,
        setup: () => {
          const keys = createRouteKeys(DICT_SIZE);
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
    name: `RadixTree — Longest Prefix Match (${DICT_SIZE} routes, ${LPM_OPS} lookups)`,
    cases: [
      defineCase({
        name: 'Native Map: slice() + get() loop',
        baseline: true,
        allocIterations: 5,
        setup: () => {
          const keys = createRouteKeys(DICT_SIZE);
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
              const v = map.get(
                len === input.length ? input : input.slice(0, len)
              );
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
        name: 'NaiveObjectRadixTree: longestPrefixValueOf()',
        allocIterations: 50,
        setup: () => {
          const keys = createRouteKeys(DICT_SIZE);
          return {
            inputs: createLpmInputs(keys, LPM_OPS),
            tree: fillNaiveRadixTree(keys)
          };
        },
        fn(s) {
          const { inputs, tree } = s;
          let sum = 0;
          for (let i = 0; i < inputs.length; i++) {
            const v = tree.longestPrefixValueOf(inputs[i]);
            if (v !== undefined) sum += v;
          }
          return sum;
        }
      }),
      defineCase({
        name: 'Trie (jsus-store): longestPrefixValueOf() [0 B/op]',
        allocIterations: 100,
        setup: () => {
          const keys = createRouteKeys(DICT_SIZE);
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
      }),
      defineCase({
        name: 'RadixTree (jsus-store): longestPrefixValueOf() [0 B/op]',
        allocIterations: 100,
        setup: () => {
          const keys = createRouteKeys(DICT_SIZE);
          return {
            inputs: createLpmInputs(keys, LPM_OPS),
            tree: fillRadixTree(keys)
          };
        },
        fn(s) {
          const { inputs, tree } = s;
          let sum = 0;
          for (let i = 0; i < inputs.length; i++) {
            const v = tree.longestPrefixValueOf(inputs[i]);
            if (v !== undefined) sum += v;
          }
          return sum;
        }
      })
    ]
  });

  await runSuite({
    name: `RadixTree — Prefix Count & Top-5 Autocomplete (${DICT_SIZE} routes, ${PREFIX_QUERIES} queries)`,
    cases: [
      defineCase({
        name: 'Native Map: full startsWith() scan (count)',
        baseline: true,
        allocIterations: 5,
        setup: () => {
          const keys = createRouteKeys(DICT_SIZE);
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
        name: 'NaiveObjectRadixTree: eager keysWithPrefixEager()',
        allocIterations: 10,
        setup: () => {
          const keys = createRouteKeys(DICT_SIZE);
          return {
            queries: createPrefixQueries(PREFIX_QUERIES),
            tree: fillNaiveRadixTree(keys)
          };
        },
        fn(s) {
          const { queries, tree } = s;
          let total = 0;
          for (let i = 0; i < queries.length; i++) {
            const matches = tree.keysWithPrefixEager(queries[i]);
            total += matches.length < 5 ? matches.length : 5;
          }
          return total;
        }
      }),
      defineCase({
        name: 'Trie (jsus-store): countWithPrefix() [O(|p|), 0 B/op]',
        allocIterations: 500,
        setup: () => {
          const keys = createRouteKeys(DICT_SIZE);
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
        name: 'RadixTree (jsus-store): countWithPrefix() [O(|p|), 0 B/op]',
        allocIterations: 500,
        setup: () => {
          const keys = createRouteKeys(DICT_SIZE);
          return {
            queries: createPrefixQueries(PREFIX_QUERIES),
            tree: fillRadixTree(keys)
          };
        },
        fn(s) {
          const { queries, tree } = s;
          let total = 0;
          for (let i = 0; i < queries.length; i++) {
            total += tree.countWithPrefix(queries[i]);
          }
          return total;
        }
      }),
      defineCase({
        name: 'RadixTree (jsus-store): keysWithPrefix() [lazy take 5]',
        allocIterations: 100,
        setup: () => {
          const keys = createRouteKeys(DICT_SIZE);
          return {
            queries: createPrefixQueries(PREFIX_QUERIES),
            tree: fillRadixTree(keys)
          };
        },
        fn(s) {
          const { queries, tree } = s;
          let total = 0;
          for (let i = 0; i < queries.length; i++) {
            const it = tree.keysWithPrefix(queries[i]);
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
    name: `RadixTree — Read-Only Traversal (${DICT_SIZE} routes)`,
    cases: [
      defineCase({
        name: 'NaiveObjectRadixTree: recursive sumAllValues()',
        baseline: true,
        allocIterations: 50,
        setup: () => fillNaiveRadixTree(createRouteKeys(DICT_SIZE)),
        fn(tree) {
          return tree.sumAllValues();
        }
      }),
      defineCase({
        name: 'Trie (jsus-store): values() + reset() [0 B/op]',
        allocIterations: 200,
        setup: () => fillTrie(createRouteKeys(DICT_SIZE)).values(),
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
        name: 'RadixTree (jsus-store): values() + reset() [0 B/op]',
        allocIterations: 200,
        setup: () => fillRadixTree(createRouteKeys(DICT_SIZE)).values(),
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
        name: 'RadixTree (jsus-store): valuesWithPrefix(".../svc_0/") + reset() [0 B/op]',
        allocIterations: 1_000,
        setup: () =>
          fillRadixTree(createRouteKeys(DICT_SIZE)).valuesWithPrefix(
            'https://api.internal/v1/services/svc_0/'
          ),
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
        name: 'RadixTree (jsus-store): for (const entry of tree)',
        allocIterations: 50,
        setup: () => fillRadixTree(createRouteKeys(DICT_SIZE)),
        fn(tree) {
          let sum = 0;
          for (const entry of tree) {
            sum += entry[1];
          }
          return sum;
        }
      })
    ]
  });

  await runSuite({
    name: `RadixTree — Sliding-Window Churn (set + delete/coalesce, ${CHURN_OPS} pairs over 2048 active)`,
    cases: [
      defineCase({
        name: 'NaiveObjectRadixTree: set() + delete()',
        baseline: true,
        allocIterations: 20,
        setup: () => {
          const keys = createShuffledRouteKeys(DICT_SIZE);
          const tree = fillNaiveRadixTree(keys.slice(0, 2048));
          return { keys, tree, cursor: 2048 };
        },
        fn(s) {
          const { keys, tree } = s;
          let c = s.cursor;
          let removed = 0;
          for (let i = 0; i < CHURN_OPS; i++) {
            const addIdx = c & 4095;
            const delIdx = (c - 2048) & 4095;
            tree.set(keys[addIdx], addIdx + 1);
            if (tree.delete(keys[delIdx])) removed++;
            c++;
          }
          s.cursor = c;
          return removed;
        }
      }),
      defineCase({
        name: 'RadixTree (jsus-store): set() + delete()',
        allocIterations: 20,
        setup: () => {
          const keys = createShuffledRouteKeys(DICT_SIZE);
          const tree = fillRadixTree(keys.slice(0, 2048));
          return { keys, tree, cursor: 2048 };
        },
        fn(s) {
          const { keys, tree } = s;
          let c = s.cursor;
          let removed = 0;
          for (let i = 0; i < CHURN_OPS; i++) {
            const addIdx = c & 4095;
            const delIdx = (c - 2048) & 4095;
            tree.set(keys[addIdx], addIdx + 1);
            if (tree.delete(keys[delIdx])) removed++;
            c++;
          }
          s.cursor = c;
          return removed;
        }
      })
    ]
  });

  await runSuite({
    name: `RadixTree — Out-of-L2 Scale (${LARGE_SIZE} routes, ${LARGE_READ_OPS} get() hits)`,
    cases: [
      defineCase({
        name: 'NaiveObjectRadixTree (Map + startsWith): get()',
        baseline: true,
        allocIterations: 20,
        setup: () => {
          const keys = createRouteKeys(LARGE_SIZE);
          return {
            keys,
            ops: createReadIndices(LARGE_SIZE, LARGE_READ_OPS),
            tree: fillNaiveRadixTree(keys)
          };
        },
        fn(s) {
          const { keys, ops, tree } = s;
          let sum = 0;
          for (let i = 0; i < ops.length; i++) {
            const v = tree.get(keys[ops[i]]);
            if (v !== undefined) sum += v;
          }
          return sum;
        }
      }),
      defineCase({
        name: 'Trie (jsus-store SoA LCRS): get()',
        allocIterations: 20,
        setup: () => {
          const keys = createRouteKeys(LARGE_SIZE);
          return {
            keys,
            ops: createReadIndices(LARGE_SIZE, LARGE_READ_OPS),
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
        name: 'RadixTree (jsus-store 5-buf AoSoA): get() [0 B/op]',
        allocIterations: 20,
        setup: () => {
          const keys = createRouteKeys(LARGE_SIZE);
          return {
            keys,
            ops: createReadIndices(LARGE_SIZE, LARGE_READ_OPS),
            tree: fillRadixTree(keys)
          };
        },
        fn(s) {
          const { keys, ops, tree } = s;
          let sum = 0;
          for (let i = 0; i < ops.length; i++) {
            const v = tree.get(keys[ops[i]]);
            if (v !== undefined) sum += v;
          }
          return sum;
        }
      })
    ]
  });
}

const entryHref =
  process.argv[1] !== undefined
    ? pathToFileURL(resolve(process.argv[1])).href
    : '';
if (import.meta.url === entryHref) {
  await runRadixTreeBenchmarks();
}