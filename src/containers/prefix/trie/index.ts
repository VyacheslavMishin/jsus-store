// src/containers/prefix/trie/index.ts

export type { IPrefixMap, IReadonlyPrefixMap } from '../interfaces';
export type { ITrie, ITrieOptions } from './interfaces';
export {
  TrieEntryIterator,
  TrieKeyIterator,
  TrieValueIterator
} from './iterators';
export { Trie } from './trie';