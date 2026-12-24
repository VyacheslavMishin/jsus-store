# 4. Eviction Caches

`jsus-store` provides six specialized in-memory caches engineered for `0 B/op` steady-state eviction. Once a cache reaches capacity, evicted node shells are recycled in place via intrusive `freeList` pools rather than allocated and garbage-collected on every miss.

---

## Which Eviction Policy Should I Use?

| Cache | Subpath | Eviction Victim | Scan Resistant? | Best Workload Profile |
| :--- | :--- | :--- | :--- | :--- |
| **`LRUCache<K, V>`** | `jsus-store/cache` | Least recently accessed (`back`) | No | General-purpose temporal locality (sessions, parsed configs, recent queries) |
| **`MRUCache<K, V>`** | `jsus-store/cache` | Most recently accessed (`front`) | Yes (cyclic) | Cyclic sequential scans larger than cache capacity where older items will be reused soonest |
| **`LFUCache<K, V>`** | `jsus-store/lfu-cache` | Lowest access count, LRU tie-break | Partial | Skewed popularity distributions (CDN assets, hot feature flags, static metadata) |
| **`SLRUCache<K, V>`** | `jsus-store/slru-cache` | LRU of `probationary` segment | **Yes** | Database buffer pools & mixed workloads where one-off scans must not evict hot working sets |
| **`TwoQCache<K, V>`** | `jsus-store/two-q-cache` | Oldest in `A1in` or LRU in `Am` | **Yes (strong)** | Correlated reference bursts & heavy sequential scans (tracks evicted keys in ghost queue `A1out`) |
| **`TTLCache<K, V>`** | `jsus-store/ttl-cache` | Expired entries first, then `min(expiresAt)` | N/A | Time-bounded tokens, rate-limit windows, DNS/API responses without `setTimeout` overhead |

---

## Shared Cache Guarantees (`ICache` / `IBoundedCache`)

All caches share a consistent lifecycle and zero-allocation design:
* **Non-Mutating Inspection (`peek` vs `get`):** `get(key)` updates recency/frequency metadata (or sliding TTL), whereas `peek(key)`, `has(key)`, `front`, `back`, and all iterators inspect entries **without** altering eviction order.
* **In-Place Eviction Recycling:** When full, `set(newKey, newValue)` reuses the evicted node shell directly (`0 B/op` steady-state churn). Calling `clear()` clears key/value references for GC safety while keeping pooled shells warm; calling `trim()` releases unused pooled shells back to the garbage collector.
* **Runtime Resizing (`resize(newCapacity)`):** Dynamically shrinks or expands `capacity` on all bounded caches (`LRU`, `MRU`, `LFU`, `SLRU`, `2Q`), immediately evicting excess victims according to policy if `newCapacity < size`.
* **Pull-Based Eviction Control (Zero Callbacks):** To coordinate external resource registries without `onEvict` callbacks or re-entrancy inside `set()`, all bounded caches (`IBoundedCache`) expose `peekVictimKey()` (non-mutating), `popVictimKey()` (removes and returns the next victim key while recycling its shell), and `setEvict(key, value)` (in-place `set()` returning the evicted resident key, or `undefined`). Use an explicit `while (cache.size > target) { release(cache.popVictimKey()!); } cache.resize(target);` loop before shrinking when external cleanup is needed.
* **Cross-Realm Type Guards:** All six caches expose static prototype-branded guards (`LRUCache.isLRUCache`, `MRUCache.isMRUCache`, `LFUCache.isLFUCache`, `SLRUCache.isSLRUCache`, `TwoQCache.isTwoQCache`, `TTLCache.isTTLCache`).

::: warning Shared Mutable `[K, V]` Tuple in Entry Iterators
`bidirIter()`, `reverseIter()`, `iterator()`, and `[Symbol.iterator]()` reuse a **single mutable `[K, V]` tuple** across steps. Use `keys()`, `values()`, `frontKey`, `backKey`, or `.toArray()` when retaining pairs across loop iterations.
:::

---

## `LRUCache<K, V>` & `MRUCache<K, V>` (`jsus-store/cache`)

Both `LRUCache` and `MRUCache` maintain a native V8 `Map` paired with a monomorphic doubly-linked list oriented from `front` (**MRU**) to `back` (**LRU**):

* **`LRUCache`:** Evicts `back` (least recently used) when full.
* **`MRUCache`:** Evicts `front` (most recently used) when full—overwriting the head node in place without pointer rewiring.

