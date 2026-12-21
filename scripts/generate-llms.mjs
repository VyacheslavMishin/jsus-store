import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const DOCS_DIR = resolve(ROOT, 'docs');
const PUBLIC_DIR = resolve(DOCS_DIR, 'public');

const CHAPTERS = [
	{ file: 'guide/01-architecture-and-errors.md', title: 'Architecture, Zero-Allocation Rules & Errors' },
	{ file: 'guide/02-core-containers.md', title: 'Core Containers (Array, Map, Set, RingDeque, BitSet, DisjointSet)' },
	{ file: 'guide/03-trees-heaps-and-graphs.md', title: 'Trees, Heaps, Prefix Trees & Graphs' },
	{ file: 'guide/04-caches.md', title: 'Eviction Caches (LRU, MRU, LFU, SLRU, TTL, 2Q)' },
	{ file: 'guide/05-pipelines-and-algorithms.md', title: 'Lazy Pipelines, Combinators, Sorting & Binary Search' },
	{ file: 'guide/06-async-network-and-history.md', title: 'Async Primitives, Resilient Network & Undo/Redo History' },
	{ file: 'guide/07-parsing.md', title: 'Zero-RegExp Single-Pass Parsers & Pattern DSL' },
	{ file: 'guide/08-benchmarks.md', title: 'Benchmarks & Performance Methodology' },
];

mkdirSync(PUBLIC_DIR, { recursive: true });

const siteBase = (process.env.DOCS_SITE_URL || 'https://github.io').replace(/\/$/, '');

const indexLines = [
	'# jsus-store',
	'',
	'> Zero-allocation, runtime-agnostic standard library of data structures, lazy evaluation pipelines, async primitives, and single-pass parsers for TypeScript and JavaScript.',
	'',
	'## Documentation Chapters',
	'',
];

const fullSections = [
	'# jsus-store — Complete Documentation',
	'',
	'> Zero-allocation standard library for TypeScript & JavaScript.',
	'',
];

for (const chapter of CHAPTERS) {
	const fullPath = resolve(DOCS_DIR, chapter.file);
	const urlPath = chapter.file.replace(/\.md$/, '.html');
	indexLines.push(`- [${chapter.title}](${siteBase}/${urlPath})`);
	
	if (existsSync(fullPath)) {
		const content = readFileSync(fullPath, 'utf8')
			.replace(/^---[\s\S]*?---\s*/, '')
			.trim();
		fullSections.push('---', '', content, '');
	}
}

writeFileSync(resolve(PUBLIC_DIR, 'llms.txt'), indexLines.join('\n') + '\n', 'utf8');
writeFileSync(resolve(PUBLIC_DIR, 'llms-full.txt'), fullSections.join('\n') + '\n', 'utf8');