// src/containers/graph/graph/interfaces.ts

import type { IGraph, IGraphOptions, IReadonlyGraph } from '../interfaces';

/**
 * Construction options for {@link Graph}.
 */
export type IUndirectedGraphOptions = IGraphOptions;

/**
 * Read-only contract for an undirected graph extending {@link IReadonlyGraph}.
 *
 * Narrows {@link isDirected} to `false` for discriminated type-level dispatch
 * alongside {@link IReadonlyDirectedGraph}.
 *
 * @template K Type of unique vertex keys (`SameValueZero` equality).
 * @template V Type of optional vertex payloads.
 * @template E Type of optional edge payloads.
 */
export interface IReadonlyUndirectedGraph<K, V = void, E = void>
  extends IReadonlyGraph<K, V, E> {
  readonly isDirected: false;

  /**
   * Creates an independent structural copy of this undirected graph.
   */
  clone(): IReadonlyUndirectedGraph<K, V, E>;
}

/**
 * Mutable contract for an undirected graph extending {@link IReadonlyUndirectedGraph}
 * and {@link IGraph}.
 *
 * @template K Type of unique vertex keys (`SameValueZero` equality).
 * @template V Type of optional vertex payloads.
 * @template E Type of optional edge payloads.
 */
export interface IUndirectedGraph<K, V = void, E = void>
  extends IReadonlyUndirectedGraph<K, V, E>,
    IGraph<K, V, E> {
  readonly isDirected: false;

  /**
   * Creates an independent mutable structural copy of this undirected graph.
   */
  clone(): IUndirectedGraph<K, V, E>;
}