import { build } from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runtimePackagePaths } from './runtime-packages.cjs';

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
  absWorkingDir: root,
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

const bundledPackages = new Set();
for (const relative of runtimePackagePaths(root)) bundledPackages.add(path.join(root, relative));
for (const input of Object.keys(result.metafile.inputs)) {
  const parts = input.split(/[\\/]/);
  const index = parts.lastIndexOf('node_modules');
  if (index < 0) continue;
  const count = parts[index + 1].startsWith('@') ? 3 : 2;
  bundledPackages.add(path.join(root, ...parts.slice(0, index + count)));
}
const notices = [...bundledPackages].sort().map(directory => {
  const { name, version, license, repository } = JSON.parse(fs.readFileSync(path.join(directory, 'package.json'), 'utf8'));
  const files = fs.readdirSync(directory, { withFileTypes: true })
    .filter(file => file.isFile() && /^(licen[cs]e|copying|notice)(?:[.-]|$)/i.test(file.name))
    .map(file => file.name).sort();
  // This published Vercel package omits the shared monorepo license file.
  if (!files.length && name === '@ai-sdk/provider-utils' && license === 'Apache-2.0' && repository?.url === 'https://github.com/vercel/ai') {
    return `${name}@${version}\n${fs.readFileSync(path.join(root, 'node_modules', 'ai', 'LICENSE'), 'utf8').trim()}`;
  }
  if (!files.length) throw Error(`Missing bundled license for ${name}@${version}`);
  const texts = files.map(file => `${file}\n${fs.readFileSync(path.join(directory, file), 'utf8').trim()}`);
  return `${name}@${version}\n${texts.join('\n\n')}`;
});
fs.writeFileSync(path.join(dist, 'THIRD_PARTY_NOTICES.txt'), `Bundled WorkDesktop dependencies\n\n${notices.join('\n\n-----\n\n')}\n`);

fs.copyFileSync(path.join(rendererDir, 'index.html'), path.join(dist, 'index.html'));
fs.copyFileSync(path.join(rendererDir, 'tokens.css'), path.join(dist, 'tokens.css'));
fs.copyFileSync(path.join(rendererDir, 'styles.css'), path.join(dist, 'styles.css'));
fs.writeFileSync(path.join(dist, 'build-meta.json'), JSON.stringify({
  generatedAt: new Date().toISOString(),
  outputs: Object.keys(result.metafile.outputs),
}, null, 2));
console.log('Built renderer ->', path.join(dist, 'renderer.js'));
