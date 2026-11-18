/**
 * Contract for containers capable of bulk materialization from any iterable source.
 */
export interface IExtendable<T> {
  extend(source: Iterable<T>): this | void;
}

/**
 * Monomorphic doubly-linked list node for ordered associative and set containers.
 * Explicit `null` fields preserve V8 hidden class stability.
 */
export interface ICollectionNode<K, V> {
  readonly key: K;
  value: V;
  next: ICollectionNode<K, V> | null;
  prev: ICollectionNode<K, V> | null;
}

/**
 * Three-way comparison function: returns negative if `a < b`, positive if `a > b`, or `0` if equal.
 */
export type Comparator<T> = (a: T, b: T) => number;
