// هوية النسخة: ثابت واحد في الكود، وعلامات مقروءة في الحزمة. مفيش طريق
// تقرا بيه نفسها نسخة تانية.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
let failures = 0;
const check = (name, ok, detail) => {
  if (!ok) failures += 1;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : `  -> ${JSON.stringify(detail)}`}`);
};
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

const main = read('electron/main.cjs');
check('the edition is a constant, not read from an env or the package file',
  /const APP_EDITION = 'main';/.test(main) && !/readEdition\(/.test(main));
check('no assistant branch survives in the desktop shell',
  !/IS_ASSISTANT|LegalAIPro-Assistant|persist:legalai-assistant/.test(main));
check('the data folder is the office one',
  /LegalAIPro-Main/.test(main) && !/LegalAIPro-Assistant/.test(main));
check('the preload reports the office edition', /edition: 'main'/.test(read('electron/preload.cjs')));
check('the package metadata says main', JSON.parse(read('package.json')).edition === 'main');
check('the installer metadata says main', JSON.parse(read('electron-builder.json')).extraMetadata.edition === 'main');
check('the readable marker next to the exe says main', JSON.parse(read('build/edition-main.json')).edition === 'main');
check('the Arabic text marker says main', read('build/edition-main.txt').includes('main'));
check('the backup carries one edition folder only',
  /const EDITIONS = \['LegalAIPro-Main'\];/.test(read('electron/backupSnapshot.cjs')));

console.log(failures === 0 ? 'ALL PASS' : `${failures} FAILED`);
process.exit(failures === 0 ? 0 : 1);
