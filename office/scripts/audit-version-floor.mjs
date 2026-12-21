#!/usr/bin/env node
/**
 * مدقّق أرضية الإصدارات: بيبني ملف الأرضية من الواقع، مش من رقم مكتوب بإيد.
 *
 * لكل Release تاجها بيبدأ بـandroid-:
 *   - بياخد release id واسم الأصل وبصمة الأصل (digest) من GitHub API،
 *   - بينزّل الأصل (APK) ويحسب sha256 بنفسه، وبيقارنه بالبصمة اللي GitHub قالها،
 *   - بيقرا versionCode/versionName من جوه الـAPK (AndroidManifest.xml، AXML).
 * لو أي خطوة فشلت (شبكة، توكن، بصمة مش مطابقة، قراءة الـAPK) الملف **مش بيتكتب**
 * والأمر بيرجع بكود فشل. مفيش كتابة جزئية ولا رقم مستنتج من اسم.
 *
 * الاستخدام:
 *   GITHUB_TOKEN=... node scripts/audit-version-floor.mjs
 *   node scripts/audit-version-floor.mjs --releases-json fixture.json --asset-dir /tmp/apks --out /tmp/floor.json
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { listReleases, androidReleases, primaryAsset } from './lib/github-releases.mjs';
import { readApkVersion } from './lib/apk-version.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const OFFICE = path.resolve(HERE, '..');

const argOf = (name, fallback = '') => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? String(process.argv[i + 1] || '') : fallback;
};

const repo = argOf('repo', 'aboatia228-source/legalai-pro');
const outPath = argOf('out', path.join(OFFICE, 'android', 'version-floor.json'));
const releasesJsonPath = argOf('releases-json');
const assetDir = argOf('asset-dir');
const token = process.env[argOf('token-env', 'GITHUB_TOKEN')] || '';

const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');

/** كتابة ذرّية: ملف مؤقت ثم rename، فالملف السابق ما يتلفش لو الكتابة اتقطعت. */
const writeFloorAtomic = (target, floor) => {
  const tmpPath = `${target}.tmp-${process.pid}`;
  fs.writeFileSync(tmpPath, `${JSON.stringify(floor, null, 2)}\n`);
  fs.renameSync(tmpPath, target);
};

const die = (message) => {
  console.error(`FAIL  ${message}`);
  console.error('FAIL  ملف الأرضية ما اتكتبش. البوابة هتفضل على آخر أرضية موثّقة.');
  process.exit(1);
};

