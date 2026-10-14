import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';

// No compatible upstream release fixes this owned-Awareness listener lifetime.
// Reject changed package bytes; dependency upgrades require reviewing this patch.
const directory = new URL('../node_modules/y-protocols/', import.meta.url);
const { version } = JSON.parse(await readFile(new URL('package.json', directory), 'utf8'));
if (version !== '1.0.7') throw new Error(`Review the Awareness patch for y-protocols ${version}`);
const files = [
  ['awareness.js', '2a5f678df599bff6c6334c62d0854d2f78510b5bf22d58ed912fe7164f5852ff', '5869bd9cac5c36c1077f22465684c22d97073cda89b676c438874e05ec9f9471'],
  ['dist/awareness.cjs', '1811df5cd8ed547a595ffa075c18cd710aeb04be60e472dd9678be9509536059', '8e7b528794d5dec28fc36646f1e4c3aee0773e85637f4e0adaece227bd972c2d'],
];
const sha256 = (text) => createHash('sha256').update(text).digest('hex');
const changes = [];
for (const [file, originalHash, patchedHash] of files) {
  const path = new URL(file, directory);
  const source = await readFile(path, 'utf8');
  const hash = sha256(source);
  if (hash === patchedHash) continue;
  if (hash !== originalHash) throw new Error(`Unexpected y-protocols 1.0.7 bytes: ${file}`);
  const end = file.endsWith('.cjs') ? ';' : '';
  const original = `    doc.on('destroy', () => {\n      this.destroy()${end}\n    })${end}`;
  const replacement = `    this._docDestroyHandler = () => {\n      this.destroy()${end}\n    }${end}\n    doc.on('destroy', this._docDestroyHandler)${end}`;
  const patched = source.replace(original, replacement).replace(
    '  destroy () {\n',
    `  destroy () {\n    this.doc.off('destroy', this._docDestroyHandler)${end}\n`,
  );
  if (sha256(patched) !== patchedHash) throw new Error(`Awareness patch failed: ${file}`);
  changes.push([path, patched]);
}
for (const [path, patched] of changes) await writeFile(path, patched);
console.log('y-protocols 1.0.7 Awareness destroy-listener patch verified');
