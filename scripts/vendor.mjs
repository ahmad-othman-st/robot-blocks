// Copy the Blockly files the site needs from node_modules into vendor/blockly,
// so the site works offline and needs no build step.  Run: npm run vendor
import { cpSync, mkdirSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const src = join(root, 'node_modules', 'blockly');
const dst = join(root, 'vendor', 'blockly');

rmSync(dst, { recursive: true, force: true });
mkdirSync(join(dst, 'msg'), { recursive: true });
for (const f of ['blockly_compressed.js', 'blocks_compressed.js', 'LICENSE']) {
  cpSync(join(src, f), join(dst, f));
}
for (const lang of ['ar', 'en']) {
  cpSync(join(src, 'msg', `${lang}.js`), join(dst, 'msg', `${lang}.js`));
}
cpSync(join(src, 'media'), join(dst, 'media'), { recursive: true });
console.log('Blockly copied to', dst);
