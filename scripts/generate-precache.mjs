import { createHash } from 'node:crypto';
import { readdir, readFile, stat, writeFile } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const DIST = fileURLToPath(new URL('../dist/', import.meta.url));
const SW_PATH = join(DIST, 'sw.js');
const START = '/* __MO_READER_PRECACHE_START__ */';
const END = '/* __MO_READER_PRECACHE_END__ */';

async function walk(directory) {
  const entries = await readdir(directory, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const full = join(directory, entry.name);
    if (entry.isDirectory()) files.push(...await walk(full));
    else files.push(full);
  }
  return files;
}

function toEntry(file) {
  return `./${relative(DIST, file).split(sep).join('/')}`;
}

const allFiles = (await walk(DIST))
  .filter((file) => file !== SW_PATH)
  .filter((file) => !file.endsWith('.map'))
  .sort();

const hash = createHash('sha256');
let totalBytes = 0;
const entries = [];
for (const file of allFiles) {
  const content = await readFile(file);
  totalBytes += content.byteLength;
  const entry = toEntry(file);
  hash.update(entry);
  hash.update(content);
  entries.push(entry);
}
const version = hash.digest('hex').slice(0, 12);

const sw = await readFile(SW_PATH, 'utf8');
const startIndex = sw.indexOf(START);
const endIndex = sw.indexOf(END);
if (startIndex === -1 || endIndex === -1 || endIndex < startIndex) {
  throw new Error('No se encontraron los marcadores de precarga en dist/sw.js.');
}

const block = [
  START,
  `const PRECACHE_VERSION = ${JSON.stringify(version)};`,
  `const PRECACHE_ENTRIES = ${JSON.stringify(entries)};`,
  END,
].join('\n');

const output = sw.slice(0, startIndex) + block + sw.slice(endIndex + END.length);
await writeFile(SW_PATH, output, 'utf8');

console.info(`[Mo Reader] Service worker v${version}: ${entries.length} recursos precacheados (${(totalBytes / 1024 / 1024).toFixed(1)} MB).`);
