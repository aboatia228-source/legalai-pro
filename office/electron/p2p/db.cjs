const SHARED = require('../../shared/ui-strings.json');
const S = require('../strings.cjs');
/**
 * ==============================================================================
 * LegalAI Pro - Real Production Persistent Database & Storage Engine (CommonJS)
 * ==============================================================================
 */

const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const { getSafeStorage } = require('./cryptoManager.cjs');
const {
  toEpochMs,
  toIsoTimestamp,
  recordFingerprint,
  normalizeClientRecord,
  normalizeCaseRecord,
  normalizeSessionRecord,
  normalizeArchiveRecord,
  normalizeDocumentRecord,
  normalizeExecutionRecord,
  normalizeBorrowRecord,
  normalizeNoteRecord,
  normalizeAudioNoteRecord,
  normalizeFieldExpenseRecord,
  normalizeReviewCaseRecord,
  sortByUpdatedDesc,
  sortSessionsByDateDesc,
} = require('./normalizer.cjs');

// Collections added for Android <-> Desktop parity.
// [state table, entity type used in tombstones / approvals, normalizer]
const EXTRA_COLLECTIONS = [
  ['executions', 'execution', normalizeExecutionRecord],
  ['borrowings', 'borrow', normalizeBorrowRecord],
  ['notes', 'note', normalizeNoteRecord],
  ['audio_notes', 'audio_note', normalizeAudioNoteRecord],
  ['review_cases', 'review_case', normalizeReviewCaseRecord],
];
const EXTRA_NORMALIZER_BY_TYPE = Object.fromEntries(EXTRA_COLLECTIONS.map(([, t, fn]) => [t, fn]));
const EXTRA_TABLE_BY_TYPE = Object.fromEntries(EXTRA_COLLECTIONS.map(([c, t]) => [t, c]));
const APP_BACKUP_FOLDER_NAME = 'النسخ الاحتياطية لتطبيق LegalAI Pro';
const MAX_LOCAL_BACKUPS = 2;

// ---------------------------------------------------------------------------
// Encryption at rest (database + trusted devices/tokens)
// File layout: MAGIC(8) | IV(12) | GCM tag(16) | ciphertext. Legacy plaintext JSON is still readable
// and is migrated automatically the first time the OS keystore is available.
// ---------------------------------------------------------------------------
const ENC_MAGIC = Buffer.from('LAIPENC1', 'utf8');

function isEncryptedBuffer(buf) {
  return Buffer.isBuffer(buf) && buf.length > ENC_MAGIC.length + 28 && buf.subarray(0, ENC_MAGIC.length).equals(ENC_MAGIC);
}

function encryptWithKey(plainText, key) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const ct = Buffer.concat([cipher.update(plainText, 'utf8'), cipher.final()]);
  return Buffer.concat([ENC_MAGIC, iv, cipher.getAuthTag(), ct]);
}

function decryptWithKey(buf, key) {
  const o = ENC_MAGIC.length;
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, buf.subarray(o, o + 12));
  decipher.setAuthTag(buf.subarray(o + 12, o + 28));
  return Buffer.concat([decipher.update(buf.subarray(o + 28)), decipher.final()]).toString('utf8');
}

