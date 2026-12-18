// إلغاء التثبيت لازم يطبع كل مسار بيكتب فيه البرنامج ويشيله — مفيش حاجة بصمت.
import fs from 'node:fs';

let failures = 0;
const check = (n, ok, d) => { if (!ok) failures++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${n}${ok || d === undefined ? '' : '  -> ' + JSON.stringify(d)}`); };

const main = fs.readFileSync('build/installer-main.nsh', 'utf8');
const assistant = fs.readFileSync('build/installer-assistant.nsh', 'utf8');
const doc = fs.readFileSync('docs/WINDOWS-DATA-INVENTORY.md', 'utf8');
const both = main + '\n' + assistant;

// ١) كل مسار في الجرد لازم يكون مذكور في مثبّت واحد على الأقل، وبالشكل اللي NSIS بيفهمه
const required = [
  ['%APPDATA%\\LegalAIPro-Main', '$APPDATA\\LegalAIPro-Main'],
  ['%APPDATA%\\LegalAIPro-Assistant', '$APPDATA\\LegalAIPro-Assistant'],
  ['%APPDATA%\\legalai-pro', '$APPDATA\\legalai-pro'],
  ['%APPDATA%\\Legal AI Pro', '$APPDATA\\Legal AI Pro'],
  ['%LOCALAPPDATA%\\Programs\\Legal AI Pro', '$LOCALAPPDATA\\Programs\\Legal AI Pro'],
  ['%LOCALAPPDATA%\\Programs\\Legal AI Pro Assistant', '$LOCALAPPDATA\\Programs\\Legal AI Pro Assistant'],
];
for (const [human, nsis] of required) {
  check(`the inventory names ${human}`, doc.includes(human), human);
  check(`an uninstaller removes ${human}`, both.includes(`RMDir /r "${nsis}"`), nsis);
}

// ٢) مفتاح التشغيل التلقائي
check('the inventory names the Run key', /HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run/.test(doc));
check('the uninstaller deletes the Run entry', both.includes('DeleteRegValue HKCU "Software\\Microsoft\\Windows\\CurrentVersion\\Run"'));

// ٣) مفيش حذف صامت: كل مثبّت بيطبع القائمة قبل الحذف
for (const [name, text] of [['main', main], ['assistant', assistant]]) {
  check(`${name}: the list is written to a file before deleting`, text.includes('LegalAI-uninstall-paths.txt') && text.indexOf('LegalAI-uninstall-paths.txt') < text.indexOf('RMDir /r'));
  check(`${name}: it asks before removing data`, text.includes('MessageBox MB_YESNO'));
  check(`${name}: a silent uninstall still writes the list`, text.includes('IfSilent'));
  check(`${name}: the running app is stopped first, or the profile stays locked`, text.includes('taskkill /F /IM'));
}

// ٤) المكتب ما بيقراش مجلد النسخة القديمة
const mainCjs = fs.readFileSync('electron/main.cjs', 'utf8');
check('the data root is the edition folder, not the legacy one', mainCjs.includes("'LegalAIPro-Main'") && mainCjs.includes("'LegalAIPro-Assistant'"));
check('the app never points userData at the legacy folder', !/setPath\('userData',[^)]*legalai-pro/.test(mainCjs));
const server = fs.readFileSync('server.ts', 'utf8');
check('the hub reports legacy data instead of reading it', server.includes('legacyData') && server.includes("'legalai-pro'"));

console.log(failures === 0 ? 'ALL PASS' : `${failures} FAILED`);
process.exit(failures === 0 ? 0 : 1);
