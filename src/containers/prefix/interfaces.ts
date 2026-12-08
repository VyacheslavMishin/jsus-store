// src/containers/prefix/interfaces.ts

import type { IExtendable, IForwardIterator } from '../../core';

/**
 * Read-only associative prefix map contract keyed by UTF-16 strings (`string -> V`).
 * Supports exact lookup, prefix-scoped queries, longest/shortest prefix matching,
 * and lazy lexicographical forward iteration without mutating internal state.
 *
 * @template V Type of stored values.
 */
export interface IReadonlyPrefixMap<V> extends Iterable<[string, V]> {
  /**
   * Number of key-value entries currently stored in the prefix map.
   */
  readonly size: number;

  /**
   * Indicates whether the prefix map contains zero entries.
   */
  readonly isEmpty: boolean;

  /**
   * Checks whether the exact `key` exists in the prefix map.
   */
  has(key: string): boolean;

  /**
   * Retrieves the value associated with the exact `key`, or `undefined` if absent.
   */
  get(key: string): V | undefined;

  /**
   * Checks whether at least one stored key starts with `prefix`.
   * For `prefix === ''`, returns `!this.isEmpty`.
   */
  hasPrefix(prefix: string): boolean;

  /**
   * Returns the number of stored keys that start with `prefix`.
   */
  countWithPrefix(prefix: string): number;

  /**
   * Finds the longest stored key that is a prefix of `input`,
   * or `undefined` if no stored key matches a prefix of `input`.
   */
  longestPrefixOf(input: string): string | undefined;

  /**
   * Retrieves the value associated with the longest stored key that is a prefix of `input`
   * in a single traversal without allocating a prefix substring, or `undefined` if none matches.
   */
  longestPrefixValueOf(input: string): V | undefined;

  /**
   * Finds the longest stored key that is a prefix of `input` together with its value
   * as a fresh `[key, value]` tuple, or `undefined` if none matches.
   */
  longestPrefixEntryOf(input: string): [string, V] | undefined;

  /**
   * Finds the shortest stored key that is a prefix of `input`,
   * or `undefined` if no stored key matches a prefix of `input`.
   */
  shortestPrefixOf(input: string): string | undefined;

  /**
   * Creates a reusable forward iterator yielding `[key, value]` pairs
   * in lexicographical UTF-16 code unit order.
   *
   * @warning Reuses a shared mutable `[string, V]` tuple across steps for zero-allocation traversal.
   */
  iterator(): IForwardIterator<[string, V]>;

  /**
   * Creates a reusable forward iterator over stored keys
   * in lexicographical UTF-16 code unit order.
   */
  keys(): IForwardIterator<string>;

  /**
   * Creates a reusable forward iterator over stored values
   * in lexicographical key order (`0 B/op`).
   */
  values(): IForwardIterator<V>;

  /**
   * Creates a reusable forward iterator over stored keys starting with `prefix`
   * in lexicographical UTF-16 code unit order.
   */
  keysWithPrefix(prefix: string): IForwardIterator<string>;

  /**
   * Creates a reusable forward iterator over stored values whose keys start with `prefix`
   * in lexicographical key order (`0 B/op`).
   */
  valuesWithPrefix(prefix: string): IForwardIterator<V>;

  /**
   * Creates a reusable forward iterator yielding `[key, value]` pairs for keys starting with `prefix`
   * in lexicographical UTF-16 code unit order.
   *
   * @warning Reuses a shared mutable `[string, V]` tuple across steps for zero-allocation traversal.
   */
  entriesWithPrefix(prefix: string): IForwardIterator<[string, V]>;

  /**
   * Creates an independent structural copy of this prefix map preserving all entries
   * without sharing internal buffers or node pools.
   */
  clone(): IReadonlyPrefixMap<V>;

  /**
   * Returns a shallow array copy of all `[key, value]` pairs in lexicographical key order.
   */
  toArray(): [string, V][];

  /**
   * Materializes all entries into a standard native JS `Map<string, V>`
   * in lexicographical key order.
   */
  toMap(): Map<string, V>;

  toString(): string;
  toJSON(): [string, V][];
  valueOf(): [string, V][];
}

/**
 * Mutable associative prefix map contract extending {@link IReadonlyPrefixMap}.
 *
 * @template V Type of stored values.
 */
export interface IPrefixMap<V>
  extends IReadonlyPrefixMap<V>, IExtendable<readonly [string, V]> {
  /**
   * Inserts or updates `key` with `value`.
   *
   * @returns `this` for fluent chaining.
   */
  set(key: string, value: V): this;

  /**
   * Removes the exact `key` if present and prunes any orphaned non-terminal ancestor nodes.
   *
   * @returns `true` if `key` existed and was removed; `false` otherwise.
   */
  delete(key: string): boolean;

  /**
   * Removes all stored keys starting with `prefix` and releases orphaned subtree nodes.
   *
   * @returns Number of removed keys.
   */
  deletePrefix(prefix: string): number;

  /**
   * Inserts all `[key, value]` pairs from `source` sequentially via `set()`.
   *
   * @returns `this` for fluent chaining.
   */
  extend(source: Iterable<readonly [string, V]>): this;

  /**
   * Removes all entries while retaining allocated internal capacity for reuse.
   *
   * @returns `this` for fluent chaining.
   */
  clear(): this;

  /**
   * Compacts and shrinks internal backing buffers to match live nodes,
   * allowing excess memory to be reclaimed by the garbage collector.
   *
   * @returns `this` for fluent chaining.
   */
  trim(): this;

  /**
   * Creates an independent structural copy of this prefix map preserving all entries
   * without sharing internal buffers or node pools.
   */
  clone(): IPrefixMap<V>;
}