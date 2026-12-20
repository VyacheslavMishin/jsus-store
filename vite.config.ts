import { resolve } from 'node:path';
import { defineConfig } from 'vite';
import dts from 'vite-plugin-dts';

export default defineConfig({
  build: {
    lib: {
      entry: {
        index: resolve(__dirname, 'src/index.ts'),
        'core/index': resolve(__dirname, 'src/core/index.ts'),
        'pipeline/index': resolve(__dirname, 'src/pipeline/index.ts'),
        'containers/array/index': resolve(__dirname, 'src/containers/array/index.ts'),
        'containers/ring-queue/index': resolve(__dirname, 'src/containers/ring-queue/index.ts'),
        'containers/string/index': resolve(__dirname, 'src/containers/string/index.ts'),
        'containers/map/index': resolve(__dirname, 'src/containers/map/index.ts'),
        'containers/set/index': resolve(__dirname, 'src/containers/set/index.ts'),
        'containers/cache/index': resolve(__dirname, 'src/containers/cache/index.ts'),
        'containers/cache/lfu-cache/index': resolve(__dirname, 'src/containers/cache/lfu-cache/index.ts'),
        'containers/cache/two-q-cache/index': resolve(__dirname, 'src/containers/cache/two-q-cache/index.ts'),
        'containers/cache/slru-cache/index': resolve(__dirname, 'src/containers/cache/slru-cache/index.ts'),
        'containers/cache/ttl-cache/index': resolve(__dirname, 'src/containers/cache/ttl-cache/index.ts'),
        'containers/sorted/red-black-tree-map/index': resolve(__dirname, 'src/containers/sorted/red-black-tree-map/index.ts'),
        'containers/sorted/btree-map/index': resolve(__dirname, 'src/containers/sorted/btree-map/index.ts'),
        'containers/bi-map/index': resolve(__dirname, 'src/containers/bi-map/index.ts'),
        'containers/multi-map/index': resolve(__dirname, 'src/containers/multi-map/index.ts'),
        'containers/bit-set/index': resolve(__dirname, 'src/containers/bit-set/index.ts'),
        'containers/disjoint-set/index': resolve(__dirname, 'src/containers/disjoint-set/index.ts'),
        'containers/heap/binary-heap/index': resolve(__dirname, 'src/containers/heap/binary-heap/index.ts'),
        'containers/heap/quad-heap/index': resolve(__dirname, 'src/containers/heap/quad-heap/index.ts'),
        'containers/prefix/trie/index': resolve(__dirname, 'src/containers/prefix/trie/index.ts'),
        'containers/prefix/radix-tree/index': resolve(__dirname, 'src/containers/prefix/radix-tree/index.ts'),
        'containers/indexed-priority-queue/index': resolve(__dirname, 'src/containers/indexed-priority-queue/index.ts'),
        'containers/graph/directed-graph/index': resolve(__dirname, 'src/containers/graph/directed-graph/index.ts'),
        'containers/graph/graph/index': resolve(__dirname, 'src/containers/graph/graph/index.ts'),
        'algorithms/binary-search/index': resolve(__dirname, 'src/algorithms/binary-search/index.ts'),
        'algorithms/sorting/index': resolve(__dirname, 'src/algorithms/sorting/index.ts'),
        'algorithms/graph/index': resolve(__dirname, 'src/algorithms/graph/index.ts'),
        'combinators/index': resolve(__dirname, 'src/combinators/index.ts'),
        'behavioral/undo-redo-history/index': resolve(__dirname, 'src/behavioral/undo-redo-history/index.ts'),
        'async/deferred/index': resolve(__dirname, 'src/async/deferred/index.ts'),
        'async/sleep/index': resolve(__dirname, 'src/async/sleep/index.ts'),
        'async/with-timeout/index': resolve(__dirname, 'src/async/with-timeout/index.ts'),
        'async/singleflight/index': resolve(__dirname, 'src/async/singleflight/index.ts'),
        'async/task-queue/index': resolve(__dirname, 'src/async/task-queue/index.ts'),
        'async/ring-channel/index': resolve(__dirname, 'src/async/ring-channel/index.ts'),
        'async/request-batcher/index': resolve(__dirname, 'src/async/request-batcher/index.ts'),
        'network/event-source/index': resolve(__dirname, 'src/network/event-source/index.ts'),
        'network/web-socket/index': resolve(__dirname, 'src/network/web-socket/index.ts'),
        'errors/index': resolve(__dirname, 'src/errors/index.ts'),
        'parsing/index': resolve(__dirname, 'src/parsing/index.ts'),
      },
      formats: ['es', 'cjs'],
      fileName: (format, entryName) => {
        const ext = format === 'es' ? 'js' : 'cjs';
        return `${entryName}.${ext}`;
      }
    },
    target: 'es2022',
    minify: false,
    sourcemap: true,
    rollupOptions: {
      output: {
        preserveModules: false
      }
    }
  },
  plugins: [
    dts({
      include: ['src'],
      insertTypesEntry: true,
      rollupTypes: false
    })
  ]
});
