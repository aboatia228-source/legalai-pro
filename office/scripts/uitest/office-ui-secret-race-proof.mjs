// إثبات سبب الشاشات الفاضية: نافذة المكتب من غير سر = كل قراءة 401 = مكتب فاضي
// وبياناته على القرص. والسر بيظهر بعد أقل من ثانية من قيام الهب.
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { officeRoot } from '/downloads/legalai-local-reminders/office/scripts/uitest/harness.mjs';

const dataDir = `/tmp/officeSecretRace-${Date.now()}`;
fs.mkdirSync(dataDir, { recursive: true });
const seed = {
  users: [{ uid: 'u_gm', email: 'gm@office.example', displayName: 'المدير العام', role: 'general_manager', branchId: 'main', disabled: false, deviceIds: ['pc_local'] }],
  lawyerDevices: [{ deviceId: 'pc_local', uid: 'u_gm', role: 'general_manager', branchId: 'main', lawyerName: 'المدير العام', deviceName: 'كمبيوتر المكتب', authToken: 'PCTOKEN', isActive: true, status: 'active', pairedAt: new Date().toISOString() }],
  clients: Array.from({ length: 40 }, (_, i) => ({ id: `c${i}`, clientId: `c${i}`, fullName: `موكل ${i}`, name: `موكل ${i}`, branchId: 'main', createdAt: new Date().toISOString() })),
  cases: Array.from({ length: 25 }, (_, i) => ({ id: `k${i}`, caseId: `k${i}`, caseNumber: String(100 + i), title: `قضية ${i}`, clientId: `c${i % 40}`, branchId: 'main', status: 'active', createdAt: new Date().toISOString() })),
  sessions: [], documents: [], notes: [], hearings: [], executions: [], archive: [], borrowings: [], audio_notes: [], reviewCases: [], financeTransactions: [],
  pendingApprovals: [], pendingConflicts: [], auditLog: [], meshConfig: { officeId: 'legalai_master_office', officeName: 'المكتب' }, officeId: 'legalai_master_office', tombstones: {}, deletedIds: {}, updated_at: new Date().toISOString(),
};
fs.writeFileSync(path.join(dataDir, '.office_sync_db.json'), JSON.stringify(seed, null, 2));
const size = fs.statSync(path.join(dataDir, '.office_sync_db.json')).size;
console.log(`المخزن على القرص: ${size} بايت — ${seed.clients.length} موكل، ${seed.cases.length} قضية`);
console.log(`السر موجود قبل القيام؟ ${fs.existsSync(path.join(dataDir, '.office_ui_secret'))}`);

const port = 4631;
const child = spawn('node', ['dist/server.cjs'], { cwd: officeRoot, env: { ...process.env, PORT: String(port), LEGALAI_DATA_DIR: dataDir, LEGALAI_ACCESS_MODE: 'enforce', NODE_ENV: 'production' }, stdio: ['ignore', 'pipe', 'pipe'] });
let log = '';
child.stdout.on('data', (d) => (log += d));
child.stderr.on('data', (d) => (log += d));

const base = `http://127.0.0.1:${port}`;
const t0 = Date.now();
for (let i = 0; i < 200; i++) { try { const r = await fetch(base + '/api/health'); if (r.ok) break; } catch {} await new Promise((r) => setTimeout(r, 100)); }
const upAt = Date.now() - t0;

// 1) الواجهة من غير سر: نفس اللي بيحصل لو النافذة سألت قبل ما الملف يتكتب
const anon = await fetch(base + '/api/sync');
const anonBody = await anon.json().catch(() => ({}));
console.log(`1) قراءة من غير سر بعد ${upAt}ms: HTTP ${anon.status} ${anonBody.error || ''}`);

// 2) السر بيظهر إمتى؟
let secretAt = -1;
for (let i = 0; i < 100; i++) {
  try {
    const v = fs.readFileSync(path.join(dataDir, '.office_ui_secret'), 'utf8').trim();
    if (/^[a-f0-9]{48}$/.test(v)) { secretAt = Date.now() - t0; break; }
  } catch {}
  await new Promise((r) => setTimeout(r, 50));
}
console.log(`2) السر اتكتب بعد ${secretAt}ms من قيام الهب`);

// 3) بالسر: نفس المخزن بيظهر كامل
const secret = secretAt >= 0 ? fs.readFileSync(path.join(dataDir, '.office_ui_secret'), 'utf8').trim() : '';
const withSecret = await fetch(base + '/api/sync', { headers: { 'x-legalai-office-ui': secret } });
const body = await withSecret.json().catch(() => ({}));
const clients = body?.data?.clients || body?.clients || [];
const cases = body?.data?.cases || body?.cases || [];
console.log(`3) قراءة بالسر: HTTP ${withSecret.status} — ${clients.length} موكل، ${cases.length} قضية`);

// 4) الملف على القرص ما اتغيّرش بالقراءة
const after = fs.statSync(path.join(dataDir, '.office_sync_db.json')).size;
console.log(`4) حجم المخزن بعد القراءات: ${after} بايت (قبل ${size})`);

child.kill('SIGKILL');
// الهب بيعيد كتابة المخزن بصيغة موحّدة عند القيام، فالحجم بيكبر شوية — المهم إنه ما قلّش ولا فضى.
const ok = anon.status === 401 && secretAt >= 0 && withSecret.status === 200 && clients.length === 40 && cases.length === 25 && after >= size;
console.log(`\n${ok ? 'SECRET_RACE_PROVEN' : 'SECRET_RACE_FAILED'} — الفشل ده هو اللي بيعمل «مكتب فاضي»: المخزن كامل والقراءة من غير سر مرفوضة`);
process.exit(ok ? 0 : 1);
