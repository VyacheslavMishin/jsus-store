import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';

const ROOT = process.cwd();
const L = String.fromCharCode(91);
const R = String.fromCharCode(93);
const arr = (inner) => `${L}${inner}${R}`;

function walk(dir, acc = []) {
	for (const name of readdirSync(dir)) {
		const full = join(dir, name);
		const st = statSync(full);
		if (st.isDirectory()) {
			if (name === 'dist' || name === 'cache' || name === 'public') continue;
			walk(full, acc);
		} else if (name.endsWith('.md') || name === 'config.mts') {
			acc.push(full);
		}
	}
	return acc;
}

const files = [resolve(ROOT, 'README.md'), ...walk(resolve(ROOT, 'docs'))];

const REPLACEMENTS = [
	// 1. VitePress valid callouts
	[/^:::\s*(note|important)\b/gm, '::: info'],
	
	// 2. Full repository & GitHub Pages URLs
	[/https:\/\/github\.com(['")\s]|$)/g, 'https://github.com'],
	[/https:\/\/github\.io\)/g, 'https://github.io)'],
	[/https:\/\/github\.io\/guide\//g, 'https://github.io'],
	
	// 3. Restored array types & literals
	[/:\s*string\s*=\s*;/g, `: string${arr('')}${arr('')} = ${arr('')};`],
	[/:\s*\[number,\s*number\]\s*=\s*;/g, `: [number, number] = ${arr('0, 0')};`],
	[/StdArray\.from\(\)/g, `StdArray.from(${arr('10, 20, 30, 40, 50')})`],
	[/items\.truncate\(4\); \/\/\s*$/gm, `items.truncate(4); // ${arr('10, 20, 30, 40')}`],
	[/console\.log\(doubled\); \/\/\s*$/gm, `console.log(doubled); // ${arr('40, 60')}`],
	[/console\.log\(ring\.toArray\(\)\); \/\/\s*$/gm, `console.log(ring.toArray()); // ${arr('2, 3, 4')}`],
	[/DisjointSet\.fromEdges\(6,\s*\[\s*\n\s*,\s*\n\s*,\s*\n\s*,\s*\n\s*\]\);/g,
		`DisjointSet.fromEdges(6, ${arr(`${arr('0, 1')}, ${arr('1, 2')}, ${arr('3, 4')}`)});`],
	[/QuadHeap\.fromMax\(\)/g, `QuadHeap.fromMax(${arr('15, 42, 8, 95, 23')})`],
	[/console\.log\(topScores\.drain\(\)\); \/\/\s*$/gm, `console.log(topScores.drain()); // ${arr('60, 42, 23, 15, 8')}`],
	[/grid\.set\(\s*,\s*'Origin'\);/g, `grid.set(${arr('0, 0')}, 'Origin');`],
	[/toLazyPipeline\(\)/g, `toLazyPipeline(${arr('1, 2, 3, 4, 5')})`],
	[/slidingWindow\(\s*,\s*3\)/g, `slidingWindow(${arr('10, 20, 30, 40')}, 3)`],
	[/paginate\(\s*,\s*2,\s*2\)/g, `paginate(${arr('10, 20, 30, 40, 50')}, 2, 2)`],
	[/console\.log\(\[\.\.\.page2\]\); \/\/\s*$/gm, `console.log([...page2]); // ${arr('30, 40')}`],
	[/console\.log\(range\); \/\/\s*$/gm, `console.log(range); // ${arr('1, 4')}`],
	[/console\.log\(ring\.slice\(0, 3\)\.collect\(Array\)\); \/\/\s*$/gm,
		`console.log(ring.slice(0, 3).collect(Array)); // ${arr('3, 7, 15')}`],
	[/console\.log\(ring\.toArray\(\)\); \/\/\s*$/gm,
		`console.log(ring.toArray()); // ${arr('88, 42, 19, 15, 7, 3')}`],
	[/\.collect\(Array\); \/\/\s*$/gm, `.collect(Array); // ${arr('18, 24, 30')}`],
	[/level:\s*,/g, `level: ${arr('2, 3')},`],
];

let changedFiles = 0;

for (const file of files) {
	const before = readFileSync(file, 'utf8');
	let after = before;
	for (const [pattern, replacement] of REPLACEMENTS) {
		after = after.replace(pattern, replacement);
	}
	if (after !== before) {
		writeFileSync(file, after, 'utf8');
		changedFiles++;
		console.log(`Updated: ${relative(ROOT, file).replace(/\\/g, '/')}`);
	}
}

console.log(`\nDone. Updated ${changedFiles} file(s).`);
