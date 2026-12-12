// src/containers/graph/interfaces.ts

import type { IExtendable, IForwardIterator } from '../../core';

/**
 * Construction options for array-backed graph containers.
 */
export interface IGraphOptions {
  /**
   * Initial vertex slot capacity to pre-allocate in backing pools.
   */
  readonly initialVertexCapacity?: number;

  /**
   * Initial edge slot capacity to pre-allocate in backing pools.
   */
  readonly initialEdgeCapacity?: number;
}

/**
 * Serializable structural snapshot of a graph instance.
 *
 * @template K Type of vertex keys.
 * @template V Type of vertex payloads.
 * @template E Type of edge payloads.
 */
export interface IGraphSnapshot<K, V = void, E = void> {
  readonly directed: boolean;
  readonly vertices: [K, V][];
  readonly edges: [K, K, E][];
}

/**
 * Read-only contract shared by undirected and directed graphs (`K`, `V`, `E`).
 *
 * Supports `O(1)` vertex lookup, `O(min(deg(u), deg(v)))` edge lookup,
 * and zero-allocation `IForwardIterator` traversal over vertices, edges,
 * and vertex neighborhoods.
 *
 * @template K Type of unique vertex keys (`SameValueZero` equality).
 * @template V Type of optional vertex payloads (`void` for valueless vertices).
 * @template E Type of optional edge payloads (`void` for unweighted edges).
 */
export interface IReadonlyGraph<K, V = void, E = void> extends Iterable<K> {
  /**
   * Number of vertices currently stored in the graph.
   */
  readonly vertexCount: number;

  /**
   * Number of edges currently stored in the graph.
   */
  readonly edgeCount: number;

  /**
   * Indicates whether the graph contains zero vertices (`vertexCount === 0`).
   */
  readonly isEmpty: boolean;

  /**
   * Indicates whether edges in this graph are directed.
   */
  readonly isDirected: boolean;

  /**
   * Checks whether vertex `key` exists in the graph in `O(1)` time.
   */
  hasVertex(key: K): boolean;

  /**
   * Retrieves the payload associated with vertex `key`,
   * or `undefined` if the vertex is absent or carries no payload.
   */
  getVertex(key: K): V | undefined;

  /**
   * Checks whether an edge `(from, to)` exists in the graph.
   */
  hasEdge(from: K, to: K): boolean;

  /**
   * Retrieves the payload associated with edge `(from, to)`,
   * or `undefined` if the edge is absent or carries no payload.
   */
  getEdge(from: K, to: K): E | undefined;

  /**
   * Returns the total degree of vertex `key`, or `0` if `key` is absent.
   * For directed graphs, equals `inDegree(key) + outDegree(key)`.
   */
  degree(key: K): number;

  /**
   * Creates a reusable zero-allocation forward iterator over all vertex keys (`0 B/op`).
   */
  vertices(): IForwardIterator<K>;

  /**
   * Creates a reusable zero-allocation forward iterator yielding `[key, value]` pairs
   * for all vertices (`0 B/op`).
   *
   * @warning Reuses a shared mutable `[K, V]` tuple across steps for zero-allocation traversal.
   */
  vertexEntries(): IForwardIterator<[K, V]>;

  /**
   * Creates a reusable zero-allocation forward iterator yielding `[from, to, data]` tuples
   * for all edges (`0 B/op`).
   *
   * @warning Reuses a shared mutable `[K, K, E]` tuple across steps for zero-allocation traversal.
   */
  edges(): IForwardIterator<[K, K, E]>;

  /**
   * Creates a reusable zero-allocation forward iterator over keys of vertices
   * adjacent to `key` (`0 B/op`). For directed graphs, traverses outgoing neighbors.
   * Yields an empty sequence if `key` is absent.
   */
  neighbors(key: K): IForwardIterator<K>;

  /**
   * Creates a reusable zero-allocation forward iterator yielding `[from, to, data]` tuples
   * for edges incident to `key` (`0 B/op`).
   * Yields an empty sequence if `key` is absent.
   *
   * @warning Reuses a shared mutable `[K, K, E]` tuple across steps for zero-allocation traversal.
   */
  incidentEdges(key: K): IForwardIterator<[K, K, E]>;

  /**
   * Creates an independent structural copy of this graph
   * without sharing internal buffers or pools.
   */
  clone(): IReadonlyGraph<K, V, E>;

  /**
   * Materializes all vertex keys into a new array.
   */
  toArray(): K[];

  /**
   * Materializes all edges into a new array of fresh `[from, to, data]` tuples.
   */
  edgesToArray(): [K, K, E][];

