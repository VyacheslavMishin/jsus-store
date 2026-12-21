import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';

const ROOT = process.cwd();
const VALID_CONTAINERS = new Set(['info', 'tip', 'warning', 'danger', 'details', 'code-group', 'raw']);

function walk(dir, acc = []) {
	for (const name of readdirSync(dir)) {
		if (name === 'node_modules' || name === '.vitepress' && false) continue;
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
const issues = [];

for (const file of files) {
	const rel = relative(ROOT, file).replace(/\\/g, '/');
	const lines = readFileSync(file, 'utf8').split(/\r?\n/);
	
	lines.forEach((line, idx) => {
		const lineNo = idx + 1;
		const trimmed = line.trim();
		
		// 1. Invalid ::: containers
		const containerMatch = trimmed.match(/^:::\s*([a-zA-Z0-9_-]+)/);
		if (containerMatch && !VALID_CONTAINERS.has(containerMatch[1])) {
			issues.push(`${rel}:${lineNo} [CONTAINER] ${trimmed}`);
		}
		
		// 2. Truncated array literals / types / trailing empty // comments
		if (
			/=\s*;/.test(trimmed) ||
			/\b(from|fromMax|toLazyPipeline)\(\)/.test(trimmed) ||
			/\b(slidingWindow|paginate|set)\(\s*,/.test(trimmed) ||
			/fromEdges\(\d+,\s*\[$/.test(trimmed) ||
			/^\s*,\s*$/.test(trimmed) ||
			/^\s*\]\);/.test(trimmed) ||
			/\/\/\s*$/.test(trimmed) ||
			/:\s*string\s*=/.test(trimmed) ||
			/level:\s*,/.test(trimmed)
		) {
			issues.push(`${rel}:${lineNo} [BRACKETS]  ${trimmed}`);
		}
		
		// 3. Bare github.com / github.io / shields.io URLs without path
		if (/https?:\/\/(github\.com|github\.io|img\.shields\.io)(['")\s]|$)/.test(trimmed)) {
			issues.push(`${rel}:${lineNo} [URL]       ${trimmed}`);
		}
	});
}

if (issues.length === 0) {
	console.log('No issues found!');
} else {
	console.log(`Found ${issues.length} issue(s):\n`);
	for (const item of issues) {
		console.log(item);
	}
}