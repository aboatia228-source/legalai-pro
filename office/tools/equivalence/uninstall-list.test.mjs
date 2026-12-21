// إلغاء التثبيت لازم يطبع كل مسار بيكتب فيه البرنامج ويشيله — مفيش حاجة بصمت.
import fs from 'node:fs';

let failures = 0;
const check = (n, ok, d) => { if (!ok) failures++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${n}${ok || d === undefined ? '' : '  -> ' + JSON.stringify(d)}`); };

const nsh = fs.readFileSync('build/installer-main.nsh', 'utf8');
const doc = fs.readFileSync('docs/WINDOWS-DATA-INVENTORY.md', 'utf8');

const required = [
  ['%APPDATA%\\LegalAIPro-Main', '$APPDATA\\LegalAIPro-Main'],
  ['%APPDATA%\\legalai-pro', '$APPDATA\\legalai-pro'],
  ['%APPDATA%\\Legal AI Pro', '$APPDATA\\Legal AI Pro'],
  ['%LOCALAPPDATA%\\Programs\\Legal AI Pro', '$LOCALAPPDATA\\Programs\\Legal AI Pro'],
];

for (const [docPath, nsisPath] of required) {
  check(`the inventory names ${docPath}`, doc.includes(docPath));
  check(`the installer lists and removes ${docPath}`, nsh.includes(nsisPath));
}

check('the installer prints the list before removing anything',
  nsh.indexOf('legalaiWriteListToFile') !== -1 && nsh.indexOf('legalaiWriteListToFile') < nsh.indexOf('legalaiUninstallData'));
check('the uninstaller deletes the data root it printed', nsh.includes('RMDir /r "$APPDATA\\LegalAIPro-Main"'));
check('no other edition folder is named by this installer', !nsh.includes('Assistant'));

console.log(failures === 0 ? 'ALL PASS' : `${failures} FAILED`);
process.exit(failures === 0 ? 0 : 1);
