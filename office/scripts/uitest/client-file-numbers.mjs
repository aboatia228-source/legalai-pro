/**
 * أرقام ملفات الموكلين: رقم لكل موكل، مرة واحدة، ما بيتغيّرش وما بيتعاد.
 *
 * الرقم هو هوية مجلد الموكل على القرص، فالاسم يقدر يتغيّر والرقم يفضل،
 * وموكلان بنفس الاسم ما بيتلخبطوش. الرقم بيتاخد على المكتب عند أول مزامنة
 * للسجل، وثاني مزامنة ما بتغيّرش أي رقم.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawn } from 'node:child_process';
import { officeRoot, makeSeed, sleep } from './harness.mjs';

const TOKEN_KEY = crypto.randomBytes(32).toString('hex');
const seed = makeSeed({ role: 'general_manager', clients: [], cases: [], sessions: [] });
seed.deviceTokenKey = TOKEN_KEY;
seed.clients = [
  { id: 'c_old', name: 'أحمد عبد الله محمود', phone: '0100', branchId: 'main', created_at: '2026-11-01T10:00:00.000Z', version: 1 },
  { id: 'c_new', name: 'أحمد عبد الله محمود', phone: '0101', branchId: 'main', created_at: '2026-11-02T10:00:00.000Z', version: 1 },
  { id: 'c_mid', name: 'شركة النيل', phone: '0102', branchId: 'main', created_at: '2026-11-03T10:00:00.000Z', version: 1 },
];

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fileno-'));
fs.writeFileSync(path.join(dir, '.office_sync_db.json'), JSON.stringify(seed, null, 2));
const PORT = 4741;
const child = spawn('node', ['dist/server.cjs'], {
  cwd: officeRoot,
  env: { ...process.env, PORT: String(PORT), LEGALAI_DATA_DIR: dir, LEGALAI_ACCESS_MODE: 'enforce', NODE_ENV: 'production' },
  stdio: 'ignore',
});
const LOCAL = `http://127.0.0.1:${PORT}`;
for (let i = 0; i < 120; i += 1) {
  try { const r = await fetch(`${LOCAL}/api/health`); if (r.ok) break; } catch { /* لسه */ }
  await sleep(250);
}
const secret = (() => { try { return fs.readFileSync(path.join(dir, '.office_ui_secret'), 'utf8').trim(); } catch { return ''; } })();
const readStore = () => JSON.parse(fs.readFileSync(path.join(dir, '.office_sync_db.json'), 'utf8'));
const numbers = () => Object.fromEntries((readStore().clients || []).map((c) => [c.id, c.fileNo]));

let failures = 0;
const check = (name, ok, detail = '') => {
  if (ok) console.log(`PASS  ${name}${detail ? ' — ' + detail : ''}`);
  else { failures += 1; console.log(`FAIL  ${name} — ${detail}`); }
};

const sync = () => fetch(`${LOCAL}/api/sync`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', ...(secret ? { 'x-legalai-office-ui': secret } : {}) },
  body: JSON.stringify({ clients: [], cases: [], sessions: [] }),
});

try {
  await sync();
  const first = numbers();
  check('١ كل موكل خد رقم', Object.values(first).every((n) => Number(n) > 0), JSON.stringify(first));
  check('٢ الأقدم الأول: الرقم بيمشي مع ترتيب الإنشاء', first.c_old < first.c_new && first.c_new < first.c_mid, JSON.stringify(first));
  check('٣ موكلان بنفس الاسم ليهم رقمين مختلفين', first.c_old !== first.c_new, `${first.c_old} / ${first.c_new}`);

  await sync();
  const second = numbers();
  check('٤ مزامنة تانية ما بتغيّرش الأرقام', JSON.stringify(second) === JSON.stringify(first), JSON.stringify(second));

  // حذف موكل وإضافة واحد جديد من المكتب: الرقم المحذوف ما بيتعادش استخدامه
  await fetch(`${LOCAL}/api/sync`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(secret ? { 'x-legalai-office-ui': secret } : {}) },
    body: JSON.stringify({
      deletedIds: { c_mid: new Date().toISOString() },
      clients: [{ id: 'c_later', name: 'موكل جديد', phone: '0103', branchId: 'main', created_at: '2026-12-01T10:00:00.000Z', version: 1 }],
    }),
  });
  const third = numbers();
  check('٥ الرقم ما بيتعادش استخدامه بعد الحذف', Number(third.c_later) > first.c_mid, `c_later=${third.c_later} removed_was=${first.c_mid}`);
} finally {
  try { child.kill('SIGKILL'); } catch { /* ignore */ }
  try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
}

console.log(failures === 0 ? 'CLIENT_FILE_NO_OK assigned=yes stable=yes never_reused=yes' : `CLIENT_FILE_NO_FAILED ${failures}`);
process.exit(failures === 0 ? 0 : 1);