  toString(): string;
  toJSON(): IGraphSnapshot<K, V, E>;
  valueOf(): K[];
}

/**
 * Mutable contract shared by undirected and directed graphs extending {@link IReadonlyGraph}.
 *
 * @template K Type of unique vertex keys (`SameValueZero` equality).
 * @template V Type of optional vertex payloads.
 * @template E Type of optional edge payloads.
 */
export interface IGraph<K, V = void, E = void>
  extends IReadonlyGraph<K, V, E>,
    IExtendable<readonly [K, K] | readonly [K, K, E]> {
  /**
   * Inserts vertex `key` with optional `value` only if `key` is not already present.
   * Does not overwrite an existing vertex's payload on collision.
   *
   * @returns `true` if the vertex was inserted; `false` if `key` already exists.
   */
  addVertex(key: K, value?: V): boolean;

  /**
   * Inserts vertex `key` or updates its payload `value` if already present.
   *
   * @returns `this` for fluent chaining.
   */
  setVertex(key: K, value: V): this;

  /**
   * Removes vertex `key` and all its incident edges in `O(degree)` time.
   *
   * @returns `true` if `key` existed and was removed; `false` otherwise.
   */
  removeVertex(key: K): boolean;

  /**
   * Inserts edge `(from, to)` with optional `data` only if the edge does not already exist.
   * Automatically creates missing endpoint vertices (`from`, `to`) with `undefined` payload.
   * Does not overwrite an existing edge's payload on collision.
   *
   * @returns `true` if the edge was inserted; `false` if the edge already exists.
   */
  addEdge(from: K, to: K, data?: E): boolean;

  /**
   * Inserts edge `(from, to)` or updates its payload `data` if it already exists.
   * Automatically creates missing endpoint vertices (`from`, `to`) with `undefined` payload.
   *
   * @returns `this` for fluent chaining.
   */
  setEdge(from: K, to: K, data: E): this;

  /**
   * Removes edge `(from, to)` if present without removing its endpoint vertices.
   *
   * @returns `true` if the edge existed and was removed; `false` otherwise.
   */
  removeEdge(from: K, to: K): boolean;

  /**
   * Sequentially inserts or updates all edges from `source` via `setEdge()`.
   * Missing endpoint vertices are automatically created.
   *
   * @returns `this` for fluent chaining.
   */
  extend(source: Iterable<readonly [K, K] | readonly [K, K, E]>): this;

  /**
   * Sequentially adds all vertex keys from `source` via `addVertex()`.
   *
   * @returns `this` for fluent chaining.
   */
  extendVertices(source: Iterable<K>): this;

  /**
   * Sequentially inserts or updates all `[key, value]` vertex entries from `source` via `setVertex()`.
   *
   * @returns `this` for fluent chaining.
   */
  extendVertexEntries(source: Iterable<readonly [K, V]>): this;

  /**
   * Removes all vertices and edges while retaining allocated backing capacity for reuse.
   *
   * @returns `this` for fluent chaining.
   */
  clear(): this;

  /**
   * Compacts internal pools to eliminate free-list fragmentation and shrinks
   * backing buffers to match live vertices and edges.
   *
   * @returns `this` for fluent chaining.
   */
  trim(): this;

  /**
   * Ensures the backing pools can hold at least `minVertices` and `minEdges`
   * without reallocating.
   *
   * @returns `this` for fluent chaining.
   */
  ensureCapacity(minVertices: number, minEdges?: number): this;

  /**
   * Creates an independent mutable structural copy of this graph.
   */
  clone(): IGraph<K, V, E>;

  /**
   * Overwrites this graph's topology and payloads with an exact structural copy
   * of `other` without sharing internal buffers.
   *
   * @returns `this` for fluent chaining.
   */
  copyFrom(other: this): this;
}

/**
 * Read-only contract for a directed graph extending {@link IReadonlyGraph}.
 *
 * @template K Type of unique vertex keys.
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
   * Creates an independent structural copy of this directed graph.
   */
  clone(): IReadonlyDirectedGraph<K, V, E>;
}

/**
 * Mutable contract for a directed graph extending {@link IReadonlyDirectedGraph} and {@link IGraph}.
 *
 * @template K Type of unique vertex keys.
 * @template V Type of optional vertex payloads.
 * @template E Type of optional edge payloads.
 */
export interface IDirectedGraph<K, V = void, E = void>
  extends IReadonlyDirectedGraph<K, V, E>,
    IGraph<K, V, E> {
  readonly isDirected: true;

  /**
   * Creates an independent mutable structural copy of this directed graph.
   */
  clone(): IDirectedGraph<K, V, E>;
}