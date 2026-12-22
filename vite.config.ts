import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { defineConfig } from 'vite';
import dts from 'vite-plugin-dts';

const SRC_DIR = resolve(__dirname, 'src');
const DIST_DIR = resolve(__dirname, 'dist');
const RELATIVE_SPECIFIER = /(\bfrom\s*|\bimport\s*\(\s*)(['"])(\.{1,2}\/[^'"]*)\2/g;

/**
 * Declaration files are emitted with the extensionless specifiers of the sources (`./interfaces`).
 * Bundlers accept them, but `moduleResolution: node16 | nodenext` follows Node's ESM rules and
 * requires full paths; under `skipLibCheck` every unresolved import silently degrades to `any`.
 * Rewrites each relative specifier to the file it points at: `./x` -> `./x.js` or `./x/index.js`.
 */
function addDeclarationExtensions(filePath: string, content: string): string {
  const srcDir = join(SRC_DIR, relative(DIST_DIR, dirname(filePath)));
  return content.replace(RELATIVE_SPECIFIER, (match, prefix: string, quote: string, spec: string) => {
    if (/\.(?:[cm]?js|json)$/.test(spec)) {
      return match;
    }
    const target = resolve(srcDir, spec);
    if (existsSync(`${target}.ts`)) {
      return `${prefix}${quote}${spec}.js${quote}`;
    }
    if (existsSync(join(target, 'index.ts'))) {
      return `${prefix}${quote}${spec.replace(/\/$/, '')}/index.js${quote}`;
    }
    throw new Error(`Cannot resolve "${spec}" from ${relative(DIST_DIR, filePath)}`);
  });
}

const JS_RELATIVE_SPECIFIER = /(\bfrom\s*|\bimport\s*\(\s*)(['"])(\.{1,2}\/[^'"]*)\.js\2/g;

/**
 * The package is `"type": "module"`, so every `.d.ts` is read as ESM. A CommonJS consumer under
 * `moduleResolution: node16` resolving the `require` condition therefore gets ESM typings (TS1479).
 * Emits a `.d.cts` twin next to each declaration, with relative specifiers pointing at `.cjs`
 * so that CommonJS typings only ever reference CommonJS typings.
 */
function emitCommonJsDeclarations(emittedFiles: Map<string, string>): void {
  for (const filePath of emittedFiles.keys()) {
    if (!filePath.endsWith('.d.ts')) {
      continue;
    }
    const esmDeclaration = readFileSync(filePath, 'utf8');
    const cjsDeclaration = esmDeclaration.replace(
      JS_RELATIVE_SPECIFIER,
      (_match, prefix: string, quote: string, spec: string) => `${prefix}${quote}${spec}.cjs${quote}`
    );
    writeFileSync(filePath.replace(/\.d\.ts$/, '.d.cts'), cjsDeclaration);
  }
}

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
      rollupTypes: false,
      beforeWriteFile: (filePath, content) =>
        filePath.endsWith('.d.ts') ? { filePath, content: addDeclarationExtensions(filePath, content) } : undefined,
      afterBuild: emitCommonJsDeclarations
    })
  ]
});
