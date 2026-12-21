/**
 * المخزن على قرص المكتب مقفول بمفتاح ويندوز:
 * سجل بيتكتب من البرنامج، الملف بيتفتح على طول، واسم الموكل مش مقروء جوه.
 *
 * الاختبار بيشغّل الهب بمفتاح قفل (زي ما الغلاف بيعمل) ويكتب سجل من مسار
 * البرنامج نفسه، وبعدها بيقرا الملف من القرص زي أي حد نسخ المجلد.
 * وبيتأكد كمان إن البرنامج بيفتح تاني بنفس المفتاح وسجلاته موجودة،
 * وإن المخزن المكشوف بيترفض لما القفل إلزامي.
 */
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { officeRoot } from '../uitest/harness.mjs';

const SECRET_NAME = 'اسم_اختبار_القفل_٤٤';
const KEY = crypto.randomBytes(32).toString('hex');
let failures = 0;
const check = (label, ok, detail = '') => {
  if (ok) console.log(`PASS  ${label}`);
  else { failures += 1; console.log(`FAIL  ${label} — ${String(detail).slice(0, 160)}`); }
};

const boot = async (dir, port, env = {}) => {
  const child = spawn('node', ['dist/server.cjs'], {
    cwd: officeRoot,
    env: { ...process.env, PORT: String(port), LEGALAI_DATA_DIR: dir, LEGALAI_ACCESS_MODE: 'enforce', NODE_ENV: 'production', ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let log = '';
  child.stdout.on('data', (d) => (log += d));
  child.stderr.on('data', (d) => (log += d));
  const base = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 80; i += 1) {
    try { const r = await fetch(`${base}/api/health`); if (r.ok) break; } catch { /* لسه */ }
    await new Promise((r) => setTimeout(r, 250));
  }
  await fetch(base + '/').catch(() => {});
  await new Promise((r) => setTimeout(r, 1200));
  let secret = '';
  try { secret = fs.readFileSync(path.join(dir, '.office_ui_secret'), 'utf8').trim(); } catch { /* مفيش سر */ }
  return { child, base, secret, log: () => log };
};

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sealed-store-'));
const first = await boot(dir, 4789, { LEGALAI_STORE_KEY: KEY, LEGALAI_REQUIRE_SEALED_STORE: '1' });
const write = await fetch(`${first.base}/api/ai/config`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', ...(first.secret ? { 'x-legalai-office-ui': first.secret } : {}) },
  body: JSON.stringify({ provider: 'local', model: 'qwen', note: SECRET_NAME }),
});
check('١ الكتابة من مسار البرنامج نجحت', write.status === 200, `http=${write.status}`);
await new Promise((r) => setTimeout(r, 1200));
first.child.kill('SIGKILL');

const file = path.join(dir, '.office_sync_db.json');
const raw = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
check('٢ الملف على القرص مقفول', raw.trimStart().startsWith('{"sealed"'), raw.slice(0, 40));
check('٣ الاسم اللي اتكتب مش مقروء جوه الملف', raw.length > 0 && !raw.includes(SECRET_NAME), 'اسم مقروء');
check('٤ مفيش ملف مفتاح جنب المخزن', !fs.existsSync(path.join(dir, 'store.key.dpapi')) && !fs.existsSync(path.join(dir, 'db_data_key.json')), 'مفتاح على القرص');

await new Promise((r) => setTimeout(r, 700));
const second = await boot(dir, 4788, { LEGALAI_STORE_KEY: KEY, LEGALAI_REQUIRE_SEALED_STORE: '1' });
const bootLine = second.log().split('\n').find((l) => l.includes('[store] boot')) || '';
check('٥ البرنامج بيفتح تاني بنفس المفتاح وسجلاته موجودة', /"source":"loaded"/.test(bootLine), bootLine.slice(0, 120));
second.child.kill('SIGKILL');
await new Promise((r) => setTimeout(r, 700));

// القفل إلزامي والمفتاح مش موجود: البرنامج ما يفتحش مخزن مكشوف.
const third = await boot(dir, 4787, { LEGALAI_REQUIRE_SEALED_STORE: '1' });
// البرنامج بيموت قبل ما يخدم أي طلب: ده الرفض الصح، مش قراءة مخزن مكشوف.
let served = false;
try {
  const res = await fetch(`${third.base}/api/health`);
  served = res.ok;
} catch { served = false; }
const saidIt = /مفتاحه مش موجود|مش مقفول|مفتاح قفل المخزن/.test(third.log());
check('٦ مخزن مقفول من غير مفتاح: البرنامج بيرفض يخدم بدل ما يقرا مكشوف', !served && (saidIt || third.child.exitCode !== null), `served=${served} exit=${third.child.exitCode}`);
third.child.kill('SIGKILL');


// النص التاني من القاعدة: مخزن مكشوف موجود بالفعل (زي جهاز اشتغل على نسخة
// قديمة) بيتقفل في مكانه، وبعد ما القفل يتأكد الملف المكشوف بيتمسح.
const legacyDir = fs.mkdtempSync(path.join(os.tmpdir(), 'plain-store-'));
const legacyFile = path.join(legacyDir, '.office_sync_db.json');
fs.writeFileSync(legacyFile, JSON.stringify({ clients: [{ name: SECRET_NAME }], updated_at: 'legacy' }));
const sealing = await boot(legacyDir, 4786, { LEGALAI_STORE_KEY: KEY, LEGALAI_REQUIRE_SEALED_STORE: '1' });
const sealedNow = fs.existsSync(legacyFile) ? fs.readFileSync(legacyFile, 'utf8') : '';
check('٧ المخزن المكشوف بيتقفل في مكانه', sealedNow.trimStart().startsWith('{"sealed"'), sealedNow.slice(0, 40));
check('٨ الاسم اللي كان في الملف المكشوف مش مقروء بعد القفل', !sealedNow.includes(SECRET_NAME), 'اسم مقروء');
check('٩ مفيش نسخة مكشوفة سايبة جنبه', !fs.existsSync(path.join(legacyDir, '.office_sync_db.json.plain')), 'نسخة مكشوفة');
sealing.child.kill('SIGKILL');
await new Promise((r) => setTimeout(r, 700));
const reopened = await boot(legacyDir, 4785, { LEGALAI_STORE_KEY: KEY, LEGALAI_REQUIRE_SEALED_STORE: '1' });
const reopenedLine = reopened.log().split('\n').find((l) => l.includes('[store] boot')) || '';
check('١٠ السجلات رجعت بعد القفل', /"source":"loaded"/.test(reopenedLine) && /"clients":1/.test(reopenedLine), reopenedLine.slice(0, 120));
reopened.child.kill('SIGKILL');

console.log(failures === 0 ? 'STORE_SEALED_OK' : `STORE_SEALED_FAILED ${failures}`);
process.exit(failures === 0 ? 0 : 1);
