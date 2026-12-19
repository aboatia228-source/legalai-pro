/**
 * مخططان للمزامنة ومشاركة البيانات — من الكود، مش من العرض.
 * المصدر هنا، والصور بتتولد منه: node docs/sync-architecture/gen-diagrams.mjs
 */
import fs from 'node:fs';
import path from 'node:path';

const OUT = process.argv[2] || '/downloads/gallery';
const FONT = "font-family:'Segoe UI','Noto Naskh Arabic',sans-serif";
const box = (x, y, w, h, fill, stroke, text, size = 15, bold = false) =>
  `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="10" fill="${fill}" stroke="${stroke}" stroke-width="1.6"/>` +
  `<text x="${x + w / 2}" y="${y + h / 2 + size / 3}" text-anchor="middle" ${FONT} font-size="${size}" ${bold ? 'font-weight="bold"' : ''} fill="#0f172a">${text}</text>`;
const label = (x, y, text, size = 13, fill = '#334155', anchor = 'middle', bold = false) =>
  `<text x="${x}" y="${y}" text-anchor="${anchor}" ${FONT} font-size="${size}" ${bold ? 'font-weight="bold"' : ''} fill="${fill}">${text}</text>`;
const arrow = (x1, y1, x2, y2, color = '#2563eb') =>
  `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${color}" stroke-width="2.2" marker-end="url(#a)"/>`;

function wrap(w, h, title, body) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" direction="rtl">
<defs><marker id="a" markerWidth="10" markerHeight="8" refX="9" refY="4" orient="auto"><path d="M0,0 L10,4 L0,8 z" fill="#2563eb"/></marker></defs>
<rect width="${w}" height="${h}" fill="#f8fafc"/>
${label(w / 2, 44, title, 20, '#0f172a', 'middle', true)}
${body}
</svg>`;
}

// ── نظرة واحدة ───────────────────────────────────────────────────
const glance = wrap(1360, 660, 'المزامنة ومشاركة البيانات — نظرة واحدة', [
  box(550, 260, 260, 110, '#e0f2fe', '#0284c7', 'المكتب (مصدر الحقيقة)', 17, true),
  label(680, 395, 'مخزن المكتب: .office_sync_db.json', 13),
  box(120, 90, 250, 80, '#ecfdf5', '#059669', 'تليفون المدير العام', 15, true),
  label(245, 190, 'القناة 3', 13),
  box(120, 500, 250, 80, '#fef9c3', '#ca8a04', 'تليفون مدير الفرع', 15, true),
  label(245, 600, 'القناة 2', 13),
  box(1000, 260, 250, 90, '#fee2e2', '#dc2626', 'تليفون المحامي المساعد', 15, true),
  label(1125, 370, 'القناة 1', 13),
  arrow(375, 140, 550, 275), label(430, 128, 'يدفع: سجلات + أساس التعديل', 12, '#1d4ed8'),
  arrow(375, 530, 550, 355), label(440, 560, 'يدفع: جلسات ومصروف ميداني', 12, '#1d4ed8'),
  arrow(1000, 290, 815, 290, '#dc2626'), label(905, 276, 'يرفض بالاسم لو مش من حقه', 12, '#b91c1c'),
  arrow(815, 330, 1000, 330), label(905, 352, 'يرجّع: نسخته هو بس، على قدر دوره', 12, '#059669'),
  label(680, 480, 'كل جهاز بياخد اللي دوره يسمح له بس — مش كل حاجة للكل', 14, '#0f172a', 'middle', true),
  label(680, 520, 'تعارض = نفس الحقل اتغيّر من جهتين. حقلين مختلفين = مفيش تعارض، الاتنين بيتطبقوا', 14, '#0f172a'),
].join('\n'));

// ── النسخة التفصيلية ─────────────────────────────────────────────
const detail = wrap(1400, 1000, 'المزامنة ومشاركة البيانات — التفصيل', [
  box(560, 420, 280, 120, '#e0f2fe', '#0284c7', 'المكتب', 18, true),
  label(700, 570, 'المخزن على القرص + مراجعة القرارات', 13),
  box(60, 60, 300, 90, '#ecfdf5', '#059669', 'جهاز المدير العام — القناة 3', 14, true),
  box(60, 430, 300, 90, '#fef9c3', '#ca8a04', 'جهاز مدير الفرع — القناة 2', 14, true),
  box(60, 800, 300, 90, '#fee2e2', '#dc2626', 'جهاز المحامي المساعد — القناة 1', 14, true),
  box(1040, 60, 320, 240, '#f1f5f9', '#475569', '', 13),
  label(1200, 95, 'الفحص قبل القبول (بالترتيب)', 15, '#0f172a', 'middle', true),
  label(1200, 130, '١ الجهاز مربوط وتوكنه سليم؟ DEVICE_NOT_PAIRED', 12),
  label(1200, 160, '٢ الحساب من سجلات المكتب، والدور من سجلاته؟', 12),
  label(1200, 190, '  الدور في التوكن مختلف → ROLE_MISMATCH', 12),
  label(1200, 220, '٣ رقم القناة مطابق للدور؟', 12),
  label(1200, 250, '٤ صلاحية الصف: CLIENT_MANAGER_ONLY /', 12),
  label(1200, 275, '  CASE_CORE_OFFICE_ONLY / SESSION_OWNER_ONLY', 12),
  box(1040, 340, 320, 200, '#fff7ed', '#ea580c', '', 13),
  label(1200, 375, 'الدمج', 15, '#0f172a', 'middle', true),
  label(1200, 410, 'حقل غيّره الجهاز بس → يتطبق', 12),
  label(1200, 440, 'حقل غيّره المكتب بس → يفضل', 12),
  label(1200, 470, 'نفس الحقل من الاتنين → قائمة الاعتماد', 12),
  label(1200, 500, 'حقلين مختلفين → مفيش تعارض', 12),
  box(1040, 600, 320, 150, '#eef2ff', '#4f46e5', '', 13),
  label(1200, 635, 'الرد للجهاز', 15, '#0f172a', 'middle', true),
  label(1200, 670, 'نسخة المكتب، مفلترة بدور الجهاز', 12),
  label(1200, 700, 'applied / rejectedReasons / reviews', 12),
  label(1200, 730, 'persisted ومسار المخزن لو الحفظ فشل', 12),
  arrow(360, 105, 560, 430), label(450, 150, 'يدفع دفعة', 12, '#1d4ed8'),
  arrow(360, 475, 560, 475), label(450, 520, 'يدفع دفعة', 12, '#1d4ed8'),
  arrow(360, 845, 560, 540), label(450, 890, 'يدفع دفعة', 12, '#1d4ed8'),
  arrow(840, 440, 1040, 200), label(940, 300, 'يفحص', 12, '#475569'),
  arrow(1040, 440, 840, 460), label(940, 520, 'قرار الدمج', 12, '#ea580c'),
  arrow(840, 500, 1040, 660), label(940, 610, 'يرجّع', 12, '#4f46e5'),
  label(700, 940, 'المكتب هو اللي بيقرر: كل رفض باسمه، وكل تعارض بيتحفظ على الحقل نفسه لحد قراره', 14, '#0f172a', 'middle', true),
].join('\n'));

fs.mkdirSync(OUT, { recursive: true });
fs.writeFileSync(path.join(OUT, 'diagram-glance.svg'), glance);
fs.writeFileSync(path.join(OUT, 'diagram-detailed.svg'), detail);
console.log(JSON.stringify({ glance: path.join(OUT, 'diagram-glance.svg'), detail: path.join(OUT, 'diagram-detailed.svg') }));
