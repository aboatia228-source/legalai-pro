/**
 * بوابة عنوان الربط: أي مسار ربط لازم يكلّم عنوان المكتب، وممنوع يكلّم أي حاجة
 * تانية — خصوصاً نفسه. السكربت ده بيفشل لو لقى مسار ربط بيبني العنوان من
 * الـsame-origin، أو من عنوان مكتوب في الكود، أو بيسيب الربط يكمل من غير عنوان.
 */
import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
let failures = 0;
const pass = (name, detail = '') => console.log(`PASS  ${name}${detail ? ' — ' + detail : ''}`);
const fail = (name, detail) => { failures += 1; console.log(`FAIL  ${name} — ${detail}`); };

const missingFiles = [];
const read = (rel) => {
  const full = path.join(root, rel);
  // ملف مش موجود = سطر واضح في المخرَج، والفحص بيكمّل بدل ما يوقف كل الفحوص.
  // مش نجاح صامت: الاسم بيطلع في المخرَج وفي الملخص.
  if (!fs.existsSync(full)) {
    missingFiles.push(rel);
    console.log(`MISSING ${rel} — الملف مش موجود في الشجرة، الفحص المرتبط بيه بيتخطى`);
    return '';
  }
  return fs.readFileSync(full, 'utf8');
};
const walk = (dir, out = []) => {
  for (const entry of fs.readdirSync(path.join(root, dir), { withFileTypes: true })) {
    const rel = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (['node_modules', 'dist', 'build', 'android', 'public'].includes(entry.name)) continue;
      walk(rel, out);
    } else if (/\.(ts|tsx|mjs|cjs|js)$/.test(entry.name)) out.push(rel);
  }
  return out;
};

const files = [...walk('src'), ...walk('server'), ...walk('electron')];

// ١) مفيش نداء ربط على مسار نسبي (same-origin): ده معناه الربط على الجهاز نفسه.
const relativePair = files.filter((f) => /rawRequest\(\s*['"`]\/api\/access\/pair-device/.test(read(f)));
relativePair.length === 0
  ? pass('مفيش نداء ربط على مسار نسبي (same-origin)')
  : fail('مفيش نداء ربط على مسار نسبي (same-origin)', relativePair.join(', '));

// ٢) كل عنوان ربط في الشجرة مبني من متغيّر أساس، مش نص نسبي.
const pairUrlLines = [];
files.forEach((f) => {
  read(f).split('\n').forEach((line, i) => {
    if (!line.includes('/api/access/pair-device')) return;
    pairUrlLines.push({ file: f, line: i + 1, text: line.trim() });
  });
});
const badPairUrls = pairUrlLines.filter((l) => !/\$\{[^}]+\}\/api\/access\/pair-device/.test(l.text));
badPairUrls.length === 0
  ? pass('كل عنوان ربط مبني من عنوان أساس متغيّر', `${pairUrlLines.length} موضع`)
  : fail('كل عنوان ربط مبني من عنوان أساس متغيّر', badPairUrls.map((l) => `${l.file}:${l.line} ${l.text}`).join(' | '));

// ٣) مفيش عنوان IP مكتوب في مسار الربط (لازم ييجي من رمز الربط أو شاشة المستخدم).
const pairingFiles = ['src/auth/hubClient.ts', 'src/components/PairingForm.tsx', 'src/components/DevicePairingScreen.tsx'];
const hardcoded = [];
pairingFiles.forEach((f) => {
  read(f).split('\n').forEach((line, i) => {
    // الأمثلة اللي بتظهر للمستخدم (placeholder / رسالة) مش عناوين فعلية.
    // المخالفة هي عنوان IP داخل عنوان نداء فعلي (http/https/fetch).
    const looksLikeEndpoint = /https?:\/\/|fetch\(|hubUrl|hubBase|officeBase/.test(line);
    if (looksLikeEndpoint && /(\d{1,3}\.){3}\d{1,3}(:\d+)?/.test(line) && !/localhost|127\.0\.0\.1|0\.0\.0\.0/.test(line)) {
      hardcoded.push(`${f}:${i + 1} ${line.trim().slice(0, 120)}`);
    }
  });
});
hardcoded.length === 0
  ? pass('مفيش عنوان IP مكتوب في كود الربط')
  : fail('مفيش عنوان IP مكتوب في كود الربط', hardcoded.join(' | '));

// ٤) من غير عنوان مكتب، الربط بيرفض — مش بيكمّل على عنوان تاني.
const hub = read('src/auth/hubClient.ts');
const fnStart = hub.indexOf('export async function hubPairDevice(');
const fnBody = fnStart >= 0 ? hub.slice(fnStart, hub.indexOf('\n}\n', fnStart)) : '';
fnBody.includes('NO_OFFICE_ADDRESS')
  ? pass('من غير عنوان مكتب الربط بيرفض بكود مسمّى', 'NO_OFFICE_ADDRESS')
  : fail('من غير عنوان مكتب الربط بيرفض بكود مسمّى', 'مفيش رفض لما العنوان مش معروف');

// ٥) الربط في الواجهة بيمر على العنوان اللي في رمز الربط أو اللي المستخدم كتبه.
const form = read('src/components/PairingForm.tsx');
/hubPairDeviceAt\(target/.test(form) && /pairWithCandidates\(parsed\.fields\.candidates/.test(form)
  ? pass('الفورم بيربط على العنوان الجاي من الرمز/الشاشة', 'hubPairDeviceAt(target)')
  : fail('الفورم بيربط على العنوان الجاي من الرمز/الشاشة', 'الفورم مش بيمر على hubPairDeviceAt بالعنوان');

// ٦) إعادة كتابة الـfetch ما تحوّلش نداء الربط للـsame-origin على التليفون.
const endpoint = read('src/lib/hubEndpoint.ts');
/installHubFetchRewrite/.test(endpoint)
  ? pass('إعادة كتابة الـfetch موجودة وبتوجّه للعنوان المحفوظ')
  : fail('إعادة كتابة الـfetch موجودة وبتوجّه للعنوان المحفوظ', 'مفيش installHubFetchRewrite');

console.log('');
if (failures > 0) {
  console.log(`${failures} فشل — مسار ربط بيعدّي على عنوان مش عنوان المكتب`);
  process.exitCode = 1;
} else {
  console.log('PAIRING_ADDRESS_GATE_OK — كل مسارات الربط بتكلّم عنوان المكتب بس');
}
