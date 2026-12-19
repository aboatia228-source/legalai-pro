#!/usr/bin/env node
/**
 * بوابة: فورم التعديل/الإضافة مايعيدش بناء نفسه لما قائمة تابعة تتحدث.
 *
 * العيب اللي حصل: الـuseEffect اللي بيبني الفورم كان معتمد على مصفوفة
 * `cases` / `clients` نفسها. أي إعادة رسم بتيجي بمصفوفة جديدة (useMemo بيتلغي،
 * أو المزامنة بتحدّث القوائم) كانت بترجّع كل الحقول لقيمها الابتدائية وتمسح
 * اختيار المستخدم — «اختار الموكل وبعدها القضية والفورم يفضى».
 *
 * القاعدة: أي useEffect في شاشة فورم بيعتمد على قائمة (cases/clients/sessions/
 * documents/notes/financeTransactions/executions/borrowings) لازم يقراها من
 * مرجع حي (ref) مش من الاعتماديات.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const modalsDir = path.join(root, 'src/components/Modals');
const LIST_PROPS = ['cases', 'clients', 'sessions', 'documents', 'notes', 'financeTransactions', 'executions', 'borrowings', 'audioNotes', 'reviewCases'];
const files = fs.readdirSync(modalsDir).filter((f) => f.endsWith('.tsx'));
const failures = [];
let checked = 0;

for (const file of files) {
  const full = path.join(modalsDir, file);
  const src = fs.readFileSync(full, 'utf-8');
  // كل useEffect مع مصفوفة اعتمادياته
  const re = /useEffect\(\s*\(\)\s*=>\s*\{([\s\S]*?)\n\s*\},\s*\[([^\]]*)\]\s*\);/g;
  let m;
  while ((m = re.exec(src))) {
    const deps = m[2].split(',').map((d) => d.trim()).filter(Boolean);
    const bad = deps.filter((d) => LIST_PROPS.includes(d.replace(/\?\.$/, '')));
    if (bad.length) {
      const line = src.slice(0, m.index).split('\n').length;
      failures.push(`${file}:${line} — الاعتماديات فيها ${bad.join(', ')} (لازم تتقرا من ref)`);
    }
    checked += 1;
  }
}

if (failures.length) {
  for (const f of failures) console.log(`FAIL  ${f}`);
  console.log(`FAIL  ${failures.length} فورم بيبني نفسه من قائمة تابعة`);
  process.exit(1);
}
console.log(`PASS  ${checked} useEffect في ${files.length} فورم: مفيش واحد معتمد على قائمة تابعة (الفورم مايتمسحش عند تحديث القوائم)`);
