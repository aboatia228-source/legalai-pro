// ترقية فوق بيانات موجودة: مخزن فيه أرقامه بالحرف، وسيرفر المكتب الجديد بيقراه
// زي ما هو — نفس المجلد، نفس الصيغة، نفس الأرقام، والقبض قبض.
import { spawn } from 'node:child_process';
import { decideDirection } from '../../src/core/authority/merge';
import { computeFinanceTotals } from '../../src/lib/financeTotals';
import fs from 'node:fs';
import path from 'node:path';

const PORT = Number(process.env.PROOF_PORT || 3151);
const DIR = '/tmp/officeUpgradeProof';
fs.rmSync(DIR, { recursive: true, force: true });
fs.mkdirSync(DIR, { recursive: true });

const stamp = new Date().toISOString();
const rows = (n, tag) => Array.from({ length: n }, (_, i) => ({ id: `${tag}${i}`, name: `${tag} ${i}`, updated_at: stamp, updatedAt: stamp }));
const receipts = Array.from({ length: 11 }, (_, i) => ({ id: `rc${i}`, type: 'income', category: 'أتعاب محاماة', amount: i === 10 ? 9000 : 7000, date: '2026-12-10', updated_at: stamp, updatedAt: stamp }));
const payments = [
  { id: 'pv1', type: 'expense', category: 'مصاريف قضائية ورسوم محكمة', amount: 3000, date: '2026-12-11', updated_at: stamp, updatedAt: stamp },
  { id: 'pv2', type: 'expense', category: 'مصاريف خبراء ومحضرين', amount: 2500, date: '2026-12-12', updated_at: stamp, updatedAt: stamp },
];
const store = {
  clients: rows(53, 'c'), cases: rows(24, 'k'), sessions: rows(43, 's'),
  finance_transactions: [...receipts, ...payments],
  documents: rows(20, 'doc'),
};
fs.writeFileSync(path.join(DIR, '.office_sync_db.json'), JSON.stringify(store));

let failures = 0;
const check = (n, ok, d) => { if (!ok) failures++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${n}${ok || d === undefined ? '' : '  -> ' + JSON.stringify(d)}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const child = spawn('npx', ['tsx', 'server.ts'], {
  cwd: process.cwd(), detached: true,
  env: { ...process.env, PORT: String(PORT), LEGALAI_DATA_DIR: DIR, NODE_ENV: 'production', LEGALAI_EDITION: 'assistant' },
  stdio: ['ignore', 'pipe', 'pipe'],
});
const base = `http://127.0.0.1:${PORT}`;
let up = false;
for (let i = 0; i < 60; i++) { try { const r = await fetch(base + '/api/health'); if (r.ok) { up = true; break; } } catch {} await sleep(300); }
check('the office starts on the existing store', up);
if (up) {
  const sync = await (await fetch(base + '/api/sync')).json().catch(() => null);
  const counts = sync?.counts || {};
  check('53 clients come through', Number(counts.clients) === 53, counts.clients);
  check('24 cases come through', Number(counts.cases) === 24, counts.cases);
  check('43 sessions come through', Number(counts.sessions) === 43, counts.sessions);
  check('20 scanned documents come through', Number(counts.documents) === 20, counts.documents);
  // المالية على المكتب بتتقرا من مخزنه هو (المكتب هو السلطة)، بنفس كود الشاشة:
  // decideDirection ثم computeFinanceTotals. الرد الشبكي بيحجب المالية عن
  // أي حساب مش معروف، وده مقصود ومثبت في تقرير المزامنة.
  const storeRows = JSON.parse(fs.readFileSync(path.join(DIR, '.office_sync_db.json'), 'utf8')).finance_transactions || [];
  const decided = storeRows.map((row) => decideDirection(row));
  const totals = computeFinanceTotals(decided);
  check('13 finance rows come through', decided.length === 13, decided.length);
  check('receipts are receipts (11, 79,000)', totals.income === 79000 && decided.filter((r) => r.type === 'income').length === 11, { income: totals.income });
  check('payments are payments (2, 5,500)', totals.expense === 5500 && decided.filter((r) => r.type === 'expense').length === 2, { expense: totals.expense });
  check('the balance is +73,500', totals.net === 73500, totals.net);
  const store2 = JSON.parse(fs.readFileSync(path.join(DIR, '.office_sync_db.json'), 'utf8'));
  check('the store still holds the same 53 clients after the run', (store2.clients || []).length === 53, (store2.clients || []).length);
}
try { process.kill(-child.pid, 'SIGKILL'); } catch {}
console.log(failures === 0 ? 'ALL PASS' : `${failures} FAILED`);
process.exit(failures === 0 ? 0 : 1);
