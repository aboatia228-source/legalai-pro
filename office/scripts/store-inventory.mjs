#!/usr/bin/env node
/**
 * جرد المخزنين من سطر الأوامر — قراءة فقط.
 *
 * الاستخدام على جهاز المكتب:
 *   node scripts/store-inventory.mjs --data-dir "%APPDATA%\LegalAIPro-Main" --master-dir "%APPDATA%\LegalAIPro-Main\LegalAIPro_MasterStorage"
 *
 * بيطبع عدّادات كل مجموعة في المخزنين، وآخر تعديل، وحجم وhash كل ملف، والفرق
 * بينهم. ما بيكتبش ولا بايت. لو مخزن سطح المكتب مشفّر والمفتاح مش متاح، بيقول
 * «مقفول» بصراحة.
 */
import path from 'node:path';
import { createRequire } from 'node:module';

const requireCjs = createRequire(import.meta.url);
const shadow = requireCjs('../electron/storeShadow.cjs');

const args = process.argv.slice(2);
function arg(name, fallback) {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
}

const dataDir = arg('data-dir', process.env.LEGALAI_DATA_DIR || '');
const masterDir = arg('master-dir', path.join(dataDir, 'LegalAIPro_MasterStorage'));
const keyHex = arg('key', process.env.LEGALAI_DB_KEY || '');

if (!dataDir) {
  console.error('لازم تحدد --data-dir (مجلد بيانات البرنامج).');
  process.exit(2);
}

const hub = shadow.readHubStore(dataDir);
const master = shadow.readMasterStore(masterDir, keyHex);
console.log(`مخزن المكتب: ${hub.file.path}`);
console.log(`  ${hub.ok ? `مقروء — ${shadow.summarizeStore(hub.store).total} سجل` : `مش مقروء — ${hub.reason}`}`);
console.log(`  ${hub.file.bytes} بايت — ${hub.file.mtime || '—'} — sha256 ${hub.file.sha256 || '—'}`);
console.log(`مخزن سطح المكتب: ${master.file.path}`);
console.log(`  ${master.ok ? `مقروء — ${shadow.summarizeStore(master.store).total} سجل` : `مش مقروء — ${master.reason}`}`);
console.log(`  ${master.file.bytes} بايت — ${master.file.mtime || '—'} — sha256 ${master.file.sha256 || '—'}`);
if (hub.ok && master.ok) {
  const diff = shadow.compareStores(hub.store, master.store);
  console.log('الفرق:');
  console.log(`  عدّادات المكتب: ${JSON.stringify(diff.counts.hub)}`);
  console.log(`  عدّادات سطح المكتب: ${JSON.stringify(diff.counts.master)}`);
  console.log(`  في المكتب بس: ${diff.onlyHubCount} — ${diff.onlyHub.slice(0, 10).join(', ') || '—'}`);
  console.log(`  في سطح المكتب بس: ${diff.onlyMasterCount} — ${diff.onlyMaster.slice(0, 10).join(', ') || '—'}`);
  console.log(`  الأحدث: ${diff.newerSide} — متطابقين: ${diff.identical ? 'أيوه' : 'لأ'}`);
} else {
  console.log(`الفرق: مش ممكن أقوله — ${!hub.ok ? `المكتب: ${hub.reason}` : `سطح المكتب: ${master.reason}`}`);
}
