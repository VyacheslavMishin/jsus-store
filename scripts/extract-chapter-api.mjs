import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const DIST = resolve(ROOT, 'dist');

const CHAPTER_DIRS = {
	1: ['core', 'errors'],
	2: [
		'containers/array',
		'containers/ring-queue',
		'containers/string',
		'containers/map',
		'containers/set',
		'containers/bi-map',
		'containers/multi-map',
		'containers/bit-set',
		'containers/disjoint-set',
	],
	3: [
		'containers/heap',
		'containers/indexed-priority-queue',
		'containers/prefix',
		'containers/sorted',
		'containers/graph',
		'algorithms/graph',
	],
	4: ['containers/cache'],
	5: ['pipeline', 'combinators', 'algorithms/binary-search', 'algorithms/sorting'],
	6: ['async', 'network', 'behavioral/undo-redo-history'],
	7: ['parsing'],
};

const IGNORE_FILES = new Set([
	'_internal.d.ts',
	'_diagnostics.d.ts',
	'internals.d.ts',
	'internal.d.ts',
]);

function collectDtsFiles(dirPath, acc = []) {
	if (!existsSync(dirPath)) return acc;
	for (const entry of readdirSync(dirPath).sort()) {
		const full = join(dirPath, entry);
		if (statSync(full).isDirectory()) {
			collectDtsFiles(full, acc);
		} else if (entry.endsWith('.d.ts') && !IGNORE_FILES.has(entry)) {
			acc.push(full);
		}
	}
	return acc;
}

const chapter = Number(process.argv[2]);
if (!CHAPTER_DIRS[chapter]) {
	console.error('Usage: node scripts/extract-chapter-api.mjs <1..7>');
	process.exit(1);
}

const files = CHAPTER_DIRS[chapter].flatMap((rel) => collectDtsFiles(resolve(DIST, rel)));
const chunks = [`# EXTRACTED API FOR CHAPTER ${chapter} (${files.length} files)\n`];

for (const file of files) {
	const relPath = relative(DIST, file).replace(/\\/g, '/');
	const cleaned = readFileSync(file, 'utf8')
		.split('\n')
		.filter((line) => !line.startsWith('//# sourceMappingURL=') && !/^import\s+.*from\s+['"]\./.test(line))
		.join('\n')
		.replace(/\n{3,}/g, '\n\n')
		.trim();
	
	if (cleaned) {
		chunks.push(`## ${relPath}\n\`\`\`ts\n${cleaned}\n\`\`\`\n`);
	}
}

const outPath = resolve(ROOT, '.tmp-chapter-api.txt');
const output = chunks.join('\n');
writeFileSync(outPath, output, 'utf8');
console.log(`Saved ${files.length} declaration files (${output.length} chars) to .tmp-chapter-api.txt`);
