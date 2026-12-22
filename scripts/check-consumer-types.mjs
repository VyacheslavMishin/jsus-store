// scripts/check-consumer-types.mjs
//
// Type-checks the built package (`dist/**/*.d.ts`) the way a downstream project sees it:
// a throwaway consumer in a temp dir whose `node_modules/jsus-store` holds only what npm would ship
// for type resolution (package.json + dist/**/*.d.ts and *.d.cts), resolved strictly through package.json
// `exports`. Nothing outside dist/ is reachable, so a declaration that points back into src/ fails.
// Every exported subpath is imported, plus a fixture that reads public enums by value
// (catches `const enum` + `isolatedModules` TS2748 regressions).
//
// Usage: npm run test:types   (builds first)

import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));

if (!existsSync(join(ROOT, 'dist/index.d.ts'))) {
  console.error('dist/ is missing: run `npm run build` first (or use `npm run test:types`).');
  process.exit(1);
}

function copyDeclarations(fromDir, toDir) {
  for (const entry of readdirSync(fromDir, { withFileTypes: true })) {
    const from = join(fromDir, entry.name);
    const to = join(toDir, entry.name);
    if (entry.isDirectory()) {
      mkdirSync(to, { recursive: true });
      copyDeclarations(from, to);
    } else if (entry.name.endsWith('.d.ts') || entry.name.endsWith('.d.cts')) {
      copyFileSync(from, to);
    }
  }
}

const specifiers = Object.keys(pkg.exports).map((subpath) =>
  subpath === '.' ? pkg.name : `${pkg.name}/${subpath.slice(2)}`,
);

const entrypointsSource = [
  ...specifiers.map((spec, i) => `import * as m${i} from '${spec}';`),
  `export const modules = [${specifiers.map((_, i) => `m${i}`).join(', ')}];`,
  '',
].join('\n');

const enumsSource = `
import { IteratorKind } from '${pkg.name}/core';
import { CharClass, Utf8DecodeStatus } from '${pkg.name}/parsing';
import { StdArray } from '${pkg.name}/array';

const it = StdArray.of(1, 2, 3).randomAccess();
export const isRandomAccess: boolean = it.kind === IteratorKind.RandomAccess;
export const flags: number = CharClass.Whitespace | CharClass.None;
export const accepted: boolean = (0 as Utf8DecodeStatus) === Utf8DecodeStatus.Accept;

// Guards against declarations silently degrading to \`any\` (unused @ts-expect-error is an error).
// @ts-expect-error StdArray must resolve to its real class type
export const notAny: typeof StdArray = 123;
`;

const common = {
  strict: true,
  noEmit: true,
  skipLibCheck: false,
  target: ts.ScriptTarget.ES2022,
  lib: ['lib.es2022.d.ts', 'lib.dom.d.ts'],
  types: ['node'],
  typeRoots: [join(ROOT, 'node_modules/@types')],
};

const scenarios = [
  {
    name: 'bundler + isolatedModules + verbatimModuleSyntax (Vite / esbuild / swc)',
    packageType: 'module',
    options: {
      ...common,
      module: ts.ModuleKind.ESNext,
      moduleResolution: ts.ModuleResolutionKind.Bundler,
      isolatedModules: true,
      verbatimModuleSyntax: true,
    },
  },
  {
    name: 'nodenext ESM consumer ("type": "module")',
    packageType: 'module',
    options: {
      ...common,
      module: ts.ModuleKind.NodeNext,
      moduleResolution: ts.ModuleResolutionKind.NodeNext,
      isolatedModules: true,
    },
  },
  {
    name: 'nodenext CJS consumer ("type": "commonjs")',
    packageType: 'commonjs',
    options: { ...common, module: ts.ModuleKind.NodeNext, moduleResolution: ts.ModuleResolutionKind.NodeNext },
  },
  {
    name: 'node16 CJS consumer ("type": "commonjs", no require(esm))',
    packageType: 'commonjs',
    options: { ...common, module: ts.ModuleKind.Node16, moduleResolution: ts.ModuleResolutionKind.Node16 },
  },
];

let failed = 0;

for (const scenario of scenarios) {
  const dir = mkdtempSync(join(tmpdir(), 'jsus-consumer-'));
  try {
    const installed = join(dir, 'node_modules', pkg.name);
    mkdirSync(join(installed, 'dist'), { recursive: true });
    copyFileSync(join(ROOT, 'package.json'), join(installed, 'package.json'));
    copyDeclarations(join(ROOT, 'dist'), join(installed, 'dist'));
    writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: 'consumer', private: true, type: scenario.packageType }));
    writeFileSync(join(dir, 'entrypoints.ts'), entrypointsSource);
    writeFileSync(join(dir, 'enums.ts'), enumsSource);

    const program = ts.createProgram([join(dir, 'entrypoints.ts'), join(dir, 'enums.ts')], scenario.options);
    const diagnostics = ts.getPreEmitDiagnostics(program);

    if (diagnostics.length === 0) {
      console.log(`ok    ${scenario.name}`);
      continue;
    }

    failed++;
    console.log(`FAIL  ${scenario.name}`);
    console.log(
      ts.formatDiagnostics(diagnostics, {
        getCanonicalFileName: (f) => f,
        getCurrentDirectory: () => dir,
        getNewLine: () => '\n',
      }),
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

console.log(`\n${specifiers.length} entrypoints, ${scenarios.length} scenarios, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
