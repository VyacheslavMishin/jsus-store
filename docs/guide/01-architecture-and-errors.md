# 1. Architecture, Zero-Allocation Rules & Errors

`jsus-store` is a zero-dependency, runtime-agnostic standard library designed for Node.js, Bun, Deno, modern browsers, and Edge/Web Workers. Every container, pipeline, async primitive, and parser is built around predictable latency, minimal garbage-collection (GC) pressure, and strict tree-shaking.

---

## Core Engineering Principles

### 1. Monomorphic V8 Layouts & Arena Storage
* **Deterministic Hidden Classes:** Every class initializes all fields in its constructor in a fixed order (using explicit `null` or `undefined` rather than adding properties later), preventing V8 hidden-class transitions and megamorphic inline-cache deoptimizations.
* **Flat Typed-Array Arenas:** Graph, tree, prefix, and bit-level structures store indices and metadata inside flat `Int32Array` / `Uint32Array` / `Uint16Array` pools (AoSoA/SoA layouts) instead of allocating small heap objects per node.
* **31-Bit Signed SMI Capacity Limits:** Internal indices and sizes are bounded by `MAX_SMI = 0x3fffffff` so V8 keeps counters in unboxed Small Integers (SMI) rather than allocating `HeapNumber` boxes.

### 2. Zero-Allocation Traversal & Shared Mutable Steps

::: danger CRITICAL RULE — Do Not Retain `IteratorStep` or `*View` References
To achieve `0 B/op` during iteration and parsing, built-in iterators reuse a **single mutable `IteratorStep<T>` object** (`{ value, done }`) across calls, and zero-copy scanners (`CsvScanner`, `QueryParser`) yield a **shared mutable row/entry view**.

* **Never** collect raw step objects or view instances into an array (e.g. `[...csvScanner]` produces repeated references to the final row).
* **Always** extract or materialize values during the current loop step (`row.get(0)`, `row.toArray()`, `entry.key`, `parser.toRecord()`).
  :::

```ts
import { scanCsv } from 'jsus-store/parsing';

// ❌ WRONG: every element in `bad` points to the same mutated row view
const bad = [...scanCsv('a,b\n1,2\n3,4')];

// ✅ RIGHT: extract data on each iteration
const rows: string[][] = [];
for (const row of scanCsv('a,b\n1,2\n3,4')) {
  rows.push(row.toArray());
}
```

### 3. Cross-Realm Safe Branding (`0` Bytes per Instance)
Libraries running across `vm` contexts, iframes, Web Workers, or duplicate module bundles often break when relying on `instanceof`. `jsus-store` attaches a non-enumerable `Symbol.for('jsus-store.<ClassName>')` brand once on each class `prototype` (`0` bytes per instance) and exposes cross-realm type guards such as `isStdError(err)`.

### 4. Subpath Imports & Tree-Shaking
Every public module is an isolated entrypoint with `"sideEffects": false` and `/*#__PURE__*/` annotations. You can import from the root `'jsus-store'` or import directly from a dedicated subpath for minimal bundle size:

<!-- docs-test: skip -->
```ts
// Root barrel import (convenient for applications)
import { StdArray, StdError, isStdError } from 'jsus-store';

// Isolated subpath imports (optimal for libraries and edge bundles)
import { IteratorKind } from 'jsus-store/core';
import { StdError, isStdError } from 'jsus-store/errors';
```

---

## Core Contracts (`jsus-store/core`)

The `jsus-store/core` module defines the iterator capability hierarchy and foundational container contracts shared across the entire library.

### Iterator Capability Hierarchy

Unlike native JavaScript `Iterator<T>`—which only supports single-pass forward stepping—`jsus-store` defines three capability tiers (`IteratorKind`) so lazy pipelines (`StdLazyPipeline`) can select the fastest monomorphic execution strategy at runtime:

| Capability Tier | `IteratorKind` | Key Methods & Properties | Supported Operations |
| :--- | :--- | :--- | :--- |
| **Forward** | `IteratorKind.Forward` (`1`) | `next()`, `reset()`, `index`, `[Symbol.iterator]()` | Sequential traversal and full rewind without reallocation |
| **Bidirectional** | `IteratorKind.Bidirectional` (`2`) | All Forward members + `prev()` | Lazy forward and backward stepping (e.g. doubly-linked lists, trees) |
| **Random Access** | `IteratorKind.RandomAccess` (`3`) | All Bidirectional members + `seek(index)`, `direction` (`1 \| -1`) | Constant-time $O(1)$ index jumping, negative offsets from end, $O(1)$ slicing/reversing |

#### Using `reset()` and `seek()` Without Reallocating Iterators

```ts
import { StdArray } from 'jsus-store/array';
import { IteratorKind } from 'jsus-store/core';

const arr = StdArray.from([10, 20, 30, 40, 50]);
const it = arr.randomAccess(); // IRandomAccessIterator<number>

console.log(it.kind === IteratorKind.RandomAccess); // true

// Jump directly to the second-to-last element in O(1)
it.seek(-2);
console.log(it.next().value); // 40

// Rewind back to the start without creating a new iterator object
it.reset();
console.log(it.next().value); // 10
```

### Shared Core Types & Interfaces