const main = async () => {
  if (!releasesJsonPath && !token) die('التوكن مش متاح (GITHUB_TOKEN): المدقّق مش هيقرا من GitHub من غيره.');

  const releasesJson = releasesJsonPath ? fs.readFileSync(releasesJsonPath, 'utf8') : null;
  let releases;
  try {
    releases = await listReleases({ repo, token, releasesJson });
  } catch (err) {
    die(`قراءة الإصدارات من GitHub فشلت: ${err.message}`);
  }

  const android = androidReleases(releases);
  if (android.length === 0) {
    const floor = {
      schema: 1,
      repo,
      generatedAt: new Date().toISOString(),
      generatedBy: 'office/scripts/audit-version-floor.mjs',
      versionSource: 'AndroidManifest.xml داخل الـAPK (AXML) — versionCode',
      note: 'مفيش إصدارات android-* منشورة على الريبو لحد وقت التدقيق',
      highestVersionCode: 0,
      releases: [],
    };
    writeFloorAtomic(outPath, floor);
    console.log('PASS  مفيش إصدارات android-* منشورة. اتكتبت أرضية فاضية موثّقة.');
    return;
  }

  // تكرار أو التباس في الاستجابة الحية = توقف، مش أرضية مبنية على بيانات مشكوك فيها.
  const tagCounts = new Map();
  const idCounts = new Map();
  for (const rel of android) {
    const tag = String(rel.tag_name);
    tagCounts.set(tag, (tagCounts.get(tag) || 0) + 1);
    idCounts.set(Number(rel.id), (idCounts.get(Number(rel.id)) || 0) + 1);
    if (!Number.isSafeInteger(Number(rel.id)) || Number(rel.id) <= 0) die(`${tag}: release id مش عدد صحيح آمن موجب (${rel.id})`);
    const names = (Array.isArray(rel.assets) ? rel.assets : []).map((a) => String(a.name));
    const dup = names.filter((n, i) => names.indexOf(n) !== i);
    if (dup.length) die(`${tag}: أكتر من أصل بنفس الاسم في الإصدار: ${[...new Set(dup)].join(', ')}`);
  }
  for (const [tag, count] of tagCounts) {
    if (count > 1) die(`الاستجابة فيها ${count} إصدار بنفس التاج ${tag}: البيانات ملتبسة.`);
  }
  for (const [id, count] of idCounts) {
    if (count > 1) die(`الاستجابة فيها ${count} إصدار بنفس الـrelease id (${id}): البيانات ملتبسة، مش هكتب أرضية.`);
  }

  const records = [];
  const queue = [...android];
  const worker = async () => {
  while (queue.length) {
    const release = queue.shift();
    const asset = primaryAsset(release);
    if (!asset) die(`الإصدار ${release.tag_name} مالوش أصل APK.`);
    let bytes;
    if (assetDir) {
      const local = path.join(assetDir, asset.name);
      if (!fs.existsSync(local)) die(`مفيش ملف محلي للأصل ${asset.name} في ${assetDir}`);
      bytes = fs.readFileSync(local);
    } else {
      try {
        const res = await fetch(asset.browser_download_url || asset.url, {
          headers: { Authorization: `Bearer ${token}`, Accept: 'application/octet-stream' },
          signal: AbortSignal.timeout(120000),
        });
        if (!res.ok) die(`تنزيل ${asset.name} فشل: HTTP ${res.status}`);
        bytes = Buffer.from(await res.arrayBuffer());
      } catch (err) {
        die(`تنزيل ${asset.name} فشل: ${err.message}`);
      }
    }
    const digest = sha256(bytes);
    const liveSize = Number(asset.size);
    if (!Number.isSafeInteger(liveSize) || liveSize <= 0) {
      die(`${asset.name}: الحجم اللي راجع من GitHub مش عدد صحيح آمن موجب (${asset.size})`);
    }
    if (bytes.length !== liveSize) {
      die(`${asset.name}: الحجم المنزّل (${bytes.length}) مش مطابق لحجم الأصل على GitHub (${liveSize}).`);
    }
    const declared = String(asset.digest || '');
    // بصمة المصدر إلزامية: لو GitHub مابلّغش عن بصمة صالحة، المدقّق بيقف.
    // البصمة اللي بحسبها أنا لوحدي مش بديل عن بصمة المصدر.
    if (!/^sha256:[0-9a-f]{64}$/.test(declared)) {
      die(`الأصل ${asset.name} مالوش بصمة sha256 صالحة من GitHub (المستلم: «${declared || 'فاضي'}»). مش هكتب أرضية ببصمة محسوبة محليًا بس.`);
    }
    if (declared.slice(7) !== digest) {
      die(`بصمة ${asset.name} مش مطابقة: GitHub قال ${declared.slice(7)} والمحسوب ${digest}`);
    }
    let version;
    try {
      version = readApkVersion(bytes);
    } catch (err) {
      die(`قراءة النسخة من ${asset.name} فشلت: ${err.message}`);
    }
    if (!Number.isSafeInteger(version.versionCode) || version.versionCode <= 0) {
      die(`${asset.name}: versionCode المستخرج مش عدد صحيح آمن موجب (${version.versionCode})`);
    }
    if (!Number.isSafeInteger(Number(release.id)) || Number(release.id) <= 0) {
      die(`${release.tag_name}: release id مش عدد صحيح آمن موجب (${release.id})`);
    }
    if (!Number.isSafeInteger(bytes.length) || bytes.length <= 0) {
      die(`${asset.name}: حجم الأصل مش عدد صحيح آمن موجب (${bytes.length})`);
    }
    records.push({
      tag: release.tag_name,
      releaseId: release.id,
      publishedAt: release.published_at || null,
      assetName: asset.name,
      assetSize: liveSize,
      assetDigest: `sha256:${digest}`,
      versionCode: version.versionCode,
      versionName: version.versionName,
    });
    console.log(`PASS  ${release.tag_name}: vc${version.versionCode} (${version.versionName}) — ${asset.name} — sha256 ${digest.slice(0, 12)}…`);
  }
  };
  // ٤ تنزيلات متوازية: أسرع من التتابع، وأقل من إننا نضرب GitHub بـ16 طلب مرة واحدة.
  await Promise.all([worker(), worker(), worker(), worker()]);

  records.sort((a, b) => a.versionCode - b.versionCode || String(a.tag).localeCompare(String(b.tag)));
  const floor = {
    schema: 1,
    repo,
    generatedAt: new Date().toISOString(),
    generatedBy: 'office/scripts/audit-version-floor.mjs',
    versionSource: 'AndroidManifest.xml داخل الـAPK (AXML) — versionCode',
    highestVersionCode: records.reduce((max, r) => Math.max(max, r.versionCode), 0),
    releases: records,
  };
  writeFloorAtomic(outPath, floor);
  console.log(`PASS  الأرضية اتكتبت: ${records.length} إصدار، أعلى versionCode = ${floor.highestVersionCode}`);
  console.log(`PASS  الملف: ${outPath}`);
};

main().catch((err) => die(`خطأ غير متوقع: ${err && err.message}`));
