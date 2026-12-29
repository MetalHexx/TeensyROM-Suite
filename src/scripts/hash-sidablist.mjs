// Prints one hash of the built SIDablist libraries. Nx takes it as an input of every task (see
// `sharedGlobals` in nx.json): the libraries live outside this workspace, so without it Nx sees no
// change when they are rebuilt and hands back output built from the old ones.
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';

const workspace = resolve(import.meta.dirname, '..');

// What is installed here (`@sidablist/core` is a copy taken at install), and the sibling's own
// libraries, which the linked ones resolve each other to.
const roots = [
  join(workspace, 'node_modules', '@sidablist'),
  join(workspace, '..', '..', 'SIDablist', 'libs'),
];

const hash = createHash('sha256');

function addFile(path, name) {
  hash.update(`${name}\0`).update(readFileSync(path)).update('\0');
}

function addFolder(path, name) {
  for (const entry of readdirSync(path).sort()) {
    const child = join(path, entry);
    if (statSync(child).isDirectory()) addFolder(child, `${name}/${entry}`);
    else if (!entry.endsWith('.tsbuildinfo') && !entry.endsWith('.map')) {
      addFile(child, `${name}/${entry}`);
    }
  }
}

// A library that is missing or unbuilt adds nothing: the task that needs it fails with its own
// error, and one that does not still runs.
for (const root of roots) {
  if (!existsSync(root)) continue;
  for (const library of readdirSync(root).sort()) {
    const manifest = join(root, library, 'package.json');
    const built = join(root, library, 'dist');
    if (existsSync(manifest)) addFile(manifest, `${library}/package.json`);
    if (existsSync(built)) addFolder(built, `${library}/dist`);
  }
}

console.log(hash.digest('hex'));
