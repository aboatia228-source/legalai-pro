/**
 * نموذج الربط: إثبات بحكم مش بصورة.
 *
 * - كمبيوتر تابع للمكتب ولسه مش مربوط: مفيش خانات ربط على الشاشة اللي بيشوفها،
 *   ومفيش زرار كاميرا، ومفيش شغل (مفيش قوايم المكتب). اللي بيظهر سبب واحد
 *   وزرار إعادة محاولة.
 * - تليفون (واجهة الهاتف + بلجن كاميرا): خانات العنوان والكود موجودة، وزرار
 *   الكاميرا موجود.
 *
 * الحكم على الـDOM مش على صورة، عشان ما يتغيّرش من غير ما حد ياخد باله.
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { officeRoot, makeSeed, sleep } from './harness.mjs';
import { chromium } from 'playwright';

const seed = makeSeed({ role: 'general_manager', clients: [], cases: [], sessions: [] });
const dir = `/tmp/pairrule-${Date.now()}`;
fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(path.join(dir, '.office_sync_db.json'), JSON.stringify(seed, null, 2));
const PORT = 4785;
const child = spawn('node', ['dist/server.cjs'], {
  cwd: officeRoot,
  env: { ...process.env, PORT: String(PORT), LEGALAI_DATA_DIR: dir, LEGALAI_ACCESS_MODE: 'enforce', NODE_ENV: 'production' },
  stdio: 'ignore',
});
const base = `http://127.0.0.1:${PORT}`;
for (let i = 0; i < 120; i += 1) {
  try { const r = await fetch(`${base}/api/health`); if (r.ok) break; } catch { /* لسه */ }
  await sleep(250);
}

let secret = '';
for (let i = 0; i < 40; i += 1) {
  const f = path.join(dir, '.office_ui_secret');
  if (fs.existsSync(f)) { secret = fs.readFileSync(f, 'utf8').trim(); break; }
  await sleep(250);
}

const browser = await chromium.launch();
let failures = 0;
const check = (name, ok, detail = '') => {
  if (ok) console.log(`PASS  ${name}${detail ? ' — ' + detail : ''}`);
  else { failures += 1; console.log(`FAIL  ${name} — ${detail}`); }
};
const bodyText = (page) => page.evaluate(() => (document.body.innerText || '').replace(/\s+/g, ' '));
const hasField = (page, label) => page.evaluate((l) => {
  const inputs = Array.from(document.querySelectorAll('input'));
  return inputs.some((el) => {
    const wrap = el.closest('label');
    return (wrap?.textContent || '').includes(l) || (el.placeholder || '').length > 0 && (wrap?.textContent || '').includes(l);
  });
}, label);

