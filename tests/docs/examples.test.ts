// tests/docs/examples.test.ts
//
// Type-checks every ```ts code block from README.md and docs/**/*.md against the library sources.
// Each block is compiled as an isolated ES module; `jsus-store/*` imports are resolved through
// package.json `exports`, mapped from `dist/**.d.ts` back to `src/**.ts`.
//
// To exclude an intentionally incomplete fragment, put this comment on the line right above its fence:
//   <!-- docs-test: skip -->

import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, resolve } from 'node:path';
import ts from 'typescript';
import { afterAll, describe, expect, it } from 'vitest';

const ROOT = resolve(__dirname, '../..');
const SKIP_MARKER = '<!-- docs-test: skip -->';

interface DocBlock {
  readonly id: string;
  readonly source: string;
  readonly mdLine: number;
  readonly code: string;
}

function collectMarkdownFiles(): string[] {
  const files = [join(ROOT, 'README.md')];
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.name.startsWith('.')) {
        continue;
      }
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
      } else if (entry.name.endsWith('.md')) {
        files.push(full);
      }
    }
  };
  walk(join(ROOT, 'docs'));
  return files.sort();
}

function extractBlocks(file: string): DocBlock[] {
  const lines = readFileSync(file, 'utf8').split(/\r?\n/);
  const source = relative(ROOT, file);
  const blocks: DocBlock[] = [];

  for (let i = 0; i < lines.length; i++) {
    if (!/^```ts\s*$/.test(lines[i]!)) {
      continue;
    }
    let prev = i - 1;
    while (prev >= 0 && lines[prev]!.trim() === '') {
      prev--;
    }
    const skipped = prev >= 0 && lines[prev]!.trim() === SKIP_MARKER;

    const start = i + 1;
    let end = start;
    while (end < lines.length && !/^```\s*$/.test(lines[end]!)) {
      end++;
    }
    if (!skipped) {
      blocks.push({
        id: `${source}:${start}`,
        source,
        mdLine: start,
        code: lines.slice(start, end).join('\n'),
      });
    }
    i = end;
  }
  return blocks;
}

function packagePaths(): Record<string, string[]> {
  const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')) as {
    name: string;
    exports: Record<string, { import: { types: string } }>;
  };
  const paths: Record<string, string[]> = {};
  for (const [subpath, target] of Object.entries(pkg.exports)) {
    const specifier = subpath === '.' ? pkg.name : `${pkg.name}/${subpath.slice(2)}`;
    const srcFile = target.import.types.replace(/^\.\/dist\//, 'src/').replace(/\.d\.ts$/, '.ts');
    paths[specifier] = [join(ROOT, srcFile)];
  }
  return paths;
}

const blocks = collectMarkdownFiles().flatMap(extractBlocks);
const workDir = mkdtempSync(join(tmpdir(), 'jsus-docs-'));
const fileOf = new Map<string, DocBlock>();

for (const block of blocks) {
  const name = `${block.source.replace(/[\\/]/g, '__')}__L${block.mdLine}.ts`;
  const path = join(workDir, name);
  // `export {}` keeps every block in its own module scope.
  writeFileSync(path, `${block.code}\nexport {};\n`);
  fileOf.set(path, block);
}

const program = ts.createProgram([...fileOf.keys()], {
  target: ts.ScriptTarget.ES2022,
  module: ts.ModuleKind.ESNext,
  moduleResolution: ts.ModuleResolutionKind.Bundler,
  lib: ['lib.es2022.d.ts', 'lib.dom.d.ts'],
  types: ['node'],
  typeRoots: [join(ROOT, 'node_modules/@types')],
  strict: true,
  isolatedModules: true,
  skipLibCheck: true,
  noEmit: true,
  paths: packagePaths(),
});

const diagnosticsByFile = new Map<string, string[]>();
for (const diagnostic of ts.getPreEmitDiagnostics(program)) {
  const file = diagnostic.file?.fileName;
  if (file === undefined || !fileOf.has(resolve(file))) {
    continue;
  }
  const block = fileOf.get(resolve(file))!;
  const { line } = diagnostic.file!.getLineAndCharacterOfPosition(diagnostic.start ?? 0);
  const message = ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n');
  const list = diagnosticsByFile.get(block.id) ?? [];
  list.push(`${block.source}:${block.mdLine + line} TS${diagnostic.code}: ${message}`);
  diagnosticsByFile.set(block.id, list);
}

afterAll(() => {
  rmSync(workDir, { recursive: true, force: true });
});

describe('Documentation code examples type-check against the library', () => {
  it('finds code blocks to check', () => {
    expect(blocks.length).toBeGreaterThan(0);
  });

  it.each(blocks.map((b) => [b.id, b] as const))('%s', (id) => {
    const diagnostics = diagnosticsByFile.get(id) ?? [];
    expect(diagnostics, `\n${diagnostics.join('\n')}\n`).toEqual([]);
  });
});
