// الحساب بهوية اسم مستخدم، والحسابات القديمة اللي اتسمّت ببريد لسه شغالة.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const PORT = Number(process.env.PROOF_PORT || 3114);
const DIR = '/tmp/usernameProof';
fs.rmSync(DIR, { recursive: true, force: true });
fs.mkdirSync(DIR, { recursive: true });
fs.writeFileSync(path.join(DIR, '.office_sync_db.json'), JSON.stringify({}));
const base = `http://127.0.0.1:${PORT}`;
const child = spawn('npx', ['tsx', 'server.ts'], {
  cwd: process.cwd(), detached: true,
  env: { ...process.env, PORT: String(PORT), LEGALAI_DATA_DIR: DIR, NODE_ENV: 'production' },
  stdio: ['ignore', 'pipe', 'pipe'],
});
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failures = 0;
const check = (n, ok, d) => { if (!ok) failures++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${n}${ok || d === undefined ? '' : '  -> ' + JSON.stringify(d)}`); };
const call = async (method, p, body, headers) => {
  const r = await fetch(base + p, { method, headers: { 'Content-Type': 'application/json', ...(headers || {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
  return { status: r.status, body: await r.json().catch(() => null) };
};
let up = false;
for (let i = 0; i < 60; i++) { try { const r = await fetch(base + '/api/health'); if (r.ok) { up = true; break; } } catch {} await sleep(300); }
check('the office starts', up);
if (!up) { try { process.kill(-child.pid, 'SIGKILL'); } catch {} process.exit(1); }

const made = await call('POST', '/api/access/users', { username: 'lawyer1', displayName: 'محامي أول', role: 'assistant_lawyer' });
check('an account is created with a username and no email', made.status === 200 && made.body?.user?.username === 'lawyer1', made.body?.user);
const dup = await call('POST', '/api/access/users', { username: 'lawyer1', role: 'assistant_lawyer' });
check('a duplicate username is refused', dup.status === 409 && dup.body?.error === 'USERNAME_TAKEN', dup.body);
const dupCase = await call('POST', '/api/access/users', { username: 'LAWYER1', role: 'assistant_lawyer' });
check('and so is the same name in another case', dupCase.status === 409, dupCase.status);
const bad = await call('POST', '/api/access/users', { username: 'bad name!', role: 'assistant_lawyer' });
check('a malformed username is refused with the rule', bad.status === 400 && /3/.test(String(bad.body?.message || '')), bad.body);
const empty = await call('POST', '/api/access/users', { role: 'assistant_lawyer' });
check('an account with no identity at all is refused', empty.status === 400, empty.body);

const issue = await call('POST', '/api/access/pairing-token', { username: 'lawyer1' });
check('a pairing code can be issued for a username', issue.status === 200 && Boolean(issue.body?.code || issue.body?.pairing?.code), issue.body?.error || issue.status);
const pair = await call('POST', '/api/access/pair-device', { deviceId: 'dev-u1', code: issue.body?.code || issue.body?.pairing?.code });
check('and the device pairs to that account', pair.status === 200 && pair.body?.profile?.uid === made.body?.user?.uid, pair.body?.profile?.uid);
const who = await call('GET', '/api/access/whoami', null, { 'x-legalai-device-id': 'dev-u1', Authorization: `Bearer ${pair.body?.deviceToken}` });
check('the device is recognised as that account', who.body?.authenticated === true && who.body?.uid === made.body?.user?.uid, who.body);

// حساب قديم اتسمّى ببريد: لسه شغال، والاسم بيظهر كاسم قديم
const legacy = await call('POST', '/api/access/users', { email: 'old@office', displayName: 'حساب قديم', role: 'assistant_lawyer' });
check('a legacy email-named account is still created/accepted', legacy.status === 200, legacy.body);
check('and it reports no username, so the screen can label it as an old one', legacy.body?.user?.username === '' && legacy.body?.user?.email === 'old@office', legacy.body?.user);
const legacyPair = await call('POST', '/api/access/pairing-token', { email: 'old@office' });
check('a legacy account can still get a pairing code', legacyPair.status === 200 && Boolean(legacyPair.body?.code || legacyPair.body?.pairing?.code), legacyPair.status);

try { process.kill(-child.pid, 'SIGKILL'); } catch {}
console.log(failures === 0 ? 'ALL PASS' : `${failures} FAILED`);
process.exit(failures === 0 ? 0 : 1);
