// قاعدة واحدة للنسختين: مفيش مجلد افتراضي، والنسخة السريعة بتروح للمجلد اللي
// المستخدم اختاره، ولو المجلد اختفى ده فشل باسمه مش نسخة ناجحة.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const PORT = Number(process.env.PROOF_PORT || 3141);
const DIR = '/tmp/backupDestinationProof';
const CHOSEN = '/tmp/backupDestinationProof-chosen';
fs.rmSync(DIR, { recursive: true, force: true });
fs.rmSync(CHOSEN, { recursive: true, force: true });
fs.mkdirSync(DIR, { recursive: true });
fs.mkdirSync(CHOSEN, { recursive: true });
fs.writeFileSync(path.join(DIR, '.office_sync_db.json'), JSON.stringify({ clients: [{ id: 'c1', name: 'موكل' }], cases: [], sessions: [] }));

const base = `http://127.0.0.1:${PORT}`;
const child = spawn('npx', ['tsx', 'server.ts'], {
  cwd: process.cwd(), detached: true,
  env: { ...process.env, PORT: String(PORT), LEGALAI_DATA_DIR: DIR, NODE_ENV: 'production' },
  stdio: ['ignore', 'pipe', 'pipe'],
});
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failures = 0;
const check = (n, ok, d) => { if (!ok) failures++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${n}${ok || d === undefined ? '' : '  -> ' + JSON.stringify(d)}`); };
const call = async (method, p, body) => {
  const r = await fetch(base + p, { method, headers: { 'Content-Type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) });
  return { status: r.status, body: await r.json().catch(() => null) };
};
const jsonFiles = (dir) => fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.endsWith('.json')) : [];

let up = false;
for (let i = 0; i < 60; i++) { try { const r = await fetch(base + '/api/health'); if (r.ok) { up = true; break; } } catch {} await sleep(300); }
check('the office starts', up);
if (!up) { try { process.kill(-child.pid, 'SIGKILL'); } catch {} process.exit(1); }

// ١) من غير مجلد: مفيش نسخة، والرفض باسمه
const noFolder = await call('POST', '/api/mesh/backups', { label: 'manual' });
check('a backup without a chosen folder is refused', noFolder.status === 500, noFolder.status);
check('and the refusal names the reason', String(noFolder.body?.error || '').includes('BACKUP_DESTINATION_REQUIRED'), noFolder.body?.error);
check('and nothing was written anywhere', jsonFiles(CHOSEN).length === 0 && jsonFiles(path.join(DIR, '.office_sync_backups')).length === 0, { chosen: jsonFiles(CHOSEN), internal: jsonFiles(path.join(DIR, '.office_sync_backups')) });

// ٢) بعد اختيار مجلد: النسخة جوّاه بالظبط
await call('POST', '/api/mesh/config', { backupDirectory: CHOSEN });
const made = await call('POST', '/api/mesh/backups', { label: 'manual' });
check('a backup with a chosen folder succeeds', made.status === 200 && made.body?.success === true, made.body?.error || made.status);
check('and lands inside that exact folder', jsonFiles(CHOSEN).length === 1, jsonFiles(CHOSEN));
check('and not in the app folder', jsonFiles(path.join(DIR, '.office_sync_backups')).length === 0, jsonFiles(path.join(DIR, '.office_sync_backups')));

// ٣) المجلد اختفى: فشل باسمه
fs.rmSync(CHOSEN, { recursive: true, force: true });
const gone = await call('POST', '/api/mesh/backups', { label: 'manual' });
check('a vanished folder is a named failure', gone.status === 500 && String(gone.body?.error || '').includes('BACKUP_DESTINATION_UNAVAILABLE'), gone.body?.error || gone.status);
check('and no backup was written into the app folder instead', jsonFiles(path.join(DIR, '.office_sync_backups')).length === 0, jsonFiles(path.join(DIR, '.office_sync_backups')));

try { process.kill(-child.pid, 'SIGKILL'); } catch {}
console.log(failures === 0 ? 'ALL PASS' : `${failures} FAILED`);
process.exit(failures === 0 ? 0 : 1);
