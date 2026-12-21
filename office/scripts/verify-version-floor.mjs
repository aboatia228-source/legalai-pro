#!/usr/bin/env node
/**
 * بوابة أرضية الإصدارات — بتشتغل جوه مسار البناء قبل أي بناء.
 *
 * بتقارن الأرضية المسجّلة (office/android/version-floor.json) بالواقع على GitHub:
 *   - قائمة إصدارات android-* لازم تتطابق بالظبط (مفيش جديد، مفيش مختفي)،
 *   - ولكل إصدار: release id واسم الأصل وبصمة الأصل لازم يتطابقوا.
 * بعدها بتتأكد إن androidVersionCode في package.json **أكبر** من أعلى رقم في الأرضية.
 *
 * أي فشل في القراءة (توكن، شبكة، rate limit، استجابة ناقصة) = فشل مغلق.
 * الاستثناء الوحيد الموثّق: أرضية فاضية + مفيش إصدارات منشورة = مفيش أرضية لسه.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { listReleases, androidReleases, primaryAsset } from './lib/github-releases.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const OFFICE = path.resolve(HERE, '..');

const argOf = (name, fallback = '') => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? String(process.argv[i + 1] || '') : fallback;
};

const repo = argOf('repo', 'aboatia228-source/legalai-pro');
const floorPath = argOf('floor', path.join(OFFICE, 'android', 'version-floor.json'));
const packagePath = argOf('package', path.join(OFFICE, 'package.json'));
const releasesJsonPath = argOf('releases-json');
const token = process.env[argOf('token-env', 'GITHUB_TOKEN')] || '';

const failures = [];
const finish = () => {
  if (failures.length) {
    console.log(`\nFAILED  ${failures.length} سبب. البوابة فشلت مغلق، والبناء مش هيكمّل.`);
    process.exit(1);
  }
  console.log('\nALL PASS  بوابة أرضية الإصدارات');
};
const fail = (message) => { failures.push(message); console.log(`FAIL  ${message}`); };
const pass = (message) => console.log(`PASS  ${message}`);

const main = async () => {
  if (!fs.existsSync(floorPath)) {
    fail(`ملف الأرضية مش موجود: ${floorPath}. من غير أرضية مفيش بناء إصدار.`);
    return finish();
  }
  const floor = JSON.parse(fs.readFileSync(floorPath, 'utf8'));
  if (floor.schema !== 1 || !Array.isArray(floor.releases) || typeof floor.highestVersionCode !== 'number') {
    fail('ملف الأرضية شكله غلط (schema/releases/highestVersionCode)');
    return finish();
  }
  if (String(floor.repo) !== String(repo)) {
    fail(`الأرضية مسجّلة لريبو تاني: «${floor.repo}» بدل «${repo}». مش هقارن أرقام من ريبو مختلف.`);
    return finish();
  }

  // التحقق من السجلات نفسها: حقول كاملة، مفيش تكرار، والرقم الأعلى محسوب
  // من السجلات مش مأخوذ من حقل مكتوب لوحده.
  const REQUIRED = ['tag', 'releaseId', 'assetName', 'assetDigest', 'assetSize', 'versionCode'];
  const seenTags = new Set();
  const seenIds = new Set();
  for (const [index, rec] of floor.releases.entries()) {
    const label = rec && rec.tag ? rec.tag : `سجل #${index}`;
    const missing = REQUIRED.filter((f) => rec == null || rec[f] === undefined || rec[f] === null || rec[f] === '');
    if (missing.length) { fail(`${label}: سجل ناقص الحقول: ${missing.join(', ')}`); continue; }
    if (!Number.isSafeInteger(rec.versionCode) || rec.versionCode <= 0) fail(`${label}: versionCode مش عدد صحيح آمن موجب (${rec.versionCode})`);
    if (!Number.isSafeInteger(Number(rec.releaseId)) || Number(rec.releaseId) <= 0) fail(`${label}: releaseId مش عدد صحيح آمن موجب (${rec.releaseId})`);
    if (!Number.isSafeInteger(rec.assetSize) || rec.assetSize <= 0) fail(`${label}: assetSize مش عدد صحيح آمن موجب (${rec.assetSize})`);
    if (seenTags.has(rec.tag)) fail(`${label}: التاج مكرر في الأرضية`);
    if (seenIds.has(Number(rec.releaseId))) fail(`${label}: release id مكرر في الأرضية (${rec.releaseId})`);
    seenTags.add(rec.tag);
    seenIds.add(Number(rec.releaseId));
    if (!/^sha256:[0-9a-f]{64}$/.test(String(rec.assetDigest))) fail(`${label}: بصمة الأصل مش sha256 كاملة`);
  }
  const maxFromRecords = floor.releases.reduce((max, rec) => (
    Number.isInteger(rec?.versionCode) ? Math.max(max, rec.versionCode) : max
  ), 0);
  if (maxFromRecords !== floor.highestVersionCode) {
    fail(`highestVersionCode في الأرضية (${floor.highestVersionCode}) مش مساوي أعلى versionCode في السجلات (${maxFromRecords}). الأرضية متلاعب فيها أو قديمة.`);
  }
  if (floor.releases.length === 0 && floor.highestVersionCode !== 0) {
    fail(`أرضية فاضية بس highestVersionCode = ${floor.highestVersionCode} بدل 0`);
  }
  if (failures.length) return finish();
  const pkg = JSON.parse(fs.readFileSync(packagePath, 'utf8'));
  const code = Number(pkg.androidVersionCode);

  if (!releasesJsonPath && !token) {
    fail('التوكن مش متاح (GITHUB_TOKEN): البوابة مش هتعدّي من غير قراءة الواقع.');
    return finish();
  }
  let releases;
  try {
    releases = await listReleases({ repo, token, releasesJson: releasesJsonPath ? fs.readFileSync(releasesJsonPath, 'utf8') : null });
  } catch (err) {
    fail(`قراءة الإصدارات فشلت: ${err.message}`);
    return finish();
  }
  const live = androidReleases(releases);

  // تكرار في الاستجابة الحية نفسها: تاجين متطابقين، أو أصلين بنفس الاسم في إصدار واحد.
  const liveTags = new Map();
  for (const rel of live) {
    const tag = String(rel.tag_name);
    liveTags.set(tag, (liveTags.get(tag) || 0) + 1);
    const assets = Array.isArray(rel.assets) ? rel.assets : [];
    const names = assets.map((a) => String(a.name));
    const dupNames = names.filter((n, i) => names.indexOf(n) !== i);
    if (dupNames.length) fail(`${tag}: استجابة GitHub فيها أكتر من أصل بنفس الاسم: ${[...new Set(dupNames)].join(', ')}`);
    if (!Number.isSafeInteger(Number(rel.id)) || Number(rel.id) <= 0) fail(`${tag}: release id مش عدد صحيح آمن موجب (${rel.id})`);
  }
  for (const [tag, count] of liveTags) {
    if (count > 1) fail(`استجابة GitHub فيها ${count} إصدار بنفس التاج: ${tag}. مش هقارن على بيانات ملتبسة.`);
  }

  if (floor.releases.length === 0 && live.length === 0) {
    pass('مفيش إصدارات android-* منشورة ولا في الأرضية: مفيش أرضية لسه، والحالة موثّقة.');
  } else if (floor.releases.length === 0 && live.length > 0) {
    fail(`الأرضية فاضية والريبو فيه ${live.length} إصدار منشور. لازم المدقّق يشتغل قبل البناء.`);
  } else {
    const floorByTag = new Map(floor.releases.map((r) => [r.tag, r]));
    const liveByTag = new Map(live.map((r) => [r.tag_name, r]));

    for (const tag of liveByTag.keys()) {
      if (!floorByTag.has(tag)) fail(`إصدار جديد مش في الأرضية: ${tag}. لازم المدقّق يشتغل ويحدّث الأرضية قبل أي بناء.`);
    }
    for (const tag of floorByTag.keys()) {
      if (!liveByTag.has(tag)) fail(`إصدار مسجّل في الأرضية مش موجود على GitHub: ${tag}. الأرضية مش مطابقة للواقع.`);
    }
    for (const [tag, recorded] of floorByTag) {
      const rel = liveByTag.get(tag);
      if (!rel) continue;
      const asset = primaryAsset(rel);
      if (!asset) { fail(`${tag}: مفيش أصل APK على GitHub`); continue; }
      if (Number(recorded.releaseId) !== Number(rel.id)) fail(`${tag}: release id اتغيّر (${recorded.releaseId} → ${rel.id})`);
      if (String(recorded.assetName) !== String(asset.name)) fail(`${tag}: اسم الأصل اتغيّر (${recorded.assetName} → ${asset.name})`);
      if (Number(recorded.assetSize) !== Number(asset.size)) {
        fail(`${tag}: حجم الأصل اتغيّر (المسجّل ${recorded.assetSize} والحي ${asset.size}). الأصل نفسه اتبدّل.`);
      }
      if (String(recorded.assetDigest) !== String(asset.digest)) {
        fail(`${tag}: بصمة الأصل اتغيّرت (${recorded.assetDigest} → ${asset.digest}). الأصل نفسه اتبدّل.`);
      }
      if (!Number.isInteger(recorded.versionCode)) fail(`${tag}: versionCode في الأرضية مش رقم صحيح`);
    }
    if (failures.length === 0) {
      pass(`الأرضية مطابقة للواقع: ${floorByTag.size} إصدار، أعلى versionCode = ${floor.highestVersionCode}`);
    }
  }

  if (failures.length === 0) {
    if (!Number.isInteger(code) || code <= 0) fail(`androidVersionCode في package.json مش رقم صحيح: ${pkg.androidVersionCode}`);
    else if (code <= floor.highestVersionCode) {
      fail(`androidVersionCode = ${code} أقل من أو يساوي أعلى رقم منشور ${floor.highestVersionCode}. النسخة دي مش هتنزل فوق اللي على التليفون.`);
    } else {
      pass(`androidVersionCode = ${code} أعلى من أعلى رقم منشور ${floor.highestVersionCode}`);
    }
  }

  finish();
};

main().catch((err) => {
  console.log(`FAIL  خطأ غير متوقع في البوابة: ${err && err.message}`);
  process.exit(1);
});
