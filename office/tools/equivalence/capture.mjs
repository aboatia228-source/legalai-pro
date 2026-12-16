// Runs the fixed scenario set against a core and writes a canonical record of what it did.
// Same harness, two cores: capture with the current core, capture again with the new one,
// then compare with diff.mjs. Anything that differs is a decision, not a detail.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { canonical } from './canonical.mjs';
import { buildSeed, STEPS } from './scenarios.mjs';

const ROOT = process.cwd();
const PORT = Number(process.env.EQ_PORT || 3061);
const DIR = process.env.EQ_DIR || '/tmp/eq-core';
const OUT = process.argv[2] || path.join(ROOT, 'tools/equivalence/golden/current-core.json');
const BASE = `http://127.0.0.1:${PORT}`;
// الأجهزة لازم تبان مش loopback زي ما هي في الحقيقة؛ المكتب هو اللي loopback.
const LAN_IP = (() => {
  for (const list of Object.values(os.networkInterfaces())) for (const i of list || []) {
    if (i.family === 'IPv4' && !i.internal) return i.address;
  }
  return '';
})();
const BASE_FOR = (actor) => (actor === 'pc_local' || !LAN_IP ? BASE : `http://${LAN_IP}:${PORT}`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

fs.rmSync(DIR, { recursive: true, force: true });
fs.mkdirSync(DIR, { recursive: true });
const storeFile = path.join(DIR, '.office_sync_db.json');
fs.writeFileSync(storeFile, JSON.stringify(buildSeed(), null, 2));

const TOKENS = { pc_local: 'PCTOKEN', mob_1: 'MOB1TOKEN', mob_2: 'MOB2TOKEN' };
const headersFor = (actor) => ({ 'content-type': 'application/json', 'x-legalai-device-id': actor, authorization: `Bearer ${TOKENS[actor]}` });
const readStore = () => JSON.parse(fs.readFileSync(storeFile, 'utf8'));

let child = null;
let log = '';
child = spawn('npx', ['tsx', 'server.ts'], {
  cwd: ROOT, detached: true,
  env: { ...process.env, PORT: String(PORT), LEGALAI_DATA_DIR: DIR, LEGALAI_ACCESS_MODE: 'enforce', NODE_ENV: 'production' },
  stdio: ['ignore', 'pipe', 'pipe'],
});
child.stdout.on('data', (d) => (log += d));
child.stderr.on('data', (d) => (log += d));
const stop = () => { try { process.kill(-child.pid, 'SIGKILL'); } catch { try { child.kill('SIGKILL'); } catch {} } };

async function up() {
  for (let i = 0; i < 90; i++) {
    try { const r = await fetch(`${BASE}/api/health`); if (r.status === 200) return true; } catch {}
    await sleep(500);
  }
  return false;
}
async function call(actor, method, url, body) {
  const res = await fetch(BASE_FOR(actor) + url, { method, headers: headersFor(actor), body: body ? JSON.stringify(body) : undefined });
  let json = null;
  try { json = await res.json(); } catch {}
  return { status: res.status, body: json };
}
// What a phone holds is what it pulled, plus its own edits; the office holds the store.
function payloadFromPull(pull) {
  const pick = ['clients', 'cases', 'sessions', 'financeTransactions', 'notes', 'documents', 'executions', 'borrowings', 'archive', 'audio_notes', 'reviewCases', 'hearings'];
  const payload = {};
  for (const k of pick) payload[k] = Array.isArray(pull?.[k]) ? JSON.parse(JSON.stringify(pull[k])) : [];
  payload.deletedIds = pull?.deletedIds ? JSON.parse(JSON.stringify(pull.deletedIds)) : {};
  return payload;
}
function payloadFromStore() {
  const store = readStore();
  const payload = {};
  for (const k of ['clients', 'cases', 'sessions', 'financeTransactions', 'notes', 'documents', 'executions', 'borrowings', 'archive', 'audio_notes', 'reviewCases', 'hearings']) {
    payload[k] = Array.isArray(store[k]) ? JSON.parse(JSON.stringify(store[k])) : [];
  }
  payload.deletedIds = store.deletedIds ? JSON.parse(JSON.stringify(store.deletedIds)) : {};
  return payload;
}

const record = { core: process.env.EQ_LABEL || 'current', steps: [] };
try {
  if (!(await up())) throw new Error('core did not start: ' + log.slice(-400));
  const pulls = {};
  let previousPayload = null;
  for (const step of STEPS) {
    const entry = { step: step.name, responses: [] };
    if (step.kind === 'pull') {
      const r = await call(step.actor, 'GET', '/api/sync');
      pulls[step.actor] = r.body;
      entry.responses.push({ actor: step.actor, status: r.status, counts: {
        clients: (r.body?.clients || []).length, cases: (r.body?.cases || []).length,
        sessions: (r.body?.sessions || []).length, finance: (r.body?.financeTransactions || []).length,
      } });
    } else if (step.kind === 'push') {
      const base = step.fromStore ? payloadFromStore() : payloadFromPull(pulls[step.actor]);
      const payload = step.repeatPrevious ? previousPayload : step.mutate ? step.mutate(base) : base;
      previousPayload = payload;
      const r = await call(step.actor, 'POST', '/api/sync', { deviceId: step.actor, payload });
      entry.responses.push({ actor: step.actor, status: r.status, message: r.body?.message ?? null, applied: r.body?.applied ?? null });
    } else if (step.kind === 'pushBoth') {
      const one = step.mutate(payloadFromPull(pulls.mob_1));
      const two = step.mutateSecond(payloadFromPull(pulls.mob_2 || pulls.mob_1));
      const [r1, r2] = await Promise.all([
        call('mob_1', 'POST', '/api/sync', { deviceId: 'mob_1', payload: one }),
        call('mob_2', 'POST', '/api/sync', { deviceId: 'mob_2', payload: two }),
      ]);
      entry.responses.push({ actor: 'mob_1', status: r1.status, message: r1.body?.message ?? null });
      entry.responses.push({ actor: 'mob_2', status: r2.status, message: r2.body?.message ?? null });
    } else if (step.kind === 'reviews') {
      const r = await call(step.actor, 'GET', '/api/sync/reviews');
      entry.responses.push({ actor: step.actor, status: r.status, open: Array.isArray(r.body?.reviews) ? r.body.reviews.length : null,
        candidates: (r.body?.reviews || []).map((v) => ({ id: v.id, collection: v.collection, devices: (v.candidates || []).map((c) => c.deviceId) })) });
    } else if (step.kind === 'decide') {
      const body = step.rejectBoth ? { collection: step.collection, id: step.id, rejectBoth: true }
        : { collection: step.collection, id: step.id, approveDeviceId: step.approveDeviceId };
      const r = await call(step.actor, 'POST', '/api/sync/reviews/decide', body);
      entry.responses.push({ actor: step.actor, status: r.status, reviewStatus: r.body?.status ?? null, decided: r.body?.decidedDeviceId ?? null });
    } else if (step.kind === 'pushTwice') {
      const payload = payloadFromStore();
      const r1 = await call(step.actor, 'POST', '/api/sync', { deviceId: step.actor, payload });
      const r2 = await call(step.actor, 'POST', '/api/sync', { deviceId: step.actor, payload });
      entry.responses.push({ actor: step.actor, status: r1.status, message: r1.body?.message ?? null });
      entry.responses.push({ actor: step.actor, status: r2.status, message: r2.body?.message ?? null });
    }
    entry.store = canonical(readStore());
    // مراجعة مفتوحة على السجل ده؟ بنسجلها كدليل مش كملاحظة.
    entry.openReviews = (entry.store.reviews || []).filter((r) => r.status === 'open').map((r) => ({ collection: r.collection, id: r.id, devices: (r.candidates || []).map((c) => c.deviceId) }));
    record.steps.push(entry);
  }
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, JSON.stringify(record, null, 2));
  const last = record.steps[record.steps.length - 1].store;
  console.log(JSON.stringify({
    out: OUT,
    steps: record.steps.length,
    statuses: [...new Set(record.steps.flatMap((s) => s.responses.map((r) => r.status)))],
    final: {
      clients: (last.clients || []).length, cases: (last.cases || []).length, sessions: (last.sessions || []).length,
      finance: (last.financeTransactions || []).map((f) => ({ id: f.id, type: f.type, category: f.category, scope: f.scope || null })),
      deletedIds: last.deletedIds, conflicts: (last.pendingConflicts || []).length, approvals: (last.pendingApprovals || []).length,
      c5: (last.clients || []).find((c) => c.id === 'c5')?.name ?? null,
    },
  }, null, 2));
} catch (e) {
  console.log('ERROR', String(e));
  console.log(log.slice(-800));
  process.exitCode = 1;
} finally {
  stop();
}