```ts
import { LRUCache, MRUCache } from 'jsus-store/cache';

// LRU: keeps the 3 most recently accessed items
const lru = new LRUCache<string, number>(3, [
  ['a', 1],
  ['b', 2],
  ['c', 3],
]);

lru.get('a');      // promotes 'a' to front (MRU): ['a', 'c', 'b']
lru.set('d', 4);   // full -> evicts 'b' (LRU) in place
console.log(lru.has('b')); // false
console.log(lru.frontKey, lru.backKey); // 'd', 'c'

// MRU: evicts the most recently touched entry when full
const mru = new MRUCache<number, string>(2);
mru.set(1, 'one').set(2, 'two').set(3, 'three'); // evicts 2
console.log(mru.has(1), mru.has(2)); // true, false
```

---

## `LFUCache<K, V>` (`jsus-store/lfu-cache`)

An $O(1)$ Least Frequently Used cache backed by a native `Map` and a **two-level intrusive doubly-linked list**: an outer list of frequency buckets (`maxFrequency` at `front` down to `minFrequency` at `back`) and inner MRU-to-LRU node lists within each bucket.

* Every `get()` hit or `set()` update increments the entry's frequency by `1` and promotes it to the MRU head of the next frequency bucket in $O(1)$ time.
* Newly inserted keys enter at frequency `1`. When full, `set()` evicts `back` (the least recently used entry in `minFrequency`) and reuses both its node and frequency bucket shells from dual `freeList` pools.

```ts
import { LFUCache } from 'jsus-store/lfu-cache';

const lfu = new LFUCache<string, string>(2);
lfu.set('config', 'v1').set('theme', 'dark');

// Access 'config' twice -> frequency becomes 3
lfu.get('config');
lfu.get('config');

console.log(lfu.peekFrequency('config')); // 3 (non-mutating)
console.log(lfu.minFrequency, lfu.maxFrequency); // 1, 3

// Inserting 'user' evicts 'theme' (freq 1), preserving 'config' (freq 3)
lfu.set('user', 'alice');
console.log(lfu.has('theme'), lfu.has('config')); // false, true
```
---

## `SLRUCache<K, V>` (`jsus-store/slru-cache`)

An $O(1)$ **Segmented LRU** scan-resistant cache backed by a native `Map` and two intrusive doubly-linked LRU lists:
1. **`probationary` segment:** Newly inserted keys enter here at the MRU head. One-off sequential scans churn strictly inside `probationary` without touching hot keys.
2. **`protected` segment** (default `protectedRatio: 0.8`, i.e. 80% of `capacity`): Any `get()` hit or `set()` update on a `probationary` entry promotes it to `protected`. If `protected` is already at `protectedCapacity`, its LRU tail is demoted back to the MRU head of `probationary`.

```ts
import { SLRUCache } from 'jsus-store/slru-cache';

const cache = new SLRUCache<string, number>(10, undefined, {
  protectedRatio: 0.8, // 8 protected slots, 2 probationary slots
});

// Insert and touch 'hot-key' once to promote it into the protected segment
cache.set('hot-key', 42);
cache.get('hot-key');
console.log(cache.isProtected('hot-key')); // true

// A sequential scan of 20 cold keys only churns the 2 probationary slots
for (let i = 0; i < 20; i++) {
  cache.set(`scan-${i}`, i);
}

console.log(cache.has('hot-key')); // true (survived the scan!)
```

---

## `TwoQCache<K, V>` (`jsus-store/two-q-cache`)

An $O(1)$ **Two-Queue (2Q)** scan- and burst-resistant cache backed by a native `Map` and three intrusive doubly-linked lists:
1. **`A1in` (FIFO intake queue, default `inRatio: 0.25`):** Newly inserted keys enter `A1in`. **Hits inside `A1in` do not promote or reorder entries**, filtering out correlated reference bursts (e.g. a page reading the same record 5 times in 1 ms and never again).
2. **`A1out` (non-resident FIFO ghost queue, default `outRatio: 0.5`):** When `A1in` overflows, evicted keys (with values cleared) are remembered in `A1out`. Ghost entries do not count toward `size` and are invisible to `has()`, `peek()`, `get()`, and iterators.
3. **`Am` (hot LRU queue):** When a key currently tracked in `A1out` is re-inserted via `set()`, 2Q recognizes it as a genuinely recurring item and promotes it directly into `Am`.

* **Pull-API Semantics:** Unlike `backKey`, `peekVictimKey()` and `popVictimKey()` follow the exact miss-eviction policy (`A1in` tail when `inSize >= inCapacity` or `mainSize === 0`, otherwise `Am` LRU tail). Evicting from `A1in` via `popVictimKey()` moves the key into `A1out` when `outCapacity > 0`. `setEvict(key, value)` accounts for ghost hits in `A1out` and always returns the evicted **resident** key (never a discarded ghost key).

