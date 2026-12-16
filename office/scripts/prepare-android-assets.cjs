#!/usr/bin/env node
'use strict';
/**
 * نسخة الأندرويد مش محتاجة كوربس المساعد.
 *
 * بناء الأندرويد بيفك ضغط أي ملف `.gz` في الـassets ويحطه في الحزمة بنفس
 * الاسم من غير `.gz`، فكوربس المساعد (18.6 ميجا مضغوط → 117 ميجا JSON) كان
 * بيضاعف حجم الـAPK من 22 لـ41 ميجا من غير أي فايدة على التليفون:
 * المساعد بيشتغل على جهاز المكتب، والشاشة اللي على التليفون بتقرا كوربس
 * المكتبة (library-corpus) بس.
 *
 * بيتشغّل بعد `cap sync android` وقبل gradle. لو كوربس المكتبة مش موجود
 * بيقف بخطأ، لأن مكتبة التليفون ساعتها تبقى فاضية.
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const DATA = path.join(ROOT, 'android', 'app', 'src', 'main', 'assets', 'public', 'data');

const removable = [
  path.join(DATA, 'assistant-corpus.json.gz'),
  path.join(DATA, 'assistant-corpus.json'),
];

let removed = 0;
for (const file of removable) {
  if (!fs.existsSync(file)) continue;
  fs.rmSync(file);
  removed += 1;
  console.log(`[android-assets] removed ${path.relative(ROOT, file)}`);
}
if (!removed) console.log('[android-assets] assistant corpus not in the Android assets — nothing to remove');

const libraryCorpus = path.join(DATA, 'library-corpus.json.gz');
if (!fs.existsSync(libraryCorpus)) {
  console.error('[android-assets] MISSING library-corpus.json.gz — the phone library would be empty. Build stopped.');
  process.exit(1);
}
console.log('[android-assets] library corpus present');
