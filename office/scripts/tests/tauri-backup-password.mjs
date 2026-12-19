/**
 * نسخة Tauri الاحتياطية: الملف بيتقفل بعبارة مرور صاحب المكتب، والعبارة مش
 * بتتخزن في أي مكان. الاختبار بياخد مخزن فيه اسم موكل، بيعمل نسخة، وبيقرا
 * الملف نفسه: الاسم مش مقروء جوه. وبعدين عبارة غلط لازم ترفض برسالة واضحة،
 * والاستعادة بعبارة الصح بترجّع السجلات.
 */
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const backup = require('../../electron/tauriBackup.cjs');

let failures = 0;
const check = (label, ok, detail = '') => {
  if (ok) console.log(`PASS  ${label}`);
  else { failures += 1; console.log(`FAIL  ${label} — ${String(detail).slice(0, 160)}`); }
};

const SECRET = 'اسم_موكل_سري_للنسخة';
const PASSWORD = 'عبارة-مرور-قوية-١٢٣٤٥٦';
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tauri-store-'));
fs.writeFileSync(path.join(dataDir, '.office_sync_db.json'), JSON.stringify({ clients: [{ name: SECRET }] }));
const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'tauri-backups-'));

const made = await backup.backup({ dataDir, folder, password: PASSWORD });
check('١ النسخة اتعملت وملفها موجود', made.ok === true && fs.existsSync(made.file), String(made.file));
const raw = fs.readFileSync(made.file);
check('٢ اسم الموكل مش مقروء جوه الملف', !raw.includes(Buffer.from(SECRET, 'utf8')), 'الاسم مقروء');
const st = backup.state({ folder });
check('٣ الشاشة بتعرف آخر نسخة بحجمها', Boolean(st.lastBackup) && st.lastBackup.sizeBytes > 0, JSON.stringify(st.lastBackup));
check('٤ مفيش عبارة مرور مخزّنة', st.passwordStored === false, 'passwordStored');

let wrongMessage = '';
try { await backup.inspect({ archivePath: made.file, password: 'غلط-غلط-غلط-غلط' }); } catch (err) { wrongMessage = String(err.message || err); }
check('٥ عبارة غلط بترفض برسالة مفهومة', /عبارة المرور مش صح/.test(wrongMessage), wrongMessage);

const target = fs.mkdtempSync(path.join(os.tmpdir(), 'tauri-restore-'));
const restoredDir = path.join(target, 'office');
// مخزن شغال بالفعل — الاستعادة بتحفظه جانبًا قبل أي استبدال.
fs.mkdirSync(restoredDir, { recursive: true });
fs.writeFileSync(path.join(restoredDir, '.office_sync_db.json'), JSON.stringify({ clients: [{ name: 'سجل_قبل_الاستعادة' }] }));
const restored = await backup.restore({ archivePath: made.file, password: PASSWORD, dataDir: restoredDir });
const text = fs.readFileSync(path.join(restoredDir, '.office_sync_db.json'), 'utf8');
check('٦ الاستعادة بعبارة الصح بترجّع السجلات', restored.ok === true && text.includes(SECRET), `files=${restored.files}`);
const asideText = restored.previousStoreKeptAt && fs.existsSync(restored.previousStoreKeptAt)
  ? fs.readFileSync(path.join(restored.previousStoreKeptAt, '.office_sync_db.json'), 'utf8')
  : '';
check('٧ المخزن القديم بيتحفظ جانبًا قبل الاستبدال', asideText.includes('سجل_قبل_الاستعادة'), String(restored.previousStoreKeptAt));

console.log(failures === 0 ? 'TAURI_BACKUP_OK' : `TAURI_BACKUP_FAILED ${failures}`);
process.exit(failures === 0 ? 0 : 1);
