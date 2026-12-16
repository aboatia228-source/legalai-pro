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
    if (silent) offenders.push(file);
  }
}
// القاعدة بتتطبق على الجديد. القديم اتعدّ واتحفظ في baseline، وممنوع يزيد:
// أي catch فاضي جديد في مسار بيانات بيفشّل الفحص.
// العدّ لكل ملف مش لكل سطر: نقل كود بيمشّي السطور، والقاعدة المفروض تمنع
// catch جديد مش تعاقب على تحريك دالة.
const countByFile = (list) => list.reduce((acc, f) => { acc[f] = (acc[f] || 0) + 1; return acc; }, {});
const current = countByFile(offenders);
const baselinePath = new URL('./catch-baseline.json', import.meta.url);
const baseline = fs.existsSync(baselinePath) ? JSON.parse(fs.readFileSync(baselinePath, 'utf8')) : {};
if (process.argv.includes('--write-baseline')) {
  fs.writeFileSync(baselinePath, JSON.stringify(current, null, 2));
  console.log(`baseline written: ${offenders.length} catches in ${Object.keys(current).length} files`);
  process.exit(0);
}
const regressions = Object.entries(current).filter(([file, n]) => n > (baseline[file] || 0));
const improvements = Object.entries(baseline).filter(([file, n]) => (current[file] || 0) < n);
if (regressions.length) {
  console.log('FAIL  new empty catch(es) in a data path:');
  for (const [file, n] of regressions) console.log(`    ${file}: ${n} now, ${baseline[file] || 0} before`);
  process.exitCode = 1;
} else {
  const fixed = improvements.reduce((s, [, n]) => s + n, 0) - improvements.reduce((s, [f]) => s + (current[f] || 0), 0);
  console.log(`PASS  no new empty catch in a data path (${offenders.length} known across ${Object.keys(current).length} files, ${fixed} fixed since the baseline)`);
}
