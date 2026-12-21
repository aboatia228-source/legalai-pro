/**
 * البند ١: السر إلزامي.
 * (أ) مجلد بيانات سليم: السر موجود، واجهة المكتب بتشتغل، والمجهول المحلي بيترفض.
 * (ب) مجلد بيانات غير قابل للكتابة: السر مش بيتولد، السيرفر بيسجّل تنبيه،
 *     والمجهول المحلي مابياخدش سلطة المكتب.
 * كل نتيجة معاها سطر من سجل السيرفر.
 */
import fs from 'node:fs';
import path from 'node:path';
import { makeSeed, officeRoot, sleep } from '../harness.mjs';
import { spawn } from 'node:child_process';

const results = [];
const check = (name, ok, detail = '') => { results.push({ name, ok, detail }); console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' — ' + detail : ''}`); };

async function startServer(dir, port, logPath) {
  const log = fs.createWriteStream(logPath, { flags: 'a' });
  const child = spawn('node', ['dist/server.cjs'], {
    cwd: officeRoot,
    env: { ...process.env, PORT: String(port), LEGALAI_DATA_DIR: dir, LEGALAI_ACCESS_MODE: 'enforce', NODE_ENV: 'production' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stdout.pipe(log); child.stderr.pipe(log);
  const base = `http://127.0.0.1:${port}`;
  for (let k = 0; k < 80; k += 1) { try { const r = await fetch(`${base}/api/health`); if (r.ok) break; } catch {} await sleep(250); }
  return { child, base, log };
}
const j = async (url, headers = {}) => { const r = await fetch(url, { headers }); let b = {}; try { b = await r.json(); } catch {} return { status: r.status, body: b }; };

// (أ) مجلد سليم
const goodDir = `/tmp/sec-good-${Date.now()}`;
fs.mkdirSync(goodDir, { recursive: true });
fs.writeFileSync(path.join(goodDir, '.office_sync_db.json'), JSON.stringify(makeSeed({ role: 'general_manager', clients: [], cases: [] }), null, 2));
const a = await startServer(goodDir, 4911, '/tmp/sec-good.log');
const secret = fs.existsSync(path.join(goodDir, '.office_ui_secret')) ? fs.readFileSync(path.join(goodDir, '.office_ui_secret'), 'utf8').trim() : '';
check('أ-١ السر اتولد على أول تشغيل', /^[a-f0-9]{48}$/.test(secret), `len=${secret.length}`);
const uiUsers = await j(`${a.base}/api/access/users`, { 'x-legalai-office-ui': secret });
check('أ-٢ واجهة المكتب بهويتها بتفتح المستخدمين', uiUsers.status === 200, `HTTP ${uiUsers.status}`);
const anonUsers = await j(`${a.base}/api/access/users`);
check('أ-٣ مجهول من اللوب-باك بيترفض', anonUsers.status === 401, `HTTP ${anonUsers.status} ${anonUsers.body.error || ''}`);
const anonWho = await j(`${a.base}/api/access/whoami`);
check('أ-٤ مجهول من اللوب-باك مش مكتب', anonWho.body.source !== 'office', `source=${anonWho.body.source}`);
const anonPair = await j(`${a.base}/api/access/pairing-tokens`);
check('أ-٥ مجهول ما بيقراش أكواد الربط', anonPair.status === 403, `HTTP ${anonPair.status} ${anonPair.body.error || ''}`);
a.child.kill('SIGKILL');

// (ب) مجلد غير قابل للكتابة
const badDir = `/tmp/sec-bad-${Date.now()}`;
fs.mkdirSync(badDir, { recursive: true });
fs.writeFileSync(path.join(badDir, '.office_sync_db.json'), JSON.stringify(makeSeed({ role: 'general_manager', clients: [], cases: [] }), null, 2));
fs.chmodSync(badDir, 0o555);
const b = await startServer(badDir, 4912, '/tmp/sec-bad.log');
const secretMissing = !fs.existsSync(path.join(badDir, '.office_ui_secret'));
const badUsers = await j(`${b.base}/api/access/users`);
const badWho = await j(`${b.base}/api/access/whoami`);
const badPair = await j(`${b.base}/api/access/pairing-tokens`);
const badBranches = await j(`${b.base}/api/access/branches`);
b.child.kill('SIGKILL');
fs.chmodSync(badDir, 0o755);
await sleep(300);
const badLog = fs.existsSync('/tmp/sec-bad.log') ? fs.readFileSync('/tmp/sec-bad.log', 'utf8') : '';
const warnLine = badLog.split('\n').find((l) => l.includes('office UI secret unavailable')) || '';
check('ب-١ السر ما اتولدش (مجلد مقفول)', secretMissing, `secret file exists=${!secretMissing}`);
check('ب-٢ السيرفر سجّل تنبيه واضح', Boolean(warnLine), warnLine.slice(0, 120));
check('ب-٣ مجهول لوب-باك مش مكتب', badWho.body.source !== 'office', `source=${badWho.body.source}`);
check('ب-٤ المستخدمين مرفوضين', badUsers.status === 401, `HTTP ${badUsers.status}`);
check('ب-٥ أكواد الربط مرفوضة', badPair.status === 403, `HTTP ${badPair.status}`);
check('ب-٦ الفروع مرفوضة', badBranches.status === 401, `HTTP ${badBranches.status}`);
const failed = results.filter((r) => !r.ok).length;
console.log(failed === 0 ? 'SECRET_REQUIRED_OK' : `SECRET_REQUIRED_FAILED ${failed}`);
process.exit(failed === 0 ? 0 : 1);
