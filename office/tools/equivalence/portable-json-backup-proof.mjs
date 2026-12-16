// نسخة الـJSON: نص عادي، بتتنقل لجهاز تاني وتترجع على بروفايل فاضي.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const root = '/tmp/portableJsonProof';
fs.rmSync(root, { recursive: true, force: true });
const oldDir = path.join(root, 'old');
const newDir = path.join(root, 'new');
fs.mkdirSync(oldDir, { recursive: true });
fs.mkdirSync(newDir, { recursive: true });

const stamp = new Date().toISOString();
const rows = (n, tag) => Array.from({ length: n }, (_, i) => ({ id: `${tag}${i}`, name: `${tag} ${i}`, updated_at: stamp, updatedAt: stamp }));
fs.writeFileSync(path.join(oldDir, '.office_sync_db.json'), JSON.stringify({
  clients: rows(53, 'c'), cases: rows(24, 'k'), sessions: rows(43, 's'),
  financeTransactions: [...rows(11, 'r'), ...rows(2, 'p')],
}));

let failures = 0;
const check = (n, ok, d) => { if (!ok) failures++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${n}${ok || d === undefined ? '' : '  -> ' + JSON.stringify(d)}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function start(dir, port) {
  const child = spawn('npx', ['tsx', 'server.ts'], {
    cwd: process.cwd(), detached: true,
    env: { ...process.env, PORT: String(port), LEGALAI_DATA_DIR: dir, NODE_ENV: 'production' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  for (let i = 0; i < 60; i++) {
    try { const r = await fetch(`http://127.0.0.1:${port}/api/health`); if (r.ok) return child; } catch {}
    await sleep(300);
  }
  throw new Error('hub did not start');
}
const call = async (port, method, p, body) => {
  const r = await fetch(`http://127.0.0.1:${port}${p}`, { method, headers: { 'Content-Type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) });
  return { status: r.status, body: await r.json().catch(() => null) };
};

// 1) نسخة على المكتب القديم — بعد ما نختار مجلد النسخ (مفيش مسار افتراضي)
const chosenOld = path.join(root, 'chosen-old');
fs.mkdirSync(chosenOld, { recursive: true });
const a = await start(oldDir, 3121);
await call(3121, 'POST', '/api/mesh/config', { backupDirectory: chosenOld });
const made = await call(3121, 'POST', '/api/mesh/backups', { label: 'manual' });
check('a JSON backup is written', made.status === 200 && Boolean(made.body?.fileName), made.body?.error || made.status);
const file = path.join(chosenOld, String(made.body?.fileName));
const raw = fs.readFileSync(file, 'utf8');
check('the file is plain JSON, no encryption wrapper', raw.trimStart().startsWith('{') && raw.includes('"clients"'), raw.slice(0, 40));
check('and it carries no key material or DPAPI blob', !/enc"|dpapi|ciphertext/i.test(raw), null);
try { process.kill(-a.pid, 'SIGKILL'); } catch {}

// 2) ننقل الملف لبروفايل فاضي تمامًا ونرجّعه
const carried = path.join(root, 'carried.json');
fs.copyFileSync(file, carried);
const chosenNew = path.join(root, 'chosen-new');
fs.mkdirSync(chosenNew, { recursive: true });
fs.copyFileSync(carried, path.join(chosenNew, path.basename(file)));
const b = await start(newDir, 3122);
await call(3122, 'POST', '/api/mesh/config', { backupDirectory: chosenNew });
const empty = await call(3122, 'GET', '/api/sync');
check('the fresh profile starts empty', empty.body?.counts?.clients === 0, empty.body?.counts?.clients);
const restored = await call(3122, 'POST', `/api/mesh/backups/${encodeURIComponent(path.basename(file))}/restore`);
check('the carried file restores on a fresh profile', restored.status === 200 && restored.body?.success === true, restored.body);
const after = await call(3122, 'GET', '/api/sync');
check('and the records come back', after.body?.counts?.clients === 53 && after.body?.counts?.cases === 24 && after.body?.counts?.sessions === 43, after.body?.counts);
check('finance comes back too', after.body?.counts?.financeTransactions === 13, after.body?.counts?.financeTransactions);
check('documents do NOT come back — they were never in this file', !('documents' in (after.body || {})) || (after.body?.counts?.documents ?? 0) === 0, after.body?.counts?.documents);

try { process.kill(-b.pid, 'SIGKILL'); } catch {}
fs.rmSync(root, { recursive: true, force: true });
console.log(failures === 0 ? 'ALL PASS' : `${failures} FAILED`);
process.exit(failures === 0 ? 0 : 1);
