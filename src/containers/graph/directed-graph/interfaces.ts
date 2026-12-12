// src/containers/graph/directed-graph/interfaces.ts

import type { IForwardIterator } from '../../../core';
import type { IGraph, IGraphOptions, IReadonlyGraph } from '../interfaces';

/**
 * Construction options for {@link DirectedGraph}.
 */
export type IDirectedGraphOptions = IGraphOptions;

/**
 * Read-only contract for a directed graph extending {@link IReadonlyGraph}.
 *
 * Adds direction-aware degree metrics, incoming/outgoing neighborhood and edge
 * zero-allocation iterators, source/sink queries, and structural transposition.
 *
 * @template K Type of unique vertex keys (`SameValueZero` equality).
 * @template V Type of optional vertex payloads.
 * @template E Type of optional edge payloads.
 */
export interface IReadonlyDirectedGraph<K, V = void, E = void>
  extends IReadonlyGraph<K, V, E> {
  readonly isDirected: true;

  /**
   * Returns the number of incoming edges targeting `key`, or `0` if `key` is absent.
   */
  inDegree(key: K): number;

  /**
   * Returns the number of outgoing edges originating from `key`, or `0` if `key` is absent.
   */
  outDegree(key: K): number;

  /**
   * Creates a reusable zero-allocation forward iterator over source keys
   * of edges incoming to `key` (`0 B/op`).
   * Yields an empty sequence if `key` is absent.
   */
  inNeighbors(key: K): IForwardIterator<K>;

  /**
   * Creates a reusable zero-allocation forward iterator over target keys
   * of edges outgoing from `key` (`0 B/op`).
   * Yields an empty sequence if `key` is absent.
   */
  outNeighbors(key: K): IForwardIterator<K>;

  /**
   * Creates a reusable zero-allocation forward iterator yielding `[from, to, data]` tuples
   * for edges incoming to `key` (`0 B/op`).
   * Yields an empty sequence if `key` is absent.
   *
   * @warning Reuses a shared mutable `[K, K, E]` tuple across steps for zero-allocation traversal.
   */
  inEdges(key: K): IForwardIterator<[K, K, E]>;

  /**
   * Creates a reusable zero-allocation forward iterator yielding `[from, to, data]` tuples
   * for edges outgoing from `key` (`0 B/op`).
   * Yields an empty sequence if `key` is absent.
   *
   * @warning Reuses a shared mutable `[K, K, E]` tuple across steps for zero-allocation traversal.
   */
  outEdges(key: K): IForwardIterator<[K, K, E]>;

  /**
   * Creates a reusable zero-allocation forward iterator over all source vertices
   * (`inDegree === 0`) (`0 B/op`).
   */
  sources(): IForwardIterator<K>;

  /**
   * Creates a reusable zero-allocation forward iterator over all sink vertices
   * (`outDegree === 0`) (`0 B/op`).
   */
  sinks(): IForwardIterator<K>;

  /**
   * Creates a new directed graph with all vertices preserved and every edge `(from, to, data)`
   * reversed to `(to, from, data)` without sharing internal buffers.
   */
  transpose(): IReadonlyDirectedGraph<K, V, E>;

  /**
   * Creates an independent structural copy of this directed graph.
   */
  clone(): IReadonlyDirectedGraph<K, V, E>;
}

/**
 * Mutable contract for a directed graph extending {@link IReadonlyDirectedGraph} and {@link IGraph}.
 *
 * @template K Type of unique vertex keys (`SameValueZero` equality).
 * @template V Type of optional vertex payloads.
 * @template E Type of optional edge payloads.
 */
export interface IDirectedGraph<K, V = void, E = void>
  extends IReadonlyDirectedGraph<K, V, E>,
    IGraph<K, V, E> {
  readonly isDirected: true;

  /**
   * Creates a new mutable directed graph with all vertices preserved and every edge
   * `(from, to, data)` reversed to `(to, from, data)` without sharing internal buffers.
   */
  transpose(): IDirectedGraph<K, V, E>;

  /**
   * Creates an independent mutable structural copy of this directed graph.
   */
  clone(): IDirectedGraph<K, V, E>;
}