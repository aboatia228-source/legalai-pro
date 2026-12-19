// الفصل: شجرة المكتب مفيهاش أي مكوّن من نسخة المساعد ولا أي بوابة نسخة.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
let failures = 0;
const check = (name: string, fn: () => void) => {
  try { fn(); console.log('PASS ', name); }
  catch (error) { failures += 1; console.log('FAIL ', name, '->', (error as Error).message); }
};

const FORBIDDEN = ['DesktopPairingForm', 'PairingScanner', 'PairingSettingsSection'];
const walk = (dir: string, out: string[] = []) => {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === 'dist') continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else out.push(full);
  }
  return out;
};
const files = ['src', 'electron', 'server'].flatMap((d) => walk(path.join(ROOT, d)));

check('no assistant-edition component file exists', () => {
  for (const name of FORBIDDEN) {
    assert.equal(files.some((f) => path.basename(f).includes(name)), false, `found ${name}`);
  }
});

check('nothing in the tree imports an assistant-edition component', () => {
  for (const file of files) {
    const text = fs.readFileSync(file, 'utf8');
    for (const name of FORBIDDEN) assert.equal(text.includes(name), false, `${path.relative(ROOT, file)} mentions ${name}`);
  }
});

check('settings carries no pairing section at all', () => {
  const settings = fs.readFileSync(path.join(ROOT, 'src/components/SettingsTab.tsx'), 'utf8');
  assert.equal(settings.includes('PairingSettingsSection'), false);
  assert.equal(settings.includes('الربط بجهاز المكتب'), false);
});

check('no edition env key or build-time edition gate survives', () => {
  for (const file of files) {
    const text = fs.readFileSync(file, 'utf8');
    assert.equal(/VITE_APP_EDITION|LEGALAI_EDITION/.test(text), false, path.relative(ROOT, file));
  }
});

console.log(failures === 0 ? 'ALL PASS' : `${failures} FAILED`);
process.exit(failures === 0 ? 0 : 1);
