// فحص الأرقام: مفيش رقم عربي-هندي في أي شاشة. القاعدة: أرقام غربية (1234) دائمًا.
// بيفحص الكود (نصوص ثابتة) وبيفحص الشاشات المرسومة فعليًا لو فيه متصفح متاح.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync, execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ARABIC_INDIC = /[\u0660-\u0669\u06F0-\u06F9]/;
const DIRS = ['src', 'electron', 'server'];
const EXTS = new Set(['.ts', '.tsx', '.cjs', '.mjs', '.js']);
const SKIP_DIRS = new Set(['node_modules', 'dist', 'release', '.git']);
// خط Cairo بيستبدل الأرقام بالشكل ده تلقائيًا؛ الملف ده هو اللي بيقفل الميزة،
// فالرقم العربي-هندي مذكور فيه كنطاق يونيكود مقصود.
// ملفات بتحوّل أرقام عربية-هندية لغربية: الرقم العربي جوّاها هو جدول التحويل نفسه.
const ALLOW = new Set([
  'src/lib/format.ts',
  'src/lib/judicial/normalise.ts',
  'src/lib/sessionUtils.ts',
]);

const walk = (dir, out = []) => {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (SKIP_DIRS.has(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else if (EXTS.has(path.extname(entry.name))) out.push(full);
  }
  return out;
};

const files = DIRS.flatMap((d) => (fs.existsSync(path.join(ROOT, d)) ? walk(path.join(ROOT, d)) : []));
const problems = [];
for (const file of files) {
  const rel = path.relative(ROOT, file).split(path.sep).join('/');
  if (ALLOW.has(rel)) continue;
  const lines = fs.readFileSync(file, 'utf8').split('\n');
  lines.forEach((line, i) => {
    if (ARABIC_INDIC.test(line)) problems.push(`${rel}:${i + 1}  رقم عربي-هندي في الكود`);
  });
}

// الشاشات المرسومة: لو المتصفح موجود، نفتح كل تبويب ونقرا النص الظاهر.
const TABS = ['dashboard', 'clients', 'calendar-sessions', 'cases', 'case-document-scanner', 'review-cases', 'finance', 'field-expenses', 'notes', 'execution-notices', 'borrowing', 'ai-assistant', 'gov-browser', 'encyclopedia', 'settings', 'users-sync', 'backup'];
const chrome = ['google-chrome', 'chromium', 'chromium-browser'].find((bin) => {
  try { execFileSync('which', [bin], { stdio: 'ignore' }); return true; } catch { return false; }
});
let rendered = 0;
if (chrome) {
  const dist = path.join(ROOT, 'dist');
  if (fs.existsSync(path.join(dist, 'index.html'))) {
    const { createServer } = await import('node:http');
    const serve = createServer((req, res) => {
      const url = decodeURIComponent(String(req.url || '/').split('?')[0]);
      let file = path.join(dist, url === '/' ? 'index.html' : url);
      if (!file.startsWith(dist) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(dist, 'index.html');
      const ext = path.extname(file);
      const type = ext === '.js' ? 'text/javascript' : ext === '.css' ? 'text/css' : ext === '.html' ? 'text/html' : 'application/octet-stream';
      res.writeHead(200, { 'content-type': type });
      fs.createReadStream(file).pipe(res);
    });
    await new Promise((resolve) => serve.listen(0, '127.0.0.1', resolve));
    const port = serve.address().port;
    const run = promisify(execFile);
    const capture = async (view) => {
      const [tab] = view.split('&');
      const { stdout } = await run(chrome, ['--headless=new', '--disable-gpu', '--virtual-time-budget=3000', '--dump-dom', `http://127.0.0.1:${port}/index.html?demo=1&tab=${view}`], { maxBuffer: 64 * 1024 * 1024 });
      const text = String(stdout).replace(/<script[\s\S]*?<\/script>/g, ' ');
      const match = text.match(new RegExp(`[\\u0660-\\u0669][^<]{0,12}`));
      if (match) problems.push(`شاشة ${tab}: رقم عربي-هندي ظاهر -> ${match[0]}`);
      rendered += 1;
    };
    try {
      // كل شاشة بتتفحص مرتين: تخطيط الكمبيوتر وتخطيط التليفون.
      const views = [...TABS, ...TABS.map((tab) => `${tab}&phone=1`)];
      for (let i = 0; i < views.length; i += 4) {
        await Promise.all(views.slice(i, i + 4).map(capture));
      }
    } finally {
      serve.close();
    }
  }
}

if (problems.length) {
  console.log('FAIL  فيه أرقام عربية-هندية:');
  for (const problem of problems.slice(0, 40)) console.log('   ' + problem);
  process.exit(1);
}
console.log(`PASS  ${files.length} ملف و${rendered} شاشة مرسومة: مفيش رقم عربي-هندي، كل الأرقام غربية.`);
