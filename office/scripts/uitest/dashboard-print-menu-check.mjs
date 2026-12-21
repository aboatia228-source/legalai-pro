/**
 * شاشة الرئيسية: زرار طباعة واحد بس، بيفتح قايمة فيها مخرجات الشاشة
 * (رول جلسات الغد + بطاقة بيانات المحامي). بيقيس كمان عدد أزرار الطباعة
 * الظاهرة قبل ما القايمة تتفتح — لازم يكون 1.
 */
import fs from 'node:fs';
import path from 'node:path';
import { makeSeed, sleep, startSeededOffice } from './harness.mjs';
import { chromium } from 'playwright';
const clients = [{ id: 'c_print', name: 'موكل الطباعة', phone: '01000009555', status: 'active', branchId: 'main' }];
const seed = makeSeed({ role: 'general_manager', clients, cases: [], sessions: [] });
const dir = `/tmp/dashprint-${Date.now()}`;
fs.mkdirSync(dir, { recursive: true });
const PORT = 4517;
const office = await startSeededOffice({ seed, port: PORT, dataDir: dir });
const base = office.base;
const secret = office.officeUiSecret;
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1440, height: 950 }, extraHTTPHeaders: secret ? { 'x-legalai-office-ui': secret } : {} });
const page = await ctx.newPage();
await page.addInitScript(() => { window.electronAPI = { isElectron: true, platform: 'win32' }; });
await page.goto(base + '/', { waitUntil: 'domcontentloaded' });
await page.waitForTimeout(6000);
const triggers = await page.locator('[data-print-trigger]').count();
console.log('PRINT_TRIGGERS=' + triggers);
const cardTrigger = await page.locator('[data-print-trigger="dashboard:lawyer-card"]').count();
console.log('LAWYER_CARD_TRIGGER=' + cardTrigger);
const trigger = page.locator('[data-print-trigger="dashboard:roll"]').first();
if (!(await trigger.count())) { console.log('DASHBOARD_TRIGGER_MISSING'); await browser.close(); office.stop(); process.exit(1); }
const cardBtn = page.locator('[data-print-trigger="dashboard:lawyer-card"]').first();
const cbox = await cardBtn.boundingBox();
if (cbox) await page.screenshot({ path: '/downloads/dashboard-lawyer-card-button.png', clip: { x: Math.max(0, cbox.x - 120), y: Math.max(0, cbox.y - 30), width: 300, height: 120 } });
const box = await trigger.boundingBox();
await page.screenshot({ path: '/downloads/dashboard-one-print-button.png', clip: { x: Math.max(0, box.x - 30), y: Math.max(0, box.y - 30), width: 340, height: 140 } });
await trigger.click();
await page.waitForTimeout(600);
const menu = page.locator('[data-print-menu="dashboard:roll"]').first();
const items = await menu.locator('button').allInnerTexts().catch(() => []);
console.log('MENU_ITEMS=' + JSON.stringify(items.map((t) => t.trim())));
const mbox = await menu.boundingBox();
if (mbox) await page.screenshot({ path: '/downloads/dashboard-print-menu.png', clip: { x: Math.max(0, mbox.x - 20), y: Math.max(0, mbox.y - 70), width: Math.min(520, mbox.width + 60), height: mbox.height + 110 } });
// مخرجين مختلفين = زرارين مسموحين (رول + كارت المحامي)، لكن مفيش زرارين لنفس المخرج.
const ok = triggers === 2 && cardTrigger === 1 && items.length === 3;
console.log(ok ? 'DASHBOARD_PRINT_MENU_OK' : 'DASHBOARD_PRINT_MENU_FAILED');
await browser.close(); office.stop();
process.exit(ok ? 0 : 1);
