import type { ILazyPipeline } from '../pipeline';
import type { CombinatorSource, ResolveIteratorType } from './types';
import { toLazyPipeline } from './source-adapter';
import type {PositiveSize} from "../core";

/**
 * Lazily extracts a 1-based page of elements (`page >= 1`, `pageSize >= 1`).
 * Preserves the source's iterator capability tier (`RandomAccess`, `Bidirectional`, or `Forward`),
 * enabling O(1) index jumping via `seek()` on random-access containers and arrays.
 *
 * @throws {RangeError} If `page` is less than 1 or `pageSize` is less than 1 (or not finite).
 */
export function paginate<
  T,
  S extends CombinatorSource<T>,
  Page extends number = number,
  PageSize extends number = number
>(
  source: S,
  page: PositiveSize<Page>,
  pageSize: PositiveSize<PageSize>
): ILazyPipeline<T, ResolveIteratorType<T, S>> {
  const numPage = page as number;
  const numPageSize = pageSize as number;

  if (!Number.isInteger(numPage) || numPage < 1) {
    throw new RangeError(`Expected page to be a positive integer >= 1, got ${numPage}`);
  }

  if (!Number.isInteger(numPageSize) || numPageSize < 1) {
    throw new RangeError(`Expected pageSize to be a positive integer >= 1, got ${numPageSize}`);
  }

  const offset = (numPage - 1) * numPageSize;

  return toLazyPipeline<T, S>(source)
    .skip(offset)
    .take(numPageSize);
}