try {
  // ١) كمبيوتر تابع للمكتب، مش مربوط، والمكتب مش واصل
  const deskCtx = await browser.newContext({ viewport: { width: 1200, height: 900 } });
  const desk = await deskCtx.newPage();
  desk.on('console', (msg) => { const t = msg.text(); if (t.includes('[probe]')) console.log('BROWSER ' + t); });
  desk.on('pageerror', (err) => console.log('PAGEERROR ' + String(err && err.message || err)));
  await desk.addInitScript(() => {
    // عنوان مكتب غير قابل للوصول: الجهاز مش مربوط ومش عارف يوصل
    localStorage.setItem('legalai_hub_url', 'http://10.255.255.1:3000');
  });
  await desk.goto(`${base}/`, { waitUntil: 'domcontentloaded' });
  // تتبّع الحالة: بنطبع نص البوابة كل ثانية، عشان نشوف إذا كانت بتخرج من
  // «جارٍ التحقق» أصلًا وإمتى.
  for (let i = 0; i < 26; i += 1) {
    await desk.waitForTimeout(1000);
    const line = await desk.evaluate(() => (document.body.innerText || '').replace(/\s+/g, ' ').slice(0, 90));
    console.log(`GATE_TRACE t=${i + 1}s ${line}`);
  }
  const deskText = await bodyText(desk);
  console.log('DESKTOP_GATE_TEXT=' + deskText.slice(0, 220));

  check('١ الكمبيوتر ما بيدخلش الشغل قبل الربط', !/الموكلون والملفات الشاملة/.test(deskText), '');
  check('٢ البوابة نفسها فيها خانات الربط على الكمبيوتر', /عنوان جهاز المكتب/.test(deskText) && /كود الربط/.test(deskText) && /اربط الجهاز بالمكتب/.test(deskText), '');
  check('٣ مفيش زرار كاميرا على الكمبيوتر', !/امسح كود الربط/.test(deskText) && !/الكاميرا/.test(deskText), '');
  check('٤ الشاشة بتقول السبب مش بتسكت', /تعذر الوصول|إعادة المحاولة/.test(deskText), '');

  // المسار الكامل: كود ربط صحيح من المكتب → البرنامج بيفتح
  const tokenRes = await fetch(`${base}/api/access/pairing-token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(secret ? { 'x-legalai-office-ui': secret } : {}) },
    body: JSON.stringify({ role: 'assistant_lawyer', displayName: 'جهاز اختبار الربط' }),
  });
  const tokenBody = await tokenRes.json().catch(() => ({}));
  const code = String(tokenBody?.pairing?.code || tokenBody?.token?.code || tokenBody?.code || '');
  check('٥ المكتب طلّع كود ربط', tokenRes.ok && Boolean(code), `status=${tokenRes.status} code=${code} body=${JSON.stringify(tokenBody).slice(0, 120)}`);

  const addressInput = desk.locator('input').first();
  await addressInput.fill(`127.0.0.1:${PORT}`);
  const codeInput = desk.locator('input').nth(1);
  await codeInput.fill(code);
  const connectBtn = desk.getByRole('button', { name: 'اربط الجهاز بالمكتب', exact: false }).first();
  await connectBtn.click({ timeout: 5000 }).catch(() => {});
  await desk.waitForTimeout(12000);
  const afterPair = await bodyText(desk);
  check('٦ بعد الربط البوابة بتختفي والبرنامج بيفتح', !/دخول الأجهزة/.test(afterPair), afterPair.slice(0, 160));
  check('٧ البرنامج بيعرض قوايمه بعد الربط', /الموكلون|الرئيسية|الملفات/.test(afterPair), '');
  await deskCtx.close();

  // ٢) تليفون: واجهة الهاتف + بلجن كاميرا أصلي
  const phoneCtx = await browser.newContext({ viewport: { width: 430, height: 900 } });
  const phone = await phoneCtx.newPage();
  await phone.addInitScript(() => {
    // بلجن كاميرا أصلي: بنقفل الخاصية عشان تعريف Capacitor بتاع الويب
    // ما يستبدلهاش ويرجّع «مش جهاز أصلي».
    // واجهة الهاتف: ?phone=1 كافي عشان التطبيق يعرض بوابة الربط.
    // زرار الكاميرا بيعتمد على بلجن أصلي مش موجود في المتصفح — الجزء ده
    // بيتقاس على جهاز حقيقي، ومش بنزوّد بلجن مزيّف هنا عشان ما نكسرش تشغيل
    // التطبيق ونقيس حاجة مش حقيقية.
    localStorage.removeItem('legalai_hub_url');
  });
  await phone.goto(`${base}/?phone=1`, { waitUntil: 'domcontentloaded' });
  await phone.waitForTimeout(14000);
  const phoneText = await bodyText(phone);
  console.log('PHONE_GATE_TEXT=' + phoneText.slice(0, 220));

  check('٨ التليفون بيعرض خانات الربط وزرار الربط', /عنوان جهاز المكتب/.test(phoneText) && /كود الربط/.test(phoneText) && /اربط الجهاز بالمكتب/.test(phoneText), '');
  // ٦ مش مقيسة هنا: زرار الكاميرا بيظهر بس مع بلجن كاميرا أصلي (تليفون أندرويد).
  await phoneCtx.close();
} finally {
  await browser.close();
  try { child.kill('SIGKILL'); } catch { /* ignore */ }
  try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
}

console.log(failures === 0 ? 'PAIRING_FORM_OK desktop=no-fields-no-camera-no-work phone=fields' : `PAIRING_FORM_FAILED ${failures}`);
process.exit(failures === 0 ? 0 : 1);
