// electron-builder (afterPack) : copie le cœur préparé (build/core, avec son node_modules) dans resources/core.
const { cpSync, existsSync } = require('node:fs');
const { join } = require('node:path');

exports.default = async function afterPack(context) {
  const src = join(__dirname, '..', 'build', 'core');
  if (!existsSync(join(src, 'dist', 'bin.js')))
    throw new Error('build/core absent : lance `pnpm stage:core` avant l’empaquetage');
  const resources =
    context.electronPlatformName === 'darwin'
      ? join(
          context.appOutDir,
          `${context.packager.appInfo.productFilename}.app`,
          'Contents',
          'Resources',
        )
      : join(context.appOutDir, 'resources');
  cpSync(src, join(resources, 'core'), { recursive: true, dereference: true });
  console.log(`  • cœur copié dans ${join(resources, 'core')}`);
};
