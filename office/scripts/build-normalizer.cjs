/**
 * مُطبِّع المزامنة مصدره واحد: src/utils/syncNormalizer.ts.
 * النسخة اللي electron بيحمّلها (electron/p2p/normalizer.cjs) بتتولّد منه،
 * فمفيش نسختين من نفس المنطق تتفارق مع الوقت.
 */
const path = require('node:path');
const esbuild = require('esbuild');

const root = path.join(__dirname, '..');
esbuild.buildSync({
  entryPoints: [path.join(root, 'src/utils/syncNormalizer.ts')],
  bundle: true,
  platform: 'node',
  format: 'cjs',
  outfile: path.join(root, 'electron/p2p/normalizer.cjs'),
  logLevel: 'warning',
});
console.log('normalizer -> electron/p2p/normalizer.cjs (مولّد من src/utils/syncNormalizer.ts)');