// Constant-time comparison for bearer tokens (avoids timing side channels).
function safeTokenEqual(a, b) {
  const x = Buffer.from(String(a || ''), 'utf8');
  const y = Buffer.from(String(b || ''), 'utf8');
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

/**
 * نفس قاعدة src/core/authority/validate.ts: السجل لازم يكون كائن وله معرّف نصي.
 * هنا كخط دفاع تاني عند الحفظ، لأن ده آخر مكان قبل القرص.
 */
function collectRejectedRecords(data) {
  const rejected = [];
  if (!data || typeof data !== 'object') return rejected;
  for (const [key, value] of Object.entries(data)) {
    if (!Array.isArray(value)) continue;
    for (const row of value) {
      if (!row || typeof row !== 'object' || Array.isArray(row)) { rejected.push({ collection: key, reason: 'not-an-object' }); continue; }
      if (row.id === undefined || row.id === null) { rejected.push({ collection: key, reason: 'missing-id' }); continue; }
      if (typeof row.id !== 'string' || !row.id.trim()) { rejected.push({ collection: key, reason: 'bad-id' }); }
    }
  }
  return rejected;
}

class RealDatabaseEngine {
  constructor(customStorageDir) {
    const baseDir = customStorageDir || 
      process.env.APPDATA || 
      (process.platform === 'darwin'
        ? path.join(os.homedir(), 'Library', 'Application Support')
        : path.join(os.homedir(), '.local', 'share'));

    this.storageDir = path.join(baseDir, 'LegalAIPro_MasterStorage');
    this.backupsDir = path.join(this.storageDir, 'Backups');
    this.dbFilePath = path.join(this.storageDir, 'legal_office_database.json');
    this.keysFilePath = path.join(this.storageDir, 'desktop_ec_identity.json');
    this.trustedDevicesPath = path.join(this.storageDir, 'trusted_devices.json');
    this.logFilePath = path.join(this.storageDir, 'system_audit.log.jsonl');
    this.dataKeyPath = path.join(this.storageDir, 'db_data_key.json');
    this._dataKey = null;
    this.locked = false; // true => encrypted data exists but cannot be decrypted right now; saving is refused
    this.lockedReason = null; // سبب القفل، بيظهر في رسالة عربية للمستخدم
    this.keyError = null; // سبب تعذر استخدام مفتاح التشفير (لو حصل)
    this.lastWriteError = null; // آخر خطأ كتابة على القرص، بيرجع مع فشل الاستعادة
    this._needsEncryptionMigration = false;

    this.state = {
      cases: {},
      sessions: {},
      clients: {},
      archive: {},
      documents: {},
      poa_documents: {},
      finance_transactions: {},
      executions: {},
      borrowings: {},
      notes: {},
      audio_notes: {},
      review_cases: {},
      tombstones: {},
      trusted_devices: [],
      pending_approvals: [],
      nonces: {},
      settings: {
        office_name: SHARED.t02,
        version: '2.0.0',
        last_sync: new Date().toISOString(),
        mesh_config: {
          meshIp: '100.64.0.1',
          port: 5050,
          bindMode: 'all',
          requireApproval: true,
          autoBackupHours: 24,
          lastAutoBackupAt: null,
        },
      },
    };

    this.isInitialized = false;
    this._autoBackupTimer = null;
    this.init();
  }

  /** Returns the 32-byte data key, creating+sealing it with the OS keystore on first use. Null if unavailable. */
  _getDataKey() {
    if (this._dataKey) return this._dataKey;
    // السيرفر المدمج (hub) بيشتغل كعملية Node منفصلة عن Electron، فمفيش عنده
    // safeStorage. العملية الأم بتفك المفتاح وتبعته في البيئة، فالعمليتين بيتعاملوا
    // مع نفس قاعدة البيانات المشفّرة بدل ما واحدة تقفلها والتانية تكتب نص عادي.
    const envKey = String(process.env.LEGALAI_DB_KEY || '').trim();
    if (/^[0-9a-f]{64}$/i.test(envKey)) {
      this._dataKey = Buffer.from(envKey, 'hex');
      return this._dataKey;
    }
    const ss = getSafeStorage();
    if (!ss) return null;
    if (fs.existsSync(this.dataKeyPath)) {
      // Never silently replace an existing key: that would orphan the encrypted data.
      try {
        const rec = JSON.parse(fs.readFileSync(this.dataKeyPath, 'utf8'));
        this._dataKey = Buffer.from(ss.decryptString(Buffer.from(rec.enc, 'base64')), 'hex');
        this.keyError = null;
        return this._dataKey;
      } catch (err) {
        // مفتاح موجود لكن ويندوز مش قادر يفكّه (حساب ويندوز مختلف، أو الملف اتلف).
        // منرجّعش null بصمت من غير تسجيل: بنسجّل السبب، والقراءة المشفّرة بتحمي
        // البيانات القديمة عن طريق this.locked. الملفات النصية القديمة بتفضل تتكتب عادي.
        this.keyError = `KEY_DECRYPT_FAILED: ${err.message}`;
        this._dataKey = null;
        console.error(`[DB] ${this.keyError}. Encrypted files stay untouched; plaintext files keep being written as plaintext.`);
        return null;
      }
    }
    const key = crypto.randomBytes(32);
    const sealed = { v: 1, enc: ss.encryptString(key.toString('hex')).toString('base64'), createdAt: new Date().toISOString() };
    const tmp = `${this.dataKeyPath}.tmp-${process.pid}`;
    fs.writeFileSync(tmp, JSON.stringify(sealed), { encoding: 'utf8', mode: 0o600 });
    fs.renameSync(tmp, this.dataKeyPath);
    this._dataKey = key;
    return key;
  }

  /** Reads a state file (encrypted or legacy plaintext). Returns text, or null when it cannot be read safely. */
  _readSecureFile(filePath) {
    const buf = fs.readFileSync(filePath);
    if (!isEncryptedBuffer(buf)) {
      this._needsEncryptionMigration = true;
      return buf.toString('utf8');
    }
    try {
      const key = this._getDataKey();
      if (!key) throw new Error('OS keystore not available yet');
      return decryptWithKey(buf, key);
    } catch (err) {
      this.locked = true;
      this.lockedReason = `${path.basename(filePath)}: ${err.message}`;
      console.error(`[DB] Encrypted file ${path.basename(filePath)} could not be decrypted (${err.message}). Saving is disabled to protect existing data.`);
      return null;
    }
  }

  /** Writes JSON atomically, encrypted when the OS keystore is available (plaintext fallback otherwise). */
  _writeSecureFile(tempPath, finalPath, jsonText) {
    let key = null;
    try { key = this._getDataKey(); } catch (err) {
      throw new Error(`Data key unavailable: ${err.message}`);
    }
    if (key) {
      fs.writeFileSync(tempPath, encryptWithKey(jsonText, key), { mode: 0o600 });
    } else {
      fs.writeFileSync(tempPath, jsonText, { encoding: 'utf8', mode: 0o600 });
    }
    this._renameWithRetry(tempPath, finalPath);
  }

  /**
   * على ويندوز، استبدال ملف موجود بيفشل (EPERM/EBUSY/EACCES) لو أي برنامج تاني
   * فاتحه لحظة الكتابة: مضاد الفيروسات، فهرسة البحث، أو نسخ احتياطي شغّال.
   * بنعيد المحاولة كام مرة قبل ما نعتبر الكتابة فاشلة.
   */
  _renameWithRetry(from, to, attempts = 4) {
    let lastErr = null;
    for (let i = 0; i < attempts; i += 1) {
      try {
        fs.renameSync(from, to);
        return true;
      } catch (err) {
        lastErr = err;
        const code = String(err && err.code || '');
        if (!['EPERM', 'EBUSY', 'EACCES', 'EEXIST'].includes(code)) break;
        try {
          Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 120);
        } catch {
          /* ignore */
        }
      }
    }
    throw lastErr || new Error('RENAME_FAILED');
  }

  init() {
    try {
      if (!fs.existsSync(this.storageDir)) {
        fs.mkdirSync(this.storageDir, { recursive: true, mode: 0o700 });
      }
      if (!fs.existsSync(this.backupsDir)) {
        fs.mkdirSync(this.backupsDir, { recursive: true, mode: 0o700 });
      }

      if (fs.existsSync(this.dbFilePath)) {
        const raw = this._readSecureFile(this.dbFilePath);
        try {
          const parsed = raw === null ? null : JSON.parse(raw);
          if (parsed && typeof parsed === 'object') {
            this.state.cases = parsed.cases || {};
            this.state.sessions = parsed.sessions || {};
            this.state.clients = parsed.clients || {};
            this.state.archive = parsed.archive || {};
            this.state.documents = parsed.documents || {};
            this.state.poa_documents = parsed.poa_documents || {};
            this.state.finance_transactions = parsed.finance_transactions || {};
            this.state.executions = parsed.executions || {};
            this.state.borrowings = parsed.borrowings || {};
            this.state.notes = parsed.notes || {};
            this.state.audio_notes = parsed.audio_notes || {};
            this.state.review_cases = parsed.review_cases || {};
            this.state.tombstones = parsed.tombstones || {};
            this.state.pending_approvals = Array.isArray(parsed.pending_approvals) ? parsed.pending_approvals : [];
            const defaultMesh = this.state.settings.mesh_config;
            const parsedSettings = parsed.settings || {};
            this.state.settings = {
              ...this.state.settings,
              ...parsedSettings,
              mesh_config: {
                ...defaultMesh,
                ...(parsedSettings.mesh_config || {}),
              },
            };
          }
        } catch (parseErr) {
          // ملف موجود بس مش مقروء: بنقفل الحفظ بدل ما نبدأ فاضي ونكتب فوقه.
          // نفس قاعدة المخزن: مفيش كتابة لمخزن ما اتحمّلش.
          this.locked = true;
          this.lockedReason = `legal_office_database.json: ${parseErr.message}`;
          console.error(
            '[DB] Primary database parse error (saving disabled to protect the existing file):',
            parseErr.message
          );
        }
      } else {
        this._atomicSaveToDisk();
      }

      if (fs.existsSync(this.trustedDevicesPath)) {
        try {
          const rawDevices = this._readSecureFile(this.trustedDevicesPath);
          const parsedDevices = rawDevices === null ? null : JSON.parse(rawDevices);
          if (Array.isArray(parsedDevices)) {
            this.state.trusted_devices = parsedDevices;
          }
        } catch (devErr) {
          this.state.trusted_devices = [];
        }
      }

      this.isInitialized = true;
      if (!this.locked && this._needsEncryptionMigration) {
        try {
          if (this._getDataKey() && this._atomicSaveToDisk()) {
            this._needsEncryptionMigration = false;
            console.log('[DB] Existing plaintext data migrated to encrypted storage.');
          }
        } catch (migrateErr) {
          console.warn('[DB] Encryption migration deferred:', migrateErr.message);
        }
      }
      this._scheduleAutoBackup();
      this._processPendingRestoreFile();
    } catch (err) {
      console.error('[DB] Initialization error:', err.message);
    }
  }

  /**
   * استيراد نسخة احتياطية لمرة واحدة عند بدء التشغيل.
   * المستخدم بيحط الملف باسم RESTORE-ON-START.json جوه مجلد البيانات، وبيفتح
   * البرنامج: بيتعمل نسخة أمان من الحالة الحالية، والملف بيتنقل جانبًا بعد
   * المحاولة (done أو failed) عشان ما يتكررش. مفيد لو شاشة الاستعادة نفسها
   * مش قادرة تشتغل على جهاز معيّن.
   */
  _processPendingRestoreFile() {
    const pendingPath = path.join(this.storageDir, 'RESTORE-ON-START.json');
    try {
      if (!fs.existsSync(pendingPath)) return;
      const stamp = new Date().toISOString().replace(/[:.]/g, '-');
      const claimed = path.join(this.storageDir, `RESTORE-ON-START.claimed-${process.pid}-${stamp}.json`);
      try {
        fs.renameSync(pendingPath, claimed);
      } catch {
        return; // عملية تانية خدت الملف
      }
      console.log('[DB] One-time restore requested from RESTORE-ON-START.json');
      const res = this.restoreLocalBackupFromPath(claimed);
      const doneName = path.join(
        this.storageDir,
        `RESTORE-ON-START.${res && res.success ? 'done' : 'failed'}-${stamp}.json`
      );
      try { fs.renameSync(claimed, doneName); } catch {}
      console.log(
        '[DB] One-time restore result:',
        JSON.stringify({
          success: Boolean(res && res.success),
          error: (res && res.error) || null,
          details: (res && res.details) || null,
          recoveredFromLocked: Boolean(res && res.recoveredFromLocked),
          counts: (res && res.counts) || null,
        })
      );
      this._appendAuditEntry('backup', res && res.success ? 'one_time_restore' : 'one_time_restore_failed', path.basename(doneName));
    } catch (err) {
      console.error('[DB] One-time restore failed:', err.message);
    }
  }

  _atomicSaveToDisk() {
    if (this.locked) {
      this.lastWriteError = `DATABASE_LOCKED${this.lockedReason ? ` (${this.lockedReason})` : ''}`;
      console.error('[DB] Save refused: encrypted data is locked (could not be decrypted). Existing files were left untouched.');
      return false;
    }
    try {
      if (!fs.existsSync(this.storageDir)) {
        fs.mkdirSync(this.storageDir, { recursive: true, mode: 0o700 });
      }

      const tempDbPath = `${this.dbFilePath}.tmp-${process.pid}-${Date.now()}`;
      const payload = {
        cases: this.state.cases,
        sessions: this.state.sessions,
        clients: this.state.clients,
        archive: this.state.archive || {},
        documents: this.state.documents || {},
        poa_documents: this.state.poa_documents || {},
        finance_transactions: this.state.finance_transactions,
        executions: this.state.executions || {},
        borrowings: this.state.borrowings || {},
        notes: this.state.notes || {},
        audio_notes: this.state.audio_notes || {},
        review_cases: this.state.review_cases || {},
        tombstones: this.state.tombstones,
        pending_approvals: this.state.pending_approvals || [],
        settings: this.state.settings,
        updated_at: new Date().toISOString(),
      };

      this._writeSecureFile(tempDbPath, this.dbFilePath, JSON.stringify(payload, null, 2));

      const tempDevPath = `${this.trustedDevicesPath}.tmp-${Date.now()}`;
      this._writeSecureFile(tempDevPath, this.trustedDevicesPath, JSON.stringify(this.state.trusted_devices, null, 2));

      this.lastWriteError = null;
      return true;
    } catch (err) {
      this.lastWriteError = String(err && err.message ? err.message : err);
      console.error('[DB Atomic Save Error]:', this.lastWriteError);
      return false;
    }
  }

  _appendAuditEntry(entityType, action, recordId) {
    try {
      if (fs.existsSync(this.logFilePath) && fs.statSync(this.logFilePath).size > 5 * 1024 * 1024) {
        const rotatedPath = `${this.logFilePath}.1`;
        try { if (fs.existsSync(rotatedPath)) fs.unlinkSync(rotatedPath); } catch {}
        fs.renameSync(this.logFilePath, rotatedPath);
      }
      const entry = {
        at: new Date().toISOString(),
        entityType: String(entityType || 'record').slice(0, 40),
        action: String(action || 'update').slice(0, 40),
        recordId: String(recordId || '').slice(0, 100),
        source: 'desktop-local',
      };
      fs.appendFileSync(this.logFilePath, `${JSON.stringify(entry)}\n`, { encoding: 'utf8', mode: 0o600 });
    } catch (error) {
      console.warn('[AuditLog] Could not append event:', error.message);
    }
  }

  getRecentAuditEntries(limit = 100) {
    try {
      if (!fs.existsSync(this.logFilePath)) return [];
      const safeLimit = Math.max(1, Math.min(500, Number(limit) || 100));
      return fs.readFileSync(this.logFilePath, 'utf8').split(/\r?\n/).filter(Boolean).slice(-safeLimit).reverse()
        .map((line) => { try { return JSON.parse(line); } catch { return null; } }).filter(Boolean);
    } catch { return []; }
  }

  saveIdentity(identity) {
    try {
      fs.writeFileSync(this.keysFilePath, JSON.stringify(identity, null, 2), {
        encoding: 'utf8',
        mode: 0o600,
      });
      return true;
    } catch (err) {
      return false;
    }
  }

  loadIdentity() {
    try {
      if (fs.existsSync(this.keysFilePath)) {
        const raw = fs.readFileSync(this.keysFilePath, 'utf8');
        return JSON.parse(raw);
      }
    } catch {
      // return null
    }
    return null;
  }

  getTrustedDevices() {
    return [...this.state.trusted_devices];
  }

  saveTrustedDevices(devices) {
    if (Array.isArray(devices)) {
      this.state.trusted_devices = [...devices];
      this._atomicSaveToDisk();
    }
  }

  addOrUpdateTrustedDevice(device) {
    if (!device || !device.deviceId) return;
    const existingIdx = this.state.trusted_devices.findIndex((d) => d.deviceId === device.deviceId);
    if (existingIdx >= 0) {
      this.state.trusted_devices[existingIdx] = {
        ...this.state.trusted_devices[existingIdx],
        ...device,
        lastSyncAt: new Date().toISOString(),
      };
    } else {
      this.state.trusted_devices.unshift({
        ...device,
        pairedAt: device.pairedAt || new Date().toISOString(),
        lastSyncAt: new Date().toISOString(),
        isOnline: true,
      });
    }
    this._atomicSaveToDisk();
  }

  removeTrustedDevice(deviceId) {
    const beforeCount = this.state.trusted_devices.length;
    this.state.trusted_devices = this.state.trusted_devices.filter((d) => d.deviceId !== deviceId);
    if (this.state.trusted_devices.length !== beforeCount) {
      this._atomicSaveToDisk();
      return true;
    }
    return false;
  }

  saveNonce(nonce, record) {
    this.state.nonces[nonce] = {
      ...record,
      createdAt: Date.now(),
      expiresAt: record.expiresAt || (Date.now() + 5 * 60 * 1000),
    };
  }

  consumeNonce(nonce) {
    if (!nonce || !this.state.nonces[nonce]) {
      return { valid: false, error: 'INVALID_OR_UNKNOWN_NONCE' };
    }
    const record = this.state.nonces[nonce];
    if (Date.now() > record.expiresAt) {
      delete this.state.nonces[nonce];
      return { valid: false, error: 'NONCE_EXPIRED' };
    }
    delete this.state.nonces[nonce];
    return { valid: true, details: record };
  }

  getAllData(options = {}) {
    const includeDeleted = Boolean(options && options.includeDeleted);
    const keep = (item) => Boolean(item) && (includeDeleted || !item.isDeleted);
    const casesList = sortByUpdatedDesc(
      Object.values(this.state.cases || {}).map((c) => normalizeCaseRecord(c)).filter(keep)
    );
    const sessionsList = sortSessionsByDateDesc(
      Object.values(this.state.sessions || {}).map((s) => normalizeSessionRecord(s, casesList)).filter(keep)
    );
    const clientsList = sortByUpdatedDesc(
      Object.values(this.state.clients || {}).map((cl) => normalizeClientRecord(cl)).filter(keep)
    );
    const archiveList = sortByUpdatedDesc(
      Object.values(this.state.archive || {}).map((a) => normalizeArchiveRecord(a)).filter(keep)
    );
    const documentsList = sortByUpdatedDesc(
      Object.values(this.state.documents || {}).map((d) => normalizeDocumentRecord(d)).filter(keep)
    );
    const financeTransactions = sortByUpdatedDesc(
      Object.values(this.state.finance_transactions || {}).filter(keep)
    );

    const extraList = (table, normalizer) =>
      sortByUpdatedDesc(
        Object.values((this.state && this.state[table]) || {}).map((r) => normalizer(r)).filter(keep)
      );

    return {
      cases: casesList,
      sessions: sessionsList,
      hearings: sessionsList,
      clients: clientsList,
      archive: archiveList,
      documents: documentsList,
      financeTransactions,
      finance_transactions: financeTransactions,
      executions: extraList('executions', normalizeExecutionRecord),
      borrowings: extraList('borrowings', normalizeBorrowRecord),
      notes: extraList('notes', normalizeNoteRecord),
      audio_notes: extraList('audio_notes', normalizeAudioNoteRecord),
      reviewCases: extraList('review_cases', normalizeReviewCaseRecord),
      tombstones: { ...(this.state.tombstones || {}) },
      deletedIds: this.getDeletedIds(0),
      trusted_devices: this.state.trusted_devices,
      settings: this.state.settings,
    };
  }

  getDeletedIds(sinceMs = 0) {
    const out = {};
    const tombstones = this.state.tombstones || {};
    for (const [id, entry] of Object.entries(tombstones)) {
      if (!entry) continue;
      const deletedAtIso = typeof entry === 'string' ? entry : (entry.deletedAt || entry.deleted_at || entry.updated_at);
      const delMs = toEpochMs(typeof entry === 'object' ? (entry.updatedAt ?? deletedAtIso) : deletedAtIso, 0);
      if (!deletedAtIso && !delMs) continue;
      if (sinceMs > 0 && delMs <= sinceMs) continue;
      out[id] = deletedAtIso || toIsoTimestamp(delMs);
    }
    const tables = ['cases', 'sessions', 'clients', 'archive', 'documents', 'poa_documents', 'finance_transactions', 'executions', 'borrowings', 'notes', 'audio_notes', 'review_cases'];
    for (const table of tables) {
      for (const rec of Object.values(this.state[table] || {})) {
        if (!rec || !rec.id || !rec.isDeleted) continue;
        const delMs = toEpochMs(rec.updatedAt ?? rec.deletedAt ?? rec.updated_at, 0);
        if (sinceMs > 0 && delMs <= sinceMs) continue;
        if (!out[rec.id] || delMs > toEpochMs(out[rec.id], 0)) {
          out[rec.id] = rec.deletedAt || rec.updated_at || toIsoTimestamp(delMs || Date.now());
        }
      }
    }
    return out;
  }

  _findRecordLocation(id, entityType) {
    if (!id) return null;
    const candidates = [];
    const coreCollections = [
      ['clients', 'client'], ['cases', 'case'], ['sessions', 'session'],
      ['archive', 'archive'], ['documents', 'document'], ['poa_documents', 'poa'],
      ['finance_transactions', 'expense'],
    ];
    for (const [table, type] of coreCollections) {
      if (this.state[table] && this.state[table][id]) candidates.push({ table, entityType: type, record: this.state[table][id] });
    }
    for (const [table, entityType] of EXTRA_COLLECTIONS) {
      if (this.state[table] && this.state[table][id]) candidates.push({ table, entityType, record: this.state[table][id] });
    }
    const aliases = {
      legal_action: 'execution', document_loan: 'borrow', notebook_note: 'note',
      field_expense: 'expense', field_expenses: 'expense', finance: 'expense',
    };
    const normalizedType = aliases[String(entityType || '').toLowerCase()] || String(entityType || '').toLowerCase();
    if (normalizedType) return candidates.find((x) => x.entityType === normalizedType) || null;
    return candidates.length === 1 ? candidates[0] : null;
  }

  _isBlockedByTombstone(id, updatedAtVal, entityType) {
    const incMs = toEpochMs(updatedAtVal, Date.now());
    let tomb = this.state.tombstones && this.state.tombstones[id];
    const tombType = tomb && typeof tomb === 'object' ? String(tomb.type || '') : '';
    const compatibleTypes = {
      case: ['case'], session: ['session'], client: ['client'], archive: ['archive'],
      document: ['document'], poa: ['poa'], execution: ['execution', 'legal_action'],
      borrow: ['borrow', 'document_loan'], note: ['note', 'notebook_note'],
      audio_note: ['audio_note'], expense: ['expense', 'finance', 'field_expense', 'field_expenses'],
    };
    if (entityType && tombType && tombType !== 'record' && !compatibleTypes[entityType]?.includes(tombType)) {
      tomb = null;
    }
    if (tomb) {
      const tombMs = toEpochMs(typeof tomb === 'string' ? tomb : (tomb.updatedAt ?? tomb.deletedAt ?? tomb.deleted_at), 0);
      if (incMs <= tombMs) {
        return true;
      }
      if (!entityType || !tombType || tombType === 'record' || compatibleTypes[entityType]?.includes(tombType)) {
        delete this.state.tombstones[id];
      }
    }
    const loc = this._findRecordLocation(id, entityType);
    if (loc && loc.entityType === entityType && loc.record && loc.record.isDeleted) {
      const recMs = toEpochMs(loc.record.updatedAt ?? loc.record.deletedAt ?? loc.record.updated_at, 0);
      if (incMs <= recMs) {
        return true;
      }
    }
    return false;
  }

  _purgePendingForRecord(recordId, preserveApprovalId = null) {
    if (!Array.isArray(this.state.pending_approvals)) return;
    this.state.pending_approvals = this.state.pending_approvals.filter(
      (item) => !(item && item.status === 'pending_review' && item.recordId === recordId && item.id !== preserveApprovalId)
    );
  }

  _softDeleteInCollection(colName, colType, id, delMs = Date.now(), preserveApprovalId = null) {
    if (!id) return false;
    if (!this.state[colName]) this.state[colName] = {};
    if (!this.state.tombstones) this.state.tombstones = {};
    const resolvedMs = toEpochMs(delMs, Date.now());
    const delIso = toIsoTimestamp(resolvedMs);
    const existing = this.state[colName][id];
    this.state[colName][id] = {
      ...(existing || { id }),
      id,
      isDeleted: true,
      deletedAt: delIso,
      updatedAt: resolvedMs,
      updated_at: delIso,
    };
    this.state.tombstones[id] = {
      id,
      type: colType,
      deletedAt: delIso,
      updatedAt: resolvedMs,
    };
    if (preserveApprovalId !== undefined) {
      this._purgePendingForRecord(id, preserveApprovalId);
    }
    return true;
  }

  applyDeletedIds(deletedIdsInput = {}, options = {}) {
    const skipSave = Boolean(options && options.skipSave);
    if (!deletedIdsInput || typeof deletedIdsInput !== 'object') {
      return { deletedCount: 0, appliedIds: [], deletedIdsMap: {} };
    }
    if (!this.state.tombstones) this.state.tombstones = {};

    const entries = Array.isArray(deletedIdsInput)
      ? deletedIdsInput.map((item) =>
          typeof item === 'string' ? [item, new Date().toISOString()] : [item?.id, item]
        )
      : Object.entries(deletedIdsInput);

    let deletedCount = 0;
    const appliedIds = [];
    const deletedIdsMap = {};
    let stateChanged = false;

    const collections = [
      ['cases', 'case'],
      ['sessions', 'session'],
      ['clients', 'client'],
      ['archive', 'archive'],
      ['documents', 'document'],
      ['poa_documents', 'poa'],
      ['finance_transactions', 'expense'],
      ...EXTRA_COLLECTIONS.map(([c, t]) => [c, t]),
    ];
    const collectionByDeleteType = {
      case: ['cases'], session: ['sessions'], client: ['clients'],
      archive: ['archive'], document: ['documents'], poa: ['poa_documents'],
      execution: ['executions'], legal_action: ['executions'],
      borrow: ['borrowings'], document_loan: ['borrowings'],
      note: ['notes'], notebook_note: ['notes'], audio_note: ['audio_notes'],
      expense: ['finance_transactions'], finance: ['finance_transactions'],
      field_expense: ['finance_transactions'], field_expenses: ['finance_transactions'],
      review_case: ['review_cases'],
    };

    for (const [rawId, rawVal] of entries) {
      const id = String(rawId || '').trim();
      if (!id) continue;
      const rawTs = typeof rawVal === 'object' && rawVal !== null
        ? (rawVal.updatedAt ?? rawVal.deletedAt ?? rawVal.deleted_at ?? rawVal.updated_at)
        : rawVal;
      const delMs = toEpochMs(rawTs, Date.now());
      const delIso = toIsoTimestamp(delMs);
      const hintType = typeof rawVal === 'object' && rawVal !== null && (rawVal.type || rawVal.entityType)
        ? (rawVal.type || rawVal.entityType)
        : undefined;
      const normalizedHint = String(hintType || '').trim().toLowerCase();
      const hintedTables = collectionByDeleteType[normalizedHint];
      let targetCollections = hintedTables
        ? collections.filter(([table]) => hintedTables.includes(table))
        : collections.filter(([table]) => this.state[table] && this.state[table][id] && !this.state[table][id].isDeleted);
      // Untyped legacy deletes may only target one unambiguous existing record.
      // Never broadcast an unknown delete across every collection.
      if (!hintedTables && targetCollections.length !== 1) continue;
      const targetType = targetCollections[0]?.[1] || normalizedHint || 'record';

      const existingTomb = this.state.tombstones[id];
      const existingTombType = existingTomb && typeof existingTomb === 'object' ? String(existingTomb.type || '') : '';
      const existingTombMs = existingTomb
        ? toEpochMs(typeof existingTomb === 'string' ? existingTomb : (existingTomb.updatedAt ?? existingTomb.deletedAt ?? existingTomb.deleted_at), 0)
        : 0;

      let tombstoneChanged = false;
      if (!existingTomb || existingTombType !== targetType || delMs >= existingTombMs) {
        this.state.tombstones[id] = {
          id,
          type: targetType,
          deletedAt: delIso,
          updatedAt: delMs,
        };
        stateChanged = true;
        tombstoneChanged = true;
      }

      let removedHere = false;
      for (const [colName, colType] of targetCollections) {
        const col = this.state[colName];
        if (col && col[id]) {
          const recMs = toEpochMs(col[id].updatedAt ?? col[id].updated_at, 0);
          if (delMs >= recMs && !col[id].isDeleted) {
            col[id] = {
              ...col[id],
              isDeleted: true,
              deletedAt: delIso,
              updatedAt: delMs,
              updated_at: delIso,
            };
            this.state.tombstones[id].type = colType;
            removedHere = true;
            stateChanged = true;
          }
        }
      }

      if (Array.isArray(this.state.pending_approvals)) {
        const beforeLen = this.state.pending_approvals.length;
        this.state.pending_approvals = this.state.pending_approvals.filter(
          (p) =>
            !(
              p &&
              p.status === 'pending_review' &&
              p.recordId === id &&
              (!p.entityType || p.entityType === targetType || p.entityType === normalizedHint) &&
              p.operation !== 'delete' &&
              toEpochMs(p.submittedAt, 0) <= delMs
            )
        );
        if (this.state.pending_approvals.length !== beforeLen) {
          stateChanged = true;
        }
      }

      if (removedHere || tombstoneChanged) {
        deletedCount++;
        appliedIds.push(id);
        deletedIdsMap[id] = delIso;
      }
    }

    if (stateChanged && !skipSave) {
      this._atomicSaveToDisk();
    }

    return { deletedCount, appliedIds, deletedIdsMap };
  }

  getCaseById(id, options = {}) {
    const rec = (this.state.cases && this.state.cases[id]) || null;
    if (!rec) return null;
    if (!options?.includeDeleted && rec.isDeleted) return null;
    return rec;
  }

  getClientById(id, options = {}) {
    const rec = (this.state.clients && this.state.clients[id]) || null;
    if (!rec) return null;
    if (!options?.includeDeleted && rec.isDeleted) return null;
    return rec;
  }

  getSessionById(id, options = {}) {
    const rec = (this.state.sessions && this.state.sessions[id]) || null;
    if (!rec) return null;
    if (!options?.includeDeleted && rec.isDeleted) return null;
    return rec;
  }

  getHearingById(id, options = {}) {
    return this.getSessionById(id, options);
  }

  saveArchiveItem(archiveData) {
    const normalized = normalizeArchiveRecord(archiveData);
    if (!normalized) throw new Error('Archive item invalid');
    if (normalized.isDeleted) {
      this._softDeleteInCollection('archive', 'archive', normalized.id, normalized.updatedAt);
      this._atomicSaveToDisk();
      return this.state.archive[normalized.id];
    }
    if (this._isBlockedByTombstone(normalized.id, normalized.updatedAt ?? normalized.updated_at, 'archive')) {
      const existing = this.state.archive && this.state.archive[normalized.id];
      return existing && !existing.isDeleted ? existing : normalized;
    }
    if (!this.state.archive) this.state.archive = {};
    this.state.archive[normalized.id] = { ...normalized, isDeleted: false };
    this._atomicSaveToDisk();
    return this.state.archive[normalized.id];
  }

  deleteArchiveItem(id, preserveApprovalId = null, delMs = Date.now()) {
    if (!id) return false;
    this._softDeleteInCollection('archive', 'archive', id, delMs, preserveApprovalId);
    this._atomicSaveToDisk();
    return true;
  }

  saveDocumentItem(docData) {
    const normalized = normalizeDocumentRecord(docData);
    if (!normalized) throw new Error('Document item invalid');
    if (normalized.isDeleted) {
      this._softDeleteInCollection('documents', 'document', normalized.id, normalized.updatedAt);
      this._atomicSaveToDisk();
      this._appendAuditEntry('document', 'delete', normalized.id);
      return this.state.documents[normalized.id];
    }
    if (this._isBlockedByTombstone(normalized.id, normalized.updatedAt ?? normalized.updated_at, 'document')) {
      const existing = this.state.documents && this.state.documents[normalized.id];
      return existing && !existing.isDeleted ? existing : normalized;
    }
    const existed = Boolean(this.state.documents && this.state.documents[normalized.id] && !this.state.documents[normalized.id].isDeleted);
    if (!this.state.documents) this.state.documents = {};
    this.state.documents[normalized.id] = { ...normalized, isDeleted: false };
    this._atomicSaveToDisk();
    this._appendAuditEntry('document', existed ? 'update' : 'create', normalized.id);
    return this.state.documents[normalized.id];
  }

  deleteDocumentItem(id, preserveApprovalId = null, delMs = Date.now()) {
    if (!id) return false;
    this._softDeleteInCollection('documents', 'document', id, delMs, preserveApprovalId);
    this._atomicSaveToDisk();
    this._appendAuditEntry('document', 'delete', id);
    return true;
  }

  getAllArchive(query = '', options = {}) {
    const includeDeleted = Boolean(options && options.includeDeleted);
    let list = sortByUpdatedDesc(
      Object.values(this.state.archive || {}).filter((a) => a && (includeDeleted || !a.isDeleted))
    );
    if (query && typeof query === 'string') {
      const q = query.toLowerCase();
      list = list.filter((a) => (a.title && a.title.toLowerCase().includes(q)) || (a.notes && a.notes.toLowerCase().includes(q)));
    }
    return list;
  }

  // --------------------------------------------------------------------------
  // Executions / Borrowings / Notes / Audio notes (Android <-> Desktop parity)
  // --------------------------------------------------------------------------
  /**
   * تفريغ السجل بالكامل — وده مختلف عن saveAllData.
   *
   * saveAllData دمج (upsert) مش استبدال: تمرير قوائم فاضية بيعدي من غير ما
   * يمسح أي سجل. عشان كده زر التفريغ في نسخة سطح المكتب كان بيقول «تم» وهو
   * ما مسحش حاجة، وأول تشغيل تاني كان بيرجّع كل السجلات من قاعدة البيانات دي.
   * هنا بناخد نسخة من الملف الأول، وبعدين بنصفّر كل مجموعة وآثار الحذف.
   */
  clearAllData() {
    const collectionKeys = [
      'cases',
      'sessions',
      'clients',
      'archive',
      'documents',
      'poa_documents',
      'finance_transactions',
      'executions',
      'borrowings',
      'notes',
      'audio_notes',
      'review_cases',
    ];
    let snapshotPath = '';
    try {
      if (!fs.existsSync(this.storageDir)) {
        fs.mkdirSync(this.storageDir, { recursive: true, mode: 0o700 });
      }
      const backupDir = path.join(this.storageDir, 'Backups');
      if (!fs.existsSync(backupDir)) fs.mkdirSync(backupDir, { recursive: true });
      const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
      snapshotPath = path.join(backupDir, `desktop-db-before-reset-${stamp}.json`);
      if (fs.existsSync(this.dbFilePath)) {
        fs.copyFileSync(this.dbFilePath, snapshotPath);
      } else {
        fs.writeFileSync(snapshotPath, JSON.stringify(this.state, null, 2), 'utf-8');
      }
      if (!fs.existsSync(snapshotPath) || fs.statSync(snapshotPath).size < 2) {
        return { success: false, error: 'SNAPSHOT_EMPTY', snapshotPath };
      }
    } catch (err) {
      return {
        success: false,
        error: 'SNAPSHOT_FAILED',
        details: String(err && err.message ? err.message : err),
      };
    }

    const previous = this.state;
    const cleared = {};
    const nextState = { ...previous };
    for (const key of collectionKeys) {
      const col = previous[key];
      cleared[key] = col && typeof col === 'object' ? Object.keys(col).length : 0;
      nextState[key] = {};
    }
    cleared.tombstones = previous.tombstones && typeof previous.tombstones === 'object' ? Object.keys(previous.tombstones).length : 0;
    nextState.tombstones = {};
    cleared.pending_approvals = Array.isArray(previous.pending_approvals) ? previous.pending_approvals.length : 0;
    nextState.pending_approvals = [];
    nextState.settings = { ...(previous.settings || {}), last_sync: new Date().toISOString() };
    this.state = nextState;

    if (!this._atomicSaveToDisk()) {
      this.state = previous;
      return {
        success: false,
        error: 'DATABASE_WRITE_FAILED',
        details: this.lastWriteError || '',
        snapshotPath,
      };
    }
    const total = Object.values(cleared).reduce((sum, n) => sum + Number(n || 0), 0);
    return { success: true, cleared, total, snapshotPath, dbPath: this.dbFilePath };
  }

  _saveExtra(entityType, rawData) {
    const normalizer = EXTRA_NORMALIZER_BY_TYPE[entityType];
    const table = EXTRA_TABLE_BY_TYPE[entityType];
    if (!normalizer || !table) throw new Error(`Unknown entity type: ${entityType}`);
    const normalized = normalizer(rawData);
    if (!normalized) throw new Error(`${entityType} record invalid`);
    if (!this.state[table]) this.state[table] = {};
    if (normalized.isDeleted) {
      this._softDeleteInCollection(table, entityType, normalized.id, normalized.updatedAt);
      this._atomicSaveToDisk();
      this._appendAuditEntry(entityType, 'delete', normalized.id);
      return this.state[table][normalized.id];
    }
    if (this._isBlockedByTombstone(normalized.id, normalized.updatedAt ?? normalized.updated_at, entityType)) {
      const existing = this.state[table][normalized.id];
      return existing && !existing.isDeleted ? existing : normalized;
    }
    const existed = Boolean(this.state[table][normalized.id] && !this.state[table][normalized.id].isDeleted);
    this.state[table][normalized.id] = { ...normalized, isDeleted: false };
    this._atomicSaveToDisk();
    this._appendAuditEntry(entityType, existed ? 'update' : 'create', normalized.id);
    return this.state[table][normalized.id];
  }

  _deleteExtra(entityType, id, preserveApprovalId = null, delMs = Date.now()) {
    const table = EXTRA_TABLE_BY_TYPE[entityType];
    if (!id || !table) return false;
    this._softDeleteInCollection(table, entityType, id, delMs, preserveApprovalId);
    this._atomicSaveToDisk();
    this._appendAuditEntry(entityType, 'delete', id);
    return true;
  }

  saveExecution(data) { return this._saveExtra('execution', data); }
  deleteExecution(id, preserveApprovalId = null, delMs = Date.now()) { return this._deleteExtra('execution', id, preserveApprovalId, delMs); }
  saveBorrow(data) { return this._saveExtra('borrow', data); }
  deleteBorrow(id, preserveApprovalId = null, delMs = Date.now()) { return this._deleteExtra('borrow', id, preserveApprovalId, delMs); }
  saveNote(data) { return this._saveExtra('note', data); }
  deleteNote(id, preserveApprovalId = null, delMs = Date.now()) { return this._deleteExtra('note', id, preserveApprovalId, delMs); }
  saveAudioNote(data) { return this._saveExtra('audio_note', data); }
  deleteAudioNote(id, preserveApprovalId = null, delMs = Date.now()) { return this._deleteExtra('audio_note', id, preserveApprovalId, delMs); }
  saveReviewCase(data) { return this._saveExtra('review_case', data); }
  deleteReviewCase(id, preserveApprovalId = null, delMs = Date.now()) { return this._deleteExtra('review_case', id, preserveApprovalId, delMs); }

  saveAllData(data) {
    if (!data || typeof data !== 'object') return false;

    // سجل بلا معرّف بيتخزن ومايتلاقاش تاني (كل دمج بيدوّر بالمعرّف)، فبيختفي
    // في أول مزامنة من غير رسالة. بنرفضه هنا وبنقول عدده في السجل.
    this.lastRejected = collectRejectedRecords(data);
    if (this.lastRejected.length > 0) {
      console.warn(`[DB] rejected ${this.lastRejected.length} record(s) with no usable id:`, JSON.stringify(this.lastRejected.slice(0, 5)));
    }

    if (data.deletedIds || data.tombstones) {
      this.applyDeletedIds(data.deletedIds || data.tombstones, { skipSave: true });
    }

    if (data.applicationSettings && typeof data.applicationSettings === 'object' && !Array.isArray(data.applicationSettings)) {
      if (!this.state.settings) this.state.settings = {};
      const existingRendererState = this.state.settings.renderer_state || {};
      this.state.settings.renderer_state = {
        ...existingRendererState,
        ...data.applicationSettings,
        updatedAt: Number(data.applicationSettings.updatedAt) || Date.now(),
      };
    }

    const shouldApplyRecord = (colName, colType, norm) => {
      if (!norm || !norm.id) return false;
      const normMs = toEpochMs(norm.updatedAt ?? norm.updated_at, 0);
      if (norm.isDeleted) {
        const existing = this.state[colName] && this.state[colName][norm.id];
        const existingMs = existing ? toEpochMs(existing.updatedAt ?? existing.updated_at, 0) : 0;
        if (!existing || normMs >= existingMs) {
          this._softDeleteInCollection(colName, colType, norm.id, normMs);
        }
        return false;
      }
      let tomb = this.state.tombstones && this.state.tombstones[norm.id];
      const tombType = tomb && typeof tomb === 'object' ? String(tomb.type || '') : '';
      const compatibleTombTypes = {
        expense: ['expense', 'finance', 'field_expense', 'field_expenses'],
        execution: ['execution', 'legal_action'],
        borrow: ['borrow', 'document_loan'],
        note: ['note', 'notebook_note'],
      };
      const acceptedTombTypes = compatibleTombTypes[colType] || [colType];
      if (tombType && tombType !== 'record' && !acceptedTombTypes.includes(tombType)) tomb = null;
      if (tomb) {
        const tombMs = toEpochMs(typeof tomb === 'string' ? tomb : (tomb.updatedAt ?? tomb.deletedAt ?? tomb.deleted_at), 0);
        if (normMs <= tombMs) return false;
        delete this.state.tombstones[norm.id];
      }
      const existing = this.state[colName] && this.state[colName][norm.id];
      if (existing) {
        const existingMs = toEpochMs(existing.updatedAt ?? existing.updated_at, 0);
        if (existingMs > normMs) return false;
      }
      return true;
    };

    const incomingCases = [];
    if (Array.isArray(data.cases)) {
      data.cases.forEach((c) => {
        const norm = normalizeCaseRecord(c);
        if (shouldApplyRecord('cases', 'case', norm)) {
          this.state.cases[norm.id] = { ...norm, isDeleted: false };
          incomingCases.push(this.state.cases[norm.id]);
        }
      });
    }
    const allCases = Object.values(this.state.cases || {});
    if (Array.isArray(data.sessions)) {
      data.sessions.forEach((s) => {
        const norm = normalizeSessionRecord(s, allCases.length ? allCases : incomingCases);
        if (shouldApplyRecord('sessions', 'session', norm)) {
          this.state.sessions[norm.id] = { ...norm, isDeleted: false };
        }
      });
    }
    if (Array.isArray(data.clients)) {
      data.clients.forEach((cl) => {
        const norm = normalizeClientRecord(cl);
        if (shouldApplyRecord('clients', 'client', norm)) {
          this.state.clients[norm.id] = { ...norm, isDeleted: false };
        }
      });
    }
    if (Array.isArray(data.archive)) {
      if (!this.state.archive) this.state.archive = {};
      data.archive.forEach((ar) => {
        const norm = normalizeArchiveRecord(ar);
        if (shouldApplyRecord('archive', 'archive', norm)) {
          this.state.archive[norm.id] = { ...norm, isDeleted: false };
        }
      });
    }
    if (Array.isArray(data.documents)) {
      if (!this.state.documents) this.state.documents = {};
      data.documents.forEach((doc) => {
        const norm = normalizeDocumentRecord(doc);
        if (shouldApplyRecord('documents', 'document', norm)) {
          this.state.documents[norm.id] = { ...norm, isDeleted: false };
        }
      });
    }
    const incomingFinance = data.financeTransactions || data.finance_transactions || data.field_expenses || data.expenses;
    if (Array.isArray(incomingFinance)) {
      if (!this.state.finance_transactions) this.state.finance_transactions = {};
      incomingFinance.forEach((item) => {
        if (!item || typeof item !== 'object') return;
        const category = String(item.category || 'مصروفات مكتب عمومية');
        const isFieldExp = item.device_type === 'mobile' || item.receipt_no !== undefined || item.is_settled !== undefined;
        const inferredType = isFieldExp ? 'expense' : (/أتعاب|إيراد|قبض|دخل/.test(category) ? 'income' : 'expense');
        const rawAmount = Number(item.amount);
        const updatedAt = toEpochMs(item.updatedAt ?? item.updated_at, Date.now());
        const normalized = isFieldExp
          ? normalizeFieldExpenseRecord(item)
          : {
              ...item,
              id: String(item.id || item.uuid || ''),
              uuid: String(item.uuid || item.id || ''),
              type: item.type === 'income' || item.type === 'expense' ? item.type : inferredType,
              category,
              amount: Number.isFinite(rawAmount) ? rawAmount : 0,
              date: String(item.date || item.created_at || new Date(updatedAt).toISOString()).slice(0, 10),
              clientId: item.clientId || item.client_id || '',
              clientName: item.clientName || item.client_name || '',
              caseId: item.caseId || item.case_id || '',
              caseNo: item.caseNo || item.case_no || '',
              updatedAt,
              updated_at: toIsoTimestamp(updatedAt),
              isDeleted: Boolean(item.isDeleted ?? item.is_deleted ?? false),
            };
        if (!normalized || !normalized.id) return;
        if (shouldApplyRecord('finance_transactions', 'expense', normalized)) {
          this.state.finance_transactions[normalized.id] = normalized;
        }
      });
    }
    for (const [colName, colType, normalizer] of EXTRA_COLLECTIONS) {
      const list =
        colName === 'audio_notes'
          ? (data.audio_notes || data.audioNotes)
          : colName === 'review_cases'
          ? (data.reviewCases || data.review_cases)
          : colName === 'executions'
          ? (data.executions || data.legal_actions || data.legalActions)
          : colName === 'borrowings'
          ? (data.borrowings || data.document_loans || data.documentLoans)
          : colName === 'notes'
          ? (data.notes || data.notebook_notes || data.notebookNotes)
          : data[colName];
      if (!Array.isArray(list)) continue;
      if (!this.state[colName]) this.state[colName] = {};
      list.forEach((item) => {
        const norm = normalizer(item);
        if (shouldApplyRecord(colName, colType, norm)) {
          this.state[colName][norm.id] = { ...norm, isDeleted: false };
        }
      });
    }
    return this._atomicSaveToDisk();
  }

  saveCase(caseData) {
    const normalized = normalizeCaseRecord(caseData);
    if (!normalized || !normalized.id) throw new Error('Case requires ID');
    const updatedMs = toEpochMs(caseData.updatedAt ?? caseData.updated_at, Date.now());
    const updatedIso = toIsoTimestamp(updatedMs);
    if (normalized.isDeleted) {
      this._softDeleteInCollection('cases', 'case', normalized.id, updatedMs);
      this._atomicSaveToDisk();
      this._appendAuditEntry('case', 'delete', normalized.id);
      return this.state.cases[normalized.id];
    }
    if (this._isBlockedByTombstone(normalized.id, updatedMs, 'case')) {
      const existing = this.state.cases[normalized.id];
      return existing && !existing.isDeleted ? existing : normalized;
    }
    const existed = Boolean(this.state.cases[normalized.id] && !this.state.cases[normalized.id].isDeleted);
    const record = {
      ...normalized,
      created_at: normalized.created_at || updatedIso,
      updated_at: updatedIso,
      updatedAt: updatedMs,
      isDeleted: false,
    };
    this.state.cases[record.id] = record;
    this._atomicSaveToDisk();
    this._appendAuditEntry('case', existed ? 'update' : 'create', record.id);
    return record;
  }

  updateCase(id, updates) {
    if (!this.state.cases[id]) throw new Error('Case not found');
    const nowMs = Date.now();
    const now = new Date(nowMs).toISOString();
    if (this.state.tombstones && this.state.tombstones[id] && updates?.isDeleted !== true) {
      delete this.state.tombstones[id];
    }
    this.state.cases[id] = normalizeCaseRecord({
      ...this.state.cases[id],
      ...updates,
      id,
      updated_at: now,
      updatedAt: nowMs,
      isDeleted: Boolean(updates?.isDeleted),
    });
    this._atomicSaveToDisk();
    this._appendAuditEntry('case', updates?.isDeleted ? 'delete' : 'update', id);
    return this.state.cases[id];
  }

  deleteCase(id, preserveApprovalId = null, delMs = Date.now()) {
    if (!id) return false;
    this._softDeleteInCollection('cases', 'case', id, delMs, preserveApprovalId);
    this._atomicSaveToDisk();
    this._appendAuditEntry('case', 'delete', id);
    return true;
  }

  saveSession(sessionData) {
    const allCases = Object.values(this.state.cases || {});
    const normalized = normalizeSessionRecord(sessionData, allCases);
    if (!normalized || !normalized.id) throw new Error('Session requires ID');
    const updatedMs = toEpochMs(sessionData.updatedAt ?? sessionData.updated_at, Date.now());
    const updatedIso = toIsoTimestamp(updatedMs);
    if (normalized.isDeleted) {
      this._softDeleteInCollection('sessions', 'session', normalized.id, updatedMs);
      this._atomicSaveToDisk();
      this._appendAuditEntry('session', 'delete', normalized.id);
      return this.state.sessions[normalized.id];
    }
    if (this._isBlockedByTombstone(normalized.id, updatedMs, 'session')) {
      const existing = this.state.sessions[normalized.id];
      return existing && !existing.isDeleted ? existing : normalized;
    }
    const existed = Boolean(this.state.sessions[normalized.id] && !this.state.sessions[normalized.id].isDeleted);
    const record = {
      ...normalized,
      created_at: normalized.created_at || updatedIso,
      updated_at: updatedIso,
      updatedAt: updatedMs,
      isDeleted: false,
    };
    this.state.sessions[record.id] = record;
    this._atomicSaveToDisk();
    this._appendAuditEntry('session', existed ? 'update' : 'create', record.id);
    return record;
  }

  updateSession(id, updates) {
    if (!this.state.sessions[id]) throw new Error('Session not found');
    const nowMs = Date.now();
    const now = new Date(nowMs).toISOString();
    if (this.state.tombstones && this.state.tombstones[id] && updates?.isDeleted !== true) {
      delete this.state.tombstones[id];
    }
    const allCases = Object.values(this.state.cases || {});
    this.state.sessions[id] = normalizeSessionRecord(
      { ...this.state.sessions[id], ...updates, id, updated_at: now, updatedAt: nowMs, isDeleted: Boolean(updates?.isDeleted) },
      allCases
    );
    this._atomicSaveToDisk();
    this._appendAuditEntry('session', updates?.isDeleted ? 'delete' : 'update', id);
    return this.state.sessions[id];
  }

  deleteSession(id, preserveApprovalId = null, delMs = Date.now()) {
    if (!id) return false;
    this._softDeleteInCollection('sessions', 'session', id, delMs, preserveApprovalId);
    this._atomicSaveToDisk();
    this._appendAuditEntry('session', 'delete', id);
    return true;
  }

  getAllCases(filters = {}) {
    const includeDeleted = Boolean(filters && filters.includeDeleted);
    let list = sortByUpdatedDesc(
      Object.values(this.state.cases || {})
        .map((c) => normalizeCaseRecord(c))
        .filter((c) => c && (includeDeleted || !c.isDeleted))
    );
    if (filters && filters.searchQuery) {
      const q = filters.searchQuery.toLowerCase();
      list = list.filter(c => 
        (c.no && c.no.toLowerCase().includes(q)) ||
        (c.case_number && c.case_number.toLowerCase().includes(q)) ||
        (c.client && c.client.toLowerCase().includes(q)) ||
        (c.court && c.court.toLowerCase().includes(q)) ||
        (c.opp && c.opp.toLowerCase().includes(q))
      );
    }
    return list;
  }

  getAllSessions(filters = {}) {
    const includeDeleted = Boolean(filters && filters.includeDeleted);
    const allCases = Object.values(this.state.cases || {});
    let list = sortSessionsByDateDesc(
      Object.values(this.state.sessions || {})
        .map((s) => normalizeSessionRecord(s, allCases))
        .filter((s) => s && (includeDeleted || !s.isDeleted))
    );
    if (filters && filters.caseId) {
      list = list.filter(s => s.case_id === filters.caseId || s.caseId === filters.caseId);
    }
    return list;
  }

  saveClient(clientData) {
    const normalized = normalizeClientRecord(clientData);
    if (!normalized || !normalized.id) throw new Error('Client invalid');
    const updatedMs = toEpochMs(clientData.updatedAt ?? clientData.updated_at, Date.now());
    const updatedIso = toIsoTimestamp(updatedMs);
    if (normalized.isDeleted) {
      this._softDeleteInCollection('clients', 'client', normalized.id, updatedMs);
      this._atomicSaveToDisk();
      this._appendAuditEntry('client', 'delete', normalized.id);
      return this.state.clients[normalized.id];
    }
    if (this._isBlockedByTombstone(normalized.id, updatedMs, 'client')) {
      const existing = this.state.clients[normalized.id];
      return existing && !existing.isDeleted ? existing : normalized;
    }
    const existed = Boolean(this.state.clients[normalized.id] && !this.state.clients[normalized.id].isDeleted);
    const record = {
      ...normalized,
      created_at: normalized.created_at || updatedIso,
      updated_at: updatedIso,
      updatedAt: updatedMs,
      isDeleted: false,
    };
    this.state.clients[record.id] = record;
    this._atomicSaveToDisk();
    this._appendAuditEntry('client', existed ? 'update' : 'create', record.id);
    return record;
  }

  updateClient(id, updates) {
    if (!this.state.clients[id]) throw new Error('Client not found');
    const nowMs = Date.now();
    const now = new Date(nowMs).toISOString();
    if (this.state.tombstones && this.state.tombstones[id] && updates?.isDeleted !== true) {
      delete this.state.tombstones[id];
    }
    this.state.clients[id] = normalizeClientRecord({
      ...this.state.clients[id],
      ...updates,
      id,
      updated_at: now,
      updatedAt: nowMs,
      isDeleted: Boolean(updates?.isDeleted),
    });
    this._atomicSaveToDisk();
    this._appendAuditEntry('client', updates?.isDeleted ? 'delete' : 'update', id);
    return this.state.clients[id];
  }

  deleteClient(id, preserveApprovalId = null, delMs = Date.now()) {
    if (!id) return false;
    this._softDeleteInCollection('clients', 'client', id, delMs, preserveApprovalId);
    this._atomicSaveToDisk();
    this._appendAuditEntry('client', 'delete', id);
    return true;
  }

  getAllClients(query = '', options = {}) {
    const includeDeleted = Boolean(options && options.includeDeleted);
    let list = sortByUpdatedDesc(
      Object.values(this.state.clients || {})
        .map((cl) => normalizeClientRecord(cl))
        .filter((cl) => cl && (includeDeleted || !cl.isDeleted))
    );
    if (query && typeof query === 'string') {
      const q = query.toLowerCase();
      list = list.filter(cl => 
        (cl.name && cl.name.toLowerCase().includes(q)) ||
        (cl.phone && cl.phone.includes(q)) ||
        (cl.national && cl.national.includes(q)) ||
        (cl.national_id && cl.national_id.includes(q))
      );
    }
    return list;
  }

  saveExpense(expenseData) {
    if (!expenseData) throw new Error('Expense data required');
    const updatedMs = toEpochMs(expenseData.updatedAt ?? expenseData.updated_at, Date.now());
    const updatedIso = toIsoTimestamp(updatedMs);
    const id = String(expenseData.id || expenseData.uuid || `exp_${crypto.randomUUID()}`);
    const isDeleted = Boolean(expenseData.isDeleted ?? expenseData.is_deleted ?? expenseData.deleted ?? false);
    if (isDeleted) {
      this._softDeleteInCollection('finance_transactions', 'expense', id, updatedMs);
      this._atomicSaveToDisk();
      return this.state.finance_transactions[id];
    }
    if (this._isBlockedByTombstone(id, updatedMs, 'expense')) {
      const existing = this.state.finance_transactions && this.state.finance_transactions[id];
      return existing && !existing.isDeleted ? existing : { ...expenseData, id, isDeleted: false };
    }
    const isMobileField = expenseData.device_type === 'mobile' || expenseData.receipt_no !== undefined || expenseData.is_settled !== undefined;
    const record = isMobileField
      ? normalizeFieldExpenseRecord({ ...expenseData, id })
      : {
          ...expenseData,
          id,
          uuid: String(expenseData.uuid || id),
          type: expenseData.type === 'income' ? 'income' : 'expense',
          case_id: expenseData.case_id || expenseData.caseId || null,
          amount: Number(expenseData.amount) || 0,
          category: expenseData.category || 'مصروفات قضائية',
          date: expenseData.date || updatedIso.slice(0, 10),
          description: expenseData.description || '',
          created_at: expenseData.created_at || updatedIso,
          updated_at: updatedIso,
          updatedAt: updatedMs,
          isDeleted: false,
        };
    if (!this.state.finance_transactions) this.state.finance_transactions = {};
    this.state.finance_transactions[record.id] = record;
    this._atomicSaveToDisk();
    return record;
  }

  updateExpense(id, updates) {
    if (!this.state.finance_transactions[id]) throw new Error('Expense record not found');
    const nowMs = Date.now();
    this.state.finance_transactions[id] = { 
      ...this.state.finance_transactions[id], 
      ...updates, 
      updated_at: new Date(nowMs).toISOString(),
      updatedAt: nowMs,
      isDeleted: updates?.isDeleted !== undefined ? Boolean(updates.isDeleted) : Boolean(this.state.finance_transactions[id].isDeleted),
    };
    this._atomicSaveToDisk();
    return this.state.finance_transactions[id];
  }

  deleteExpense(id, delMs = Date.now()) {
    if (this.state.finance_transactions && this.state.finance_transactions[id]) {
      this._softDeleteInCollection('finance_transactions', 'expense', id, delMs);
      this._atomicSaveToDisk();
      return true;
    }
    return false;
  }

  getAllExpenses(filters = {}) {
    const includeDeleted = Boolean(filters && filters.includeDeleted);
    let list = Object.values(this.state.finance_transactions || {}).filter((e) => e && (includeDeleted || !e.isDeleted));
    if (filters && filters.caseId) {
      list = list.filter(e => e.case_id === filters.caseId);
    }
    return list;
  }

  getFinancialSummary() {
    const list = Object.values(this.state.finance_transactions || {}).filter((e) => e && !e.isDeleted);
    let totalRevenues = 0;
    let totalExpenses = 0;
    const catMap = {};

    for (const item of list) {
      const amt = Number(item.amount) || 0;
      const cat = item.category || 'عام';
      catMap[cat] = (catMap[cat] || 0) + amt;
      const isIncome =
        item.type === 'income' ||
        (item.type !== 'expense' && (cat.includes('أتعاب') || cat.includes('إيراد')));
      if (isIncome) {
        totalRevenues += amt;
      } else {
        totalExpenses += amt;
      }
    }

    return {
      totalRevenues,
      totalExpenses,
      netBalance: totalRevenues - totalExpenses,
      categoryBreakdown: Object.entries(catMap).map(([category, totalAmount]) => ({
        category,
        totalAmount,
      })),
    };
  }

  savePoa(poaData) {
    if (!poaData) throw new Error('POA data required');
    const crypto = require('crypto');
    if (!this.state.poa_documents) this.state.poa_documents = {};
    const nowMs = toEpochMs(poaData.updatedAt ?? poaData.updated_at, Date.now());
    const nowIso = toIsoTimestamp(nowMs);
    const record = {
      id: poaData.id || `poa_${crypto.randomUUID()}`,
      client_id: poaData.client_id || poaData.clientId,
      poa_number: poaData.poa_number || poaData.poaNumber,
      poa_year: poaData.poa_year || poaData.poaYear,
      office_branch: poaData.office_branch || poaData.officeBranch,
      file_path: poaData.file_path || poaData.filePath,
      created_at: poaData.created_at || nowIso,
      updated_at: nowIso,
      updatedAt: nowMs,
      isDeleted: Boolean(poaData.isDeleted ?? poaData.is_deleted ?? false),
    };
    this.state.poa_documents[record.id] = record;
    this._atomicSaveToDisk();
    return record;
  }

  getPoaByClient(clientId, options = {}) {
    if (!this.state.poa_documents) return [];
    const includeDeleted = Boolean(options && options.includeDeleted);
    return Object.values(this.state.poa_documents).filter(
      (p) => p && p.client_id === clientId && (includeDeleted || !p.isDeleted)
    );
  }

  deletePoa(poaId, delMs = Date.now()) {
    if (this.state.poa_documents && this.state.poa_documents[poaId]) {
      this._softDeleteInCollection('poa_documents', 'poa', poaId, delMs);
      this._atomicSaveToDisk();
      return true;
    }
    return false;
  }

  // ============================================================================
  // MESH VPN HUB-AND-SPOKE CONFIG, LAWYER DEVICES & AUTHENTICATION
  // ============================================================================

  getMeshConfig() {
    const current = (this.state.settings && this.state.settings.mesh_config) || {};
    return {
      meshIp: current.meshIp || '100.64.0.1',
      port: Number(current.port) > 0 ? Number(current.port) : 5050,
      bindMode: current.bindMode === 'mesh_only' ? 'mesh_only' : 'all',
      // كل دفع من جهاز طلب اعتماد، دايمًا. القيمة دي للعرض بس ومش بتقرر حاجة.
      requireApproval: true,
      autoBackupHours: Number.isFinite(Number(current.autoBackupHours)) ? Number(current.autoBackupHours) : 24,
      lastAutoBackupAt: current.lastAutoBackupAt || null,
      backupDirectory: current.backupDirectory || '',
      lastExternalBackupAt: current.lastExternalBackupAt || null,
      lastBackupError: current.lastBackupError || null,
      officeName: (this.state.settings && this.state.settings.office_name) || SHARED.t02,
    };
  }

  _resolveBackupFolderPath(rawDirectory) {
    const trimmed = String(rawDirectory || '').trim();
    if (!trimmed) return '';
    const selectedRoot = path.resolve(trimmed);
    const selectedName = path.basename(selectedRoot);
    const alreadyNamedBackupFolder = process.platform === 'win32'
      ? selectedName.toLowerCase() === APP_BACKUP_FOLDER_NAME.toLowerCase()
      : selectedName === APP_BACKUP_FOLDER_NAME;
    return alreadyNamedBackupFolder
      ? selectedRoot
      : path.join(selectedRoot, APP_BACKUP_FOLDER_NAME);
  }

  _isSeparateBackupPath(candidatePath) {
    if (!candidatePath) return false;
    const backupRoot = path.resolve(candidatePath);
    const appRoot = path.resolve(this.storageDir);
    const normalizedBackup = process.platform === 'win32' ? backupRoot.toLowerCase() : backupRoot;
    const normalizedApp = process.platform === 'win32' ? appRoot.toLowerCase() : appRoot;
    const backupInsideApp = path.relative(normalizedApp, normalizedBackup);
    const appInsideBackup = path.relative(normalizedBackup, normalizedApp);
    if (!backupInsideApp || (!backupInsideApp.startsWith('..') && !path.isAbsolute(backupInsideApp)) ||
        !appInsideBackup || (!appInsideBackup.startsWith('..') && !path.isAbsolute(appInsideBackup))) {
      return false;
    }
    return true;
  }

  _getActiveBackupsDir() {
    const cfg = this.getMeshConfig();
    if (cfg.backupDirectory && this._isSeparateBackupPath(cfg.backupDirectory)) {
      return path.resolve(cfg.backupDirectory);
    }
    return path.resolve(this.backupsDir);
  }

  saveMeshConfig(updates = {}) {
    const prev = this.getMeshConfig();
    const parsedPort = updates.port !== undefined ? Number(updates.port) : prev.port;
    const safePort = Number.isInteger(parsedPort) && parsedPort >= 1024 && parsedPort <= 65535 ? parsedPort : prev.port;
    const nextConfig = {
      meshIp: typeof updates.meshIp === 'string' && updates.meshIp.trim() ? updates.meshIp.trim() : prev.meshIp,
      port: safePort,
      bindMode: updates.bindMode === 'mesh_only' ? 'mesh_only' : updates.bindMode === 'all' ? 'all' : prev.bindMode,
      requireApproval: true, // مفيش إعداد بيلغي الاعتماد خلاص
      autoBackupHours: updates.autoBackupHours !== undefined && Number.isFinite(Number(updates.autoBackupHours))
        ? Math.max(0, Number(updates.autoBackupHours))
        : prev.autoBackupHours,
      lastAutoBackupAt: updates.lastAutoBackupAt !== undefined ? updates.lastAutoBackupAt : prev.lastAutoBackupAt,
      backupDirectory: updates.backupDirectory !== undefined ? String(updates.backupDirectory || '').trim() : prev.backupDirectory,
      lastExternalBackupAt: prev.lastExternalBackupAt,
      lastBackupError: prev.lastBackupError || null,
    };
    if (nextConfig.backupDirectory) {
      const backupRoot = this._resolveBackupFolderPath(nextConfig.backupDirectory);
      if (!this._isSeparateBackupPath(backupRoot)) {
        throw new Error('BACKUP_DIRECTORY_MUST_BE_SEPARATE');
      }
      fs.mkdirSync(backupRoot, { recursive: true, mode: 0o700 });
      nextConfig.backupDirectory = backupRoot;
    }

    if (!this.state.settings) this.state.settings = {};
    if (typeof updates.officeName === 'string' && updates.officeName.trim()) {
      this.state.settings.office_name = updates.officeName.trim();
    }
    this.state.settings.mesh_config = nextConfig;
    this._atomicSaveToDisk();
    this._scheduleAutoBackup();
    return this.getMeshConfig();
  }

  _normalizeDeviceRecord(d) {
    if (!d || typeof d !== 'object') return d;
    const nowMs = Date.now();
    let changed = false;
    let blockedUntil = d.blockedUntil || null;
    let blockedAt = d.blockedAt || null;
    let blockReason = d.blockReason || null;
    const wipePending = Boolean(d.wipePending);

    if (blockedUntil && !wipePending) {
      const untilMs = new Date(blockedUntil).getTime();
      if (!Number.isFinite(untilMs) || untilMs <= nowMs) {
        blockedUntil = null;
        blockedAt = null;
        blockReason = null;
        changed = true;
      }
    }

    const hasToken = Boolean(d.authToken || d.sessionToken);
    const isRevoked = d.isActive === false || d.status === 'revoked' || !hasToken;
    const isBlocked = !isRevoked && (wipePending || Boolean(blockedUntil && new Date(blockedUntil).getTime() > nowMs));
    const computedStatus = isRevoked ? 'revoked' : isBlocked ? 'blocked' : 'active';

    if (d.status !== computedStatus) {
      changed = true;
    }

    return {
      normalized: {
        ...d,
        isActive: !isRevoked,
        status: computedStatus,
        blockedUntil,
        blockedAt,
        blockReason,
        wipePending,
      },
      changed,
    };
  }

  listLawyerDevices() {
    let anyChanged = false;
    const mapped = (this.state.trusted_devices || []).map((d) => {
      const { normalized, changed } = this._normalizeDeviceRecord(d);
      if (changed) anyChanged = true;
      return normalized;
    });
    if (anyChanged) {
      this.state.trusted_devices = mapped;
      this._atomicSaveToDisk();
    }
    return mapped;
  }

  issueLawyerDevice(options = {}) {
    const crypto = require('crypto');
    const cleanLawyerName = (options.lawyerName || options.lawyer_name || 'محامٍ معتمد').trim();
    const cleanLawyerId = (options.lawyerId || options.lawyer_id || `lawyer_${crypto.randomBytes(4).toString('hex')}`).trim();
    const cleanDeviceName = (options.deviceName || options.device_name || `هاتف ${cleanLawyerName}`).trim();
    const cleanMeshIp = (options.meshIp || options.mesh_ip || '').trim();
    const deviceId = (options.deviceId || options.device_id || `mob_${crypto.randomBytes(6).toString('hex')}`).trim();
    const authToken = crypto.randomBytes(24).toString('hex');
    const now = new Date().toISOString();

    const record = {
      deviceId,
      lawyerId: cleanLawyerId,
      lawyerName: cleanLawyerName,
      deviceName: cleanDeviceName,
      meshIp: cleanMeshIp,
      ipAddress: cleanMeshIp || undefined,
      authToken,
      sessionToken: authToken,
      revokedToken: null,
      isActive: true,
      status: 'active',
      isOnline: false,
      pairedAt: now,
      lastSyncAt: null,
      revokedAt: null,
      blockedUntil: null,
      blockedAt: null,
      blockReason: null,
    };

    const idx = this.state.trusted_devices.findIndex((d) => d.deviceId === deviceId);
    if (idx >= 0) {
      this.state.trusted_devices[idx] = { ...this.state.trusted_devices[idx], ...record };
    } else {
      this.state.trusted_devices.unshift(record);
    }
    this._atomicSaveToDisk();
    return record;
  }

  revokeLawyerDevice(deviceId) {
    if (!deviceId) return { success: false, error: 'DEVICE_ID_REQUIRED' };
    const idx = this.state.trusted_devices.findIndex((d) => d.deviceId === deviceId);
    if (idx < 0) return { success: false, error: 'DEVICE_NOT_FOUND' };
    const current = this.state.trusted_devices[idx];
    const preservedToken = current.authToken || current.sessionToken || current.revokedToken || null;
    this.state.trusted_devices[idx] = {
      ...current,
      revokedToken: preservedToken,
      isActive: false,
      status: 'revoked',
      isOnline: false,
      authToken: null,
      sessionToken: null,
      blockedUntil: null,
      blockedAt: null,
      blockReason: null,
      revokedAt: new Date().toISOString(),
    };
    this._atomicSaveToDisk();
    return { success: true, deviceId, device: this.state.trusted_devices[idx] };
  }

  activateLawyerDevice(deviceId) {
    if (!deviceId) return { success: false, error: 'DEVICE_ID_REQUIRED' };
    const idx = this.state.trusted_devices.findIndex((d) => d.deviceId === deviceId);
    if (idx < 0) return { success: false, error: 'DEVICE_NOT_FOUND' };
    const crypto = require('crypto');
    const current = this.state.trusted_devices[idx];
    const restoredToken = current.authToken || current.sessionToken || current.revokedToken || crypto.randomBytes(24).toString('hex');
    this.state.trusted_devices[idx] = {
      ...current,
      authToken: restoredToken,
      sessionToken: restoredToken,
      revokedToken: null,
      isActive: true,
      status: 'active',
      revokedAt: null,
      blockedUntil: null,
      blockedAt: null,
      blockReason: null,
    };
    this._atomicSaveToDisk();
    return { success: true, deviceId, device: this.state.trusted_devices[idx] };
  }

  blockLawyerDevice(deviceId, durationMinutes = 60, reason = '') {
    if (!deviceId) return { success: false, error: 'DEVICE_ID_REQUIRED' };
    const idx = this.state.trusted_devices.findIndex((d) => d.deviceId === deviceId);
    if (idx < 0) return { success: false, error: 'DEVICE_NOT_FOUND' };
    const current = this.state.trusted_devices[idx];
    const parsedMinutes = Number(durationMinutes);
    const safeMinutes = Number.isFinite(parsedMinutes) && parsedMinutes > 0 ? Math.min(parsedMinutes, 43200) : 60;
    const nowMs = Date.now();
    const blockedAt = new Date(nowMs).toISOString();
    const blockedUntil = new Date(nowMs + safeMinutes * 60 * 1000).toISOString();
    const cleanReason = typeof reason === 'string' && reason.trim() ? reason.trim() : null;

    if (current.isActive === false || current.status === 'revoked') {
      return { success: false, error: 'DEVICE_ALREADY_REVOKED' };
    }

    this.state.trusted_devices[idx] = {
      ...current,
      status: 'blocked',
      isOnline: false,
      blockedAt,
      blockedUntil,
      blockReason: cleanReason,
      wipePending: true,
    };
    this._atomicSaveToDisk();
    return { success: true, deviceId, blockedUntil, device: this.state.trusted_devices[idx] };
  }

  unblockLawyerDevice(deviceId) {
    if (!deviceId) return { success: false, error: 'DEVICE_ID_REQUIRED' };
    const idx = this.state.trusted_devices.findIndex((d) => d.deviceId === deviceId);
    if (idx < 0) return { success: false, error: 'DEVICE_NOT_FOUND' };
    const current = this.state.trusted_devices[idx];
    const isRevoked = current.isActive === false || (!current.authToken && !current.sessionToken);
    this.state.trusted_devices[idx] = {
      ...current,
      status: isRevoked ? 'revoked' : 'active',
      blockedAt: null,
      blockedUntil: null,
      blockReason: null,
      wipePending: false,
    };
    this._atomicSaveToDisk();
    return { success: true, deviceId, device: this.state.trusted_devices[idx] };
  }

  deleteLawyerDevice(deviceId) {
    if (!deviceId) return { success: false, error: 'DEVICE_ID_REQUIRED' };
    const idx = this.state.trusted_devices.findIndex((d) => d.deviceId === deviceId);
    if (idx < 0) return { success: false, error: 'DEVICE_NOT_FOUND' };
    const current = this.state.trusted_devices[idx];
    const isRevoked =
      current.isActive === false ||
      current.status === 'revoked' ||
      (!current.authToken && !current.sessionToken);
    if (!isRevoked) {
      return {
        success: false,
        error: 'DEVICE_NOT_REVOKED',
        message: 'يجب إيقاف صلاحية الجهاز أولاً قبل حذفه من لائحة المحامين.',
      };
    }
    this.state.trusted_devices = this.state.trusted_devices.filter((d) => d.deviceId !== deviceId);
    this._atomicSaveToDisk();
    return { success: true, deviceId, deleted: true };
  }

  authenticateLawyerRequest({ token, lawyerId, deviceId, requireToken = true } = {}) {
    const cleanToken = typeof token === 'string' ? token.trim() : '';
    const cleanDeviceId = typeof deviceId === 'string' ? deviceId.trim() : '';
    const cleanLawyerId = typeof lawyerId === 'string' ? lawyerId.trim() : '';
    const devices = this.listLawyerDevices();

    if (cleanDeviceId) {
      const byDevice = devices.find((d) => d && d.deviceId === cleanDeviceId);
      if (byDevice) {
        if (byDevice.status === 'revoked' || byDevice.isActive === false) {
          return {
            valid: false,
            statusCode: 401,
            error: 'DEVICE_REVOKED',
            accessStatus: 'revoked',
            device: byDevice,
            message: S.t02,
          };
        }
        if (byDevice.status === 'blocked' && byDevice.blockedUntil) {
          return {
            valid: false,
            statusCode: 403,
            error: 'DEVICE_TEMPORARILY_BLOCKED',
            accessStatus: 'blocked',
            blockedUntil: byDevice.blockedUntil,
            blockReason: byDevice.blockReason || null,
            device: byDevice,
            message: `هذا الجهاز محظور مؤقتاً حتى ${new Date(byDevice.blockedUntil).toLocaleString('ar-EG')}.`,
          };
        }
      }
    }

    if (!cleanToken) {
      if (!requireToken && cleanDeviceId) {
        const byDevice = devices.find((d) => d && d.deviceId === cleanDeviceId);
        if (!byDevice) {
          return {
            valid: false,
            statusCode: 401,
            error: 'DEVICE_UNAUTHORIZED',
            accessStatus: 'unauthorized',
            message: 'هذا الجهاز غير مصرح له بالوصول إلى المكتب.',
          };
        }
        if (cleanLawyerId && byDevice.lawyerId && byDevice.lawyerId !== cleanLawyerId) {
          return {
            valid: false,
            statusCode: 401,
            error: 'INVALID_OR_REVOKED_TOKEN',
            accessStatus: 'unauthorized',
            message: 'بيانات تعريف المحامي لا تطابق الجهاز المصرح له.',
          };
        }
        return { valid: true, device: byDevice };
      }
      return {
        valid: false,
        statusCode: 401,
        error: 'MISSING_AUTH_TOKEN',
        accessStatus: 'unauthorized',
        message: S.t04,
      };
    }

    const revokedMatch = devices.find(
      (d) =>
        d &&
        (d.isActive === false || d.status === 'revoked') &&
        d.revokedToken === cleanToken &&
        (!cleanDeviceId || d.deviceId === cleanDeviceId)
    );
    if (revokedMatch) {
      return {
        valid: false,
        statusCode: 401,
        error: 'DEVICE_REVOKED',
        accessStatus: 'revoked',
        device: revokedMatch,
        message: S.t02,
      };
    }

    const match = devices.find((d) => {
      if (!d || d.isActive === false || d.status === 'revoked') return false;
      const expected = d.authToken || d.sessionToken;
      if (!expected || !safeTokenEqual(expected, cleanToken)) return false;
      if (cleanDeviceId && d.deviceId && d.deviceId !== cleanDeviceId) return false;
      if (cleanLawyerId && d.lawyerId && d.lawyerId !== cleanLawyerId) return false;
      return true;
    });

    if (!match) {
      return {
        valid: false,
        statusCode: 401,
        error: 'INVALID_OR_REVOKED_TOKEN',
        accessStatus: 'revoked',
        message: S.t05,
      };
    }

    if (match.status === 'blocked' && match.blockedUntil) {
      return {
        valid: false,
        statusCode: 403,
        error: 'DEVICE_TEMPORARILY_BLOCKED',
        accessStatus: 'blocked',
        blockedUntil: match.blockedUntil,
        blockReason: match.blockReason || null,
        device: match,
        message: `هذا الجهاز محظور مؤقتاً حتى ${new Date(match.blockedUntil).toLocaleString('ar-EG')}.`,
      };
    }

    return { valid: true, device: match };
  }

  // ============================================================================
  // MANAGER APPROVAL QUEUE FOR OFFLINE FIELD SUBMISSIONS
  // ============================================================================

  _buildApprovalSummary(entityType, record, operation = 'upsert') {
    const prefix = operation === 'delete' ? 'حذف: ' : '';
    if (!record) return `${prefix}`;
    if (entityType === 'client') return `${prefix}${record.name || 'موكل'}`;
    if (entityType === 'case') return `${prefix}قضية ${record.no || record.case_number || ''} — ${record.client || ''}`.trim();
    if (entityType === 'session') return `${prefix}جلسة ${record.date || record.session_date || ''} — ${record.case_no || record.case_number || record.client || ''}`.trim();
    if (entityType === 'document') return `${prefix}${record.title || record.file_name || 'مستند مرفق'}`;
    if (entityType === 'archive') return `${prefix}${record.title || 'ملف أرشيف'}`;
    if (entityType === 'execution') return `${prefix}${record.type || 'إجراء'} — ${record.caseNo || record.case_number || ''} ${record.client || ''}`.trim();
    if (entityType === 'borrow') return `${prefix}إعارة: ${record.doc || 'مستند'} — ${record.person || ''}`.trim();
    if (entityType === 'note') return `${prefix}ملاحظة: ${record.title || 'بدون عنوان'}`;
    if (entityType === 'audio_note') return `${prefix}تسجيل صوتي: ${record.title || ''}`.trim();
    if (entityType === 'field_expense' || entityType === 'expense') {
      return `${prefix}مصروف ميداني: ${record.category || 'عام'} (${Number(record.amount) || 0} ج.م)`.trim();
    }
    return `${prefix}${record.id || ''}`;
  }

  extractTypedDeletionsFromPayload(incomingData = {}) {
    const entries = [];
    if (!incomingData || typeof incomingData !== 'object') return entries;
    const now = new Date().toISOString();
    const pushItem = (item, fallbackType) => {
      if (!item) return;
      if (typeof item === 'string') {
        const clean = item.trim();
        if (clean) entries.push([clean, { id: clean, type: fallbackType || 'record', deletedAt: now }]);
        return;
      }
      if (typeof item === 'object') {
        const targetId = String(item.uuid || item.record_uuid || item.id || '').trim();
        if (!targetId) return;
        const rawEntity = String(item.entity_name || item.entity || item.table || item.type || fallbackType || 'record').trim().toLowerCase();
        const typeMap = {
          cases: 'case', case: 'case',
          sessions: 'session', session: 'session', hearings: 'session', hearing: 'session',
          clients: 'client', client: 'client',
          documents: 'document', document: 'document',
          archive: 'archive',
          audio_notes: 'audio_note', audio_note: 'audio_note', audionote: 'audio_note',
          legal_actions: 'execution', legal_action: 'execution', execution: 'execution', executions: 'execution',
          document_loans: 'borrow', document_loan: 'borrow', borrow: 'borrow', borrowings: 'borrow',
          notebook_notes: 'note', notebook_note: 'note', notes: 'note', note: 'note',
          field_expenses: 'expense', field_expense: 'expense', expenses: 'expense', expense: 'expense',
        };
        entries.push([
          targetId,
          {
            id: targetId,
            type: typeMap[rawEntity] || fallbackType || 'record',
            deletedAt: item.deleted_at || item.deletedAt || item.updated_at || now,
            updatedAt: item.updatedAt ?? item.updated_at ?? item.deleted_at ?? now,
          },
        ]);
      }
    };

    const typedArrays = [
      ['deleted_cases', 'case'],
      ['deleted_sessions', 'session'],
      ['deleted_hearings', 'session'],
      ['deleted_clients', 'client'],
      ['deleted_documents', 'document'],
      ['deleted_archive', 'archive'],
      ['deleted_audio_notes', 'audio_note'],
      ['deleted_legal_actions', 'execution'],
      ['deleted_document_loans', 'borrow'],
      ['deleted_notebook_notes', 'note'],
      ['deleted_notes', 'note'],
      ['deleted_field_expenses', 'expense'],
      ['deletedFieldExpenses', 'expense'],
      ['deleted_uuids', 'record'],
      ['deleted_ids', 'record'],
      ['deletions', undefined],
    ];
    for (const [key, fallbackType] of typedArrays) {
      if (Array.isArray(incomingData[key])) {
        incomingData[key].forEach((item) => pushItem(item, fallbackType));
      }
    }

    const rawMap = incomingData.deletedIds || incomingData.tombstones;
    if (rawMap && typeof rawMap === 'object') {
      if (Array.isArray(rawMap)) {
        rawMap.forEach((item) => pushItem(item, 'record'));
      } else {
        Object.entries(rawMap).forEach(([k, v]) => {
          const clean = String(k || '').trim();
          if (!clean) return;
          if (typeof v === 'object' && v !== null) {
            pushItem({ id: clean, ...v }, v.type || 'record');
          } else {
            entries.push([clean, { id: clean, type: 'record', deletedAt: v || now, updatedAt: v || now }]);
          }
        });
      }
    }
    return entries;
  }

  enqueuePendingSubmission(incomingData = {}, lawyerInfo = {}) {
    const crypto = require('crypto');
    if (!Array.isArray(this.state.pending_approvals)) {
      this.state.pending_approvals = [];
    }
    if (!this.state.tombstones) {
      this.state.tombstones = {};
    }

    const now = new Date().toISOString();
    const lawyerId = lawyerInfo.lawyerId || lawyerInfo.lawyer_id || 'unknown_lawyer';
    const lawyerName = lawyerInfo.lawyerName || lawyerInfo.lawyer_name || lawyerInfo.deviceName || 'محامٍ ميداني';
    const deviceId = lawyerInfo.deviceId || lawyerInfo.device_id || 'mobile_spoke';

    const allCases = Object.values(this.state.cases || {});
    const queuedItems = [];
    const acceptedIds = [];
    const deduplicatedIds = [];

    const entityToTable = {
      client: 'clients',
      case: 'cases',
      session: 'sessions',
      document: 'documents',
      archive: 'archive',
      ...EXTRA_TABLE_BY_TYPE,
    };

    const incomingDeleteEntries = [];

    const pushPending = (entityType, normalized) => {
      if (!normalized || !normalized.id) return;
      const recId = String(normalized.id);
      if (normalized.isDeleted) {
        incomingDeleteEntries.push([
          recId,
          {
            id: recId,
            type: entityType,
            deletedAt: normalized.updated_at || now,
            updatedAt: normalized.updatedAt || Date.now(),
          },
        ]);
        return;
      }
      if (!acceptedIds.includes(recId)) acceptedIds.push(recId);

      const incomingMs = toEpochMs(normalized.updatedAt ?? normalized.updated_at, Date.now());
      const incomingFp = recordFingerprint(entityType, normalized);

      // 1. Tombstone check: do not re-queue a record already deleted at or after this edit
      const tomb = this.state.tombstones[recId];
      if (tomb) {
        const tombMs = toEpochMs(typeof tomb === 'string' ? tomb : (tomb.updatedAt ?? tomb.deletedAt ?? tomb.deleted_at), 0);
        if (tombMs >= incomingMs) {
          deduplicatedIds.push(recId);
          return;
        }
      }

      // 2. Live approved store deduplication (idempotent re-push after approval)
      const tableName = entityToTable[entityType];
      const existingLive = tableName && this.state[tableName] ? this.state[tableName][recId] : null;
      if (existingLive && !existingLive.isDeleted && existingLive.approval_status !== 'pending_review' && existingLive.approval_status !== 'rejected') {
        const existingMs = toEpochMs(existingLive.updatedAt ?? existingLive.updated_at, 0);
        const existingFp = recordFingerprint(entityType, existingLive);
        if (existingFp === incomingFp || existingMs >= incomingMs) {
          deduplicatedIds.push(recId);
          return;
        }
      }

      // 3. Prior approval/rejection history deduplication
      const priorDone = this.state.pending_approvals.find(
        (item) =>
          item &&
          item.entityType === entityType &&
          item.recordId === recId &&
          (item.operation || 'upsert') === 'upsert' &&
          (item.status === 'approved' || item.status === 'rejected')
      );
      if (priorDone) {
        const priorMs = Math.max(
          toEpochMs(priorDone.record && (priorDone.record.updatedAt ?? priorDone.record.updated_at), 0),
          toEpochMs(priorDone.reviewedAt, 0),
          toEpochMs(priorDone.submittedAt, 0)
        );
        const priorFp = priorDone.fingerprint || recordFingerprint(entityType, priorDone.record);
        if (priorDone.status === 'approved' && (priorFp === incomingFp || priorMs >= incomingMs)) {
          deduplicatedIds.push(recId);
          return;
        }
        if (priorDone.status === 'rejected' && priorFp === incomingFp && priorMs >= incomingMs) {
          deduplicatedIds.push(recId);
          return;
        }
      }

      const tagged = {
        ...normalized,
        isDeleted: false,
        approval_status: 'pending_review',
        lawyer_id: normalized.lawyer_id || lawyerId,
        submitted_by_lawyer_id: lawyerId,
        submitted_by_lawyer_name: lawyerName,
        submitted_device_id: deviceId,
      };

      const existingIdx = this.state.pending_approvals.findIndex(
        (item) =>
          item.status === 'pending_review' &&
          item.entityType === entityType &&
          item.recordId === recId &&
          (item.operation || 'upsert') === 'upsert'
      );

      const entry = {
        id: existingIdx >= 0 ? this.state.pending_approvals[existingIdx].id : `apr_${crypto.randomUUID()}`,
        entityType,
        operation: 'upsert',
        recordId: recId,
        fingerprint: incomingFp,
        summary: this._buildApprovalSummary(entityType, tagged, 'upsert'),
        record: tagged,
        lawyerId,
        lawyerName,
        deviceId,
        status: 'pending_review',
        submittedAt: now,
        reviewedAt: null,
        rejectionReason: null,
      };

      if (existingIdx >= 0) {
        this.state.pending_approvals[existingIdx] = entry;
      } else {
        this.state.pending_approvals.unshift(entry);
      }
      queuedItems.push(entry);
    };

    const rawClients = incomingData.clients || incomingData.client_list || [];
    if (Array.isArray(rawClients)) {
      rawClients.forEach((raw) => {
        if (!raw || (!raw.id && !raw.name && !raw.client_name)) return;
        const norm = normalizeClientRecord({ ...raw, device_name: raw.device_name || lawyerName }, 'mobile');
        pushPending('client', norm);
      });
    }

    const rawCases = incomingData.cases || incomingData.case_list || incomingData.casesList || [];
    const stagedCases = [...allCases];
    if (Array.isArray(rawCases)) {
      rawCases.forEach((raw) => {
        if (!raw || (!raw.id && !raw.no && !raw.case_number && !raw.caseNumber)) return;
        const norm = normalizeCaseRecord({ ...raw, device_name: raw.device_name || lawyerName }, 'mobile');
        if (norm) {
          stagedCases.push(norm);
          pushPending('case', norm);
        }
      });
    }

    const rawSessions = incomingData.sessions || incomingData.hearings || incomingData.session_list || incomingData.hearing_list || [];
    if (Array.isArray(rawSessions)) {
      rawSessions.forEach((raw) => {
        if (!raw || (!raw.id && !raw.case_id && !raw.case_number && !raw.no && !raw.date && !raw.session_date && !raw.hearing_date)) return;
        const norm = normalizeSessionRecord({ ...raw, device_name: raw.device_name || lawyerName }, stagedCases, 'mobile');
        pushPending('session', norm);
      });
    }

    const rawArchive = incomingData.archive || incomingData.archive_list || [];
    if (Array.isArray(rawArchive)) {
      rawArchive.forEach((raw) => {
        const norm = normalizeArchiveRecord(raw, 'mobile');
        pushPending('archive', norm);
      });
    }

    const rawDocs = incomingData.documents || incomingData.document_list || [];
    if (Array.isArray(rawDocs)) {
      rawDocs.forEach((raw) => {
        const norm = normalizeDocumentRecord({ ...raw, device_name: raw.device_name || lawyerName }, 'mobile');
        pushPending('document', norm);
      });
    }

    // Executions / borrowings / notebook notes (Android names or desktop names)
    const firstList = (...lists) => lists.find((l) => Array.isArray(l) && l.length > 0) || [];
    const rawExecs = firstList(incomingData.legal_actions, incomingData.legalActions, incomingData.executions);
    rawExecs.forEach((raw) => {
      pushPending('execution', normalizeExecutionRecord({ ...raw, device_name: raw.device_name || lawyerName }, 'mobile'));
    });
    const rawLoans = firstList(incomingData.document_loans, incomingData.documentLoans, incomingData.borrowings);
    rawLoans.forEach((raw) => {
      pushPending('borrow', normalizeBorrowRecord({ ...raw, device_name: raw.device_name || lawyerName }, 'mobile'));
    });
    const rawNotes = firstList(incomingData.notebook_notes, incomingData.notebookNotes, incomingData.notes);
    rawNotes.forEach((raw) => {
      if (raw && (raw.attach_to_desktop_notebook === false || raw.attachToDesktopNotebook === false)) {
        // Lawyer chose to keep this note on the phone only: acknowledge, do not import.
        if (raw.id && !acceptedIds.includes(String(raw.id))) acceptedIds.push(String(raw.id));
        return;
      }
      pushPending('note', normalizeNoteRecord({ ...raw, device_name: raw.device_name || lawyerName }, 'mobile'));
    });

    // 4. Process incoming deletions from mobile device (deletedIds/tombstones + Android typed delete arrays + any isDeleted:true items)
    const extractedDeletes = this.extractTypedDeletionsFromPayload(incomingData);
    if (extractedDeletes.length > 0) {
      incomingDeleteEntries.push(...extractedDeletes);
    }

    if (incomingDeleteEntries.length > 0) {
      for (const [rawId, rawVal] of incomingDeleteEntries) {
        const delId = String(rawId || '').trim();
        if (!delId) continue;
        if (!acceptedIds.includes(delId)) acceptedIds.push(delId);

        const rawTs = typeof rawVal === 'object' && rawVal !== null
          ? (rawVal.updatedAt ?? rawVal.deletedAt ?? rawVal.deleted_at)
          : rawVal;
        const delMs = toEpochMs(rawTs, Date.now());
        const delIso = toIsoTimestamp(delMs);
        const hintType = typeof rawVal === 'object' && rawVal !== null ? rawVal.type || rawVal.entityType : undefined;

        const existingTomb = this.state.tombstones[delId];
        if (existingTomb) {
          const existingTombMs = toEpochMs(
            typeof existingTomb === 'string' ? existingTomb : (existingTomb.updatedAt ?? existingTomb.deletedAt ?? existingTomb.deleted_at),
            0
          );
          if (existingTombMs >= delMs) {
            deduplicatedIds.push(delId);
            continue;
          }
        }

        const liveLoc = this._findRecordLocation(delId, hintType);
        if (!liveLoc || (liveLoc.record && liveLoc.record.isDeleted)) {
          // Record is not active in live DB -> remove pending draft and store tombstone immediately
          this._purgePendingForRecord(delId);
          this.state.tombstones[delId] = { id: delId, type: hintType || (liveLoc && liveLoc.entityType) || 'record', deletedAt: delIso, updatedAt: delMs };
          deduplicatedIds.push(delId);
          continue;
        }

        const priorDeleteDone = this.state.pending_approvals.find(
          (item) =>
            item &&
            item.recordId === delId &&
            item.operation === 'delete' &&
            (item.status === 'approved' || item.status === 'rejected') &&
            toEpochMs(item.reviewedAt || item.submittedAt, 0) >= delMs
        );
        if (priorDeleteDone) {
          deduplicatedIds.push(delId);
          continue;
        }

        const existingDelIdx = this.state.pending_approvals.findIndex(
          (item) => item.status === 'pending_review' && item.recordId === delId && item.operation === 'delete'
        );

        const delEntry = {
          id: existingDelIdx >= 0 ? this.state.pending_approvals[existingDelIdx].id : `apr_${crypto.randomUUID()}`,
          entityType: liveLoc.entityType,
          operation: 'delete',
          recordId: delId,
          fingerprint: `DELETE:${delId}`,
          summary: this._buildApprovalSummary(liveLoc.entityType, liveLoc.record, 'delete'),
          record: {
            ...liveLoc.record,
            isDeleted: true,
            deletedAt: delIso,
            updatedAt: delMs,
            updated_at: delIso,
            submitted_by_lawyer_id: lawyerId,
            submitted_by_lawyer_name: lawyerName,
            submitted_device_id: deviceId,
          },
          lawyerId,
          lawyerName,
          deviceId,
          status: 'pending_review',
          submittedAt: now,
          reviewedAt: null,
          rejectionReason: null,
        };

        if (existingDelIdx >= 0) {
          this.state.pending_approvals[existingDelIdx] = delEntry;
        } else {
          this.state.pending_approvals.unshift(delEntry);
        }
        queuedItems.push(delEntry);
      }
    }

    this._atomicSaveToDisk();
    return {
      queuedCount: queuedItems.length,
      queuedItems,
      acceptedIds,
      deduplicatedCount: deduplicatedIds.length,
      deduplicatedIds,
    };
  }

  getPendingApprovals(statusFilter = 'pending_review') {
    const list = (Array.isArray(this.state.pending_approvals) ? this.state.pending_approvals : [])
      .filter(Boolean);
    if (!statusFilter || statusFilter === 'all') return [...list];
    return list.filter((item) => item.status === statusFilter);
  }

  readSafeMediaDataUrl(filePath, preferredMimeType = '') {
    if (!filePath || typeof filePath !== 'string') {
      return { success: false, error: 'INVALID_FILE_PATH' };
    }
    const candidate = path.resolve(String(filePath).trim());
    const allowedRoots = [
      path.resolve(this.storageDir),
      path.resolve(path.join(os.homedir(), '.legalai-pro')),
    ];
    for (const c of Object.values(this.state.cases || {})) {
      if (c && c.dir && typeof c.dir === 'string' && !c.dir.startsWith('http')) {
        allowedRoots.push(path.resolve(c.dir));
      }
    }
    for (const cl of Object.values(this.state.clients || {})) {
      if (cl && cl.folder_path && typeof cl.folder_path === 'string') {
        allowedRoots.push(path.resolve(cl.folder_path));
      }
    }
    const knownStoredPaths = new Set();
    for (const d of Object.values(this.state.documents || {})) {
      if (d && (d.file_path || d.filePath)) knownStoredPaths.add(path.resolve(String(d.file_path || d.filePath)));
    }
    for (const a of Object.values(this.state.audio_notes || {})) {
      if (a && (a.file_path || a.filePath)) knownStoredPaths.add(path.resolve(String(a.file_path || a.filePath)));
    }
    const isUnderAllowedRoot = allowedRoots.some((root) => candidate === root || candidate.startsWith(root + path.sep));
    if (!isUnderAllowedRoot && !knownStoredPaths.has(candidate)) {
      return { success: false, error: 'FILE_ACCESS_DENIED' };
    }
    if (!fs.existsSync(candidate)) {
      return { success: false, error: 'FILE_NOT_FOUND' };
    }
    const stat = fs.statSync(candidate);
    if (!stat.isFile() || stat.size > 64 * 1024 * 1024) {
      return { success: false, error: 'FILE_TOO_LARGE_OR_INVALID' };
    }
    const ext = path.extname(candidate).toLowerCase();
    const mime = preferredMimeType || ({
      '.pdf': 'application/pdf',
      '.jpg': 'image/jpeg',
      '.jpeg': 'image/jpeg',
      '.png': 'image/png',
      '.webp': 'image/webp',
      '.m4a': 'audio/mp4',
      '.mp3': 'audio/mpeg',
      '.wav': 'audio/wav',
      '.ogg': 'audio/ogg',
      '.aac': 'audio/aac',
    }[ext] || 'application/octet-stream');
    const base64 = fs.readFileSync(candidate).toString('base64');
    return {
      success: true,
      mimeType: mime,
      sizeBytes: stat.size,
      dataUrl: `data:${mime};base64,${base64}`,
    };
  }

  approvePendingItem(approvalId) {
    if (!Array.isArray(this.state.pending_approvals)) {
      return { success: false, error: 'NOT_FOUND' };
    }
    const idx = this.state.pending_approvals.findIndex((item) => item.id === approvalId);
    if (idx < 0) return { success: false, error: 'APPROVAL_NOT_FOUND' };

    const item = this.state.pending_approvals[idx];
    const itemRecMs = toEpochMs(item.record && (item.record.updatedAt ?? item.record.updated_at ?? item.record.deletedAt), 0);
    const nowMs = Math.max(Date.now(), itemRecMs);
    const now = new Date(nowMs).toISOString();

    if (item.operation === 'delete') {
      const recId = item.recordId;
      if (item.entityType === 'client') this.deleteClient(recId, approvalId, nowMs);
      else if (item.entityType === 'case') this.deleteCase(recId, approvalId, nowMs);
      else if (item.entityType === 'session') this.deleteSession(recId, approvalId, nowMs);
      else if (item.entityType === 'archive') this.deleteArchiveItem(recId, approvalId, nowMs);
      else if (item.entityType === 'document') this.deleteDocumentItem(recId, approvalId, nowMs);
      else if (EXTRA_TABLE_BY_TYPE[item.entityType]) this._deleteExtra(item.entityType, recId, approvalId, nowMs);
      else this.applyDeletedIds({ [recId]: { id: recId, type: item.entityType, deletedAt: now, updatedAt: nowMs } });

      const refreshedIdx = this.state.pending_approvals.findIndex((x) => x.id === approvalId);
      const targetIdx = refreshedIdx >= 0 ? refreshedIdx : idx;
      this.state.pending_approvals[targetIdx] = {
        ...item,
        status: 'approved',
        reviewedAt: now,
      };
      this._atomicSaveToDisk();
      return {
        success: true,
        item: this.state.pending_approvals[targetIdx],
        deletedId: recId,
        deletedEntityType: item.entityType,
        deletedAt: now,
      };
    }

    // Clear any older tombstone when manager approves re-creation/update
    if (this.state.tombstones && this.state.tombstones[item.recordId]) {
      delete this.state.tombstones[item.recordId];
    }

    const approvedRecord = {
      ...(item.record || {}),
      isDeleted: false,
      approval_status: 'approved',
      reviewed_at: now,
      updated_at: now,
      updatedAt: nowMs,
    };

    let savedRecord = null;
    if (item.entityType === 'client') {
      savedRecord = this.saveClient(approvedRecord);
    } else if (item.entityType === 'case') {
      savedRecord = this.saveCase(approvedRecord);
    } else if (item.entityType === 'session') {
      savedRecord = this.saveSession(approvedRecord);
    } else if (item.entityType === 'archive') {
      savedRecord = this.saveArchiveItem(approvedRecord);
    } else if (item.entityType === 'document') {
      savedRecord = this.saveDocumentItem(approvedRecord);
    } else if (EXTRA_TABLE_BY_TYPE[item.entityType]) {
      savedRecord = this._saveExtra(item.entityType, approvedRecord);
    }

    this.state.pending_approvals[idx] = {
      ...item,
      status: 'approved',
      reviewedAt: now,
      fingerprint: item.fingerprint || recordFingerprint(item.entityType, savedRecord || approvedRecord),
      record: savedRecord || approvedRecord,
    };
    this._atomicSaveToDisk();
    return { success: true, item: this.state.pending_approvals[idx], savedRecord: savedRecord || approvedRecord };
  }

  rejectPendingItem(approvalId, reason = '') {
    if (!Array.isArray(this.state.pending_approvals)) {
      return { success: false, error: 'NOT_FOUND' };
    }
    const idx = this.state.pending_approvals.findIndex((item) => item.id === approvalId);
    if (idx < 0) return { success: false, error: 'APPROVAL_NOT_FOUND' };

    const nowMs = Date.now();
    const now = new Date(nowMs).toISOString();
    const item = this.state.pending_approvals[idx];

    if (item.operation === 'delete' && item.recordId) {
      const liveLoc = this._findRecordLocation(item.recordId, item.entityType);
      if (liveLoc && liveLoc.table && this.state[liveLoc.table] && this.state[liveLoc.table][item.recordId]) {
        this.state[liveLoc.table][item.recordId] = {
          ...this.state[liveLoc.table][item.recordId],
          isDeleted: false,
          updated_at: now,
          updatedAt: nowMs,
        };
      }
      if (this.state.tombstones && this.state.tombstones[item.recordId]) {
        delete this.state.tombstones[item.recordId];
      }
    }

    this.state.pending_approvals[idx] = {
      ...item,
      status: 'rejected',
      reviewedAt: now,
      rejectionReason: reason || 'تم الرفض من مدير المكتب',
      record: {
        ...(item.record || {}),
        approval_status: 'rejected',
        reviewed_at: now,
        rejection_reason: reason || 'تم الرفض من مدير المكتب',
      },
    };
    this._atomicSaveToDisk();
    return { success: true, item: this.state.pending_approvals[idx] };
  }

  // ============================================================================
  // LOCAL DESKTOP BACKUP & RESTORE ENGINE
  // ============================================================================

  _pruneOlderBackups(targetDir, options = {}) {
    const resolvedDir = path.resolve(targetDir || '');
    if (!resolvedDir || !fs.existsSync(resolvedDir)) {
      return { deletedCount: 0, deletedFiles: [] };
    }
    const maxKeep = Number.isInteger(options.maxKeep) && options.maxKeep > 0 ? options.maxKeep : MAX_LOCAL_BACKUPS;
    const protectedNames = new Set((options.protectFileNames || []).map((name) => path.basename(String(name))));
    const files = fs.readdirSync(resolvedDir).filter((f) => f.endsWith('.json'));
    const entries = [];

    for (const fileName of files) {
      const fullPath = path.join(resolvedDir, fileName);
      try {
        const stat = fs.statSync(fullPath);
        if (!stat.isFile()) continue;
        let createdAtMs = NaN;
        let isValid = false;
        try {
          const parsed = JSON.parse(fs.readFileSync(fullPath, 'utf8'));
          if (isSupportedBackup(parsed) && getBackupIntegrityStatus(parsed) !== 'invalid') {
            isValid = true;
            const parsedMs = parsed.createdAt ? new Date(parsed.createdAt).getTime() : NaN;
            if (Number.isFinite(parsedMs)) createdAtMs = parsedMs;
          }
        } catch {}
        if (!isValid) continue;
        entries.push({
          fileName,
          fullPath,
          timestampMs: Number.isFinite(createdAtMs) ? createdAtMs : stat.mtimeMs,
          mtimeMs: stat.mtimeMs,
        });
      } catch {}
    }

    entries.sort((a, b) => (b.timestampMs - a.timestampMs) || (b.mtimeMs - a.mtimeMs));

    const kept = [];
    const toDelete = [];
    for (const entry of entries) {
      if (protectedNames.has(entry.fileName) || kept.length < maxKeep) {
        kept.push(entry);
      } else {
        toDelete.push(entry);
      }
    }

    const deletedFiles = [];
    for (const entry of toDelete) {
      try {
        if (fs.existsSync(entry.fullPath)) {
          fs.unlinkSync(entry.fullPath);
          deletedFiles.push(entry.fileName);
        }
      } catch (err) {
        console.warn('[BackupPrune] Failed to remove old backup:', entry.fileName, err.message);
      }
    }

    return { deletedCount: deletedFiles.length, deletedFiles };
  }

  createLocalBackup(label = 'manual', options = {}) {
    if (!fs.existsSync(this.backupsDir)) {
      fs.mkdirSync(this.backupsDir, { recursive: true, mode: 0o700 });
    }
    const safeLabel = String(label || 'manual').replace(/[^a-zA-Z0-9_-]/g, '_');
    const now = new Date();
    const stamp = now.toISOString().replace(/[:.]/g, '-');
    const fileName = `backup_${stamp}_${safeLabel}.json`;
    const internalFilePath = path.join(this.backupsDir, fileName);

    const snapshot = {
      version: 'legalai-mesh-backup-v1',
      backupType: 'full',
      label: safeLabel,
      createdAt: now.toISOString(),
      data: {
        cases: this.state.cases || {},
        sessions: this.state.sessions || {},
        clients: this.state.clients || {},
        archive: this.state.archive || {},
        documents: this.state.documents || {},
        poa_documents: this.state.poa_documents || {},
        finance_transactions: this.state.finance_transactions || {},
        executions: this.state.executions || {},
        borrowings: this.state.borrowings || {},
        notes: this.state.notes || {},
        audio_notes: this.state.audio_notes || {},
        review_cases: this.state.review_cases || {},
        tombstones: this.state.tombstones || {},
        trusted_devices: this.state.trusted_devices || [],
        pending_approvals: this.state.pending_approvals || [],
        settings: this.state.settings || {},
      },
    };
    snapshot.integrity = {
      algorithm: 'sha256',
      digest: calculateBackupDigest(snapshot),
    };

    const jsonStr = JSON.stringify(snapshot, null, 2);
    const writeAtomicAndVerify = (target) => {
      fs.mkdirSync(path.dirname(target), { recursive: true, mode: 0o700 });
      const temp = `${target}.${crypto.randomUUID()}.tmp`;
      fs.writeFileSync(temp, jsonStr, { encoding: 'utf8', mode: 0o600 });
      fs.renameSync(temp, target);
      const written = JSON.parse(fs.readFileSync(target, 'utf8'));
      if (!isSupportedBackup(written) || getBackupIntegrityStatus(written) !== 'verified') {
        throw new Error('BACKUP_WRITE_VERIFICATION_FAILED');
      }
    };

    const cfg = this.getMeshConfig();
    const configuredDir = String(cfg.backupDirectory || '').trim();
    // المجلد لازم يكون موجود فعلاً: مجلد اتشال أو قرص مش موصول مش "مسار صالح".
    const hasValidExternalDir = Boolean(configuredDir && this._isSeparateBackupPath(configuredDir) && fs.existsSync(configuredDir));
    // مفيش مسار افتراضي: النسخة السريعة بتتكتب في المجلد اللي المستخدم اختاره
    // بس. الملف ده نص صريح فيه أسماء موكلين، فما ينفعش يتحفظ في مجلد البرنامج
    // من غير ما يختار. لو المجلد اختفى، ده فشل باسمه مش نسخة ناجحة.
    // نسخة ما قبل الاستعادة استثناء: دي شبكة أمان لحظية قبل ما البيانات تتبدل،
    // فبتتحفظ جوّه مجلد البرنامج لو مفيش مجلد مختار، مش بتوقف الاستعادة.
    if (!hasValidExternalDir && safeLabel !== 'pre_restore') {
      throw new Error(configuredDir
        ? 'BACKUP_DESTINATION_UNAVAILABLE: مجلد النسخة السريعة مش متاح (اتحذف أو القرص مش موصول). اختار مجلد تاني.'
        : 'BACKUP_DESTINATION_REQUIRED: مفيش مجلد للنسخة السريعة. اختار المجلد الأول، ومفيش نسخة بتتعمل لحد ما تختار.');
    }
    const externalPath = hasValidExternalDir ? path.join(configuredDir, fileName) : null;
    if (externalPath) {
      writeAtomicAndVerify(externalPath);
      this.state.settings.mesh_config = { ...this.state.settings.mesh_config, lastExternalBackupAt: now.toISOString() };
    } else {
      writeAtomicAndVerify(internalFilePath);
    }

    let prunedCount = 0;
    if (!options.skipPrune) {
      const protectList = [fileName, ...(options.protectFileNames || [])];
      if (hasValidExternalDir) {
        const extPrune = this._pruneOlderBackups(cfg.backupDirectory, { maxKeep: MAX_LOCAL_BACKUPS, protectFileNames: protectList });
        prunedCount = extPrune.deletedCount;
        this._pruneOlderBackups(this.backupsDir, { maxKeep: MAX_LOCAL_BACKUPS, protectFileNames: protectList });
      } else {
        const intPrune = this._pruneOlderBackups(this.backupsDir, { maxKeep: MAX_LOCAL_BACKUPS, protectFileNames: protectList });
        prunedCount = intPrune.deletedCount;
      }
    }

    if (!this.state.settings) this.state.settings = {};
    if (!this.state.settings.mesh_config) this.state.settings.mesh_config = this.getMeshConfig();
    this.state.settings.mesh_config.lastBackupError = null;

    if (safeLabel === 'auto') {
      this.state.settings.mesh_config.lastAutoBackupAt = now.toISOString();
    }
    if (safeLabel === 'auto' || externalPath) this._atomicSaveToDisk();
    this._appendAuditEntry('backup', 'create', fileName);

    const activeFilePath = externalPath || internalFilePath;
    return {
      success: true,
      backupType: 'full',
      fileName,
      filePath: activeFilePath,
      externalPath,
      activeDirectory: this._getActiveBackupsDir(),
      prunedCount,
      label: safeLabel,
      createdAt: now.toISOString(),
      sizeBytes: Buffer.byteLength(jsonStr, 'utf8'),
      counts: {
        cases: Object.values(this.state.cases || {}).filter((r) => r && !r.isDeleted).length,
        clients: Object.values(this.state.clients || {}).filter((r) => r && !r.isDeleted).length,
        sessions: Object.values(this.state.sessions || {}).filter((r) => r && !r.isDeleted).length,
        documents: Object.values(this.state.documents || {}).filter((r) => r && !r.isDeleted).length,
        financeTransactions: Object.values(this.state.finance_transactions || {}).filter((r) => r && !r.isDeleted).length,
        pendingApprovals: (this.state.pending_approvals || []).filter((p) => p.status === 'pending_review').length,
      },
    };
  }

  listLocalBackups() {
    try {
      const targetDir = this._getActiveBackupsDir();
      if (!fs.existsSync(targetDir)) return [];
      const files = fs.readdirSync(targetDir).filter((f) => f.endsWith('.json'));
      const list = [];
      for (const fileName of files) {
        try {
          const fullPath = path.join(targetDir, fileName);
          const stat = fs.statSync(fullPath);
          const parsed = JSON.parse(fs.readFileSync(fullPath, 'utf8'));
          if (!isSupportedBackup(parsed)) continue;
          const data = parsed.data;
          list.push({
            id: fileName,
            fileName,
            filePath: fullPath,
            backupType: parsed.backupType || 'full',
            hasUiSettings: Boolean(data.settings && data.settings.renderer_state),
            label: parsed.label || 'manual',
            createdAt: parsed.createdAt || stat.mtime.toISOString(),
            sizeBytes: stat.size,
            integrityStatus: getBackupIntegrityStatus(parsed),
            counts: {
              cases: Object.values(data.cases || {}).filter((r) => r && !r.isDeleted).length,
              clients: Object.values(data.clients || {}).filter((r) => r && !r.isDeleted).length,
              sessions: Object.values(data.sessions || {}).filter((r) => r && !r.isDeleted).length,
              documents: Object.values(data.documents || {}).filter((r) => r && !r.isDeleted).length,
              financeTransactions: Object.values(data.finance_transactions || {}).filter((r) => r && !r.isDeleted).length,
              pendingApprovals: Array.isArray(data.pending_approvals)
                ? data.pending_approvals.filter((p) => p.status === 'pending_review').length
                : 0,
            },
          });
        } catch {}
      }
      return list.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
    } catch {
      return [];
    }
  }

  restoreLocalBackup(fileNameOrId) {
    if (!fileNameOrId) return { success: false, error: 'BACKUP_ID_REQUIRED' };
    const cleanName = path.basename(String(fileNameOrId));
    const activeTarget = path.join(this._getActiveBackupsDir(), cleanName);
    const fallbackTarget = path.join(this.backupsDir, cleanName);
    const targetPath = fs.existsSync(activeTarget) ? activeTarget : fallbackTarget;
    if (!fs.existsSync(targetPath)) {
      return { success: false, error: 'BACKUP_FILE_NOT_FOUND' };
    }

    return this.restoreLocalBackupFromPath(targetPath);
  }

  restoreLocalBackupFromPath(backupPath) {
    if (!backupPath || !path.isAbsolute(String(backupPath)) || !fs.existsSync(backupPath)) {
      return { success: false, error: 'BACKUP_FILE_NOT_FOUND' };
    }
    let parsed;
    try {
      parsed = JSON.parse(fs.readFileSync(backupPath, 'utf8'));
    } catch {
      return { success: false, error: 'INVALID_BACKUP_JSON' };
    }
    if (!isSupportedBackup(parsed)) {
      return { success: false, error: 'INVALID_BACKUP_FORMAT' };
    }
    if (getBackupIntegrityStatus(parsed) === 'invalid') {
      return { success: false, error: 'INVALID_BACKUP_INTEGRITY' };
    }

    const d = parsed.data;
    const objectCollections = [
      'cases', 'sessions', 'clients', 'archive', 'documents', 'poa_documents',
      'finance_transactions', 'executions', 'borrowings', 'notes', 'audio_notes',
      'review_cases', 'tombstones', 'settings',
    ];
    for (const key of objectCollections) {
      if (d[key] !== undefined && (!d[key] || typeof d[key] !== 'object' || Array.isArray(d[key]))) {
        return { success: false, error: 'INVALID_BACKUP_COLLECTION', collection: key };
      }
    }
    for (const key of ['pending_approvals', 'trusted_devices']) {
      if (d[key] !== undefined && !Array.isArray(d[key])) {
        return { success: false, error: 'INVALID_BACKUP_COLLECTION', collection: key };
      }
    }

    try {
      const safetyBackup = this.createLocalBackup('pre_restore', { skipPrune: true });
      if (!safetyBackup || !safetyBackup.success) {
        return { success: false, error: 'SAFETY_BACKUP_FAILED' };
      }
    } catch (error) {
      return { success: false, error: 'SAFETY_BACKUP_FAILED', details: error.message };
    }

    // لو قاعدة البيانات الحالية مشفّرة ومفتاحها مش مقروء على الجهاز، القراءة والكتابة
    // واقفين (عشان محوّلناش نضيّع بيانات قديمة). الاستعادة الصريحة من نسخة احتياطية هي
    // طريق الخروج: بننقل الملف القديم جانبًا (مش بنمسحه) وبنكتب البيانات المستعادة.
    let recoveredFromLocked = false;
    let lockedFilePreservedAs = '';
    if (this.locked) {
      try {
        const stamp = new Date().toISOString().replace(/[:.]/g, '-');
        if (fs.existsSync(this.dbFilePath)) {
          const preserved = `${this.dbFilePath}.locked-${stamp}`;
          fs.renameSync(this.dbFilePath, preserved);
          lockedFilePreservedAs = path.basename(preserved);
        }
        if (fs.existsSync(this.dataKeyPath)) {
          try { fs.renameSync(this.dataKeyPath, `${this.dataKeyPath}.locked-${stamp}`); } catch {}
        }
        this.locked = false;
        this.lockedReason = null;
        this.keyError = null;
        this._dataKey = null;
        recoveredFromLocked = true;
      } catch (err) {
        return {
          success: false,
          error: 'DATABASE_LOCKED',
          details: `تعذر تنحية ملف قاعدة البيانات القديم: ${err.message}`,
        };
      }
    }

    const previousStateSnapshot = {
      ...this.state,
      settings: { ...(this.state.settings || {}) },
    };
    const previousMeshCfg = this.getMeshConfig();

    const restoredSettings = d.settings && typeof d.settings === 'object' ? { ...d.settings } : {};
    const incomingMeshCfg = restoredSettings.mesh_config && typeof restoredSettings.mesh_config === 'object'
      ? { ...restoredSettings.mesh_config }
      : {};

    let resolvedBackupDir = previousMeshCfg.backupDirectory || '';
    const backupParentDir = path.dirname(path.resolve(backupPath));
    if (!resolvedBackupDir) {
      if (incomingMeshCfg.backupDirectory && this._isSeparateBackupPath(incomingMeshCfg.backupDirectory) && fs.existsSync(incomingMeshCfg.backupDirectory)) {
        resolvedBackupDir = incomingMeshCfg.backupDirectory;
      } else if (path.basename(backupParentDir).toLowerCase() === APP_BACKUP_FOLDER_NAME.toLowerCase() && this._isSeparateBackupPath(backupParentDir)) {
        resolvedBackupDir = backupParentDir;
      }
    }

    const nextSettings = {
      office_name: restoredSettings.office_name || this.state.settings.office_name || SHARED.t02,
      version: restoredSettings.version || this.state.settings.version || '2.0.0',
      last_sync: restoredSettings.last_sync || new Date().toISOString(),
      ...restoredSettings,
      mesh_config: {
        ...previousMeshCfg,
        ...incomingMeshCfg,
        backupDirectory: resolvedBackupDir,
      },
    };

    this.state = {
      ...this.state,
      cases: d.cases || {},
      sessions: d.sessions || {},
      clients: d.clients || {},
      archive: d.archive || {},
      documents: d.documents || {},
      poa_documents: d.poa_documents || {},
      finance_transactions: d.finance_transactions || {},
      executions: d.executions || {},
      borrowings: d.borrowings || {},
      notes: d.notes || {},
      audio_notes: d.audio_notes || {},
      review_cases: d.review_cases || {},
      tombstones: d.tombstones || {},
      pending_approvals: Array.isArray(d.pending_approvals) ? d.pending_approvals : [],
      trusted_devices: Array.isArray(d.trusted_devices) ? d.trusted_devices : this.state.trusted_devices,
      settings: nextSettings,
    };

    if (!this._atomicSaveToDisk()) {
      const failureReason = this.lastWriteError || 'UNKNOWN_WRITE_ERROR';
      this.state = previousStateSnapshot;
      const rollbackPersisted = this._atomicSaveToDisk();
      return {
        success: false,
        error: this.locked ? 'DATABASE_LOCKED' : 'DATABASE_WRITE_FAILED',
        details: failureReason,
        rollbackPersisted,
      };
    }

    this._scheduleAutoBackup();
    const activeDir = this._getActiveBackupsDir();
    this._pruneOlderBackups(activeDir, { maxKeep: MAX_LOCAL_BACKUPS });
    if (path.resolve(activeDir) !== path.resolve(this.backupsDir)) {
      this._pruneOlderBackups(this.backupsDir, { maxKeep: MAX_LOCAL_BACKUPS });
    }

    this._appendAuditEntry('backup', 'restore', path.basename(backupPath));
    return {
      success: true,
      restoredFrom: path.basename(backupPath),
      recoveredFromLocked,
      lockedFilePreservedAs,
      counts: {
        cases: Object.values(this.state.cases).filter((r) => r && !r.isDeleted).length,
        clients: Object.values(this.state.clients).filter((r) => r && !r.isDeleted).length,
        sessions: Object.values(this.state.sessions).filter((r) => r && !r.isDeleted).length,
        documents: Object.values(this.state.documents).filter((r) => r && !r.isDeleted).length,
        financeTransactions: Object.values(this.state.finance_transactions).filter((r) => r && !r.isDeleted).length,
        pendingApprovals: this.state.pending_approvals.filter((p) => p.status === 'pending_review').length,
      },
    };
  }

  inspectLocalBackupFromPath(backupPath) {
    if (!backupPath || !path.isAbsolute(String(backupPath)) || !fs.existsSync(backupPath)) {
      return { success: false, error: 'BACKUP_FILE_NOT_FOUND' };
    }
    try {
      const stat = fs.statSync(backupPath);
      if (!stat.isFile()) return { success: false, error: 'BACKUP_FILE_NOT_FOUND' };
      const parsed = JSON.parse(fs.readFileSync(backupPath, 'utf8'));
      if (!isSupportedBackup(parsed)) return { success: false, error: 'INVALID_BACKUP_FORMAT' };
      const integrityStatus = getBackupIntegrityStatus(parsed);
      if (integrityStatus === 'invalid') return { success: false, error: 'INVALID_BACKUP_INTEGRITY' };
      const data = parsed.data;
      const objectCollections = [
        'cases', 'sessions', 'clients', 'archive', 'documents', 'poa_documents',
        'finance_transactions', 'executions', 'borrowings', 'notes', 'audio_notes',
        'review_cases', 'tombstones', 'settings',
      ];
      for (const key of objectCollections) {
        if (data[key] !== undefined && (!data[key] || typeof data[key] !== 'object' || Array.isArray(data[key]))) {
          return { success: false, error: 'INVALID_BACKUP_COLLECTION', collection: key };
        }
      }
      for (const key of ['pending_approvals', 'trusted_devices']) {
        if (data[key] !== undefined && !Array.isArray(data[key])) {
          return { success: false, error: 'INVALID_BACKUP_COLLECTION', collection: key };
        }
      }
      const count = (key) => Object.values(data[key] || {}).filter((record) => record && !record.isDeleted).length;
      return {
        success: true,
        fileName: path.basename(backupPath),
        backupType: parsed.backupType || 'full',
        hasUiSettings: Boolean(data.settings && data.settings.renderer_state),
        createdAt: parsed.createdAt || stat.mtime.toISOString(),
        sizeBytes: stat.size,
        integrityStatus,
        counts: {
          cases: count('cases'),
          clients: count('clients'),
          sessions: count('sessions'),
          documents: count('documents'),
          financeTransactions: count('finance_transactions'),
        },
      };
    } catch (error) {
      return { success: false, error: 'INVALID_BACKUP_JSON', details: error.message };
    }
  }

  deleteLocalBackup(fileNameOrId) {
    if (!fileNameOrId) return { success: false, error: 'BACKUP_ID_REQUIRED' };
    const cleanName = path.basename(String(fileNameOrId));
    if (!cleanName || !cleanName.endsWith('.json')) {
      return { success: false, error: 'INVALID_BACKUP_NAME' };
    }

    const dirs = [this._getActiveBackupsDir()];
    if (path.resolve(dirs[0]) !== path.resolve(this.backupsDir)) {
      dirs.push(path.resolve(this.backupsDir));
    }

    let deletedAny = false;
    for (const dir of dirs) {
      const resolvedDir = path.resolve(dir);
      const targetPath = path.resolve(resolvedDir, cleanName);
      if (!targetPath.startsWith(resolvedDir + path.sep)) {
        return { success: false, error: 'INVALID_BACKUP_PATH' };
      }
      if (fs.existsSync(targetPath)) {
        fs.unlinkSync(targetPath);
        deletedAny = true;
      }
    }

    if (!deletedAny) {
      return { success: false, error: 'BACKUP_FILE_NOT_FOUND' };
    }
    return { success: true, deletedFileName: cleanName };
  }

  deleteAllLocalBackups() {
    const dirs = [this._getActiveBackupsDir()];
    if (path.resolve(dirs[0]) !== path.resolve(this.backupsDir)) {
      dirs.push(path.resolve(this.backupsDir));
    }
    let deletedCount = 0;
    for (const dir of dirs) {
      if (!fs.existsSync(dir)) continue;
      const files = fs.readdirSync(dir).filter((f) => f.endsWith('.json'));
      for (const fileName of files) {
        const targetPath = path.join(dir, fileName);
        if (fs.existsSync(targetPath)) {
          fs.unlinkSync(targetPath);
          deletedCount += 1;
        }
      }
    }
    return { success: true, deletedCount };
  }

  _scheduleAutoBackup() {
    if (this._autoBackupTimer) {
      clearInterval(this._autoBackupTimer);
    }
    const tick = () => {
      const cfg = this.getMeshConfig();
      if (cfg.autoBackupHours <= 0) return;
      const last = cfg.lastAutoBackupAt ? new Date(cfg.lastAutoBackupAt).getTime() : 0;
      if (!last || Date.now() - last >= cfg.autoBackupHours * 60 * 60 * 1000) {
        try { this.createLocalBackup('auto'); }
        catch (err) {
          console.warn('[AutoBackup] Notice:', err.message);
          if (!this.state.settings) this.state.settings = {};
          if (!this.state.settings.mesh_config) this.state.settings.mesh_config = this.getMeshConfig();
          this.state.settings.mesh_config.lastBackupError = String(err.message || 'تعذر إنشاء النسخة التلقائية');
          this._atomicSaveToDisk();
        }
      }
    };
    tick();
    this._autoBackupTimer = setInterval(tick, 60 * 60 * 1000);
    if (this._autoBackupTimer && this._autoBackupTimer.unref) {
      this._autoBackupTimer.unref();
    }
  }
}