| Export | Kind | Description |
| :--- | :--- | :--- |
| `IteratorKind` | `const enum` | Runtime capability tag (`Forward = 1`, `Bidirectional = 2`, `RandomAccess = 3`). |
| `IteratorStep<T>` | `type` | Discriminated union `{ value: T; done: false } \| { value: undefined; done: true }`. Reused across steps. |
| `IForwardIterator<T>` | `interface` | Base iterable iterator with `kind`, `index`, `next()`, and `reset()`. |
| `IBidirectionalIterator<T>` | `interface` | Extends `IForwardIterator<T>` with `prev()`. |
| `IRandomAccessIterator<T>` | `interface` | Extends `IBidirectionalIterator<T>` with `direction` (`1 \| -1`) and `seek(index)`. |
| `IteratorSource` | `type` | `IForwardIterator<unknown> \| (() => IForwardIterator<unknown>)` accepted by lazy pipelines. |
| `IExtendable<T>` | `interface` | Bulk materialization contract (`extend(source: Iterable<T>): this \| void`). |
| `ICollectionNode<K, V>` | `interface` | Monomorphic doubly-linked node (`readonly key`, `value`, `next`, `prev`) for ordered maps/sets. |
| `Comparator<T>` | `type` | Three-way comparator `(a: T, b: T) => number` (`< 0` if `a < b`, `> 0` if `a > b`, `0` if equal). |
| `PositiveSize<N>` | `type` | Compile-time type guard rejecting `0`, negative numbers, and floats for fixed-capacity APIs. |
---

## Standardized Error Handling (`jsus-store/errors`)

Every runtime error thrown by `jsus-store` (across async primitives, network clients, and parsers) extends `StdError<TCode, TContext>`—a monomorphic, cross-realm-safe base error class with machine-readable error codes, typed diagnostic metadata, zero-allocation `.cause` chain inspection, and cycle-safe JSON serialization.

### Why `StdError`?
* **Fixed V8 Hidden Class:** Always initializes `name`, `code`, `context`, and `cause` in the same deterministic order, keeping error handling monomorphic.
* **Cross-Realm Type Guard:** `isStdError(value, code?)` checks the prototype's `Symbol.for('jsus-store.StdError')` brand instead of `instanceof`, working across `vm` contexts, iframes, Workers, and duplicated bundles.
* **Hot-Path Stack Suppression:** Pass `captureStack: false` when throwing expected control-flow errors in tight loops to skip `Error.captureStackTrace` overhead.
* **Structured Logging Ready:** `toJSON()` extracts non-enumerable `name`, `message`, `stack`, and nested `cause` / `errors` / `suppressed` fields into a cycle-safe plain object.

### Usage Example

```ts
import { StdError, isStdError } from 'jsus-store/errors';

type AppErrorCode = 'ERR_CONFIG_INVALID' | 'ERR_UPSTREAM';

function loadPort(raw: string): number {
  const port = Number(raw);
  if (!Number.isInteger(port) || port <= 0) {
    throw new StdError<AppErrorCode, { raw: string }>('Invalid port value', {
      code: 'ERR_CONFIG_INVALID',
      context: { raw },
    });
  }
  return port;
}

try {
  loadPort('abc');
} catch (err) {
  // 1. Idempotently normalize unknown thrown values without re-allocating existing StdErrors
  const normalized = StdError.from(err, { fallbackMessage: 'Startup failed' });

  // 2. Cross-realm type guard with optional code narrowing
  if (isStdError(normalized, 'ERR_CONFIG_INVALID')) {
    console.error(normalized.code, normalized.context); // 'ERR_CONFIG_INVALID', { raw: 'abc' }
  }

  // 3. Inspect nested .cause chains with zero heap allocations
  if (StdError.hasCode(normalized, 'ERR_TIMEOUT')) {
    // Handle nested timeout anywhere in the cause chain
  }

  // 4. Serialize safely for structured loggers (Pino, Winston, console)
  console.log(JSON.stringify(normalized));
}
```

### `StdError` API Reference

| Member | Signature / Type | Description |
| :--- | :--- | :--- |
| `new StdError(message, options?)` | `<TCode = 'ERR_UNKNOWN', TContext = undefined>(message: string, options?: IStdErrorOptions<TCode, TContext>)` | Creates a monomorphic `StdError` with optional `code`, `context`, `cause`, and `captureStack` (`default: true`). |
| `StdError.from(error, options?)` | `(error: unknown, options?: IStdErrorFromOptions<TCode, TContext>) => StdError<TCode, TContext>` | Idempotently wraps any thrown value into a `StdError`. Returns existing `StdError` instances unchanged unless `overrideCode` or enrichment `context` is supplied. Also reconstructs `structuredClone` / `postMessage` error payloads. |
| `StdError.hasCode(error, code, deep?)` | `(error: unknown, code: string, deep?: boolean) => boolean` | Checks whether `error` (or any nested `.cause` when `deep` is `true`, default `true`) has the given `code`. Uses a bounded SMI depth counter (`maxDepth = 16`) with zero heap allocations. |
| `StdError.findCause(error, predicate)` | `<T>(error: unknown, predicate: (current: unknown) => current is T) => T \| undefined` | Walks `error` and its `.cause` chain (`maxDepth = 16`, zero heap allocations) to find the first matching cause. |
| `err.toJSON()` | `() => ISerializedStdError<TCode, TContext>` | Produces a cycle-safe plain object containing `name`, `code`, `message`, `context`, `cause`, `stack`, and nested `errors` / `suppressed` if present. |
| `isStdError(value, code?)` | `<TCode extends string = string>(value: unknown, code?: TCode) => value is StdError<TCode, unknown>` | Cross-realm type guard that verifies the prototype brand and optionally narrows `err.code`. |

