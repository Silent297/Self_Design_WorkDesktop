const fs = require('node:fs');
const path = require('node:path');

function runtimePackagePaths(projectRoot) {
  const { dependencies } = JSON.parse(fs.readFileSync(path.join(projectRoot, 'package.json'), 'utf8'));
  if (!Object.keys(dependencies ?? {}).length) return [];
  const { packages } = JSON.parse(fs.readFileSync(path.join(projectRoot, 'package-lock.json'), 'utf8'));
  return Object.entries(packages)
    .filter(([relative, entry]) => relative.startsWith('node_modules/') && !entry.dev &&
      (!entry.optional || fs.existsSync(path.join(projectRoot, relative))))
    .map(([relative]) => relative);
}

module.exports = { runtimePackagePaths };
