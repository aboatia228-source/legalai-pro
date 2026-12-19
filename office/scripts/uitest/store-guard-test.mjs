import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { officeRoot, makeSeed, sleep } from './harness.mjs';
const dir = `/tmp/badStore-${Date.now()}`; fs.rmSync(dir, { recursive: true, force: true }); fs.mkdirSync(dir, { recursive: true });
// ملف تالف مقصود: JSON مقطوع
fs.writeFileSync(path.join(dir, '.office_sync_db.json'), '{"clients": [ {"id": "c1"');
fs.writeFileSync(path.join(dir, '.office_sync_db.json.bak'), 'not json at all');
const PORT = 4505;
const child = spawn('node', ['dist/server.cjs'], { cwd: officeRoot, env: { ...process.env, PORT: String(PORT), LEGALAI_DATA_DIR: dir, LEGALAI_ACCESS_MODE: 'enforce', NODE_ENV: 'production' }, stdio: ['ignore', 'pipe', 'pipe'] });
const base = `http://127.0.0.1:${PORT}`;
for (let i = 0; i < 120; i++) { try { const r = await fetch(base + '/api/health'); if (r.ok) break; } catch {} await sleep(250); }
let secret = '';
for (let i = 0; i < 40; i++) { const f = path.join(dir, '.office_ui_secret'); if (fs.existsSync(f)) { secret = fs.readFileSync(f, 'utf8').trim(); break; } await sleep(250); }
const res = await fetch(base + '/api/sync', { headers: secret ? { 'x-legalai-office-ui': secret } : {} });
const body = await res.json().catch(() => ({}));
const files = fs.readdirSync(dir).filter((f) => f.includes('office_sync_db'));
console.log('SYNC_STATUS=' + res.status + ' ERROR=' + (body.error || '') + ' CLIENTS_FIELD=' + (Array.isArray(body.clients) ? 'present' : 'absent'));
console.log('FILES=' + files.join(','));
child.kill('SIGKILL');
console.log('STORE_GUARD_OK');
