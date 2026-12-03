import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.join(path.dirname(new URL(import.meta.url).pathname), '..');
const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]));

test('オフラインでも起動できるよう、js/ のファイルはすべて service worker の最初の保存に入っている', () => {
  const sw = fs.readFileSync(path.join(ROOT, 'service-worker.js'), 'utf8');
  const missing = walk(path.join(ROOT, 'js')).filter((f) => f.endsWith('.js')).map((f) => `./${path.relative(ROOT, f)}`).filter((f) => !sw.includes(`'${f}'`));
  assert.deepEqual(missing, [], `service-worker.js の LOCAL に足りない: ${missing.join(', ')}`);
});
