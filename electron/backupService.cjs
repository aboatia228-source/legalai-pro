'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { MASTER, MANIFEST_NAME, RECOVERY_NAME, KEY_NAME, assertOutsideProfiles, fileDigest, inventory, snapshot, verifySnapshot, rebaseScannerAssets } = require('./backupSnapshot.cjs');
const { getRootKey, writeEncrypted, readEncrypted, manifestMac, wrapRecovery, unwrapRecovery } = require('./backupCrypto.cjs');
const { ensureStateRoot, tryLock, queueRestore, applyPendingRestore, statusResult, writeAtomic } = require('./backupRestore.cjs');
const winZip = require('./backupZip.cjs');
const nodeZip = winZip;
const { digestArchive } = nodeZip;
const portable = require('./portableArchive.cjs');

const KEEP_LOCAL = 3;
const KEEP_OFFSITE = 7;
const HOUR = 3600000;
const ZIP_NAME = /^LegalAI-Pro-\d{4}-\d{2}-\d{2}\.zip$/;
const ENCRYPTED_NAME = /^LegalAI-Pro-\d{4}-\d{2}-\d{2}\.zip\.enc$/;
const PORTABLE_NAME = /^LegalAI-Pro-full-\d{4}-\d{2}-\d{2}\.laip$/;
const KEEP_PORTABLE = 3;
const blank = () => ({ lastRunAt: '', lastOkAt: '', localDay: '', sizeBytes: 0, file: '', counts: null, error: '' });
const defaults = () => ({ localFolder: '', offsiteFolder: '', offsiteEnabled: false, passphraseWarningSeen: false });
const errorText = (e, fallback) => e && typeof e.message === 'string' && /[\u0600-\u06ff]/.test(e.message) && !/[\r\n]/.test(e.message) ? e.message : fallback;
const read = (name, fallback) => {
  try { return JSON.parse(fs.readFileSync(name, 'utf8')); } catch { return fallback; }
};
const dateKey = (d = new Date()) => [d.getFullYear(), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0')].join('-');
const folderAvailable = (name) => { try { return name && fs.statSync(name).isDirectory(); } catch { return false; } };

function makeBackupService({ appData, home, storage, zip = winZip, isolatedApp = false, onProgress = null, spawnChild = null }) {
  const root = ensureStateRoot(appData);
  const configPath = path.join(root, 'config.json');
  const statusPath = path.join(root, 'status.json');
  const secretPath = path.join(root, 'passphrase.dpapi');
  const systemKeyPath = path.join(root, 'archive-key.dpapi');
  const selected = new Map();
  let busy = false;
  // تنظيف المؤقتات اللي فشل: بيتسجل ويتقال، ما بيتسكتش عليه.
  const tempFailures = [];
  const dropTemp = (file) => {
    if (!file) return;
    try { fs.rmSync(file, { recursive: true, force: true }); }
    catch (e) { tempFailures.push(`${path.basename(String(file))}: ${e && (e.code || e.message)}`); }
  };
  // إلغاء النسخة الجارية: بيتشاف بين الملفات، والنسخة القديمة ما بتتلمسش.
  let cancelled = false;
  let activeChild = null;
  const cancel = () => {
    if (!busy) return { cancelled: false };
    cancelled = true;
    try { activeChild?.kill(); } catch (e) { tempFailures.push(`kill: ${e && (e.code || e.message)}`); }
    return { cancelled: true };
  };
  const cfg = () => ({ ...defaults(), ...read(configPath, {}) });
  const rawStatus = () => {
    const value = read(statusPath, {});
    return { local: { ...blank(), ...value.local }, offsite: { ...blank(), ...value.offsite }, portable: { ...blank(), ...value.portable } };
  };
  const unseal = (sealed) => storage.decryptString(sealed);
  const makeKey = () => getRootKey(systemKeyPath, storage, true);
  const readKey = () => getRootKey(systemKeyPath, storage);
  const signed = (body, expected) => manifestMac(expected === undefined ? makeKey : readKey, body, expected);
  const autoPassphrase = () => fs.existsSync(secretPath) ? unseal(fs.readFileSync(secretPath)) : undefined;

  function driveCandidates() {
    const bases = [path.join(home, 'Google Drive', 'My Drive'), path.join(home, 'Google Drive')];
    // The virtual Drive volume can be assigned a different letter in Drive for desktop.
    if (process.platform === 'win32' && !isolatedApp) {
      for (const letter of 'GHIJKLMNOPQRSTUVWXYZDEF') bases.push(`${letter}:\\My Drive`);
    }
    return [...new Set(bases)].filter(folderAvailable);
  }
  function state() {
    const config = cfg();
    const status = rawStatus();
    const last = Date.parse(status.local.lastOkAt);
    const offsiteLast = Date.parse(status.offsite.lastOkAt);
    const sameVolume = config.localFolder && path.parse(path.resolve(config.localFolder)).root.toLowerCase() === path.parse(path.resolve(appData)).root.toLowerCase();
    return {
      config: { ...config, passphraseSet: fs.existsSync(secretPath) }, status, busy,
      driveSuggestion: driveCandidates()[0] || '', sameVolume: Boolean(sameVolume),
      localUnavailable: Boolean(config.localFolder && !folderAvailable(config.localFolder)),
      offsiteUnavailable: Boolean(config.offsiteEnabled && !folderAvailable(config.offsiteFolder)),
      oldLocalCopy: !Number.isFinite(last) || Date.now() - last >= 48 * HOUR,
      oldExternalCopy: Boolean(config.offsiteEnabled && (!Number.isFinite(offsiteLast) || Date.now() - offsiteLast >= 48 * HOUR)),
      // وجهة واحدة للنسخ: المجلد اللي المستخدم اختاره. مفيش مسار افتراضي،
      // وطالما مفيش اختيار فالحالة بتقولها بصراحة بدل ما تسكت.
      destination: {
        folder: config.localFolder || '',
        chosen: Boolean(config.localFolder && folderAvailable(config.localFolder)),
        unavailable: Boolean(config.localFolder && !folderAvailable(config.localFolder)),
      },
      restore: statusResult(appData),
      cleanupWarnings: tempFailures.slice(-5),
    };
  }
  function chooseFolder(kind, folder, allowOnlyKnownDrive = false) {
    if (!['local', 'offsite'].includes(kind)) throw new Error('وجهة النسخة غير معروفة.');
    if (typeof folder !== 'string' || !folderAvailable(folder)) throw new Error('المجلد اللي اخترته مش متاح.');
    if (allowOnlyKnownDrive && !driveCandidates().includes(folder)) throw new Error('مجلد Google Drive المقترح مش متاح.');
    const resolved = assertOutsideProfiles(appData, folder);
    const control = path.relative(fs.realpathSync(root), resolved);
    if (!control || (!control.startsWith(`..${path.sep}`) && control !== '..' && !path.isAbsolute(control))) throw new Error('اختار مجلد خارج ملفات تشغيل النسخ الاحتياطي.');
    const current = cfg();
    const next = { ...current, [kind === 'local' ? 'localFolder' : 'offsiteFolder']: resolved };
    if (kind === 'offsite') next.offsiteEnabled = true;
    writeAtomic(configPath, next);
    if (current[kind === 'local' ? 'localFolder' : 'offsiteFolder'] !== resolved) {
      const status = rawStatus();
      status[kind] = blank();
      writeAtomic(statusPath, status);
    }
    return state();
  }
  function setOffsiteEnabled(enabled) {
    writeAtomic(configPath, { ...cfg(), offsiteEnabled: enabled === true });
    return state();
  }
  function setPassphrase({ passphrase, acknowledge } = {}) {
    const config = cfg();
    if (typeof passphrase !== 'string' || passphrase.length < 12 || passphrase.length > 512) throw new Error('عبارة المرور لازم تكون من ١٢ حرف على الأقل.');
    if (!config.passphraseWarningSeen && acknowledge !== true) throw new Error('اقرأ تنبيه فقدان عبارة المرور الأول.');
    if (!storage?.isEncryptionAvailable()) throw new Error('حماية مفاتيح ويندوز مش متاحة.');
    const temp = path.join(root, `passphrase-${crypto.randomUUID()}.tmp`);
    try {
      fs.writeFileSync(temp, storage.encryptString(passphrase), { flag: 'wx', mode: 0o600 });
      fs.renameSync(temp, secretPath);
    } finally { fs.rmSync(temp, { force: true }); }
    writeAtomic(configPath, { ...config, passphraseWarningSeen: true });
    return state();
  }
  function validateDestination(folder) {
    if (!folderAvailable(folder)) throw new Error('مجلد النسخة مش متاح. وصّله أو اختار مكان تاني.');
    return assertOutsideProfiles(appData, folder);
  }
  function prune(folder, keep, pattern) {
    const files = fs.readdirSync(folder, { withFileTypes: true }).filter((e) => e.isFile() && pattern.test(e.name)).map((e) => e.name).sort().reverse();
    for (const name of files.slice(keep)) fs.unlinkSync(path.join(folder, name));
  }
  /**
   * فحص الأرشيف من غير فك على القرص: بنقرا كل مدخل ونقارن بصمته بالبصمة اللي
   * اتسجلت وقت النسخ، وبنقرا البيان (manifest) ونتحقق من توقيعه.
   *
   * اللي مش بيتفحص هنا: إعادة عدّ السجلات من قاعدة البيانات جوّا الأرشيف —
   * العدّ اتعمل وقت النسخ، والبصمة بتربط الأرشيف باللقطة اللي اتعدّت. يعني
   * الأرشيف مطابق للقطة، واللقطة اتعدّت وقتها. أي فساد في البايتات بيتمسك؛
   * تعديل متعمّد في الأرشيف + البيان مع بعض ومعاه مفتاح الأرشيف مش بيتمسك
   * (لأنه ساعتها بيبقى نسخة صحيحة موقّعة بمفتاحه).
   */
  async function verifyArchive(archive, work) {
    const { digests, contents } = await digestArchive(archive, { read: [MANIFEST_NAME, RECOVERY_NAME] });
    const raw = contents.get(MANIFEST_NAME);
    if (!raw) throw new Error('النسخة مش فيها بيان — مفيش تحقق ممكن.');
    const { mac, ...manifest } = JSON.parse(raw.toString('utf8'));
    if (typeof mac !== 'string' || !signed(JSON.stringify(manifest), mac)) {
      throw new Error('مش ممكن التحقق من مصدر النسخة.');
    }
    let expected = 0;
    for (const edition of manifest.editions || []) {
      for (const file of edition.inventory?.files || []) {
        const key = `${edition.name}/${file.path}`;
        const found = digests.get(key);
        if (!found || found.sha256 !== file.sha256 || found.bytes !== file.bytes) {
          throw new Error(`الأرشيف مش مطابق للبيان: ${key}`);
        }
        expected += 1;
      }
    }
    // النسخة القابلة للنقل بتحمل ملف مفاتيح الاستعادة جوّاها كمان، فبيتحسب مع البيان.
    const extra = contents.has(RECOVERY_NAME) ? 2 : 1;
    if (digests.size !== expected + extra) throw new Error('الأرشيف فيه ملفات مش موجودة في البيان.');
    return manifest;
  }

  function createRecovery(stage, manifest, passphrase) {
    const rootKey = readKey();
    try {
      const databaseKeys = {};
      for (const edition of manifest.editions) {
        const rel = edition.name === MASTER ? KEY_NAME : `LegalAIPro_MasterStorage/${KEY_NAME}`;
        if (!edition.inventory.files.some((file) => file.path === rel)) continue;
        const keyPath = path.join(stage, edition.name, ...rel.split('/'));
        const sealed = read(keyPath, {}).enc;
        if (typeof sealed !== 'string') throw new Error('مفتاح قاعدة البيانات مش قابل للنسخ للاستعادة.');
        const unwrapped = unseal(Buffer.from(sealed, 'base64'));
        if (!/^[a-fA-F0-9]{64}$/.test(unwrapped)) throw new Error('مفتاح قاعدة البيانات غير صالح.');
        databaseKeys[`${edition.name}/${rel}`] = { sealed, key: unwrapped };
      }
      const recovery = wrapRecovery(passphrase, { archiveRoot: rootKey.toString('hex'), databaseKeys });
      fs.writeFileSync(path.join(stage, RECOVERY_NAME), JSON.stringify(recovery), { flag: 'wx', mode: 0o600 });
    } finally { rootKey.fill(0); }
  }
  function rekeyPortableStage(stage, passphrase) {
    const escrow = unwrapRecovery(passphrase, read(path.join(stage, RECOVERY_NAME), {}));
    if (!/^[a-fA-F0-9]{64}$/.test(escrow.archiveRoot) || !escrow.databaseKeys || typeof escrow.databaseKeys !== 'object') {
      throw new Error('مفاتيح استعادة النسخة غير صالحة.');
    }
    const unsealEscrow = (sealed) => {
      const entry = Object.values(escrow.databaseKeys).find((row) => row && row.sealed === sealed.toString('base64'));
      if (entry && /^[a-fA-F0-9]{64}$/.test(entry.key)) return entry.key;
      return unseal(sealed);
    };
    const authenticateEscrow = (body, expected) => manifestMac(() => Buffer.from(escrow.archiveRoot, 'hex'), body, expected);
    const manifest = verifySnapshot(stage, unsealEscrow, authenticateEscrow, { recovery: true });
    for (const edition of manifest.editions) {
      const rel = edition.name === MASTER ? KEY_NAME : `LegalAIPro_MasterStorage/${KEY_NAME}`;
      if (!edition.inventory.files.some((f) => f.path === rel)) continue;
      const file = path.join(stage, edition.name, ...rel.split('/'));
      const original = read(file, {});
      const recovered = unsealEscrow(Buffer.from(original.enc || '', 'base64'));
      writeAtomic(file, { ...original, enc: storage.encryptString(recovered).toString('base64') });
      edition.inventory = inventory(path.join(stage, edition.name));
    }
    fs.rmSync(path.join(stage, RECOVERY_NAME));
    writeAtomic(path.join(stage, MANIFEST_NAME), { ...manifest, mac: signed(JSON.stringify(manifest)) });
    return verifySnapshot(stage, unseal, signed);
  }
  /**
   * النسخة بتتنفذ في عملية منفصلة: العملية الرئيسية ما بتعملش أي شغل تقيل،
   * فالنافذة بتفضل عايشة، والتقدّم بيوصل، والإلغاء بيقتل العملية ويمسح المؤقتات.
   */
  async function runLocalInChild({ stage, outPath, work }) {
    const keys = {};
    for (const name of BACKUP_FOLDERS) {
      const keyFile = path.join(appData, name, name === MASTER ? '' : 'LegalAIPro_MasterStorage', KEY_NAME);
      try {
        const { enc } = JSON.parse(fs.readFileSync(keyFile, 'utf8'));
        if (typeof enc !== 'string' || !enc) continue;
        keys[enc] = unseal(Buffer.from(enc, 'base64'));
      } catch (e) { tempFailures.push(`key ${name}: ${e && (e.code || e.message)}`); }
    }
    const archiveKeyHex = makeKey().toString('hex');
    const child = spawnChild();
    let result = null;
    let failure = null;
    let buffer = '';
    const done = new Promise((resolve) => {
      child.stdout.setEncoding('utf8');
      child.stdout.on('data', (chunk) => {
        buffer += chunk;
        let index;
        while ((index = buffer.indexOf('\n')) >= 0) {
          const line = buffer.slice(0, index).trim();
          buffer = buffer.slice(index + 1);
          if (!line) continue;
          let message;
          try { message = JSON.parse(line); } catch { continue; }
          if (message.type === 'progress') onProgress?.(message);
          else if (message.type === 'result') result = message;
          else if (message.type === 'error') failure = message.message || 'النسخة ما كملتش.';
        }
      });
      child.on('error', (error) => { failure = String((error && error.message) || error); resolve(); });
      child.on('exit', (code) => { if (!result && !failure) failure = `عملية النسخة خرجت بكود ${code}.`; resolve(); });
    });
    child.stdin.end(JSON.stringify({ appData, stage, outPath, work, keys, archiveKeyHex }));
    activeChild = child;
    try { await done; } finally { activeChild = null; }
    if (cancelled) throw new Error('اتلغت النسخة. مفيش ملف اتحفظ، والنسخة القديمة زي ما هي.');
    if (failure) throw new Error(failure);
    if (!result) throw new Error('النسخة ما رجّعتش نتيجة.');
    return result;
  }

  async function run({ force = false, expectedCounts = {} } = {}) {
    if (busy) return state();
    cancelled = false;
    const config = cfg();
    if (!config.localFolder) {
      const status = rawStatus();
      status.local.error = 'مفيش مجلد مختار، فالنسخة اليومية مش بتتعمل. اختار مجلد النسخ الأول.';
      writeAtomic(statusPath, status);
      return state();
    }
    const status = rawStatus();
    const today = dateKey();
    if (!force && status.local.localDay === today && (!config.offsiteEnabled || status.offsite.localDay === today)) return state();
    const unlock = tryLock(root);
    if (!unlock) return state();
    busy = true;
    const stamp = new Date().toISOString();
    let work;
    try { work = fs.mkdtempSync(path.join(root, 'work-')); }
    catch (e) { busy = false; unlock(); throw e; }
    const name = `LegalAI-Pro-${today}.zip`;
    let localPath;
    let localTemporary;
    let offsiteTemporary;
    try {
      status.local.lastRunAt = stamp;
      const folder = validateDestination(config.localFolder);
      localPath = path.join(folder, name);
      if (force || status.local.localDay !== today || !fs.existsSync(localPath)) {
        const stage = fs.mkdtempSync(path.join(work, 'stage-'));
        localTemporary = path.join(folder, `${name}.pending-${crypto.randomUUID()}`);
        let bytes;
        let verification;
        if (spawnChild) {
          const childResult = await runLocalInChild({ stage, outPath: localTemporary, work });
          bytes = childResult.bytes;
          verification = { editions: childResult.editions };
        } else {
          // Compare the verified primary store separately from browser profile mirrors; do not double-count sync copies.
          await snapshot(appData, stage, unseal, expectedCounts, signed, {
            onProgress: (p) => onProgress?.(p),
            shouldCancel: () => Boolean(cancelled),
          });
          bytes = await zip.zipFromDirectory(stage, localTemporary);
          verification = await verifyArchive(localTemporary, work);
        }
        fs.renameSync(localTemporary, localPath);
        localTemporary = undefined;
        status.local = { ...status.local, lastOkAt: stamp, localDay: today, sizeBytes: bytes, file: name,
          counts: verification.editions.find((f) => f.name === MASTER)?.counts ?? verification.editions.find((f) => f.counts)?.counts ?? null, error: '' };
        try { prune(folder, KEEP_LOCAL, ZIP_NAME); } catch { status.local.error = 'النسخة سليمة، لكن حذف النسخ القديمة ما كملش.'; }
      }
    } catch (e) {
      if (cancelled) {
        // إلغاء مقصود مش عطل: بيقول اتلغت، وما بيسيبش ملف نصه مكتوب.
        status.local.error = 'اتلغت النسخة. مفيش ملف اتحفظ، والنسخة القديمة زي ما هي.';
        if (localTemporary) dropTemp(localTemporary);
        localTemporary = undefined;
      } else {
        status.local.error = errorText(e, 'النسخ أو التحقق ما كملش. آخر نسخة سليمة لسه موجودة.');
      }
      localPath = undefined;
    }
    try {
      if (config.offsiteEnabled && localPath) {
        status.offsite.lastRunAt = stamp;
        const folder = validateDestination(config.offsiteFolder);
        const encryptedName = `${name}.enc`;
        offsiteTemporary = path.join(folder, `${encryptedName}.pending-${crypto.randomUUID()}`);
        const passphrase = autoPassphrase();
        let archiveForEncryption = localPath;
        if (passphrase) {
          const portable = fs.mkdtempSync(path.join(work, 'portable-'));
          await zip.expandZipSafely(localPath, portable);
          createRecovery(portable, verifySnapshot(portable, unseal, signed), passphrase);
          archiveForEncryption = path.join(work, 'portable.zip');
          await zip.zipFromDirectory(portable, archiveForEncryption);
        }
        const bytes = await writeEncrypted(archiveForEncryption, offsiteTemporary, { makeRootKey: makeKey, passphrase });
        const check = path.join(work, 'offsite-check.zip');
        await readEncrypted(offsiteTemporary, check, { readRootKey: readKey, passphrase });
        if (fileDigest(archiveForEncryption).sha256 !== fileDigest(check).sha256) throw new Error('النسخة المشفرة مش مطابقة للنسخة المراجعة.');
        fs.renameSync(offsiteTemporary, path.join(folder, encryptedName));
        offsiteTemporary = undefined;
        status.offsite = { ...status.offsite, lastOkAt: stamp, localDay: today, sizeBytes: bytes, file: encryptedName, error: '' };
        try { prune(folder, KEEP_OFFSITE, ENCRYPTED_NAME); } catch { status.offsite.error = 'الملف المشفر سليم، لكن حذف النسخ الخارجية القديمة ما كملش.'; }
      }
    } catch (e) { status.offsite.error = errorText(e, 'النسخة المشفرة ما اتحفظتش في المجلد المختار.'); }
    finally {
      busy = false;
      for (const file of [localTemporary, offsiteTemporary, work]) dropTemp(file);
      try { writeAtomic(statusPath, status); } finally { unlock(); }
    }
    return state();
  }
  /**
   * النسخة الكاملة المشفرة بعبارة المرور (بيانات + مستندات السكانر).
   *
   * الفرق عن نسخة Google Drive: عبارة المرور بتيجي من الشاشة كل مرة، وما
   * بتتخزنش في أي صورة — لا مشفرة بحساب ويندوز ولا غيرها. يعني الملف بيفتح
   * على أي جهاز وحساب ويندوز تاني بالعبارة وحدها، والبرنامج نفسه مش قادر
   * يفتحه من غيرها.
   */
  async function runPortable({ passphrase, force = false } = {}) {
    if (busy) throw new Error('استنى لحد ما النسخة الحالية تخلص.');
    if (typeof passphrase !== 'string' || passphrase.length < 12 || passphrase.length > 512) {
      throw new Error('عبارة المرور لازم تكون من ١٢ حرف على الأقل، وهي اللي بتفتح النسخة على أي جهاز.');
    }
    const config = cfg();
    // وجهة واحدة: المجلد اللي المستخدم اختاره بنفسه. مفيش مسار افتراضي، ومفيش
    // كتابة في أي مكان تاني لو المجلد مش موجود.
    if (!config.localFolder) throw new Error('مفيش مجلد للنسخة الكاملة. اختار المجلد الأول، ومفيش نسخة بتتعمل لحد ما تختار.');
    if (!folderAvailable(config.localFolder)) throw new Error('مجلد النسخة الكاملة مش متاح (اتحذف أو القرص مش موصول). وصّله أو اختار مجلد تاني.');
    cancelled = false;
    const unlock = tryLock(root);
    if (!unlock) throw new Error('فيه نسخة أو استعادة تانية شغالة.');
    busy = true;
    const status = rawStatus();
    const today = dateKey();
    const stamp = new Date().toISOString();
    const name = `LegalAI-Pro-full-${today}.laip`;
    let work;
    try { work = fs.mkdtempSync(path.join(root, 'portable-work-')); }
    catch (e) { busy = false; unlock(); throw e; }
    let pending;
    try {
      status.portable.lastRunAt = stamp;
      const folder = validateDestination(config.localFolder);
      const plain = path.join(work, 'plain.zip');
      const stage = fs.mkdtempSync(path.join(work, 'stage-'));
      if (spawnChild) {
        await runLocalInChild({ stage, outPath: plain, work });
      } else {
        await snapshot(appData, stage, unseal, {}, signed, {
          onProgress: (p) => { try { onProgress?.(p); } catch { /* الشاشة اتقفلت */ } },
          shouldCancel: () => Boolean(cancelled),
        });
        await zip.zipFromDirectory(stage, plain);
        await verifyArchive(plain, work);
      }
      // مفاتيح الاستعادة بتتقفل بالعبارة اللي المستخدم كتبها، مش بمفتاح الجهاز.
      const portableStage = fs.mkdtempSync(path.join(work, 'portable-'));
      await zip.expandZipSafely(plain, portableStage);
      const manifest = verifySnapshot(portableStage, unseal, signed);
      createRecovery(portableStage, manifest, passphrase);
      const portableZip = path.join(work, 'portable.zip');
      await zip.zipFromDirectory(portableStage, portableZip);
      pending = path.join(folder, `${name}.pending-${crypto.randomUUID()}`);
      await portable.seal({ zipPath: portableZip, outPath: pending, passphrase,
        onProgress: (p) => onProgress?.({ ...p, phase: 'seal' }),
        shouldCancel: () => Boolean(cancelled) });
      if (cancelled) throw new Error('اتلغت النسخة. مفيش ملف اتحفظ، والنسخة القديمة زي ما هي.');
      // تحقق من غير فك على القرص: بنفك التشفير لملف مضغوط واحد، وبنقارن
      // بصمة كل ملف بالبيان. مفيش استخراج ولا تنفيذ لأي حاجة.
      const checkZip = path.join(work, 'check.zip');
      await portable.open({ archivePath: pending, outPath: checkZip, passphrase });
      const check = await verifyArchive(checkZip, work);
      const bytes = fs.statSync(pending).size;
      const documents = (check.editions || []).reduce((sum, edition) => sum + (edition.inventory?.files || [])
        .filter((file) => String(file.path).includes('IndexedDB')).length, 0);
      fs.renameSync(pending, path.join(folder, name));
      pending = undefined;
      status.portable = { ...status.portable, lastOkAt: stamp, localDay: today, sizeBytes: bytes, file: name,
        counts: check.editions.find((f) => f.name === MASTER)?.counts ?? check.editions.find((f) => f.counts)?.counts ?? null,
        documents, error: '' };
      try { prune(folder, KEEP_PORTABLE, PORTABLE_NAME); } catch { status.portable.error = 'النسخة سليمة، لكن حذف النسخ الكاملة القديمة ما كملش.'; }
    } catch (e) {
      status.portable.error = cancelled
        ? 'اتلغت النسخة. مفيش ملف اتحفظ، والنسخة القديمة زي ما هي.'
        : errorText(e, 'النسخة الكاملة ما اتحفظتش. آخر نسخة سليمة لسه موجودة.');
      dropTemp(pending);
    } finally {
      busy = false;
      dropTemp(work);
      try { writeAtomic(statusPath, status); } finally { unlock(); }
    }
    return state();
  }

  async function inspect(archive, { passphrase } = {}) {
    if (busy) throw new Error('استنى لحد ما النسخة الحالية تخلص.');
    if (!archive || !fs.lstatSync(archive).isFile()) throw new Error('ملف النسخة مش متاح.');
    const stage = fs.mkdtempSync(path.join(root, 'incoming-'));
    const work = fs.mkdtempSync(path.join(root, 'inspect-'));
    try {
      let source = archive;
      let unlockPhrase;
      const sealedPortable = source.toLowerCase().endsWith('.laip');
      if (sealedPortable) {
        if (typeof passphrase !== 'string' || passphrase.length < 12) {
          throw new Error('النسخة الكاملة دي مشفرة بعبارة مرور. اكتب العبارة اللي عملت بيها النسخة.');
        }
        const inner = path.join(work, 'inner.zip');
        await portable.open({ archivePath: archive, outPath: inner, passphrase });
        source = inner;
        unlockPhrase = passphrase;
      }
      if (source.toLowerCase().endsWith('.zip.enc')) {
        source = path.join(work, 'recovered.zip');
        unlockPhrase = passphrase || autoPassphrase();
        await readEncrypted(archive, source, { readRootKey: readKey, passphrase: unlockPhrase });
      }
      await zip.expandZipSafely(source, stage);
      const m = source !== archive && fs.existsSync(path.join(stage, RECOVERY_NAME))
        ? rekeyPortableStage(stage, unlockPhrase)
        : verifySnapshot(stage, unseal, signed);
      for (const prior of selected.values()) fs.rmSync(prior, { recursive: true, force: true });
      selected.clear();
      const ticket = crypto.randomUUID();
      selected.set(ticket, stage);
      const documents = m.editions.reduce((sum, edition) => sum + (edition.inventory?.files || [])
        .filter((file) => String(file.path).includes('IndexedDB')).length, 0);
      return { ticket, createdAt: m.createdAt, editions: m.editions.map(({ name, counts }) => ({ name, counts })), file: path.basename(archive),
        sealed: sealedPortable, documents };
    } catch (e) {
      fs.rmSync(stage, { recursive: true, force: true });
      throw e;
    } finally { fs.rmSync(work, { recursive: true, force: true }); }
  }
  function authorizeRestore(ticket) {
    const stage = selected.get(ticket);
    if (!stage) throw new Error('اختار نسخة وافتح بياناتها الأول.');
    const unlock = tryLock(root);
    if (!unlock) throw new Error('استنى لحد ما النسخة الحالية تخلص.');
    try {
      const manifest = verifySnapshot(stage, unseal, signed);
      rebaseScannerAssets(stage, appData, manifest, unseal, signed);
      const result = queueRestore(appData, stage, unseal, signed);
      selected.delete(ticket);
      return result;
    } finally { unlock(); }
  }
  return { state, chooseFolder, setOffsiteEnabled, setPassphrase, run, runPortable, cancel, inspect, authorizeRestore,
    apply: (beforeSwap) => {
      const unlock = tryLock(root);
      if (!unlock) throw new Error('فيه نسخ أو استعادة تانية شغالة.');
      try { return applyPendingRestore(appData, unseal, signed, beforeSwap); } finally { unlock(); }
    }, dateKey };
}

module.exports = { makeBackupService, KEEP_LOCAL, KEEP_OFFSITE, dateKey };
