/**
 * مخططان للمزامنة ومشاركة البيانات — من الكود.
 * القنوات: ١ المدير العام، ٢ مدير الفرع، ٣ المحامي المساعد (زي CHANNEL_NUMBER_BY_ROLE في server.ts).
 * المصدر هنا، والصور بتتولد منه: node docs/sync-architecture/gen-diagrams.mjs
 */
import fs from 'node:fs';
import path from 'node:path';

const OUT = process.argv[2] || '/downloads/gallery';
const F = "font-family:'Segoe UI','Noto Naskh Arabic',sans-serif";
const W = 1360;
const rect = (x, y, w, h, fill, stroke) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="10" fill="${fill}" stroke="${stroke}" stroke-width="1.6"/>`;
const mid = (x, y, s, size = 15, bold = false, fill = '#0f172a') =>
  `<text x="${x}" y="${y}" text-anchor="middle" ${F} font-size="${size}" ${bold ? 'font-weight="bold"' : ''} fill="${fill}">${s}</text>`;
const right = (x, y, s, size = 12, fill = '#334155', bold = false) =>
  `<text x="${x}" y="${y}" text-anchor="start" ${F} font-size="${size}" ${bold ? 'font-weight="bold"' : ''} fill="${fill}">${s}</text>`;
const line = (x1, y1, x2, y2, color = '#2563eb', dash = '') =>
  `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${color}" stroke-width="2.2" ${dash ? `stroke-dasharray="${dash}"` : ''} marker-end="url(#a)"/>`;
const wrap = (h, title, body) => `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${h}" viewBox="0 0 ${W} ${h}" direction="rtl">
<defs><marker id="a" markerWidth="10" markerHeight="8" refX="9" refY="4" orient="auto"><path d="M0,0 L10,4 L0,8 z" fill="currentColor"/></marker></defs>
<rect width="${W}" height="${h}" fill="#f8fafc"/>
${mid(W / 2, 40, title, 20, true)}
${body}
</svg>`;

const DEVICES = [
  { x: 60, name: 'تليفون المحامي المساعد', ch: 'القناة ٣', push: 'يدفع: جلساته ومصروفه الميداني' },
  { x: 500, name: 'تليفون مدير الفرع', ch: 'القناة ٢', push: 'يدفع: قضايا وجلسات فرعه' },
  { x: 940, name: 'تليفون المدير العام', ch: 'القناة ١', push: 'يدفع: موكلين وقضايا وإعدادات' },
];

const deviceRow = (y, withPush) => DEVICES.map((d) =>
  `${rect(d.x, y, 320, 70, '#eff6ff', '#2563eb')}${mid(d.x + 160, y + 44, d.name, 15, true)}` +
  `${mid(d.x + 160, y + 96, d.ch, 13, true, '#1d4ed8')}` + (withPush ? `${mid(d.x + 160, y + 118, d.push, 12, '#334155')}` : '')
).join('\n');

// ── نظرة واحدة ──
const glance = wrap(780, 'المزامنة ومشاركة البيانات — نظرة واحدة', [
  deviceRow(70, true),
  // كل جهاز بيوصل للمكتب
  line(220, 140, 600, 236), line(660, 140, 680, 236), line(1100, 140, 760, 236),
  rect(520, 236, 320, 84, '#e0f2fe', '#0284c7'), mid(680, 286, 'المكتب — مصدر الحقيقة', 16, true),
  mid(470, 344, 'المخزن على القرص: .office_sync_db.json', 12, '#475569'),
  line(680, 320, 680, 392),
  mid(830, 366, 'بيفحص قبل ما يقبل', 12, '#1d4ed8'),
  rect(180, 392, 1000, 164, '#f1f5f9', '#475569'),
  right(1150, 424, 'الفحص قبل القبول — بالترتيب، وكل رفض باسمه', 14, '#0f172a', true),
  right(1150, 454, '١ الجهاز مربوط وتوكنه سليم؟ غير كده DEVICE_NOT_PAIRED', 12),
  right(1150, 482, '٢ الحساب والدور من سجلات المكتب، ومطابقة الدور اللي الجهاز قاله، وإلا ROLE_MISMATCH', 12),
  right(1150, 510, '٣ رقم القناة في التوكن مطابق لدور الحساب؟', 12),
  right(1150, 538, '٤ صلاحية الصف: CLIENT_MANAGER_ONLY / CASE_CORE_OFFICE_ONLY / SESSION_OWNER_ONLY', 12),
  line(680, 556, 680, 606),
  mid(700, 578, 'اللي عدّى الفحص: دمج ورد', 12, '#1d4ed8'),
  rect(360, 606, 640, 104, '#eef2ff', '#4f46e5'),
  mid(680, 640, 'الرد للجهاز', 15, true),
  mid(680, 670, 'نسخة المكتب مفلترة بدور الجهاز + applied و rejectedReasons و reviews', 12),
  mid(680, 696, 'الجهاز ماياخدش غير اللي دوره يسمح له', 12),
  line(370, 660, 330, 190, '#059669', '7 5'),
  right(470, 742, 'يرجّع لكل جهاز نسخته المفلترة', 12, '#059669', true),
].join('\n'));

// ── التفصيل ──
const detail = wrap(920, 'المزامنة ومشاركة البيانات — التفصيل', [
  deviceRow(70, false),
  line(220, 140, 600, 226), line(660, 140, 680, 226), line(1100, 140, 760, 226),
  rect(520, 226, 320, 80, '#e0f2fe', '#0284c7'), mid(680, 272, 'المكتب — مصدر الحقيقة', 16, true),
  line(680, 306, 680, 360),
  rect(120, 360, 1120, 168, '#f1f5f9', '#475569'),
  right(1210, 392, 'الفحص قبل القبول — كل رفض باسمه', 15, '#0f172a', true),
  right(1210, 424, '١ الهوية: DEVICE_NOT_PAIRED / DEVICE_REVOKED / DEVICE_UNAUTHORIZED', 12),
  right(1210, 452, '٢ الحساب والدور من سجلات المكتب، ومقارنة بالدور اللي الجهاز قاله → ROLE_MISMATCH', 12),
  right(1210, 480, '٣ رقم القناة في التوكن = دور الحساب (١ مدير عام، ٢ مدير فرع، ٣ محامي مساعد)', 12),
  right(1210, 508, '٤ صلاحية الصف: CLIENT_MANAGER_ONLY / CASE_CORE_OFFICE_ONLY / SESSION_OWNER_ONLY', 12),
  line(680, 528, 680, 580),
  mid(700, 552, 'اللي عدّى الفحص بيدخل الدمج', 12, '#1d4ed8'),
  rect(700, 580, 460, 190, '#fff7ed', '#ea580c'),
  right(1130, 612, 'الدمج — اللي بيحصل في الكود دلوقتي', 15, '#0f172a', true),
  right(1130, 644, 'صف جديد → بيتضاف', 12),
  right(1130, 672, 'نسخة أعلى من نسخة المكتب → بتتطبق', 12),
  right(1130, 700, 'نسخة أقل أو مساوية بتغيير → تعارض على الصف كله في قائمة الاعتماد', 12),
  right(1130, 728, 'نفس النسخة ونفس وقت التعديل وتغيير في حقل → الصف بيتسقط من غير أثر', 12, '#b91c1c'),
  rect(140, 580, 500, 190, '#fef2f2', '#dc2626'),
  right(610, 612, 'مش شغال دلوقتي — قاعدة محمد للحقول', 15, '#b91c1c', true),
  right(610, 644, 'الجهاز هيبعت أساس التعديل (__base) مع الصف', 12, '#7f1d1d'),
  right(610, 672, 'المكتب يحسب الحقول اللي الجهاز غيّرها فعلاً من الأساس', 12, '#7f1d1d'),
  right(610, 700, 'حقل غيّره الجهاز بس → يتطبق، وحقل غيّره المكتب بس → يفضل', 12, '#7f1d1d'),
  right(610, 728, 'نفس الحقل من الاتنين → تعارض على الحقل ده وحده، وباقي الحقول بتتطبق', 12, '#7f1d1d'),
  line(680, 770, 680, 820),
  rect(360, 820, 640, 70, '#eef2ff', '#4f46e5'),
  mid(680, 862, 'الرد للجهاز: نسخته المفلترة + applied / rejectedReasons / reviews / persisted', 13, true),
].join('\n'));

fs.mkdirSync(OUT, { recursive: true });
fs.writeFileSync(path.join(OUT, 'diagram-glance.svg'), glance);
fs.writeFileSync(path.join(OUT, 'diagram-detailed.svg'), detail);
console.log('generated');
