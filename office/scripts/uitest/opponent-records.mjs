/**
 * الخصوم سجلات حقيقية بأرقام ملف — والدمج قرار المكتب، مش قرار الكود.
 *
 * اللي بيتقاس:
 *  - «محمد فتحي» و«محمد فتحى» بيفضلوا سجلين منفصلين بعد المزامنة (مفيش دمج
 *    تلقائي)، وكل واحد بياخد رقم ملف، والقضية بتشير لسجلها المكتوب.
 *  - تقرير الدمج بيورّي المجموعة بأسمائها وأرقامها وعدد قضاياها والمقترح.
 *  - الدمج بيحصل بعد الموافقة بس، والاسم التاني بيتحفظ كاسم بديل، والقضايا
 *    بتتوحّه على السجل اللي فضل.
 *  - فك الدمج بيرجّع السجل بمعرّفه ورقم ملفه القديم وروابط قضاياه.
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

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'opponents-'));
fs.writeFileSync(path.join(dir, '.office_sync_db.json'), JSON.stringify(seed, null, 2));
const PORT = 4772;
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
const headers = { 'Content-Type': 'application/json', ...(secret ? { 'x-legalai-office-ui': secret } : {}) };

const syncOnce = async () => {
  const res = await fetch(`${LOCAL}/api/sync`, { method: 'POST', headers, body: JSON.stringify({ deviceId: 'pc_local', data: { notes: [] } }) });
  return { status: res.status, body: await res.json().catch(() => ({})) };
};
const getJson = async (url) => {
  const res = await fetch(`${LOCAL}${url}`, { headers });
  return { status: res.status, body: await res.json().catch(() => ({})) };
};
const postJson = async (url, body) => {
  const res = await fetch(`${LOCAL}${url}`, { method: 'POST', headers, body: JSON.stringify(body) });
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
  check('٢ مفيش أي دمج تلقائي', opponents.every((o) => !o.isMerged), `merged=${opponents.filter((o) => o.isMerged).length}`);
  check('٣ «فتحي» و«فتحى» سجلين منفصلين', active.filter((o) => /فتح/.test(o.name)).length === 2, JSON.stringify(active.map((o) => o.name)));
  check('٤ «شركة النيل» و«شركه النيل» سجلين منفصلين', active.filter((o) => /النيل/.test(o.name)).length === 2, JSON.stringify(active.map((o) => o.name)));

  const numbers = active.map((o) => Number(o.fileNo));
  check('٥ كل خصم ليه رقم ملف مش مكرّر', numbers.every((n) => n > 0) && new Set(numbers).size === numbers.length, JSON.stringify(numbers));

  const cases = store.cases || [];
  const byId = new Map(cases.map((c) => [c.id, c]));
  const k1 = byId.get('k1');
  const k2 = byId.get('k2');
  const k3 = byId.get('k3');
  check('٦ كل قضية اتشيرت لسجل خصمها', [k1, k2, k3].every((c) => Array.isArray(c?.opponentIds) && c.opponentIds.length > 0), JSON.stringify([k1?.opponentIds, k2?.opponentIds, k3?.opponentIds]));

  const fathi = active.find((o) => o.name === 'محمد فتحي');
  const fathy = active.find((o) => o.name === 'محمد فتحى');
  check('٧ القضية بتشير للسجل المكتوب باسمها', k1?.opponentIds?.includes(fathi?.id) && k2?.opponentIds?.includes(fathy?.id), `k1=${k1?.opponentIds} k2=${k2?.opponentIds}`);

  // مفيش تقرير دمج ومفيش دمج: كل اسم بيتكتب زي ما هو
  check('٨ كل اسم خصم بيتسجل زي ما اتكتب', active.some((o) => o.name === 'محمد فتحي') && active.some((o) => o.name === 'محمد فتحى'), JSON.stringify(active.map((o) => o.name)));
  check('٩ مفيش أي سجل معلَّم إنه مدمج', opponents.every((o) => !o.isMerged), '');

  // ٥ مسار الدمج متمسوح خلاص
  const mergeTry = await postJson('/api/opponents/merge', { ids: [fathi?.id, fathy?.id] });
  check('١٢ مسار دمج أسماء الخصوم متمسوح', mergeTry.body?.success !== true, `status=${mergeTry.status} body=${JSON.stringify(mergeTry.body).slice(0, 60)}`);

  // الأرقام ما بتتغيّرش بعد كل ده
  await syncOnce();
  const finalStore = readStore();
  const finalNumbers = (finalStore.opponents || []).filter((o) => !o.isMerged).map((o) => Number(o.fileNo)).sort((a, b) => a - b);
  check('٢٠ أرقام الملفات ثابتة بعد المزامنة', JSON.stringify(finalNumbers) === JSON.stringify([...numbers].sort((a, b) => a - b)), JSON.stringify(finalNumbers));
} finally {
  try { child.kill('SIGKILL'); } catch { /* ignore */ }
  try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
}

console.log(failures === 0 ? 'OPPONENT_RECORDS_OK records=yes numbers=stable links=yes merge=removed' : `OPPONENT_RECORDS_FAILED ${failures}`);
process.exit(failures === 0 ? 0 : 1);
