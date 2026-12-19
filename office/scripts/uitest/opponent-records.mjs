/**
 * الخصوم سجلات حقيقية: لكل خصم سجل برقم ملف ثابت، والقضية بتشير لسجلات
 * خصومها بأرقامها. الأسماء اللي بتتكتب بشكل مختلف («فتحي» و«فتحى»، «شركة»
 * و«شركه»، بمسافات زيادة) بتبقى خصم واحد — والاسم التاني بيتحفظ كاسم بديل
 * مش بيتمسح.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawn } from 'node:child_process';
import { officeRoot, makeSeed, sleep } from './harness.mjs';

const TOKEN_KEY = crypto.randomBytes(32).toString('hex');
const seed = makeSeed({
  role: 'general_manager',
  clients: [{ id: 'c1', name: 'موكل الاختبار', phone: '0100', branchId: 'main' }],
  cases: [
    { id: 'k1', no: '1245', client: 'موكل الاختبار', opponents: [{ name: 'محمد فتحي' }], court: 'أسيوط', version: 1 },
    { id: 'k2', no: '1246', client: 'موكل الاختبار', opponents: [{ name: 'محمد فتحى' }, { name: 'شركة النيل' }], court: 'أسيوط', version: 1 },
    { id: 'k3', no: '1247', client: 'موكل الاختبار', opp: 'شركه النيل،  محمد  فتحي ', court: 'أسيوط', version: 1 },
  ],
  sessions: [],
});
seed.deviceTokenKey = TOKEN_KEY;
// سجلين قديمين لنفس الخصم مكتوبين بشكلين — دول اللي الترحيل بيدمجهم.
seed.opponents = [
  { id: 'opp_old_1', name: 'حسن عبد الرحيم', fileNo: 90, createdAt: '2026-11-01T10:00:00.000Z' },
  { id: 'opp_old_2', name: 'حسن عبدالرحيم', fileNo: 95, createdAt: '2026-11-05T10:00:00.000Z' },
];

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'opponents-'));
fs.writeFileSync(path.join(dir, '.office_sync_db.json'), JSON.stringify(seed, null, 2));
const PORT = 4771;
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
let secret = '';
for (let i = 0; i < 40; i += 1) {
  const f = path.join(dir, '.office_ui_secret');
  if (fs.existsSync(f)) { secret = fs.readFileSync(f, 'utf8').trim(); break; }
  await sleep(250);
}
const readStore = () => JSON.parse(fs.readFileSync(path.join(dir, '.office_sync_db.json'), 'utf8'));

const syncOnce = async () => {
  const res = await fetch(`${LOCAL}/api/sync`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(secret ? { 'x-legalai-office-ui': secret } : {}) },
    body: JSON.stringify({ deviceId: 'pc_local', data: { notes: [] } }),
  });
  return { status: res.status, body: await res.json().catch(() => ({})) };
};

let failures = 0;
const check = (name, ok, detail = '') => {
  if (ok) console.log(`PASS  ${name}${detail ? ' — ' + detail : ''}`);
  else { failures += 1; console.log(`FAIL  ${name} — ${detail}`); }
};

try {
  const first = await syncOnce();
  check('١ المزامنة نجحت', first.status === 200, `status=${first.status}`);

  const store = readStore();
  const opponents = Array.isArray(store.opponents) ? store.opponents : [];
  const active = opponents.filter((o) => !o.isMerged);
  const names = active.map((o) => o.name);
  check('٢ الخصوم بقوا سجلات', opponents.length >= 3, JSON.stringify(names));
  check('٣ «فتحي» و«فتحى» بقوا خصم واحد', active.filter((o) => /فتح/.test(o.name)).length === 1, JSON.stringify(names));
  check('٤ «شركة النيل» و«شركه النيل» بقوا خصم واحد', active.filter((o) => /النيل/.test(o.name)).length === 1, JSON.stringify(names));

  const numbers = active.map((o) => Number(o.fileNo));
  check('٥ كل خصم ليه رقم ملف', numbers.every((n) => Number.isFinite(n) && n > 0), JSON.stringify(numbers));
  check('٦ الأرقام مش مكرّرة', new Set(numbers).size === numbers.length, JSON.stringify(numbers));

  const merged = opponents.filter((o) => o.isMerged);
  check('٧ السجل المكرّر معلَّم مدمج ومش متمسوح', merged.length >= 1 && merged.every((o) => Boolean(o.mergedInto)), `merged=${merged.length}`);
  const keeperWithAlias = active.find((o) => Array.isArray(o.aliases) && o.aliases.length > 0);
  check('٨ الاسم التاني محفوظ كاسم بديل', Boolean(keeperWithAlias), JSON.stringify(keeperWithAlias?.aliases || []));

  const cases = store.cases || [];
  const byId = new Map(cases.map((c) => [c.id, c]));
  const k1 = byId.get('k1');
  const k2 = byId.get('k2');
  const k3 = byId.get('k3');
  check('٩ كل قضية اتشيرت لسجلات خصومها', [k1, k2, k3].every((c) => Array.isArray(c.opponentIds) && c.opponentIds.length > 0), JSON.stringify([k1?.opponentIds, k2?.opponentIds, k3?.opponentIds]));
  const fathiId = active.find((o) => /فتح/.test(o.name))?.id;
  check('١٠ نفس الخصم بنفس السجل في كل قضاياه', k1?.opponentIds?.includes(fathiId) && k3?.opponentIds?.includes(fathiId), `fathi=${fathiId}`);
  check('١١ القضية القديمة اللي خصومها نص واحد اتربطت', (k3?.opponentIds || []).length === 2, JSON.stringify(k3?.opponentIds));

  // مزامنة تانية: الأرقام ما بتتغيّرش
  await syncOnce();
  const after = readStore();
  const afterNumbers = (after.opponents || []).filter((o) => !o.isMerged).map((o) => Number(o.fileNo)).sort((a, b) => a - b);
  check('١٢ الأرقام ثابتة بعد مزامنة تانية', JSON.stringify(afterNumbers) === JSON.stringify([...numbers].sort((a, b) => a - b)), JSON.stringify(afterNumbers));
} finally {
  try { child.kill('SIGKILL'); } catch { /* ignore */ }
  try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
}

console.log(failures === 0 ? 'OPPONENT_RECORDS_OK dedupe=yes numbers=stable links=yes' : `OPPONENT_RECORDS_FAILED ${failures}`);
process.exit(failures === 0 ? 0 : 1);
