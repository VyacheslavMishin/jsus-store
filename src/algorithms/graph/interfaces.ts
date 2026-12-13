// src/algorithms/graph/interfaces.ts

import type { IForwardIterator } from '../../core';

/**
 * Edge traversal direction relative to the current vertex in directed graphs.
 *
 * - `'out'`: follows outgoing edges (`from -> to`), default behavior.
 * - `'in'`: follows incoming edges (`to <- from`).
 *
 * Ignored for undirected graphs, where adjacency is symmetric.
 */
export type GraphTraversalDirection = 'out' | 'in';

/**
 * Configuration options for lazy graph traversal iterators (`bfsIter`, `dfsIter`).
 *
 * @template K Type of vertex keys.
 * @template E Type of edge payloads.
 */
export interface IGraphTraversalOptions<K, E = void> {
  /**
   * Maximum traversal depth (number of edges from the start vertex).
   * Vertices at `depth === maxDepth` are yielded, and their outgoing edges are not expanded.
   * Defaults to `Infinity` (unbounded).
   */
  readonly maxDepth?: number;

  /**
   * Optional edge filter predicate invoked before discovering `to` via edge `(from, to)`.
   * Returning `false` skips traversing that edge.
   *
   * @param to Candidate neighbor vertex key.
   * @param from Current vertex key.
   * @param edgeData Payload associated with the traversed edge.
   * @param depth Candidate depth of `to` (`currentDepth + 1`).
   */
  readonly canTraverse?: (
    to: K,
    from: K,
    edgeData: E,
    depth: number
  ) => boolean;

  /**
   * Traversal direction for directed graphs (`'out'` by default).
   * Ignored for undirected graphs.
   */
  readonly direction?: GraphTraversalDirection;
}

/**
 * Zero-allocation forward traversal iterator with current depth tracking and branch pruning.
 *
 * @template K Type of vertex keys.
 */
export interface IGraphTraversalIterator<K> extends IForwardIterator<K> {
  /**
   * Distance in edges from the start vertex to the most recently yielded vertex
   * (`0` for the start vertex, `-1` before the first step or after exhaustion).
   */
  readonly depth: number;

  /**
   * Prevents the traversal from expanding neighbors of the most recently yielded vertex.
   * Safe to call as a no-op before the first step, after exhaustion, or multiple times on the same vertex.
   */
  prune(): void;
}

/**
 * Configuration options for unweighted shortest-path search (`shortestPath`).
 *
 * @template K Type of vertex keys.
 * @template E Type of edge payloads.
 */
export interface IShortestPathOptions<K, E = void> {
  /**
   * Maximum search depth (number of edges from `source`).
   * Defaults to `Infinity` (unbounded).
   */
  readonly maxDepth?: number;

  /**
   * Optional edge filter predicate invoked before discovering `to` via edge `(from, to)`.
   * Returning `false` skips traversing that edge.
   *
   * @param to Candidate neighbor vertex key.
   * @param from Current vertex key.
   * @param edgeData Payload associated with the traversed edge.
   * @param depth Candidate depth of `to` (`currentDepth + 1`).
   */
  readonly canTraverse?: (
    to: K,
    from: K,
    edgeData: E,
    depth: number
  ) => boolean;

  /**
   * Traversal direction for directed graphs (`'out'` by default).
   * Ignored for undirected graphs.
   */
  readonly direction?: GraphTraversalDirection;
}

/**
 * Configuration options for weighted shortest-path algorithms (`dijkstra`, `dijkstraAll`).
 *
 * @template K Type of vertex keys.
 * @template E Type of edge payloads.
 */
export interface IWeightedPathOptions<K, E = void> {
  /**
   * Extracts a finite non-negative numeric edge weight from edge payload `edgeData`.
   *
   * When omitted, `undefined` payloads default to weight `1`, finite non-negative numbers
   * are used directly, non-numeric payloads throw `TypeError`, and negative or non-finite
   * weights throw `RangeError`.
   *
   * @param edgeData Payload associated with the traversed edge.
   * @param from Source vertex key along the traversal direction.
   * @param to Target vertex key along the traversal direction.
   */
  readonly getWeight?: (edgeData: E, from: K, to: K) => number;

  /**
   * Optional edge filter predicate invoked before relaxing edge `(from, to)`.
   * Returning `false` skips traversing that edge.
   *
   * @param to Candidate neighbor vertex key.
   * @param from Current vertex key.
   * @param edgeData Payload associated with the traversed edge.
   * @param depth Hop count of `to` along the relaxing path (`hops[from] + 1`).
   */
  readonly canTraverse?: (
    to: K,
    from: K,
    edgeData: E,
    depth: number
  ) => boolean;

  /**
   * Traversal direction for directed graphs (`'out'` by default).
   * Ignored for undirected graphs.
   */
  readonly direction?: GraphTraversalDirection;
}

/**
 * Configuration options for A* shortest-path search (`aStar`).
 *
 * @template K Type of vertex keys.
 * @template E Type of edge payloads.
 */
export interface IAStarOptions<K, E = void> extends IWeightedPathOptions<K, E> {
  /**
   * Admissible heuristic estimating the remaining distance from `current` to `target`.
   * Must return a finite non-negative number (`>= 0`); `heuristic(target, target)` should be `0`.
   */
  readonly heuristic: (current: K, target: K) => number;
}

/**
 * Result of a weighted shortest-path query (`dijkstra`, `aStar`).
 *
 * @template K Type of vertex keys.
 */
export interface IWeightedPathResult<K> {
  /**
   * Ordered sequence of vertex keys from `source` to `target` (inclusive).
   */
  readonly path: K[];

  /**
   * Total accumulated weight along {@link path}.
   */
  readonly distance: number;
}

/**
 * Single-source shortest-path tree returned by `dijkstraAll`.
 *
 * @template K Type of vertex keys.
 */
export interface IDijkstraTree<K> {
  /**
   * Shortest distance from `source` to every reachable vertex (`0` for `source`).
   */
  readonly distances: Map<K, number>;

  /**
   * Predecessor map along the shortest-path tree (`undefined` for `source`).
   */
  readonly parents: Map<K, K | undefined>;

  /**
   * Reconstructs the shortest path from `source` to `target`,
   * or returns `undefined` if `target` is unreachable.
   */
  pathTo(target: K): K[] | undefined;
}