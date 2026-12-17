/**
 * هارنس واجهة: بيفتح البرنامج المبني في متصفح حقيقي وبيتعامل معاه زي المستخدم.
 * كل تأكيد على اللي الشاشة بتقوله، مش على رد الـAPI.
 */
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
export const officeRoot = path.resolve(here, '../..');
const lanIp = Object.values(os.networkInterfaces()).flat().find((i) => i && i.family === 'IPv4' && !i.internal)?.address || '127.0.0.1';

export function makeSeed({ role = 'general_manager', branchId = 'main' } = {}) {
  const now = Date.now();
  return {
    users: [{ uid: 'u_ui', email: 'ui@office.example', displayName: 'مستخدم الاختبار', role, branchId, disabled: false, deviceIds: ['pc_local'] }],
    lawyerDevices: [{ deviceId: 'pc_local', uid: 'u_ui', role, branchId, lawyerId: 'u_ui', lawyerName: 'مستخدم الاختبار', deviceName: 'كمبيوتر المكتب', authToken: 'PCTOKEN', isActive: true, status: 'active', pairedAt: new Date(now - 86400000).toISOString() }],
    clients: [], cases: [], sessions: [], documents: [], notes: [], hearings: [], executions: [], archive: [], borrowings: [], audio_notes: [], reviewCases: [], financeTransactions: [],
    pendingApprovals: [], pendingConflicts: [], auditLog: [], meshConfig: {}, tombstones: {}, deletedIds: {}, updated_at: new Date(now).toISOString(),
  };
}

export async function startOffice({ role = 'general_manager', branchId = 'main', port }) {
  const dataDir = `/tmp/uiOffice-${role}-${Date.now()}`;
  fs.rmSync(dataDir, { recursive: true, force: true });
  fs.mkdirSync(dataDir, { recursive: true });
  fs.writeFileSync(path.join(dataDir, '.office_sync_db.json'), JSON.stringify(makeSeed({ role, branchId }), null, 2));
  const child = spawn('node', ['dist/server.cjs'], {
    cwd: officeRoot,
    env: { ...process.env, PORT: String(port), LEGALAI_DATA_DIR: dataDir, LEGALAI_ACCESS_MODE: 'enforce', NODE_ENV: 'production' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let log = '';
  child.stdout.on('data', (d) => (log += d));
  child.stderr.on('data', (d) => (log += d));
  for (let i = 0; i < 120; i++) {
    try { const r = await fetch(`http://127.0.0.1:${port}/api/health`); if (r.ok) break; } catch {}
    await new Promise((r) => setTimeout(r, 250));
  }
  return { child, dataDir, log: () => log, base: `http://127.0.0.1:${port}`, lanBase: `http://${lanIp}:${port}` };
}

export async function openApp(base, { viewport = { width: 1440, height: 900 } } = {}) {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport });
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e.message || e)));
  page.on('requestfailed', (req) => errors.push(`REQFAIL ${req.url().slice(0, 120)} — ${req.failure()?.errorText || ''}`));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text().slice(0, 300)); });
  await page.goto(base + '/', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(3500);
  return { browser, page, errors };
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** فتح شاشة من القائمة الجانبية بالنص. */
export async function openScreen(page, label) {
  const target = page.getByText(label, { exact: false }).first();
  await target.click({ timeout: 15000 });
  await page.waitForTimeout(1200);
}

export async function screenText(page) {
  return (await page.evaluate(() => document.body.innerText)).replace(/\s+/g, ' ');
}
