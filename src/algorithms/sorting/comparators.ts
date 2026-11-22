/**
 * Default three-way ascending comparator using standard `<` and `>` relational operators.
 * Returns `-1` when `a < b`, `1` when `a > b`, and `0` otherwise.
 *
 * @remarks
 * Shared monomorphic function reference that avoids closure allocations on hot paths
 * and prevents JavaScript's default lexicographical string coercion on numbers.
 */
export function defaultComparator<T>(a: T, b: T): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Default three-way descending comparator using standard `<` and `>` relational operators.
 * Returns `1` when `a < b`, `-1` when `a > b`, and `0` otherwise.
 */
export function reverseComparator<T>(a: T, b: T): number {
  return a < b ? 1 : a > b ? -1 : 0;
}
