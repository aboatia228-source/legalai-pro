// قاعدة: مفيش catch فاضي في مسار بيانات. القراءة والكتابة والتحويل لازم يقولوا
// سبب أو يرجّعوا نتيجة صريحة — السكوت هو اللي بيخلي خطأ يعدّي.
import fs from 'node:fs';
import path from 'node:path';

const DATA_PATHS = [
  'server.ts',
  'src/core',
  'src/lib/financeTotals.ts',
  'src/lib/financePushScope.ts',
  'src/lib/format.ts',
  'src/renderer/core',
  'src/utils/syncNormalizer.ts',
  'src/hooks/useOfficeSyncEngine.ts',
  'src/hooks/useOfficeDataStore.ts',
  'electron/p2p',
  'electron/backupService.cjs',
  'electron/backupRestore.cjs',
  'electron/backupSnapshot.cjs',
];

const walk = (p, out = []) => {
  if (!fs.existsSync(p)) return out;
  const st = fs.statSync(p);
  if (st.isDirectory()) {
    for (const e of fs.readdirSync(p)) walk(path.join(p, e), out);
  } else if (/\.(ts|tsx|cjs|mjs)$/.test(p) && !p.includes('/test/') && !p.endsWith('.test.cjs')) {
    out.push(p);
  }
  return out;
};

const files = DATA_PATHS.flatMap((p) => walk(p));
const offenders = [];
for (const file of files) {
  const src = fs.readFileSync(file, 'utf8');
  const re = /catch\s*(?:\([^)]*\))?\s*\{([^{}]*)\}/g;
  let m;
  while ((m = re.exec(src))) {
    const body = m[1].trim();
    const silent = body === '' || /^\/\*[\s\S]*?\*\/$/.test(body) || /^\/\/.*$/.test(body);
    if (silent) offenders.push(`${file}:${src.slice(0, m.index).split('\n').length}`);
  }
}
// القاعدة بتتطبق على الجديد. القديم اتعدّ واتحفظ في baseline، وممنوع يزيد:
// أي catch فاضي جديد في مسار بيانات بيفشّل الفحص.
const baselinePath = new URL('./catch-baseline.json', import.meta.url);
const baseline = fs.existsSync(baselinePath) ? new Set(JSON.parse(fs.readFileSync(baselinePath, 'utf8'))) : new Set();
if (process.argv.includes('--write-baseline')) {
  fs.writeFileSync(baselinePath, JSON.stringify([...offenders].sort(), null, 2));
  console.log(`baseline written with ${offenders.length} entries`);
  process.exit(0);
}
const newOnes = offenders.filter((o) => !baseline.has(o));
const fixed = [...baseline].filter((o) => !offenders.includes(o));
if (newOnes.length) {
  console.log(`FAIL  ${newOnes.length} new empty catch(es) in a data path:`);
  for (const o of newOnes) console.log('   ', o);
  process.exitCode = 1;
} else {
  console.log(`PASS  no new empty catch in a data path (${offenders.length} known, ${fixed.length} fixed since the baseline)`);
}