```ts
import { TwoQCache } from 'jsus-store/two-q-cache';

const twoQ = new TwoQCache<string, string>(4, undefined, {
  inRatio: 0.25, // 1 slot in A1in, 3 slots in Am
  outRatio: 0.5, // up to 2 ghost keys remembered in A1out
});

twoQ.set('k1', 'v1');
twoQ.get('k1'); // burst hit in A1in: stays in A1in

twoQ.set('k2', 'v2'); // 'k1' overflows A1in -> moves to ghost queue A1out
console.log(twoQ.has('k1'));      // false (non-resident)
console.log(twoQ.hasGhost('k1')); // true (tracked as ghost)

// Re-inserting 'k1' while in A1out promotes it directly to the hot Am LRU queue
twoQ.set('k1', 'v1-reloaded');
console.log(twoQ.mainSize); // 1
```

---

## `TTLCache<K, V>` (`jsus-store/ttl-cache`)

A **zero-timer**, array-backed 4-ary min-heap TTL cache (`O(1)` lookup/peek, `O(log4 N)` expiry maintenance). Stores expiration timestamps and per-entry TTLs inside unboxed `Float64Array` buffers paired with a `Map<K, number>` index.

* **Zero Background Timers:** Creates no `setTimeout` / `setInterval` handles that could keep an event loop alive or leak memory. Expired entries (`now() >= expiresAt`) are cleaned deterministically via lazy checks on `get()`/`touch()`, bounded incremental head pruning on `set()`, and exact pruning on `prune()`, `size`, `peekEarliest()`, and `trim()`.
* **Per-Entry & Sliding TTL:** Supports a default `ttl`, per-call `set(key, val, customTtl)`, non-expiring `Infinity` entries, sliding expiration (`updateAgeOnGet: true`), and custom injectable clocks (`now: () => number`) for deterministic unit testing.
* **Capacity Overflow Policy:** When `maxSize` is reached with all entries still alive, `set()` evicts the entry with the earliest expiration timestamp (`min(expiresAt)`).
* **Pull-Based Expiration Control (Zero Callbacks):** For external resource registries, `TTLCache` exposes `peekEarliestExpiresAt()` (`O(1)` raw root timestamp **without** pruning), `popExpiredKey()` (removes and returns the root key only if `now() >= expiresAt`, `0 B/op`), and `popEarliestKey()` (unconditionally removes and returns the root key, `0 B/op`).

```ts
import { TTLCache } from 'jsus-store/ttl-cache';

const tokens = new TTLCache<string, { userId: number }>({
  ttl: 60_000,          // default 60s TTL
  maxSize: 10_000,      // hard cap on live entries
  updateAgeOnGet: true, // sliding expiration on read hits
});

tokens.set('sess_1', { userId: 7 });
tokens.set('sess_admin', { userId: 1 }, 5_000); // custom 5s TTL

console.log(tokens.earliestKey());        // 'sess_admin'
console.log(tokens.remainingTtl('sess_admin')); // <= 5000

// Extend lifetime explicitly without modifying the stored value
tokens.touch('sess_admin', 30_000);

// Eagerly remove all currently expired entries
const removedCount = tokens.prune();
```

---

## Specialized Cache Methods Summary

| Cache | Specialized Inspection & Control Methods |
| :--- | :--- |
| **`LRUCache` / `MRUCache`** | `front`, `back`, `frontKey`, `frontValue`, `backKey`, `backValue`, `peekVictimKey()`, `popVictimKey()`, `setEvict(k, v)`, `bidirIter()`, `reverseIter()`, `resize(cap)` |
| **`LFUCache`** | `minFrequency`, `maxFrequency`, `peekFrequency(key)`, `peekVictimKey()`, `popVictimKey()`, `setEvict(k, v)`, `copyFrom(other)`, `resize(cap)` |
| **`SLRUCache`** | `protectedSize`, `probationarySize`, `protectedCapacity`, `protectedRatio`, `isProtected(key)`, `peekVictimKey()`, `popVictimKey()`, `setEvict(k, v)`, `copyFrom(other)`, `resize(cap)` |
| **`TwoQCache`** | `inSize`, `mainSize`, `ghostSize`, `inCapacity`, `outCapacity`, `hasGhost(key)`, `peekVictimKey()`, `popVictimKey()`, `setEvict(k, v)`, `copyFrom(other)`, `resize(cap)` |
| **`TTLCache`** | `set(k, v, ttl?)`, `touch(k, ttl?)`, `expiresAt(k)`, `remainingTtl(k)`, `peekEarliest()`, `earliestKey()`, `peekEarliestExpiresAt()`, `popExpiredKey()`, `popEarliestKey()`, `prune()`, `copyFrom(other)` |
