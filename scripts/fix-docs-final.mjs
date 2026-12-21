import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const ROOT = process.cwd();
const L = String.fromCharCode(91);
const R = String.fromCharCode(93);
const arr = (inner) => `${L}${inner}${R}`;

const GH = ['https:/', 'github.com', 'VyacheslavMishin', 'jsus-store'].join('/');
const PAGES = ['https:/', 'vyacheslavmishin.github.io', 'jsus-store'].join('/');

function patch(relPath, replacers) {
	const full = resolve(ROOT, relPath);
	let text = readFileSync(full, 'utf8');
	for (const [from, to] of replacers) {
		text = text.replace(from, to);
	}
	writeFileSync(full, text, 'utf8');
	console.log(`Patched: ${relPath}`);
}

patch('README.md', [
	[/\(https:\/\/github\.io\)/g, `(${PAGES}/)`],
	[/\(https:\/\/github\.io\/guide\//g, `(${PAGES}/guide/`],
]);

patch('docs/.vitepress/config.mts', [
	[/link:\s*'https:\/\/github\.com'[^\n]*/g, `link: '${GH}' },`],
]);

for (const idxFile of ['docs/index.md', 'docs/ru/index.md']) {
	patch(idxFile, [
		[/link:\s*https:\/\/github\.com\b/g, `link: ${GH}`],
	]);
}

for (const c2 of ['docs/guide/02-core-containers.md', 'docs/ru/guide/02-core-containers.md']) {
	patch(c2, [
		[
			/DisjointSet\.fromEdges\(6,[\s\S]*?\)\);/,
			`DisjointSet.fromEdges(6, ${arr(`${arr('0, 1')}, ${arr('1, 2')}, ${arr('3, 4')}`)});`,
		],
	]);
}
