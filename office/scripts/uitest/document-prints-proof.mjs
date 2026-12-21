/**
 * مستندات الطباعة: بنبني نفس الـHTML اللي زرار الطباعة بيبعته (نفس دوال
 * printPdfUtils)، بنحوّله PDF A4، وبنفتح الصفحات ونشوفها.
 * الترتيب هو اللي بيتحكم فيه: أقرب جلسة قادمة الأول، واللي عدّت في قسم تحت.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright';

// مجلد مؤقت من النظام: على ويندوز مفيش /tmp، والمسار الثابت كان بيوقّع البناء.
const bundle = path.join(os.tmpdir(), 'printpdf.mjs');
// البناء بـesbuild من الـAPI مباشرة — مش عن طريق npx (اللي بيبقى .cmd على ويندوز
// والنداء المباشر عليه بيرجع فوراً من غير ما يبني).
const esbuild = (await import('esbuild')).default ?? (await import('esbuild'));
esbuild.buildSync({
  entryPoints: ['src/lib/printPdfUtils.ts'],
  bundle: true,
  format: 'esm',
  platform: 'neutral',
  outfile: bundle,
  logLevel: 'error',
});

const captured = {};
globalThis.window = {
  // الغلاف بيعرّف الجسر بالاسمين (hostApi وelectronAPI) — الاختبار لازم يعمل زيه.
  hostApi: {
    openPdf: async ({ html, fileName }) => { captured[fileName || 'doc'] = html; return { success: true }; },
  },
};
const mod = await import(bundle + '?v=' + Date.now());

const profile = { name: 'مكتب المحامي محمد عطية', title: 'محامٍ بالنقض', phone: '01000000000', address: 'أسيوط', union: '12345' };
const client = { id: 'c_doc', name: 'موكل المستندات', phone: '01000009111', nationalId: '29001010101234', address: 'شارع الجمهورية، أسيوط', status: 'active', branchId: 'main', notes: 'موكل قديم' };
const caseItem = { id: 'k_doc', no: 'قضية مستندات 91002', client: 'موكل المستندات', court: 'محكمة أسيوط الابتدائية', sub: 'تعويض', status: 'متداولة', branchId: 'main', year: '2026', opp: 'شركة النقل' };
// جلسات متسجلة بترتيب مبعزق عن قصد: ماضٍ وقادم مختلطين.
const today = new Date();
const iso = (days) => { const d = new Date(today.getTime() + days * 86400000); return d.toISOString().slice(0, 10); };
const sessions = [
  { id: 's3', caseId: 'k_doc', no: 'قضية مستندات 91002', client: 'موكل المستندات', court: 'محكمة أسيوط الابتدائية', date: iso(30), action: 'مرافعة', decision: 'حجز للحكم', status: 'متداولة', branchId: 'main' },
  { id: 's1', caseId: 'k_doc', no: 'قضية مستندات 91002', client: 'موكل المستندات', court: 'محكمة أسيوط الابتدائية', date: iso(-40), action: 'إعلان', decision: 'تأجيل للإعلان', status: 'منتهية', branchId: 'main' },
  { id: 's4', caseId: 'k_doc', no: 'قضية مستندات 91002', client: 'موكل المستندات', court: 'محكمة أسيوط الابتدائية', date: iso(75), action: 'نطق بالحكم', decision: '', status: 'متداولة', branchId: 'main' },
  { id: 's2', caseId: 'k_doc', no: 'قضية مستندات 91002', client: 'موكل المستندات', court: 'محكمة أسيوط الابتدائية', date: iso(-5), action: 'مرافعة', decision: 'تأجيل للمرافعة', status: 'منتهية', branchId: 'main' },
];

await mod.printCaseSummaryPdf({ caseItem, sessions, notes: [], documents: [], profile, onNotify: (m) => console.log('notify:', m) });
const friday = (() => { const d = new Date(today); const delta = (5 - d.getDay() + 7) % 7; d.setDate(d.getDate() + delta); return d.toISOString().slice(0, 10); })();
sessions.push({ id: 's_fri', caseId: 'k_doc', no: 'قضية مستندات 91002', client: 'موكل المستندات', court: 'محكمة أسيوط الابتدائية', date: friday, action: 'مرافعة (جمعة)', decision: '', status: 'متداولة', branchId: 'main' });
await mod.printSessionsRollPdf({ title: 'رول الجلسات', targetDateLabel: 'الشهر', sessions, cases: [caseItem], profile, fileName: 'رول', onNotify: (m) => console.log('notify:', m) });
// كشف الموكل بمصروفات وإيرادات حقيقية: الجدول لازم يطلع بالصفوف مش فاضي.
const financeTransactions = [
  { id: 'f1', clientId: client.id, clientName: client.name, type: 'income', category: 'أتعاب', caseNo: caseItem.no, description: 'دفعة أولى', amount: 8000, date: '2026-11-01' },
  { id: 'f2', clientId: client.id, clientName: client.name, type: 'expense', category: 'رسوم', caseNo: caseItem.no, description: 'رسوم محكمة', amount: 1200, date: '2026-11-10' },
  { id: 'f3', clientId: client.id, clientName: client.name, type: 'income', category: 'أتعاب', caseNo: '', description: 'دفعة عامة', amount: 2500, date: '2026-12-01' },
];
await mod.printClientInfoPdf({ client, cases: [caseItem], sessions, executions: [], borrowings: [], financeTransactions, clientAgreedFee: 20000, profile, onNotify: (m) => console.log('notify:', m) });

await mod.printReviewCasesReportPdf({
  items: [
    { id: 'rc1', caseId: 'k_doc', caseNo: 'قضية مستندات 91002', clientName: 'موكل المستندات', court: 'محكمة أسيوط الابتدائية', caseType: 'تعويض', status: 'open', requiredAction: 'مراجعة مذكرة الدفاع', decision: 'قيد الاطلاع' },
    { id: 'rc2', caseId: 'k_doc2', caseNo: 'قضية مستندات 91003', clientName: 'موكل المستندات', court: 'محكمة المنصورة', caseType: 'إيجار', status: 'open', requiredAction: 'تحديد جلسة', decision: 'قيد الاطلاع' },
  ],
  profile,
  reportTitle: 'قضايا قيد الاطلاع',
  onNotify: (m) => console.log('notify:', m),
});

const browser = await chromium.launch();
for (const [name, html] of Object.entries(captured)) {
  const safe = name.replace(/[^\w\u0600-\u06FF-]/g, '_');
  // مكان الإخراج: /downloads على جهاز التطوير، ومجلد مؤقت في التكامل المستمر
  // (اللي مش فيه /downloads ولا صلاحية إنشاءه).
  const outDir = process.env.PRINT_PROOF_DIR || '/downloads';
  await fs.promises.mkdir(outDir, { recursive: true });
  const out = `${outDir}/doc-${safe}.pdf`;
  const page = await browser.newPage();
  await page.setContent(html, { waitUntil: 'load' });
  await page.pdf({ path: out, format: 'A4', printBackground: true, preferCSSPageSize: true });
  const text = await page.evaluate(() => document.body.innerText);
  const order = text.split('\n').map(l => l.trim()).filter(l => /^\d{4}-\d{2}-\d{2}$/.test(l));
  console.log(`OK ${out} — ${fs.statSync(out).size} بايت — ترتيب التواريخ في الصفحة: ${order.join(' , ') || '(مش لاقي تواريخ خام)'}`);
  await page.close();
}
await browser.close();
console.log('DOC_PRINTS_DONE ' + Object.keys(captured).join(' | '));
console.log('DOC_PRINTS_OK');
