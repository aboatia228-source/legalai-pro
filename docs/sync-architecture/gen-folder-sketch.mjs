/** رسم شجرة مجلدات الموكل — مصدر يتولد منه PNG، بيتحدث مع التصميم. */
import fs from 'node:fs';
const OUT = process.argv[2] || '/downloads/gallery';
const F = "font-family:'Segoe UI','Noto Naskh Arabic',sans-serif";
const W = 1100, H = 720;
const node = (x, y, w, text, fill, stroke, size = 15, bold = false) =>
  `<rect x="${x}" y="${y}" width="${w}" height="40" rx="8" fill="${fill}" stroke="${stroke}" stroke-width="1.5"/>` +
  `<text x="${x + w / 2}" y="${y + 26}" text-anchor="middle" ${F} font-size="${size}" ${bold ? 'font-weight="bold"' : ''} fill="#0f172a">${text}</text>`;
const vline = (x, y1, y2) => `<line x1="${x}" y1="${y1}" x2="${x}" y2="${y2}" stroke="#94a3b8" stroke-width="1.6"/>`;
const hline = (x1, x2, y) => `<line x1="${x1}" y1="${y}" x2="${x2}" y2="${y}" stroke="#94a3b8" stroke-width="1.6"/>`;
const t = (x, y, s, size = 13, fill = '#475569') => `<text x="${x}" y="${y}" text-anchor="middle" ${F} font-size="${size}" fill="${fill}">${s}</text>`;

const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" direction="rtl">
<rect width="${W}" height="${H}" fill="#f8fafc"/>
${t(W / 2, 36, 'شكل المجلدات على جهاز المكتب', 19, '#0f172a')}
${node(430, 60, 240, 'LegalAI Pro', '#e0f2fe', '#0284c7', 16, true)}
${vline(550, 100, 128)}
${node(430, 128, 240, 'مكتب المحاماة', '#e0f2fe', '#0284c7', 16, true)}
${vline(550, 168, 196)}
${node(360, 196, 380, 'موكل ١٠١ — أحمد عبد الله محمود', '#ecfdf5', '#059669', 15, true)}
${hline(360, 740, 260)}${vline(740, 236, 260)}${vline(360, 236, 260)}
${vline(360, 260, 288)}
${node(600, 288, 280, 'مستندات شخصية', '#fef9c3', '#ca8a04')}
${node(300, 288, 280, 'خصم ٥٥ — شركة النيل', '#fee2e2', '#dc2626', 15, true)}
${vline(440, 328, 356)}
${node(300, 356, 280, 'قضية ١٢٤٥ — تعويض — شركة النيل', '#eef2ff', '#4f46e5', 14, true)}
${vline(440, 396, 424)}
${node(320, 424, 240, 'مستندات القضية', '#f1f5f9', '#475569')}
${t(550, 520, 'مستندات شخصية: بطاقة، توكيل، شهادات ميلاد، مفردات مرتب — ومستندات القضية: عريضة، مستندات، إعلان، إنذار.', 13, '#334155')}
${t(550, 560, 'قضية بخصمين: الملفات في مجلد الخصم الأساسي، وفي مجلد الخصم التاني رابط للمجلد (junction) — مش نسخة تانية من الملفات.', 13, '#b91c1c')}
${t(550, 596, 'الرقم على القرص: رقم الملف بيتاخد مرة واحدة وبيفضل معاه — الاسم يتغيّر والرقم ما يتغيّرش، والرقم ما بيتكرّرش ولا بيتعاد استخدامه.', 13, '#334155')}
${t(550, 632, 'الحروف اللي ويندوز يرفضها بتتبدّل، والمسافات والنقط في آخر الاسم بتتشال، والأسماء المحجوزة (CON, NUL…) بتتسبق بشرطة سفلية.', 13, '#334155')}
${t(550, 668, 'قاعدة البيانات هي مصدر الحقيقة للبيانات، والمجلد مرآة حقيقية للبايتات — والبرنامج بيراجع الاتنين وبيقول أي فرق.', 13, '#0f172a')}
</svg>`;
fs.mkdirSync(OUT, { recursive: true });
fs.writeFileSync(`${OUT}/folder-sketch.svg`, svg);
console.log('ok');
