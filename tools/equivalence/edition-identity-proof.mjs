// هوية النسخة: العلامة المكتوبة في الحزمة بتحكم، ومافيش قيمة قديمة على الجهاز
// تقدر تقلب نسخة المكتب الرئيسي لنسخة ربط.
import { decideEdition } from '../../electron/edition.cjs';

let failures = 0;
const check = (name, actual, expected) => {
  const ok = actual === expected;
  if (!ok) failures += 1;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : `  -> ${actual} (expected ${expected})`}`);
};

check('main marker wins over a leftover assistant env and a missing package field',
  decideEdition({ marker: { edition: 'main' }, pkg: {}, execPath: 'C:/Program Files/Legal AI Pro/Legal AI Pro.exe', env: 'assistant' }), 'main');
check('assistant marker wins over a main env',
  decideEdition({ marker: { edition: 'assistant' }, pkg: { edition: 'main' }, execPath: 'C:/x/Legal AI Pro.exe', env: 'main' }), 'assistant');
check('no marker, no package field, office exe -> main',
  decideEdition({ pkg: {}, execPath: 'C:/Program Files/Legal AI Pro/Legal AI Pro.exe', env: '' }), 'main');
check('no marker, no package field, assistant exe -> assistant',
  decideEdition({ pkg: {}, execPath: 'C:/Program Files/Legal AI Pro Assistant/Legal AI Pro Assistant.exe', env: '' }), 'assistant');
check('package field main beats a stale env',
  decideEdition({ pkg: { edition: 'main' }, execPath: 'C:/x/app.exe', env: 'assistant' }), 'main');
check('nothing at all -> main',
  decideEdition({ pkg: {}, execPath: '', env: '' }), 'main');
check('a corrupt marker falls through to the package field',
  decideEdition({ marker: { edition: 'banana' }, pkg: { edition: 'assistant' }, execPath: 'C:/x/Legal AI Pro.exe', env: '' }), 'assistant');

check('the readable text file next to the exe decides, in Arabic too',
  decideEdition({ editionText: 'main — النسخة الرئيسية (جهاز المكتب)\n', pkg: {}, execPath: 'C:/x/Legal AI Pro Assistant.exe', env: 'assistant' }), 'main');
check('an assistant text file decides over a main package field',
  decideEdition({ editionText: 'assistant — نسخة المساعد', pkg: { edition: 'main' }, execPath: 'C:/x/Legal AI Pro.exe', env: 'main' }), 'assistant');

console.log(failures === 0 ? 'ALL PASS' : `${failures} FAILED`);
process.exit(failures === 0 ? 0 : 1);
