/**
 * إثبات إن الملف ما بيتقراش نصّه أبداً: بنعمل كتابات متكررة على المخزن
 * (كل مزامنة بتكتب) وبنقرا الملف من برّه في نفس الوقت — كل قراءة لازم تتفك.
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { officeRoot, makeSeed, sleep } from './harness.mjs';

const clients = Array.from({ length: 400 }, (_, i) => ({ id: `c${i}`, name: `موكل ${i}`, phone: `0100000${1000 + i}`, status: 'active', branchId: 'main' }));
const seed = makeSeed({ role: 'general_manager', clients, cases: [], sessions: [] });
const dir = `/tmp/atomic-${Date.now()}`; fs.rmSync(dir, { recursive: true, force: true }); fs.mkdirSync(dir, { recursive: true });
const storePath = path.join(dir, '.office_sync_db.json');
fs.writeFileSync(storePath, JSON.stringify(seed, null, 2));
const PORT = 4507;
const child = spawn('node', ['dist/server.cjs'], { cwd: officeRoot, env: { ...process.env, PORT: String(PORT), LEGALAI_DATA_DIR: dir, LEGALAI_ACCESS_MODE: 'enforce', NODE_ENV: 'production' }, stdio: ['ignore', 'pipe', 'pipe'] });
const base = `http://127.0.0.1:${PORT}`;
for (let i = 0; i < 120; i++) { try { const r = await fetch(base + '/api/health'); if (r.ok) break; } catch {} await sleep(250); }
let secret = ''; for (let i = 0; i < 40; i++) { const f = path.join(dir, '.office_ui_secret'); if (fs.existsSync(f)) { secret = fs.readFileSync(f, 'utf8').trim(); break; } await sleep(250); }
const headers = { 'Content-Type': 'application/json', ...(secret ? { 'x-legalai-office-ui': secret } : {}) };

let reads = 0, bad = 0, missing = 0;
const reader = (async () => {
  const end = Date.now() + 6000;
  while (Date.now() < end) {
    try {
      const raw = fs.readFileSync(storePath, 'utf8');
      reads += 1;
      if (raw.length === 0) { bad += 1; continue; }
      JSON.parse(raw);
    } catch (e) {
      if (String(e.code) === 'ENOENT') missing += 1; else bad += 1;
    }
    await sleep(2);
  }
})();

let writes = 0;
const end = Date.now() + 6000;
while (Date.now() < end) {
  const row = { id: `c${writes % 400}`, name: `موكل ${writes}`, phone: '01000000000', status: 'active', branchId: 'main', notes: `كتابة ${writes}` };
  await fetch(base + '/api/sync', { method: 'POST', headers, body: JSON.stringify({ deviceId: 'pc_local', clients: [row] }) }).catch(() => null);
  writes += 1;
  await sleep(20);
}
await reader;
console.log(`WRITES=${writes} READS=${reads} BAD=${bad} MISSING=${missing}`);
console.log(bad === 0 && missing === 0 ? 'STORE_NEVER_PARTIAL_OK' : 'STORE_READ_BAD');
const bakOk = (() => { try { JSON.parse(fs.readFileSync(storePath + '.bak', 'utf8')); return true; } catch { return false; } })();
console.log('BAK_PARSES=' + bakOk);
child.kill('SIGKILL');
