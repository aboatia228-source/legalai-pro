/**
 * اختيار اللوحة لازم ينزل فعلًا: بنطلب كل لوحة من التخزين، وبنقرأ من المتصفح
 * اسم الكلاس على html ولون --accent-primary المحسوب، وبنقارنهم بقيم
 * PALETTE_CONFIGS نفسها. لو اللوحة المطلوبة ما اتنزلتش، الاختبار بيفشل ويقول
 * أي لوحة بالظبط وأي لون طلع بدالها.
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { chromium } from 'playwright';
import { PALETTE_CONFIGS } from '../../src/config/themePalettes';
import { officeRoot, makeSeed, sleep } from '../uitest/harness.mjs';

const hexOf = (value: string) => String(value || '').trim().toLowerCase();

const run = async () => {
  const seed = makeSeed({ role: 'general_manager', clients: [], cases: [], sessions: [] });
  const dir = `/tmp/palette-${Date.now()}`;
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, '.office_sync_db.json'), JSON.stringify(seed, null, 2));
  const PORT = 4611;
  const child = spawn('node', ['dist/server.cjs'], {
    cwd: officeRoot,
    env: { ...process.env, PORT: String(PORT), LEGALAI_DATA_DIR: dir, LEGALAI_ACCESS_MODE: 'enforce', NODE_ENV: 'production' },
    stdio: 'ignore',
  });
  const base = `http://127.0.0.1:${PORT}`;
  for (let i = 0; i < 120; i += 1) {
    try { const r = await fetch(`${base}/api/health`); if (r.ok) break; } catch { /* لسه بيقوم */ }
    await sleep(250);
  }
  let secret = '';
  for (let i = 0; i < 40; i += 1) {
    const f = path.join(dir, '.office_ui_secret');
    if (fs.existsSync(f)) { secret = fs.readFileSync(f, 'utf8').trim(); break; }
    await sleep(250);
  }

  const browser = await chromium.launch();
  const results: Array<{ palette: string; expected: string; classOk: boolean; hex: string; accentOk: boolean; htmlClass: string }> = [];
  for (const palette of Object.keys(PALETTE_CONFIGS) as Array<keyof typeof PALETTE_CONFIGS>) {
    const expected = hexOf((PALETTE_CONFIGS[palette] as any).primary);
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, serviceWorkers: 'block', extraHTTPHeaders: secret ? { 'x-legalai-office-ui': secret } : {} });
    const page = await ctx.newPage();
    // المفاتيح في البرنامج معزولة ببادئة النسخة (legalai-main::)، والكتابة
    // على المفتاح المجرّد مش بتوصل للتطبيق أصلاً — ده اللي كان بيخلي اللوحة
    // ترجع للافتراضي في الاختبار.
    await page.addInitScript((p: string) => {
      localStorage.setItem('legalai-main::app_system_palette', p);
      localStorage.setItem('legalai-main::app_active_theme', 'light');
      (window as any).__initPalette = p;
      (window as any).__initRead = localStorage.getItem('legalai-main::app_system_palette');
    }, String(palette));
    await page.goto(`${base}/`, { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(3500);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(3500);
    const seen = await page.evaluate(() => ({
      htmlClass: document.documentElement.className,
      accent: getComputedStyle(document.documentElement).getPropertyValue('--accent-primary').trim(),
      stored: localStorage.getItem('legalai-main::app_system_palette'),
      frames: Array.from(document.querySelectorAll('iframe')).length,
      initPalette: (window as any).__initPalette || null,
      initRead: (window as any).__initRead || null,
      url: location.href,
    }));
    const classOk = seen.htmlClass.includes(`palette-${String(palette)}`);
    const accentOk = hexOf(seen.accent) === expected;
    results.push({ palette: String(palette), expected, classOk, hex: seen.accent, accentOk, htmlClass: seen.htmlClass });
    console.log(`${classOk && accentOk ? 'PASS' : 'FAIL'}  ${palette}  class=${seen.htmlClass}  accent=${seen.accent} (متوقع ${expected})  مخزّن=${(seen as any).stored} iframes=${(seen as any).frames} init=${(seen as any).initPalette}/${(seen as any).initRead} url=${(seen as any).url}`);
    await ctx.close();
  }
  await browser.close();
  child.kill('SIGKILL');
  const failed = results.filter((r) => !r.classOk || !r.accentOk);
  console.log(failed.length === 0
    ? `PALETTE_SELECTION_OK ${results.length}/${results.length}`
    : `PALETTE_SELECTION_FAILED ${failed.length}/${results.length} → ${failed.map((f) => `${f.palette}: class ${f.classOk ? 'ok' : 'wrong'} accent ${f.hex}≠${f.expected}`).join(' | ')}`);
  process.exit(failed.length === 0 ? 0 : 1);
};

run().catch((err) => { console.log('PALETTE_SELECTION_ERROR ' + String(err)); process.exit(1); });
