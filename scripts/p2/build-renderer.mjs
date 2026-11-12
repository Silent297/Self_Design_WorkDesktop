import { build } from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const rendererDir = path.join(root, 'src', 'renderer');
const dist = path.join(root, 'dist');

if (fs.existsSync(dist)) {
  const backup = path.join(root, '_work', 'backup', `dist-${Date.now()}`);
  fs.mkdirSync(path.dirname(backup), { recursive: true });
  fs.renameSync(dist, backup);
}
fs.mkdirSync(dist, { recursive: true });

const result = await build({
  entryPoints: [path.join(rendererDir, 'index.js')],
  bundle: true,
  outfile: path.join(dist, 'renderer.js'),
  platform: 'browser',
  format: 'iife',
  target: ['chrome120'],
  sourcemap: false,
  minify: false,
  logLevel: 'info',
  metafile: true,
});

fs.copyFileSync(path.join(rendererDir, 'index.html'), path.join(dist, 'index.html'));
fs.copyFileSync(path.join(rendererDir, 'styles.css'), path.join(dist, 'styles.css'));
fs.writeFileSync(path.join(dist, 'build-meta.json'), JSON.stringify({
  generatedAt: new Date().toISOString(),
  outputs: Object.keys(result.metafile.outputs),
}, null, 2));
console.log('Built renderer ->', path.join(dist, 'renderer.js'));