function calculateBackupDigest(value) {
  const payload = {
    version: value.version,
    label: value.label,
    createdAt: value.createdAt,
    data: value.data,
  };
  return crypto.createHash('sha256').update(JSON.stringify(payload), 'utf8').digest('hex');
}

function getBackupIntegrityStatus(value) {
  if (!value || value.integrity === undefined) return 'legacy';
  const integrity = value.integrity;
  if (
    !integrity ||
    integrity.algorithm !== 'sha256' ||
    typeof integrity.digest !== 'string' ||
    !/^[a-f0-9]{64}$/i.test(integrity.digest)
  ) {
    return 'invalid';
  }
  const expected = Buffer.from(calculateBackupDigest(value), 'hex');
  const actual = Buffer.from(integrity.digest, 'hex');
  return expected.length === actual.length && crypto.timingSafeEqual(expected, actual)
    ? 'verified'
    : 'invalid';
}

function isSupportedBackup(value) {
  return Boolean(
    value &&
    typeof value === 'object' &&
    value.version === 'legalai-mesh-backup-v1' &&
    value.data &&
    typeof value.data === 'object' &&
    !Array.isArray(value.data)
  );
}

let dbInstance = null;
function getDatabaseEngine(storageDir) {
  if (!dbInstance) {
    dbInstance = new RealDatabaseEngine(storageDir);
  }
  return dbInstance;
}

module.exports = {
  RealDatabaseEngine,
  getDatabaseEngine,
  dbEngine: getDatabaseEngine(),
  collectRejectedRecords,
};
