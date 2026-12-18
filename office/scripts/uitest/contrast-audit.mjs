/**
 * قياس التباين بالحساب مش بالعين: بيفتح كل شاشة في كل بالِت (فاتح وغامق)،
 * بيقرأ لون النص الفعلي ولون الخلفية اللي وراه من المتصفح، بيحسب نسبة
 * التباين (WCAG)، وبيطلع أسوأ الأزواج مع النسبة ونص العنصر.
 * الاستخدام: node scripts/uitest/contrast-audit.mjs [--palette rgold] [--mode dark]
 * أي زوج تحت 4.5:1 لنص عادي (أو 3:1 لنص كبير) بيتطبع كـ CONTRAST_LOW.
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { officeRoot, makeSeed, sleep } from './harness.mjs';
import { chromium } from 'playwright';

const arg = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
};
const PALETTES = arg('palette', 'all') === 'all' ? ['rgold', 'elight', 'lgreen', 'cblue', 'rburgundy'] : [arg('palette')];
const MODES = arg('mode', 'all') === 'all' ? ['light', 'dark'] : [arg('mode')];
const SCREENS = ['الرئيسية وبطاقة المحامي', 'الموكلون والملفات الشاملة', 'ملفات القضايا والدعاوى', 'المالية وحسابات الموكلين', 'المفكرة وملاحظات القضايا'];

const seed = makeSeed({ role: 'general_manager', clients: [], cases: [], sessions: [] });
const dir = `/tmp/contrast-${Date.now()}`; fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(path.join(dir, '.office_sync_db.json'), JSON.stringify(seed, null, 2));
const PORT = 4551;
const child = spawn('node', ['dist/server.cjs'], { cwd: officeRoot, env: { ...process.env, PORT: String(PORT), LEGALAI_DATA_DIR: dir, LEGALAI_ACCESS_MODE: 'enforce', NODE_ENV: 'production' }, stdio: 'ignore' });
const base = `http://127.0.0.1:${PORT}`;
for (let i = 0; i < 120; i++) { try { const r = await fetch(base + '/api/health'); if (r.ok) break; } catch {} await sleep(250); }
let secret = ''; for (let i = 0; i < 40; i++) { const f = path.join(dir, '.office_ui_secret'); if (fs.existsSync(f)) { secret = fs.readFileSync(f, 'utf8').trim(); break; } await sleep(250); }

const MEASURE = () => {
  const parse = (value) => {
    const m = String(value || '').match(/rgba?\(([^)]+)\)/);
    if (!m) return null;
    const parts = m[1].split(',').map((x) => parseFloat(x.trim()));
    return { r: parts[0], g: parts[1], b: parts[2], a: parts.length > 3 ? parts[3] : 1 };
  };
  const lum = (c) => {
    const f = (v) => { const s = v / 255; return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4); };
    return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b);
  };
  const ratio = (a, b) => { const l1 = lum(a), l2 = lum(b); const hi = Math.max(l1, l2), lo = Math.min(l1, l2); return (hi + 0.05) / (lo + 0.05); };
  // الخلفية مش دايماً background-color: أزرار كتير خلفيتها gradient في
  // background-image، والقراءة العمياء كانت بتعدّها أبيض وتطلع إنذار كاذب.
  // بنقرأ أول لون في الـgradient ونستخدمه.
  const bgOf = (el) => {
    let node = el;
    while (node && node !== document.documentElement) {
      const style = getComputedStyle(node);
      const image = String(style.backgroundImage || '');
      if (image && image !== 'none') {
        const m = image.match(/rgba?\([^)]+\)/);
        const g = m ? parse(m[0]) : null;
        if (g && g.a > 0.5) return g;
      }
      const c = parse(style.backgroundColor);
      if (c && c.a > 0.5) return c;
      node = node.parentElement;
    }
    return parse(getComputedStyle(document.body).backgroundColor) || { r: 255, g: 255, b: 255, a: 1 };
  };
  const out = [];
  const nodes = Array.from(document.querySelectorAll('body *')).filter((el) => {
    if (!el.offsetParent && getComputedStyle(el).position !== 'fixed') return false;
    const own = Array.from(el.childNodes).some((n) => n.nodeType === 3 && n.textContent.trim().length > 1);
    if (!own) return false;
    const r = el.getBoundingClientRect();
    return r.width > 4 && r.height > 4 && r.top < window.innerHeight && r.bottom > 0;
  });
  for (const el of nodes.slice(0, 900)) {
    const style = getComputedStyle(el);
    const fg = parse(style.color);
    if (!fg) continue;
    const size = parseFloat(style.fontSize || '14');
    const weight = parseInt(style.fontWeight || '400', 10);
    const large = size >= 24 || (size >= 18.66 && weight >= 700);
    const bg = bgOf(el);
    const r = ratio(fg, bg);
    const kind = el.closest('button,[role=button]') ? 'button'
      : el.closest('th') ? 'table-header'
      : /badge|chip|rounded-full/.test(String(el.className || '') + String(el.parentElement?.className || '')) ? 'badge'
      : el.matches('input,textarea,select') || el.closest('label') ? 'field'
      : 'text';
    out.push({
      kind,
      disabled: Boolean(el.closest('[disabled],[aria-disabled=true]')),
      text: (el.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 48),
      fg: style.color, bg: `rgb(${bg.r}, ${bg.g}, ${bg.b})`,
      size: Math.round(size), large, ratio: Math.round(r * 100) / 100,
      ok: large ? r >= 3 : r >= 4.5,
    });
  }
  return out;
};

const browser = await chromium.launch();
const summary = [];
for (const palette of PALETTES) {
  for (const mode of MODES) {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 950 }, extraHTTPHeaders: secret ? { 'x-legalai-office-ui': secret } : {} });
    const page = await ctx.newPage();
    await page.addInitScript(({ palette, mode }) => {
      window.electronAPI = { isElectron: true, platform: 'win32' };
      localStorage.setItem('app_system_palette', palette);
      localStorage.setItem('app_active_theme', mode);
    }, { palette, mode });
    await page.goto(base + '/', { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(5000);
    for (const screen of SCREENS) {
      const nav = page.getByRole('button', { name: screen, exact: false }).first();
      if (await nav.count().catch(() => 0)) { await nav.click({ timeout: 3000 }).catch(() => {}); await page.waitForTimeout(1200); }
      const pairs = await page.evaluate(MEASURE);
      const bad = pairs.filter((p) => !p.ok).sort((a, b) => a.ratio - b.ratio);
      const worst = bad[0];
      summary.push({ palette, mode, screen, checked: pairs.length, failing: bad.length, worst });
      const kinds = bad.reduce((acc, b) => { acc[b.kind] = (acc[b.kind] || 0) + 1; return acc; }, {});
      console.log(`PAIR ${palette}/${mode} | ${screen} | checked=${pairs.length} failing=${bad.length} kinds=${JSON.stringify(kinds)}` + (worst ? ` | WORST ${worst.ratio}:1 [${worst.kind}] "${worst.text}" fg=${worst.fg} bg=${worst.bg} size=${worst.size}` : ''));
    }
    await page.screenshot({ path: `/downloads/contrast-${palette}-${mode}.png` });
    await ctx.close();
  }
}
const totalFailing = summary.reduce((sum, s) => sum + s.failing, 0);
console.log(`CONTRAST_TOTAL checked=${summary.reduce((sum, s) => sum + s.checked, 0)} failing=${totalFailing} combinations=${summary.length}`);
await browser.close();
child.kill('SIGKILL');
process.exit(0);
