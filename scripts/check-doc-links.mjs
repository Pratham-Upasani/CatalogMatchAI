import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const docs = readdirSync(join(root, 'docs'), { recursive: true, withFileTypes: true })
  .filter((entry) => entry.isFile() && entry.name.endsWith('.md'))
  .map((entry) => join(entry.parentPath, entry.name));
const files = [join(root, 'AGENTS.md'), join(root, 'README.md'), ...docs];
const broken = [];

for (const file of files) {
  const markdown = readFileSync(file, 'utf8').replace(/^```[^\r\n]*[\s\S]*?^```[^\r\n]*$/gm, '');
  for (const [, target] of markdown.matchAll(/!?\[[^\]\n]+\]\(<?([^\s()>]+)>?\)/g)) {
    if (/^(?:[a-z][a-z0-9+.-]*:|\/\/|#)/i.test(target)) continue;
    const path = decodeURIComponent(target.split(/[?#]/, 1)[0]);
    if (!existsSync(resolve(dirname(file), path))) broken.push(`${file}: ${target}`);
  }
}

if (broken.length) {
  console.error(`Broken documentation links:\n${broken.join('\n')}`);
  process.exitCode = 1;
} else {
  console.log(`Checked local link targets in ${files.length} documentation files.`);
}
