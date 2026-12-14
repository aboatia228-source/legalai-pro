/**
 * ==============================================================================
 * LegalAI Pro - Mesh VPN Hub HTTP Listener & Sync Engine (CommonJS)
 * ==============================================================================
 * Pure HTTP Express listener running on the Desktop Master station (default
 * port 5050, reconfigurable without rebuild). Communicates directly with mobile
 * lawyer devices over external Mesh VPN (WireGuard / Tailscale / NetBird).
 * Supports per-lawyer Bearer token auth, offline-first JSON push/pull, and
 * manager approval queue gating.
 * ==============================================================================
 */

const http = require('http');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const express = require('express');
const { getDatabaseEngine } = require('./db.cjs');
const { getCryptoManager } = require('./cryptoManager.cjs');
const { getQrPairingService } = require('./qrPairingService.cjs');
const {
  toEpochMs,
  normalizeClientRecord,
  normalizeCaseRecord,
  normalizeSessionRecord,
  normalizeArchiveRecord,
  normalizeDocumentRecord,
  normalizeExecutionRecord,
  normalizeBorrowRecord,
  normalizeNoteRecord,
  normalizeAudioNoteRecord,
  normalizeReviewCaseRecord,
  normalizeFieldExpenseRecord,
  toAndroidWire,
  sortByUpdatedDesc,
  sortSessionsByDateDesc,
} = require('./normalizer.cjs');

// Tombstone `type` (desktop) -> entity name the Android app understands.
const TOMBSTONE_TYPE_TO_ANDROID = {
  client: 'client',
  case: 'case',
  session: 'session',
  archive: 'archive',
  document: 'document',
  execution: 'legal_action',
  borrow: 'document_loan',
  note: 'notebook_note',
  audio_note: 'audio_note',
  review_case: 'review_case',
  expense: 'field_expense',
  field_expense: 'field_expense',
  finance: 'field_expense',
};

const MAX_INLINE_SYNC_FILE_BYTES = 8 * 1024 * 1024;
const FILE_TRANSFER_CHUNK_BYTES = 4 * 1024 * 1024;
const MAX_TRANSFER_FILE_BYTES = 2 * 1024 * 1024 * 1024;
// Re-read a small window on every delta pull to avoid losing records that share
// the same millisecond timestamp as the client's cursor. Merges are idempotent.
const SYNC_CURSOR_OVERLAP_MS = 2_000;

function withInlineFilePayload(record) {
  if (!record || typeof record !== 'object') return record;
  const existingPayload = String(record.compressed_base64 || record.compressedBase64 || '');
  if (existingPayload) {
    const match = /^data:([^;,]+);base64,([\s\S]*)$/i.exec(existingPayload);
    const encoded = match ? match[2] : existingPayload;
    const estimatedBytes = Math.floor(encoded.length * 3 / 4);
    if (estimatedBytes <= MAX_INLINE_SYNC_FILE_BYTES) return record;
    return {
      ...record,
      mime_type: record.mime_type || record.mimeType || match?.[1] || 'application/octet-stream',
      compressed_base64: '',
      _pending_transfer_base64: encoded,
      file_size_bytes: estimatedBytes,
    };
  }
  const candidate = String(record.file_path || record.filePath || record.file_url || record.fileUrl || '');
  const dataUrl = /^data:([^;,]+);base64,([\s\S]*)$/i.exec(candidate);
  if (dataUrl) {
    const estimatedBytes = Math.floor(dataUrl[2].length * 3 / 4);
    if (estimatedBytes > MAX_INLINE_SYNC_FILE_BYTES) {
      return { ...record, mime_type: record.mime_type || dataUrl[1], compressed_base64: '', _pending_transfer_base64: dataUrl[2], file_size_bytes: estimatedBytes };
    }
    return { ...record, mime_type: record.mime_type || dataUrl[1], compressed_base64: dataUrl[2] };
  }
  if (!candidate || /^(https?:|content:|file:|\/data\/)/i.test(candidate)) return record;
  try {
    const stat = fs.statSync(candidate);
    if (!stat.isFile() || stat.size <= 0 || stat.size > MAX_INLINE_SYNC_FILE_BYTES) return record;
    const ext = candidate.split('.').pop().toLowerCase();
    const mime = ext === 'pdf' ? 'application/pdf' : ext === 'm4a' ? 'audio/mp4' : ext === 'mp3' ? 'audio/mpeg' : ext === 'wav' ? 'audio/wav' : ext === 'ogg' ? 'audio/ogg' : 'application/octet-stream';
    return {
      ...record,
      mime_type: record.mime_type || record.mimeType || mime,
      compressed_base64: fs.readFileSync(candidate).toString('base64'),
      file_size_bytes: record.file_size_bytes || stat.size,
    };
  } catch {
    return record;
  }
}

class P2pServer {
  constructor(options = {}) {
    this.db = options.db || getDatabaseEngine();
    const savedConfig = this.db && typeof this.db.getMeshConfig === 'function' ? this.db.getMeshConfig() : {};
    this.port = Number(options.port) > 0 ? Number(options.port) : (savedConfig.port || 5050);
    this.bindMode = options.bindMode || savedConfig.bindMode || 'all';
    this.meshIp = options.meshIp || savedConfig.meshIp || '100.64.0.1';
    this.host = options.host || (this.bindMode === 'mesh_only' ? this.meshIp : '0.0.0.0');

    this.cryptoManager = options.cryptoManager || getCryptoManager();
    this.qrService = options.qrService || getQrPairingService({ port: this.port, cryptoManager: this.cryptoManager });
    this.getTrustedDevices = options.getTrustedDevices || (() => this.db.getTrustedDevices());
    this.saveTrustedDevices = options.saveTrustedDevices || ((devices) => this.db.saveTrustedDevices(devices));
    this.getMainWindow = options.getMainWindow || (() => null);
    this.officeName = options.officeName || savedConfig.officeName || 'المكتب القانوني الرئيسي - LegalAI Pro';
    this.officeId = options.officeId || 'legalai_master_office';

    this.app = express();
    this.httpServer = null;
    this.isRunning = false;
    this.fileTransferRoot = path.join(this.db.storageDir || process.cwd(), 'P2PFileTransfers');
    this.downloadTransfers = new Map();
    fs.mkdirSync(this.fileTransferRoot, { recursive: true, mode: 0o700 });

    this._configureMiddlewareAndRoutes();
  }

  _configureMiddlewareAndRoutes() {
    this.app.use(express.json({ limit: '50mb' }));
    this.app.use(express.urlencoded({ extended: true, limit: '50mb' }));

    this.app.use((req, res, next) => {
      res.setHeader('Access-Control-Allow-Origin', '*');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
      res.setHeader(
        'Access-Control-Allow-Headers',
        'Content-Type, Authorization, X-Device-Id, X-Device-Token, X-LegalAI-Device-Id, X-Session-Token, X-Auth-Token, X-Lawyer-Id, X-Chunk-SHA256'
      );
      if (req.method === 'OPTIONS') {
        return res.sendStatus(204);
      }
      next();
    });

    // Lightweight Connectivity Probe & Status
    this.app.get(['/api/health', '/api/sync/ping', '/api/mesh/ping', '/api/p2p/ping', '/health', '/ping'], (req, res) => this._handlePing(req, res));
    this.app.get(['/api/mesh/status', '/api/p2p/status', '/api/sync/status'], (req, res) => this._handleStatus(req, res));
    // Restricted control channel: only paired, currently blocked devices can fetch a wipe command.
    this.app.get('/api/mesh/wipe-command', (req, res) => this._handleWipeCommand(req, res));

    // Chunked file transport stays outside JSON sync payloads. Each request is
    // authenticated for the paired device and each chunk is verified before save.
    this.app.post('/api/mesh/files/start', (req, res) => this._handleFileTransferStart(req, res));
    this.app.get('/api/mesh/files/:transferId/status', (req, res) => this._handleFileTransferStatus(req, res));
    this.app.put('/api/mesh/files/:transferId/:index', express.raw({ type: 'application/octet-stream', limit: '4mb' }), (req, res) => this._handleFileTransferChunk(req, res));
    this.app.post('/api/mesh/files/:transferId/complete', (req, res) => this._handleFileTransferComplete(req, res));
    this.app.get('/api/mesh/files/:transferId/:index', (req, res) => this._handleFileDownloadChunk(req, res));

    // Legacy ECDH Pairing Endpoint (compatibility)
    this.app.post(['/api/p2p/pair', '/pair'], (req, res) => this._handlePairing(req, res));

    // Dedicated Mesh VPN & Compatibility Push/Pull Endpoints
    this.app.post(['/api/mesh/sync/push', '/api/p2p/sync/push', '/sync/push', '/api/sync/push'], (req, res) =>
      this._handleSyncPush(req, res)
    );
    this.app.get(['/api/mesh/sync/pull', '/api/p2p/sync/pull', '/sync/pull', '/api/sync/pull'], (req, res) =>
      this._handleSyncPull(req, res)
    );
    this.app.post(['/api/mesh/sync/pull', '/api/p2p/sync/pull', '/sync/pull', '/api/sync/pull'], (req, res) =>
      this._handleSyncPull(req, res)
    );

    // Bidirectional Root-Level Sync Endpoints
    this.app.get(['/api/sync', '/api/p2p/sync', '/sync'], (req, res) => this._handleSync(req, res));
    this.app.post(['/api/sync', '/api/p2p/sync', '/sync'], (req, res) => this._handleSync(req, res));

    this.app.use((req, res) => {
      res.status(404).json({ success: false, error: 'ENDPOINT_NOT_FOUND' });
    });
  }

  _extractBearerToken(req) {
    const authHeader = req.headers['authorization'];
    if (typeof authHeader === 'string' && authHeader.toLowerCase().startsWith('bearer ')) {
      return authHeader.slice(7).trim();
    }
    const body = req.body || {};
    return (
      req.headers['x-auth-token'] ||
      req.headers['x-session-token'] ||
      req.query.auth_token ||
      req.query.session_token ||
      body.auth_token ||
      body.authToken ||
      body.session_token ||
      body.sessionToken ||
      ''
    );
  }

  _extractLawyerContext(req) {
    const body = req.body || {};
    return {
      lawyerId: String(
        req.headers['x-lawyer-id'] ||
          req.query.lawyer_id ||
          body.lawyer_id ||
          body.lawyerId ||
          ''
      ).trim(),
      deviceId: String(
        req.headers['x-legalai-device-id'] ||
          req.headers['x-device-id'] ||
          req.query.device_id ||
          req.query.deviceId ||
          body.device_id ||
          body.deviceId ||
          ''
      ).trim(),
    };
  }

  /**
   * Strict Bearer token authentication for `/api/mesh/*` endpoints.
   */
  _authenticateMeshRequest(req) {
    const token = this._extractBearerToken(req);
    const { lawyerId, deviceId } = this._extractLawyerContext(req);
    if (this.db && typeof this.db.authenticateLawyerRequest === 'function') {
      const check = this.db.authenticateLawyerRequest({ token, lawyerId: lawyerId || undefined, deviceId: deviceId || undefined });
      if (!check.valid) {
        throw {
          status: check.statusCode || 401,
          error: check.error,
          message: check.message,
          accessStatus: check.accessStatus,
          blockedUntil: check.blockedUntil || null,
          blockReason: check.blockReason || null,
        };
      }
      return {
        device: check.device,
        deviceId: check.device.deviceId,
        lawyerId: check.device.lawyerId || lawyerId,
        lawyerName: check.device.lawyerName || check.device.deviceName,
        sessionKey: this._deriveOptionalSessionKey(check.device),
      };
    }

    if (!token) {
      throw { status: 401, error: 'MISSING_AUTH_TOKEN', message: 'رمز التحقق (Bearer Token) مطلوب للوصول إلى شبكة المكتب.' };
    }
    const allDevices = this.getTrustedDevices() || [];
    const matched = allDevices.find((d) => d && (d.authToken || d.sessionToken) === token && (!deviceId || d.deviceId === deviceId));
    if (!matched) {
      throw { status: 401, error: 'INVALID_OR_REVOKED_TOKEN', message: 'رمز التحقق غير صالح أو تم إيقاف صلاحية هذا الجهاز.' };
    }
    if (matched.isActive === false || matched.status === 'revoked') {
      throw { status: 401, error: 'DEVICE_REVOKED', accessStatus: 'revoked', message: 'تم إيقاف صلاحية هذا الجهاز من الإدارة.' };
    }
    if (matched.status === 'blocked' && matched.blockedUntil && new Date(matched.blockedUntil).getTime() > Date.now()) {
      throw {
        status: 403,
        error: 'DEVICE_TEMPORARILY_BLOCKED',
        accessStatus: 'blocked',
        blockedUntil: matched.blockedUntil,
        blockReason: matched.blockReason || null,
        message: 'هذا الجهاز محظور مؤقتاً من الإدارة.',
      };
    }
    return {
      device: matched,
      deviceId: matched.deviceId,
      lawyerId: matched.lawyerId || lawyerId,
      lawyerName: matched.lawyerName || matched.deviceName,
      sessionKey: this._deriveOptionalSessionKey(matched),
    };
  }

  _deriveOptionalSessionKey(device) {
    const mobileKey = device && (device.publicKeyBase64 || device.publicKey);
    if (!mobileKey) return null;
    try {
      const sharedSecret = this.cryptoManager.computeSharedSecret(mobileKey);
      return this.cryptoManager.deriveSessionKey(sharedSecret, device.sessionToken || device.authToken || 'legalai-salt');
    } catch {
      return null;
    }
  }

  _handleWipeCommand(req, res) {
    try {
      const token = this._extractBearerToken(req);
      const { deviceId } = this._extractLawyerContext(req);
      if (!token || !deviceId) return res.status(401).json({ success: false, error: 'DEVICE_AUTH_REQUIRED' });
      const device = (this.getTrustedDevices() || []).find((item) => item && item.deviceId === deviceId);
      if (!device || (device.authToken || device.sessionToken) !== token || device.isActive === false || device.status === 'revoked') {
        return res.status(401).json({ success: false, error: 'INVALID_DEVICE_CREDENTIALS' });
      }
      const blockedUntil = device.blockedUntil ? Date.parse(device.blockedUntil) : 0;
      if (device.status !== 'blocked' || (!device.wipePending && (!Number.isFinite(blockedUntil) || blockedUntil <= Date.now()))) {
        return res.status(204).end();
      }
      // The device token is the paired security secret. AES-GCM authenticates the command
      // and prevents it from being confused with a record edit or a deletion tombstone.
      const wipeKey = crypto.createHash('sha256').update(`legalai-wipe-v1:${token}`, 'utf8').digest();
      const encryptedPayload = this.cryptoManager.encryptPayload({
        command: 'wipe_app_data',
        target_device_id: deviceId,
        nonce: crypto.randomBytes(24).toString('hex'),
        issued_at: new Date().toISOString(),
      }, wipeKey);
      return res.json({ success: true, encrypted_payload: encryptedPayload });
    } catch (error) {
      return res.status(500).json({ success: false, error: 'WIPE_COMMAND_ERROR', message: error.message });
    }
  }

  _safeTransferId(value) {
    const id = String(value || '');
    return /^[a-f0-9-]{32,36}$/i.test(id) ? id : '';
  }

  _incomingTransferDir(id) {
    return path.join(this.fileTransferRoot, 'incoming', id);
  }

  _readTransferManifest(id) {
    const safeId = this._safeTransferId(id);
    if (!safeId) return null;
    try { return JSON.parse(fs.readFileSync(path.join(this._incomingTransferDir(safeId), 'manifest.json'), 'utf8')); }
    catch { return null; }
  }

  _writeTransferManifest(id, manifest) {
    const dir = this._incomingTransferDir(id);
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    const target = path.join(dir, 'manifest.json');
    const temp = `${target}.tmp`;
    fs.writeFileSync(temp, JSON.stringify(manifest), { mode: 0o600 });
    fs.renameSync(temp, target);
  }

  _handleFileTransferStart(req, res) {
    try {
      const auth = this._authenticateMeshRequest(req);
      const body = req.body || {};
      const id = this._safeTransferId(body.transfer_id || body.transferId);
      const size = Number(body.size_bytes ?? body.sizeBytes);
      const chunkSize = Number(body.chunk_size ?? body.chunkSize);
      const chunkCount = Number(body.chunk_count ?? body.chunkCount);
      const sha256 = String(body.sha256 || '').toLowerCase();
      const recordUuid = String(body.record_uuid || body.recordUuid || '');
      if (!id || !recordUuid || !Number.isSafeInteger(size) || size <= 0 || size > MAX_TRANSFER_FILE_BYTES ||
          chunkSize !== FILE_TRANSFER_CHUNK_BYTES || !Number.isInteger(chunkCount) ||
          chunkCount !== Math.ceil(size / chunkSize) || !/^[a-f0-9]{64}$/.test(sha256)) {
        return res.status(400).json({ success: false, error: 'INVALID_FILE_TRANSFER_METADATA' });
      }
      const current = this._readTransferManifest(id);
      if (current && current.completed && !fs.existsSync(current.completed_path)) {
        return res.status(410).json({ success: false, error: 'COMPLETED_TRANSFER_FILE_MISSING' });
      }
      if (current && (current.device_id !== auth.deviceId || current.sha256 !== sha256 || current.size_bytes !== size || current.record_uuid !== recordUuid)) {
        return res.status(409).json({ success: false, error: 'TRANSFER_ID_CONFLICT' });
      }
      const safeName = path.basename(String(body.file_name || body.fileName || 'attachment.bin')).replace(/[^\p{L}\p{N}._ -]/gu, '_').slice(0, 180) || 'attachment.bin';
      const manifest = current || {
        transfer_id: id, direction: 'upload', device_id: auth.deviceId, record_uuid: recordUuid,
        file_name: safeName, mime_type: String(body.mime_type || body.mimeType || 'application/octet-stream'),
        size_bytes: size, sha256, chunk_size: chunkSize, chunk_count: chunkCount,
        received_chunks: {}, completed: false, created_at: new Date().toISOString(),
      };
      this._writeTransferManifest(id, manifest);
      return res.json({ success: true, transfer_id: id, completed: Boolean(manifest.completed), received_chunks: Object.keys(manifest.received_chunks || {}).map(Number) });
    } catch (error) {
      return res.status(error.status || 500).json({ success: false, error: error.error || 'FILE_TRANSFER_START_FAILED', message: error.message });
    }
  }

  _handleFileTransferStatus(req, res) {
    try {
      const auth = this._authenticateMeshRequest(req);
      const id = this._safeTransferId(req.params.transferId);
      const manifest = this._readTransferManifest(id);
      if (!manifest || manifest.device_id !== auth.deviceId) return res.status(404).json({ success: false, error: 'TRANSFER_NOT_FOUND' });
      return res.json({ success: true, transfer_id: id, completed: Boolean(manifest.completed), received_chunks: Object.keys(manifest.received_chunks || {}).map(Number), chunk_count: manifest.chunk_count });
    } catch (error) {
      return res.status(error.status || 500).json({ success: false, error: error.error || 'FILE_TRANSFER_STATUS_FAILED', message: error.message });
    }
  }

  _handleFileTransferChunk(req, res) {
    try {
      const auth = this._authenticateMeshRequest(req);
      const id = this._safeTransferId(req.params.transferId);
      const index = Number(req.params.index);
      const manifest = this._readTransferManifest(id);
      if (!manifest || manifest.device_id !== auth.deviceId || manifest.completed) return res.status(404).json({ success: false, error: 'TRANSFER_NOT_AVAILABLE' });
      if (!Number.isInteger(index) || index < 0 || index >= manifest.chunk_count || !Buffer.isBuffer(req.body)) return res.status(400).json({ success: false, error: 'INVALID_CHUNK' });
      const expectedSize = index === manifest.chunk_count - 1 ? manifest.size_bytes - index * manifest.chunk_size : manifest.chunk_size;
      const digest = crypto.createHash('sha256').update(req.body).digest('hex');
      const requestedDigest = String(req.headers['x-chunk-sha256'] || '').toLowerCase();
      if (req.body.length !== expectedSize || !/^[a-f0-9]{64}$/.test(requestedDigest) || digest !== requestedDigest) {
        return res.status(400).json({ success: false, error: 'CHUNK_CHECKSUM_OR_SIZE_MISMATCH' });
      }
      const dir = this._incomingTransferDir(id);
      const target = path.join(dir, `${index}.part`);
      const temp = `${target}.tmp`;
      fs.writeFileSync(temp, req.body, { mode: 0o600 });
      fs.renameSync(temp, target);
      manifest.received_chunks = { ...(manifest.received_chunks || {}), [index]: { size: req.body.length, sha256: digest } };
      this._writeTransferManifest(id, manifest);
      return res.json({ success: true, index, sha256: digest });
    } catch (error) {
      return res.status(error.status || 500).json({ success: false, error: error.error || 'FILE_CHUNK_FAILED', message: error.message });
    }
  }

  async _handleFileTransferComplete(req, res) {
    try {
      const auth = this._authenticateMeshRequest(req);
      const id = this._safeTransferId(req.params.transferId);
      const manifest = this._readTransferManifest(id);
      if (!manifest || manifest.device_id !== auth.deviceId) return res.status(404).json({ success: false, error: 'TRANSFER_NOT_FOUND' });
      if (manifest.completed && fs.existsSync(manifest.completed_path)) return res.json({ success: true, completed: true, file_size_bytes: manifest.size_bytes });
      if (Object.keys(manifest.received_chunks || {}).length !== manifest.chunk_count) return res.status(409).json({ success: false, error: 'CHUNKS_MISSING' });
      const outputDir = path.join(this.fileTransferRoot, 'committed');
      fs.mkdirSync(outputDir, { recursive: true, mode: 0o700 });
      const extension = path.extname(manifest.file_name).replace(/[^.a-zA-Z0-9]/g, '').slice(0, 12) || ({
        'application/pdf': '.pdf', 'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp',
        'audio/mp4': '.m4a', 'audio/mpeg': '.mp3', 'audio/wav': '.wav', 'audio/ogg': '.ogg',
      }[String(manifest.mime_type).toLowerCase()] || '.bin');
      const output = path.join(outputDir, `${id}${extension}`);
      const temp = `${output}.tmp`;
      const handle = await fs.promises.open(temp, 'w', 0o600);
      const digest = crypto.createHash('sha256');
      let total = 0;
      try {
        for (let i = 0; i < manifest.chunk_count; i++) {
          const chunkPath = path.join(this._incomingTransferDir(id), `${i}.part`);
          const bytes = await fs.promises.readFile(chunkPath);
          const expected = manifest.received_chunks[String(i)];
          if (bytes.length !== expected.size || crypto.createHash('sha256').update(bytes).digest('hex') !== expected.sha256) throw new Error('A saved chunk failed verification.');
          digest.update(bytes); total += bytes.length;
          await handle.writeFile(bytes);
        }
        await handle.sync();
      } finally { await handle.close(); }
      if (total !== manifest.size_bytes || digest.digest('hex') !== manifest.sha256) {
        await fs.promises.rm(temp, { force: true });
        return res.status(400).json({ success: false, error: 'FILE_CHECKSUM_OR_SIZE_MISMATCH' });
      }
      await fs.promises.rm(output, { force: true });
      await fs.promises.rename(temp, output);
      manifest.completed = true;
      manifest.completed_path = output;
      manifest.completed_at = new Date().toISOString();
      this._writeTransferManifest(id, manifest);
      for (let i = 0; i < manifest.chunk_count; i++) await fs.promises.rm(path.join(this._incomingTransferDir(id), `${i}.part`), { force: true });
      return res.json({ success: true, completed: true, file_size_bytes: total });
    } catch (error) {
      return res.status(error.status || 500).json({ success: false, error: error.error || 'FILE_TRANSFER_COMPLETE_FAILED', message: error.message });
    }
  }

  async _handleFileDownloadChunk(req, res) {
    try {
      const auth = this._authenticateMeshRequest(req);
      const id = this._safeTransferId(req.params.transferId);
      const entry = this.downloadTransfers.get(id);
      const index = Number(req.params.index);
      if (!entry || entry.device_id !== auth.deviceId || entry.expires_at < Date.now() || !Number.isInteger(index) || index < 0 || index >= entry.chunk_count) {
        return res.status(404).json({ success: false, error: 'DOWNLOAD_TRANSFER_NOT_FOUND' });
      }
      const start = index * entry.chunk_size;
      const end = Math.min(entry.size_bytes, start + entry.chunk_size) - 1;
      const bytes = Buffer.alloc(end - start + 1);
      const file = await fs.promises.open(entry.file_path, 'r');
      try {
        const read = await file.read(bytes, 0, bytes.length, start);
        if (read.bytesRead !== bytes.length || crypto.createHash('sha256').update(bytes).digest('hex') !== entry.chunk_hashes[index]) {
          return res.status(409).json({ success: false, error: 'SOURCE_FILE_CHANGED_DURING_TRANSFER' });
        }
      } finally { await file.close(); }
      res.setHeader('Content-Type', 'application/octet-stream');
      res.setHeader('Content-Length', String(end - start + 1));
      res.setHeader('X-Chunk-SHA256', entry.chunk_hashes[index]);
      return res.end(bytes);
    } catch (error) {
      if (!res.headersSent) return res.status(error.status || 500).json({ success: false, error: error.error || 'FILE_CHUNK_DOWNLOAD_FAILED', message: error.message });
      return res.destroy(error);
    }
  }

  async _attachOutboundFileTransfers(data, deviceId) {
    for (const [id, entry] of this.downloadTransfers) if (entry.expires_at < Date.now()) this.downloadTransfers.delete(id);
    const collections = ['archive', 'documents', 'audio_notes'];
    for (const collection of collections) {
      const list = Array.isArray(data[collection]) ? data[collection] : [];
      for (let i = 0; i < list.length; i++) {
        const record = list[i];
        if (!record || record.compressed_base64 || record.compressedBase64) continue;
        let candidate = String(record.file_path || record.filePath || '');
        if (record._pending_transfer_base64) {
          const estimated = Math.floor(String(record._pending_transfer_base64).length * 3 / 4);
          if (!estimated || estimated > MAX_TRANSFER_FILE_BYTES) continue;
          const bytes = Buffer.from(String(record._pending_transfer_base64), 'base64');
          if (!bytes.length || bytes.length > MAX_TRANSFER_FILE_BYTES) continue;
          const sha = crypto.createHash('sha256').update(bytes).digest('hex');
          const mime = String(record.mime_type || record.mimeType || '');
          const extension = path.extname(String(record.file_name || record.fileName || '')) || ({
            'application/pdf': '.pdf', 'image/jpeg': '.jpg', 'image/png': '.png', 'audio/mp4': '.m4a',
            'audio/mpeg': '.mp3', 'audio/wav': '.wav', 'audio/ogg': '.ogg',
          }[mime.toLowerCase()] || '.bin');
          const exportDir = path.join(this.fileTransferRoot, 'exports');
          fs.mkdirSync(exportDir, { recursive: true, mode: 0o700 });
          candidate = path.join(exportDir, `${sha}${extension}`);
          if (!fs.existsSync(candidate)) await fs.promises.writeFile(candidate, bytes, { mode: 0o600 });
        }
        if (!candidate || /^(https?:|content:|file:|\/data\/)/i.test(candidate)) continue;
        try {
          const stat = await fs.promises.stat(candidate);
          if (!stat.isFile() || stat.size <= MAX_INLINE_SYNC_FILE_BYTES || stat.size > MAX_TRANSFER_FILE_BYTES) continue;
          const hash = crypto.createHash('sha256');
          const chunkHashes = [];
          let chunk = Buffer.alloc(0);
          for await (const part of fs.createReadStream(candidate)) {
            hash.update(part);
            chunk = chunk.length ? Buffer.concat([chunk, part]) : part;
            while (chunk.length >= FILE_TRANSFER_CHUNK_BYTES) {
              const current = chunk.subarray(0, FILE_TRANSFER_CHUNK_BYTES);
              chunkHashes.push(crypto.createHash('sha256').update(current).digest('hex'));
              chunk = chunk.subarray(FILE_TRANSFER_CHUNK_BYTES);
            }
          }
          if (chunk.length) chunkHashes.push(crypto.createHash('sha256').update(chunk).digest('hex'));
          const sha = hash.digest('hex');
          const uuid = String(record.uuid || record.id || '');
          const rawHex = crypto.createHash('sha256').update(`${collection}:${uuid}:${sha}`).digest('hex').slice(0, 32);
          const transferId = `${rawHex.slice(0, 8)}-${rawHex.slice(8, 12)}-${rawHex.slice(12, 16)}-${rawHex.slice(16, 20)}-${rawHex.slice(20, 32)}`;
          const mime = record.mime_type || record.mimeType || 'application/octet-stream';
          this.downloadTransfers.set(transferId, {
            file_path: candidate, device_id: deviceId, size_bytes: stat.size, sha256: sha,
            chunk_size: FILE_TRANSFER_CHUNK_BYTES, chunk_count: chunkHashes.length,
            chunk_hashes: chunkHashes, expires_at: Date.now() + 24 * 60 * 60 * 1000,
          });
          const { _pending_transfer_base64, ...cleanRecord } = record;
          list[i] = {
            ...cleanRecord, file_path: path.basename(candidate), compressed_base64: '',
            file_transfer_id: transferId, file_sha256: sha, file_chunk_size: FILE_TRANSFER_CHUNK_BYTES,
            file_chunk_count: chunkHashes.length, file_size_bytes: stat.size,
            file_name: path.basename(candidate), mime_type: mime,
          };
        } catch { /* Keep the record metadata safely. */ }
      }
    }
    return data;
  }

  _resolveIncomingFileTransfers(data, authCtx) {
    if (!data || typeof data !== 'object') return data;
    const copy = { ...data };
    const filePathByRecord = new Map();
    for (const collection of ['archive', 'documents', 'audio_notes', 'audioNotes']) {
      if (!Array.isArray(copy[collection])) continue;
      copy[collection] = copy[collection].map((record) => {
        const id = this._safeTransferId(record && (record.file_transfer_id || record.fileTransferId));
        if (!id) return record;
        const manifest = this._readTransferManifest(id);
        const uuid = String(record.uuid || record.id || record.record_uuid || '');
        if (!manifest || !manifest.completed || manifest.device_id !== authCtx.deviceId || manifest.record_uuid !== uuid || !fs.existsSync(manifest.completed_path)) {
          throw { status: 409, error: 'FILE_TRANSFER_NOT_COMMITTED', message: 'لا يمكن اعتماد السجل قبل اكتمال نقل الملف والتحقق منه.' };
        }
        filePathByRecord.set(uuid, manifest.completed_path);
        return { ...record, file_path: manifest.completed_path, file_url: manifest.completed_path, uri_string: '', compressed_base64: '', file_size_bytes: manifest.size_bytes, mime_type: manifest.mime_type };
      });
    }
    if (filePathByRecord.size && Array.isArray(copy.queue)) {
      copy.queue = copy.queue.map((item) => {
        const payload = item && (item.payload || item.json_payload || item.jsonPayload);
        if (!payload || typeof payload !== 'object') return item;
        const recordId = String(payload.uuid || payload.id || item.record_uuid || item.recordUuid || '');
        const filePath = filePathByRecord.get(recordId);
        if (!filePath) return item;
        const patchedPayload = { ...payload, file_path: filePath, file_url: filePath, uri_string: '', compressed_base64: '' };
        return item.payload !== undefined ? { ...item, payload: patchedPayload } : { ...item, json_payload: JSON.stringify(patchedPayload) };
      });
    }
    return copy;
  }

  _handlePing(req, res) {
    const identity = this.cryptoManager.getIdentity();
    const cfg = this.db.getMeshConfig ? this.db.getMeshConfig() : {};
    const netInfo = this.qrService ? this.qrService.getNetworkInterfacesInfo() : { meshIp: this.meshIp };

    const token = this._extractBearerToken(req);
    const { lawyerId, deviceId } = this._extractLawyerContext(req);
    if ((token || deviceId) && this.db && typeof this.db.authenticateLawyerRequest === 'function') {
      const check = this.db.authenticateLawyerRequest({
        token,
        lawyerId: lawyerId || undefined,
        deviceId: deviceId || undefined,
        requireToken: Boolean(token),
      });
      if (!check.valid) {
        return res.status(check.statusCode || 401).json({
          success: false,
          status: check.accessStatus === 'blocked' ? 'blocked' : 'revoked',
          authorized: false,
          access_status: check.accessStatus || 'revoked',
          error: check.error,
          message: check.message,
          blocked_until: check.blockedUntil || null,
          block_reason: check.blockReason || null,
          office_name: cfg.officeName || this.officeName,
          office_id: this.officeId,
          timestamp: new Date().toISOString(),
        });
      }
    }

    const nowIso = new Date().toISOString();
    return res.status(200).json({
      ok: true,
      success: true,
      status: 'online',
      authorized: true,
      access_status: 'active',
      proto: 'legalai-mesh-v1',
      office_name: cfg.officeName || this.officeName,
      office_id: this.officeId,
      mesh_ip: cfg.meshIp || netInfo.dedicatedMeshIp || netInfo.meshIp || this.meshIp,
      port: this.port,
      bind_mode: this.bindMode,
      require_approval: cfg.requireApproval !== false,
      device_id: identity.deviceId,
      server_time: nowIso,
      timestamp: nowIso,
    });
  }

  _handleStatus(req, res) {
    const identity = this.cryptoManager.getIdentity();
    const devices = this.db.listLawyerDevices ? this.db.listLawyerDevices() : this.db.getTrustedDevices();
    const cfg = this.db.getMeshConfig ? this.db.getMeshConfig() : {};
    const netInfo = this.qrService ? this.qrService.getNetworkInterfacesInfo() : { localIp: '127.0.0.1', meshIp: '100.64.0.1' };
    const pendingApprovals = this.db.getPendingApprovals ? this.db.getPendingApprovals('pending_review') : [];

    return res.status(200).json({
      isActive: this.isRunning,
      proto: 'legalai-mesh-v1',
      port: this.port,
      host: this.host,
      bindMode: this.bindMode,
      localIp: netInfo.localIp,
      meshIp: cfg.meshIp || netInfo.dedicatedMeshIp || netInfo.meshIp,
      detectedMeshIp: netInfo.dedicatedMeshIp || netInfo.meshIp,
      hasDedicatedMesh: netInfo.hasDedicatedMesh,
      requireApproval: cfg.requireApproval !== false,
      pendingApprovalsCount: pendingApprovals.length,
      office_name: cfg.officeName || this.officeName,
      office_id: this.officeId,
      deviceId: identity.deviceId,
      trustedDevicesCount: devices.filter((d) => d.isActive !== false && d.status !== 'revoked').length,
      activeConnectionsCount: devices.filter((d) => d.isActive !== false && d.status !== 'blocked' && d.isOnline).length,
      trustedDevices: devices.map((d) => ({
        deviceId: d.deviceId,
        deviceName: d.deviceName,
        lawyerId: d.lawyerId,
        lawyerName: d.lawyerName,
        meshIp: d.meshIp || d.ipAddress,
        isActive: d.isActive !== false,
        status: d.status || (d.isActive === false ? 'revoked' : 'active'),
        revokedAt: d.revokedAt || null,
        blockedAt: d.blockedAt || null,
        blockedUntil: d.blockedUntil || null,
        blockReason: d.blockReason || null,
        wipePending: Boolean(d.wipePending),
        pairedAt: d.pairedAt,
        lastSyncAt: d.lastSyncAt,
        isOnline: d.isOnline,
      })),
      timestamp: new Date().toISOString(),
    });
  }

  _handlePairing(req, res) {
    try {
      let body = req.body || {};
      if (typeof body === 'string') {
        try { body = JSON.parse(body); } catch {}
      }

      const proto = body.proto || body.protocol || 'legalai-mesh-v1';
      const nonce = (body.pairing_nonce || body.pairingNonce || body.nonce || body.code || '').toString().trim();
      const mobileDeviceId = (body.mobile_device_id || body.mobileDeviceId || body.device_id || body.deviceId || '').toString().trim();
      const mobileDeviceName = (body.mobile_device_name || body.mobileDeviceName || body.device_name || body.deviceName || 'هاتف المحامي').toString().trim();
      const mobilePublicKey = (body.mobile_public_key || body.mobilePublicKey || body.public_key || body.publicKey || '').toString().trim().replace(/[\r\n\s]/g, '');
      const lawyerName = (body.lawyer_name || body.lawyerName || 'المحامي المعتمد').toString().trim();
      const lawyerId = (body.lawyer_id || body.lawyerId || `lawyer_${crypto.randomBytes(4).toString('hex')}`).toString().trim();

      if (proto && !proto.toLowerCase().includes('legalai')) {
        return res.status(400).json({ success: false, error: 'UNSUPPORTED_PROTOCOL' });
      }
      if (!nonce) {
        return res.status(400).json({ success: false, error: 'MISSING_NONCE' });
      }

      let nonceCheck = { valid: true };
      if (this.qrService && typeof this.qrService.validateAndConsumeNonce === 'function') {
        nonceCheck = this.qrService.validateAndConsumeNonce(nonce, { deviceId: mobileDeviceId });
      } else if (this.db && typeof this.db.consumeNonce === 'function') {
        nonceCheck = this.db.consumeNonce(nonce, { deviceId: mobileDeviceId });
      }
      if (!nonceCheck.valid) {
        return res.status(400).json({ success: false, error: nonceCheck.error || 'INVALID_NONCE' });
      }

      if (mobilePublicKey) {
        this.cryptoManager.computeSharedSecret(mobilePublicKey);
      }

      const authToken = crypto.randomBytes(24).toString('hex');
      const clientIp = (req.socket.remoteAddress || '').replace(/^.*:/, '');

      const newDevice = {
        deviceId: mobileDeviceId || `mob_${crypto.randomBytes(6).toString('hex')}`,
        deviceName: mobileDeviceName,
        lawyerId,
        lawyerName,
        meshIp: clientIp,
        ipAddress: clientIp,
        pairedAt: new Date().toISOString(),
        lastSyncAt: new Date().toISOString(),
        publicKeyBase64: mobilePublicKey || undefined,
        authToken,
        sessionToken: authToken,
        isActive: true,
        isOnline: true,
      };

      this.db.addOrUpdateTrustedDevice(newDevice);

      const win = this.getMainWindow();
      if (win && win.webContents && !win.isDestroyed()) {
        try { win.webContents.send('p2p:device-paired', newDevice); } catch {}
      }

      const identity = this.cryptoManager.getIdentity();
      return res.status(200).json({
        success: true,
        office_name: this.officeName,
        office_id: this.officeId,
        desktop_device_id: identity.deviceId,
        desktop_public_key: identity.publicKeyBase64,
        lawyer_id: lawyerId,
        auth_token: authToken,
        session_token: authToken,
        sessionToken: authToken,
        timestamp: new Date().toISOString(),
      });
    } catch (err) {
      return res.status(500).json({ success: false, error: 'SERVER_PAIRING_ERROR', message: err.message });
    }
  }

  _authenticateDevice(req) {
    const token = this._extractBearerToken(req);
    const { lawyerId, deviceId: rawDeviceId } = this._extractLawyerContext(req);
    const allDevices = this.db.listLawyerDevices ? this.db.listLawyerDevices() : this.db.getTrustedDevices();

    if (allDevices.length === 0) {
      throw {
        status: 401,
        error: 'NO_AUTHORIZED_DEVICES',
        message: 'لا توجد محطات محامين مسجلة حالياً. يرجى إصدار رمز تحقق من لوحة إدارة المكتب أولاً.',
      };
    }

    // 1. If caller passes any auth token, validate strictly!
    if (token) {
      if (this.db && typeof this.db.authenticateLawyerRequest === 'function') {
        const check = this.db.authenticateLawyerRequest({
          token,
          lawyerId: lawyerId || undefined,
          deviceId: rawDeviceId || undefined,
        });
        if (!check.valid) {
          throw {
            status: check.statusCode || 401,
            error: check.error,
            message: check.message,
            accessStatus: check.accessStatus,
            blockedUntil: check.blockedUntil || null,
            blockReason: check.blockReason || null,
          };
        }
        return {
          device: check.device,
          deviceId: check.device.deviceId,
          lawyerId: check.device.lawyerId || lawyerId,
          lawyerName: check.device.lawyerName || check.device.deviceName,
          sessionKey: this._deriveOptionalSessionKey(check.device),
        };
      }
    }

    // 2. Strict `/api/mesh/*` always requires Bearer Token
    const isStrictMeshRoute = String(req.path || req.originalUrl || '').includes('/api/mesh/');
    if (isStrictMeshRoute) {
      throw {
        status: 401,
        error: 'MISSING_AUTH_TOKEN',
        message: 'رمز التحقق (Authorization: Bearer) مطلوب للوصول إلى نقطة مزامنة الشبكة.',
      };
    }

    // SECURITY: a bare X-Device-Id header or a source IP is NOT a credential (both are trivially
    // spoofable on a LAN). A valid Bearer token is mandatory unless the operator explicitly opts in
    // to the legacy behaviour for a transition period (LEGALAI_ALLOW_TOKENLESS_SYNC=1).
    if (process.env.LEGALAI_ALLOW_TOKENLESS_SYNC !== '1') {
      throw {
        status: 401,
        error: 'MISSING_AUTH_TOKEN',
        message: 'رمز التحقق (Authorization: Bearer) مطلوب. أعد اقتران الجهاز إن لزم.',
      };
    }

    // 3. LEGACY (opt-in only) - `/api/p2p/*` or `/api/sync` without Bearer token: verify by X-Device-Id or IP (NEVER fall back to devices[0]!)
    if (rawDeviceId && this.db && typeof this.db.authenticateLawyerRequest === 'function') {
      const check = this.db.authenticateLawyerRequest({
        token: '',
        lawyerId: lawyerId || undefined,
        deviceId: rawDeviceId,
        requireToken: false,
      });
      if (!check.valid) {
        throw {
          status: check.statusCode || 401,
          error: check.error,
          message: check.message,
          accessStatus: check.accessStatus,
          blockedUntil: check.blockedUntil || null,
          blockReason: check.blockReason || null,
        };
      }
      return {
        device: check.device,
        deviceId: check.device.deviceId,
        lawyerId: check.device.lawyerId || lawyerId,
        lawyerName: check.device.lawyerName || check.device.deviceName,
        sessionKey: this._deriveOptionalSessionKey(check.device),
      };
    }

    const clientIp = (req.socket.remoteAddress || '').replace(/^.*:/, '');
    const deviceByIp = clientIp ? allDevices.find((d) => d && (d.ipAddress === clientIp || d.meshIp === clientIp)) : null;

    if (!deviceByIp) {
      throw {
        status: 401,
        error: 'DEVICE_UNAUTHORIZED',
        accessStatus: 'unauthorized',
        message: 'الجهاز غير مصرح له أو تم إيقاف صلاحيته.',
      };
    }

    if (deviceByIp.isActive === false || deviceByIp.status === 'revoked') {
      throw {
        status: 401,
        error: 'DEVICE_REVOKED',
        accessStatus: 'revoked',
        message: 'تم إيقاف صلاحية هذا الجهاز من الإدارة. لا يمكنه الاتصال أو المزامنة.',
      };
    }

    if (deviceByIp.status === 'blocked' && deviceByIp.blockedUntil) {
      throw {
        status: 403,
        error: 'DEVICE_TEMPORARILY_BLOCKED',
        accessStatus: 'blocked',
        blockedUntil: deviceByIp.blockedUntil,
        blockReason: deviceByIp.blockReason || null,
        message: `هذا الجهاز محظور مؤقتاً حتى ${new Date(deviceByIp.blockedUntil).toLocaleString('ar-EG')}.`,
      };
    }

    return {
      device: deviceByIp,
      deviceId: deviceByIp.deviceId,
      lawyerId: deviceByIp.lawyerId || lawyerId,
      lawyerName: deviceByIp.lawyerName || deviceByIp.deviceName,
      sessionKey: this._deriveOptionalSessionKey(deviceByIp),
    };
  }

  _extractApprovedRecords(sinceTimestamp = 0) {
    const scanSinceTimestamp = sinceTimestamp > 0
      ? Math.max(0, sinceTimestamp - SYNC_CURSOR_OVERLAP_MS)
      : 0;
    const allData = (this.db.getAllData ? this.db.getAllData() : {}) || {};
    const allDeletedIds =
      typeof this.db.getDeletedIds === 'function'
        ? this.db.getDeletedIds(0)
        : allData.deletedIds && typeof allData.deletedIds === 'object'
        ? allData.deletedIds
        : {};

    const deletedIds = {};
    if (typeof this.db.getDeletedIds === 'function') {
      Object.assign(deletedIds, this.db.getDeletedIds(scanSinceTimestamp));
    } else {
      for (const [id, rawVal] of Object.entries(allDeletedIds)) {
        const ts = typeof rawVal === 'string' ? rawVal : rawVal && (rawVal.deletedAt || rawVal.deleted_at);
        if (ts && (!scanSinceTimestamp || toEpochMs(ts, 0) > scanSinceTimestamp)) {
          deletedIds[id] = ts;
        }
      }
      if (allData.tombstones && typeof allData.tombstones === 'object') {
        for (const [id, entry] of Object.entries(allData.tombstones)) {
          const ts = typeof entry === 'string' ? entry : entry && (entry.deletedAt || entry.deleted_at);
          if (ts && (!scanSinceTimestamp || toEpochMs(ts, 0) > scanSinceTimestamp)) {
            deletedIds[id] = ts;
            allDeletedIds[id] = ts;
          }
        }
      }
    }

    const isApproved = (r, expectedType) => {
      if (!r || r.isDeleted || r.is_deleted || r.approval_status === 'pending_review' || r.approval_status === 'rejected') return false;
      const rawDel = r.id ? allDeletedIds[r.id] : null;
      if (rawDel) {
        const tombType = String(allData.tombstones?.[r.id]?.type || '').toLowerCase();
        const aliases = {
          session: ['session', 'hearing'], execution: ['execution', 'legal_action'],
          borrow: ['borrow', 'document_loan'], note: ['note', 'notebook_note'],
          review_case: ['review_case', 'review_cases'],
        };
        if (expectedType && tombType && tombType !== 'record' && !(aliases[expectedType] || [expectedType]).includes(tombType)) return true;
        const delMs = toEpochMs(typeof rawDel === 'string' ? rawDel : rawDel.updatedAt ?? rawDel.deletedAt ?? rawDel.deleted_at, 0);
        if (delMs >= toEpochMs(r.updatedAt ?? r.updated_at, 0)) return false;
      }
      return true;
    };
    const filterSince = (list) => (!scanSinceTimestamp ? list : list.filter((r) => toEpochMs(r.updatedAt ?? r.updated_at, 0) > scanSinceTimestamp));

    const normCases = filterSince(
      sortByUpdatedDesc((allData.cases || []).filter((r) => isApproved(r, 'case')).map((c) => normalizeCaseRecord(c)).filter(Boolean))
    );
    const normClients = filterSince(
      sortByUpdatedDesc((allData.clients || []).filter((r) => isApproved(r, 'client')).map((cl) => normalizeClientRecord(cl)).filter(Boolean))
    );
    const rawSessions = allData.sessions || allData.hearings || [];
    const normSessions = filterSince(
      sortSessionsByDateDesc(rawSessions.filter((r) => isApproved(r, 'session')).map((s) => normalizeSessionRecord(s, normCases)).filter(Boolean))
    );
    const normArchive = filterSince(
      sortByUpdatedDesc((allData.archive || []).filter((r) => isApproved(r, 'archive')).map((a) => normalizeArchiveRecord(a)).filter(Boolean))
    );
    const normDocs = filterSince(
      sortByUpdatedDesc(
        (allData.documents || [])
          .filter((d) => isApproved(d, 'document') && d.syncWithMobile !== false)
          .map((d) => normalizeDocumentRecord(d))
          .filter(Boolean)
      )
    );

    const extraList = (list, normalizer, expectedType) =>
      filterSince(sortByUpdatedDesc((list || []).filter((r) => isApproved(r, expectedType)).map((r) => normalizer(r)).filter(Boolean)));
    const normExecutions = extraList(allData.executions, normalizeExecutionRecord, 'execution');
    const normBorrowings = extraList(allData.borrowings, normalizeBorrowRecord, 'borrow');
    const normNotes = extraList(allData.notes, normalizeNoteRecord, 'note');
    const normAudio = extraList(allData.audio_notes, normalizeAudioNoteRecord, 'audio_note');
    // Review cases predate this sync collection on existing installations. Always
    // include the small list so records older than a phone's saved sync cursor
    // are delivered after upgrading the desktop build. Android merges by id.
    const normReviewCases = sortByUpdatedDesc(
      ((allData.reviewCases || allData.review_cases || [])).filter((r) => isApproved(r, 'review_case'))
        .map((r) => normalizeReviewCaseRecord(r)).filter(Boolean)
    );
    // Field expenses are one-way Android -> office records. Never send office
    // treasury data back to a phone, even when it originated on that phone.

    // Build Android typed deletion arrays alongside `deletions` and `deletedIds`.
    const tombstones = allData.tombstones || {};
    const deletedBuckets = {
      deleted_cases: [],
      deleted_sessions: [],
      deleted_hearings: [],
      deleted_clients: [],
      deleted_documents: [],
      deleted_archive: [],
      deleted_audio_notes: [],
      deleted_legal_actions: [],
      deleted_document_loans: [],
      deleted_notebook_notes: [],
      deleted_review_cases: [],
      deleted_uuids: [],
    };
    const scopedDeletedIds = {};
    const scopedTombstones = {};
    const deletions = Object.entries(deletedIds).flatMap(([id, ts]) => {
      const tomb = tombstones[id];
      const desktopType = tomb && typeof tomb === 'object' ? tomb.type : '';
      const androidType = TOMBSTONE_TYPE_TO_ANDROID[desktopType];
      if (!androidType || androidType === 'field_expense') return [];
      const deletedAt = typeof ts === 'string' ? ts : new Date(toEpochMs(ts, Date.now())).toISOString();
      const entry = { id, uuid: id, type: androidType, deleted_at: deletedAt };
      scopedDeletedIds[id] = deletedAt;
      if (tomb && typeof tomb === 'object') scopedTombstones[id] = tomb;
      deletedBuckets.deleted_uuids.push(id);
      if (androidType === 'case') deletedBuckets.deleted_cases.push(entry);
      else if (androidType === 'session') { deletedBuckets.deleted_sessions.push(entry); deletedBuckets.deleted_hearings.push(entry); }
      else if (androidType === 'client') deletedBuckets.deleted_clients.push(entry);
      else if (androidType === 'document') deletedBuckets.deleted_documents.push(entry);
      else if (androidType === 'archive') deletedBuckets.deleted_archive.push(entry);
      else if (androidType === 'audio_note') deletedBuckets.deleted_audio_notes.push(entry);
      else if (androidType === 'legal_action') deletedBuckets.deleted_legal_actions.push(entry);
      else if (androidType === 'document_loan') deletedBuckets.deleted_document_loans.push(entry);
      else if (androidType === 'notebook_note') deletedBuckets.deleted_notebook_notes.push(entry);
      else if (androidType === 'review_case') deletedBuckets.deleted_review_cases.push(entry);
      return [entry];
    });

    const wire = (entity, list) => list.map((r) => toAndroidWire(
      entity,
      ['archive', 'document', 'audio_note'].includes(entity) ? withInlineFilePayload(r) : r
    ));
    const wCases = wire('case', normCases);
    const wClients = wire('client', normClients);
    const wSessions = wire('session', normSessions);
    const nowIso = new Date().toISOString();

    return {
      cases: wCases,
      clients: wClients,
      sessions: wSessions,
      hearings: wSessions,
      archive: wire('archive', normArchive),
      documents: wire('document', normDocs),
      // Android collection names
      legal_actions: wire('execution', normExecutions),
      document_loans: wire('borrow', normBorrowings),
      notebook_notes: wire('note', normNotes),
      audio_notes: wire('audio_note', normAudio),
      reviewCases: wire('review_case', normReviewCases),
      review_cases: wire('review_case', normReviewCases),
      ...deletedBuckets,
      deletions,
      deletedIds: scopedDeletedIds,
      tombstones: scopedTombstones,
      serverTimestamp: Date.now(),
      serverTimeIso: nowIso,
      server_time: nowIso,
      last_sync_at: nowIso,
    };
  }

  _ingestSyncData(incomingData, device) {
    const result = {
      casesMerged: 0,
      clientsMerged: 0,
      sessionsMerged: 0,
      archiveMerged: 0,
      documentsMerged: 0,
      executionsMerged: 0,
      borrowingsMerged: 0,
      notesMerged: 0,
      audioNotesMerged: 0,
      deletedMerged: 0,
      totalReceived: 0,
      ingestedCases: [],
      ingestedClients: [],
      ingestedSessions: [],
      ingestedArchive: [],
      ingestedDocuments: [],
      ingestedExecutions: [],
      ingestedBorrowings: [],
      ingestedNotes: [],
      ingestedAudioNotes: [],
      deletedIds: {},
      acceptedIds: [],
      reviewCasesMerged: 0,
      ingestedReviewCases: [],
    };

    if (!incomingData || typeof incomingData !== 'object') {
      return result;
    }

    const extractedDeleteEntries =
      typeof this.db.extractTypedDeletionsFromPayload === 'function'
        ? this.db.extractTypedDeletionsFromPayload(incomingData)
        : [];
    const incomingDeletes = extractedDeleteEntries.length > 0
      ? Object.fromEntries(extractedDeleteEntries)
      : (incomingData.deletedIds || incomingData.tombstones);
    if (incomingDeletes && typeof incomingDeletes === 'object') {
      if (typeof this.db.applyDeletedIds === 'function') {
        const delRes = this.db.applyDeletedIds(incomingDeletes);
        result.deletedMerged = delRes.deletedCount || 0;
        result.deletedIds = delRes.deletedIdsMap || {};
        (delRes.appliedIds || []).forEach((id) => {
          if (!result.acceptedIds.includes(id)) result.acceptedIds.push(id);
        });
      } else {
        const entries = Array.isArray(incomingDeletes)
          ? incomingDeletes.map((d) => (typeof d === 'string' ? [d, new Date().toISOString()] : [d?.id, d]))
          : Object.entries(incomingDeletes);
        for (const [delId, val] of entries) {
          if (!delId) continue;
          const ts = typeof val === 'object' && val !== null ? val.deletedAt || val.deleted_at : val;
          result.deletedIds[delId] = ts || new Date().toISOString();
          if (typeof this.db.deleteCase === 'function') this.db.deleteCase(delId);
          if (typeof this.db.deleteSession === 'function') this.db.deleteSession(delId);
          if (typeof this.db.deleteClient === 'function') this.db.deleteClient(delId);
          result.deletedMerged++;
          result.acceptedIds.push(delId);
        }
      }
    }

    const existingSnapshot = (this.db.getAllData ? this.db.getAllData() : {}) || {};
    const activeDeletedIds =
      typeof this.db.getDeletedIds === 'function' ? this.db.getDeletedIds(0) : result.deletedIds;
    const isBlockedByDelete = (id, updatedAtIso, entityType) => {
      const tomb = existingSnapshot.tombstones && existingSnapshot.tombstones[id];
      const tombType = tomb && typeof tomb === 'object' ? String(tomb.type || '') : '';
      const compatibleTypes = {
        client: ['client'], case: ['case'], session: ['session'], archive: ['archive'],
        document: ['document'], execution: ['execution', 'legal_action'],
        borrow: ['borrow', 'document_loan'], note: ['note', 'notebook_note'],
        audio_note: ['audio_note'],
      };
      if (tombType && tombType !== 'record' && !compatibleTypes[entityType]?.includes(tombType)) return false;
      const delTs = activeDeletedIds[id];
      if (!delTs) return false;
      return toEpochMs(delTs, 0) >= toEpochMs(updatedAtIso, 0);
    };
    const findExisting = (collectionName, getterName, id) => {
      if (getterName && typeof this.db[getterName] === 'function') {
        return this.db[getterName](id);
      }
      const arr = existingSnapshot[collectionName];
      return Array.isArray(arr) ? arr.find((item) => item && item.id === id) || null : null;
    };

    const sourceName = (device && (device.lawyerName || device.deviceName)) || 'تطبيق الأندرويد';
    const lawyerId = (device && device.lawyerId) || '';

    const applySoftDeleteRecord = (colType, deleteMethodName, id, updatedAtVal) => {
      const delMs = toEpochMs(updatedAtVal, Date.now());
      const delIso = new Date(delMs).toISOString();
      if (typeof this.db.applyDeletedIds === 'function') {
        const delRes = this.db.applyDeletedIds({ [id]: { id, type: colType, deletedAt: delIso, updatedAt: delMs } });
        result.deletedMerged += delRes.deletedCount || 0;
        Object.assign(result.deletedIds, delRes.deletedIdsMap || {});
      } else if (deleteMethodName && typeof this.db[deleteMethodName] === 'function') {
        this.db[deleteMethodName](id);
        result.deletedIds[id] = delIso;
        result.deletedMerged++;
      }
    };

    const rawClients = incomingData.clients || incomingData.client_list || [];
    if (Array.isArray(rawClients)) {
      rawClients.forEach((rawClient) => {
        if (!rawClient || (!rawClient.id && !rawClient.name && !rawClient.client_name)) return;
        const normalized = normalizeClientRecord(
          { ...rawClient, device_name: rawClient.device_name || sourceName, lawyer_id: rawClient.lawyer_id || lawyerId, approval_status: 'approved' },
          'mobile'
        );
        if (!normalized) return;
        if (!result.acceptedIds.includes(normalized.id)) result.acceptedIds.push(normalized.id);
        if (normalized.isDeleted) {
          applySoftDeleteRecord('client', 'deleteClient', normalized.id, normalized.updatedAt ?? normalized.updated_at);
          return;
        }
        if (isBlockedByDelete(normalized.id, normalized.updatedAt ?? normalized.updated_at, 'client')) return;

        const existing = findExisting('clients', 'getClientById', normalized.id);
        const localTime = existing ? toEpochMs(existing.updatedAt ?? existing.updated_at, 0) : 0;
        const remoteTime = toEpochMs(normalized.updatedAt ?? normalized.updated_at, Date.now());

        if (!existing || remoteTime >= localTime) {
          if (this.db.saveClient) this.db.saveClient(normalized);
          result.clientsMerged++;
          result.ingestedClients.push(normalized);
        }
      });
    }

    const rawCases = incomingData.cases || incomingData.case_list || incomingData.casesList || [];
    if (Array.isArray(rawCases)) {
      rawCases.forEach((rawCase) => {
        if (!rawCase || (!rawCase.id && !rawCase.no && !rawCase.case_number && !rawCase.caseNumber)) return;
        const normalized = normalizeCaseRecord(
          { ...rawCase, device_name: rawCase.device_name || sourceName, lawyer_id: rawCase.lawyer_id || lawyerId, approval_status: 'approved' },
          'mobile'
        );
        if (!normalized) return;
        if (!result.acceptedIds.includes(normalized.id)) result.acceptedIds.push(normalized.id);
        if (normalized.isDeleted) {
          applySoftDeleteRecord('case', 'deleteCase', normalized.id, normalized.updatedAt ?? normalized.updated_at);
          return;
        }
        if (isBlockedByDelete(normalized.id, normalized.updatedAt ?? normalized.updated_at, 'case')) return;

        const existing = findExisting('cases', 'getCaseById', normalized.id);
        const localTime = existing ? toEpochMs(existing.updatedAt ?? existing.updated_at, 0) : 0;
        const remoteTime = toEpochMs(normalized.updatedAt ?? normalized.updated_at, Date.now());

        if (!existing || remoteTime >= localTime) {
          if (this.db.saveCase) this.db.saveCase(normalized);
          result.casesMerged++;
          result.ingestedCases.push(normalized);
        }
      });
    }

    const knownCases = [...result.ingestedCases, ...(existingSnapshot.cases || [])];
    const rawSessions = incomingData.sessions || incomingData.hearings || incomingData.session_list || incomingData.hearing_list || [];
    if (Array.isArray(rawSessions)) {
      rawSessions.forEach((rawSession) => {
        if (
          !rawSession ||
          (!rawSession.id && !rawSession.case_id && !rawSession.case_number && !rawSession.no && !rawSession.hearing_date && !rawSession.session_date && !rawSession.date)
        ) {
          return;
        }
        const normalized = normalizeSessionRecord(
          { ...rawSession, device_name: rawSession.device_name || sourceName, lawyer_id: rawSession.lawyer_id || lawyerId, approval_status: 'approved' },
          knownCases,
          'mobile'
        );
        if (!normalized) return;
        if (!result.acceptedIds.includes(normalized.id)) result.acceptedIds.push(normalized.id);
        if (normalized.isDeleted) {
          applySoftDeleteRecord('session', 'deleteSession', normalized.id, normalized.updatedAt ?? normalized.updated_at);
          return;
        }
        if (isBlockedByDelete(normalized.id, normalized.updatedAt ?? normalized.updated_at, 'session')) return;

        const existing = findExisting('sessions', 'getSessionById', normalized.id) || findExisting('hearings', 'getHearingById', normalized.id);
        const localTime = existing ? toEpochMs(existing.updatedAt ?? existing.updated_at, 0) : 0;
        const remoteTime = toEpochMs(normalized.updatedAt ?? normalized.updated_at, Date.now());

        if (!existing || remoteTime >= localTime) {
          if (this.db.saveSession) this.db.saveSession(normalized);
          else if (this.db.saveHearing) this.db.saveHearing(normalized);
          result.sessionsMerged++;
          result.ingestedSessions.push(normalized);
        }
      });
    }

    const rawArchive = incomingData.archive || incomingData.archive_list || [];
    if (Array.isArray(rawArchive)) {
      rawArchive.forEach((rawItem) => {
        const normalized = normalizeArchiveRecord({ ...rawItem, approval_status: 'approved' }, 'mobile');
        if (!normalized) return;
        if (!result.acceptedIds.includes(normalized.id)) result.acceptedIds.push(normalized.id);
        if (normalized.isDeleted) {
          applySoftDeleteRecord('archive', 'deleteArchiveItem', normalized.id, normalized.updatedAt ?? normalized.updated_at);
          return;
        }
        if (isBlockedByDelete(normalized.id, normalized.updatedAt ?? normalized.updated_at, 'archive')) return;
        if (this.db.saveArchiveItem) this.db.saveArchiveItem(normalized);
        result.archiveMerged++;
        result.ingestedArchive.push(normalized);
      });
    }

    const rawDocs = incomingData.documents || incomingData.document_list || [];
    if (Array.isArray(rawDocs)) {
      rawDocs.forEach((rawDoc) => {
        if (!rawDoc || (!rawDoc.id && !rawDoc.uuid && !rawDoc.title)) return;
        const normalized = normalizeDocumentRecord(
          { ...rawDoc, device_name: rawDoc.device_name || sourceName, lawyer_id: rawDoc.lawyer_id || lawyerId, approval_status: 'approved' },
          'mobile'
        );
        if (!normalized) return;
        if (!result.acceptedIds.includes(normalized.id)) result.acceptedIds.push(normalized.id);
        if (normalized.isDeleted) {
          applySoftDeleteRecord('document', 'deleteDocumentItem', normalized.id, normalized.updatedAt ?? normalized.updated_at);
          return;
        }
        if (isBlockedByDelete(normalized.id, normalized.updatedAt ?? normalized.updated_at, 'document')) return;
        const existing = (existingSnapshot.documents || []).find((x) => x && x.id === normalized.id);
        const localTime = existing ? toEpochMs(existing.updatedAt ?? existing.updated_at, 0) : 0;
        const remoteTime = toEpochMs(normalized.updatedAt ?? normalized.updated_at, Date.now());
        if (!existing || remoteTime >= localTime) {
          if (this.db.saveDocumentItem) this.db.saveDocumentItem(normalized);
          result.documentsMerged++;
          result.ingestedDocuments.push(normalized);
        }
      });
    }

    const firstList = (...lists) => lists.find((l) => Array.isArray(l) && l.length > 0) || [];
    const ingestExtra = (rawList, normalizer, entityType, colName, saveMethod, deleteMethod, mergedKey, ingestedKey, skip) => {
      rawList.forEach((rawItem) => {
        if (!rawItem || typeof rawItem !== 'object') return;
        const normalized = normalizer({ ...rawItem, device_name: rawItem.device_name || sourceName, lawyer_id: rawItem.lawyer_id || lawyerId, approval_status: 'approved' }, 'mobile');
        if (!normalized) return;
        if (!result.acceptedIds.includes(normalized.id)) result.acceptedIds.push(normalized.id);
        if (skip && skip(rawItem)) return;
        if (normalized.isDeleted) {
          applySoftDeleteRecord(entityType, deleteMethod, normalized.id, normalized.updatedAt ?? normalized.updated_at);
          return;
        }
        if (isBlockedByDelete(normalized.id, normalized.updatedAt ?? normalized.updated_at, entityType)) return;
        const existing = (existingSnapshot[colName] || []).find((x) => x && x.id === normalized.id);
        const localTime = existing ? toEpochMs(existing.updatedAt ?? existing.updated_at, 0) : 0;
        const remoteTime = toEpochMs(normalized.updatedAt ?? normalized.updated_at, Date.now());
        if (!existing || remoteTime >= localTime) {
          if (typeof this.db[saveMethod] === 'function') this.db[saveMethod](normalized);
          result[mergedKey]++;
          result[ingestedKey].push(normalized);
        }
      });
    };
    ingestExtra(
      firstList(incomingData.legal_actions, incomingData.legalActions, incomingData.executions),
      normalizeExecutionRecord, 'execution', 'executions', 'saveExecution', 'deleteExecution', 'executionsMerged', 'ingestedExecutions'
    );
    ingestExtra(
      firstList(incomingData.document_loans, incomingData.documentLoans, incomingData.borrowings),
      normalizeBorrowRecord, 'borrow', 'borrowings', 'saveBorrow', 'deleteBorrow', 'borrowingsMerged', 'ingestedBorrowings'
    );
    ingestExtra(
      firstList(incomingData.notebook_notes, incomingData.notebookNotes, incomingData.notes),
      normalizeNoteRecord, 'note', 'notes', 'saveNote', 'deleteNote', 'notesMerged', 'ingestedNotes',
      (rawItem) => rawItem.attach_to_desktop_notebook === false
    );
    ingestExtra(
      firstList(incomingData.audio_notes, incomingData.audioNotes),
      normalizeAudioNoteRecord, 'audio_note', 'audio_notes', 'saveAudioNote', 'deleteAudioNote', 'audioNotesMerged', 'ingestedAudioNotes'
    );
    ingestExtra(
      firstList(incomingData.reviewCases, incomingData.review_cases),
      normalizeReviewCaseRecord, 'review_case', 'review_cases', 'saveReviewCase', 'deleteReviewCase', 'reviewCasesMerged', 'ingestedReviewCases'
    );

    result.totalReceived =
      result.casesMerged +
      result.clientsMerged +
      result.sessionsMerged +
      result.archiveMerged +
      result.documentsMerged +
      result.executionsMerged +
      result.borrowingsMerged +
      result.notesMerged +
      result.audioNotesMerged +
      result.reviewCasesMerged +
      result.deletedMerged;

    return result;
  }

  _hasIncomingRecords(payload) {
    if (!payload || typeof payload !== 'object') return false;
    const hasDeletes =
      (payload.deletedIds &&
        ((Array.isArray(payload.deletedIds) && payload.deletedIds.length > 0) ||
          (typeof payload.deletedIds === 'object' && Object.keys(payload.deletedIds).length > 0))) ||
      (payload.tombstones &&
        ((Array.isArray(payload.tombstones) && payload.tombstones.length > 0) ||
          (typeof payload.tombstones === 'object' && Object.keys(payload.tombstones).length > 0))) ||
      [
        'deleted_cases', 'deleted_sessions', 'deleted_hearings', 'deleted_clients',
        'deleted_documents', 'deleted_archive', 'deleted_audio_notes', 'deleted_legal_actions',
        'deleted_document_loans', 'deleted_notebook_notes', 'deleted_notes',
        'deleted_field_expenses', 'deletedFieldExpenses',
        'deleted_uuids', 'deleted_ids', 'deletions',
      ].some((k) => Array.isArray(payload[k]) && payload[k].length > 0);
    return (
      hasDeletes ||
      (Array.isArray(payload.cases) && payload.cases.length > 0) ||
      (Array.isArray(payload.clients) && payload.clients.length > 0) ||
      (Array.isArray(payload.sessions) && payload.sessions.length > 0) ||
      (Array.isArray(payload.hearings) && payload.hearings.length > 0) ||
      (Array.isArray(payload.archive) && payload.archive.length > 0) ||
      (Array.isArray(payload.archive_list) && payload.archive_list.length > 0) ||
      (Array.isArray(payload.documents) && payload.documents.length > 0) ||
      (Array.isArray(payload.document_list) && payload.document_list.length > 0) ||
      (Array.isArray(payload.legal_actions) && payload.legal_actions.length > 0) ||
      (Array.isArray(payload.legalActions) && payload.legalActions.length > 0) ||
      (Array.isArray(payload.executions) && payload.executions.length > 0) ||
      (Array.isArray(payload.document_loans) && payload.document_loans.length > 0) ||
      (Array.isArray(payload.documentLoans) && payload.documentLoans.length > 0) ||
      (Array.isArray(payload.borrowings) && payload.borrowings.length > 0) ||
      (Array.isArray(payload.notebook_notes) && payload.notebook_notes.length > 0) ||
      (Array.isArray(payload.notebookNotes) && payload.notebookNotes.length > 0) ||
      (Array.isArray(payload.notes) && payload.notes.length > 0) ||
      (Array.isArray(payload.audio_notes) && payload.audio_notes.length > 0) ||
      (Array.isArray(payload.audioNotes) && payload.audioNotes.length > 0) ||
      (Array.isArray(payload.reviewCases) && payload.reviewCases.length > 0) ||
      (Array.isArray(payload.review_cases) && payload.review_cases.length > 0) ||
      (Array.isArray(payload.field_expenses) && payload.field_expenses.length > 0) ||
      (Array.isArray(payload.fieldExpenses) && payload.fieldExpenses.length > 0)
    );
  }

  _notifyWindow(channel, payload) {
    const win = this.getMainWindow();
    if (win && win.webContents && !win.isDestroyed()) {
      try {
        win.webContents.send(channel, payload);
      } catch {}
    }
  }

  _ingestAudioNotesDirect(incomingData, authCtx) {
    const out = { acceptedIds: [], merged: 0, deleted: 0, records: [], deletedIdsMap: {} };
    const list = [incomingData && incomingData.audio_notes, incomingData && incomingData.audioNotes]
      .find((l) => Array.isArray(l) && l.length > 0) || [];
    const device = authCtx.device || {};
    const sourceName = device.lawyerName || device.deviceName || 'تطبيق الأندرويد';

    if (list.length > 0 && typeof this.db.saveAudioNote === 'function') {
      for (const raw of list) {
        const norm = normalizeAudioNoteRecord(
          { ...raw, device_name: raw.device_name || sourceName, lawyer_id: raw.lawyer_id || device.lawyerId || '', approval_status: 'approved' },
          'mobile'
        );
        if (!norm) continue;
        if (!out.acceptedIds.includes(norm.id)) out.acceptedIds.push(norm.id);
        if (norm.isDeleted) {
          const delMs = toEpochMs(norm.updatedAt ?? norm.updated_at, Date.now());
          const delIso = new Date(delMs).toISOString();
          if (typeof this.db.deleteAudioNote === 'function') this.db.deleteAudioNote(norm.id, null, delMs);
          out.deletedIdsMap[norm.id] = delIso;
          out.deleted++;
          continue;
        }
        const existing = typeof this.db.getAllData === 'function'
          ? (this.db.getAllData().audio_notes || []).find((x) => x && x.id === norm.id)
          : null;
        if (existing && toEpochMs(existing.updatedAt ?? existing.updated_at, 0) > toEpochMs(norm.updatedAt ?? norm.updated_at, 0)) continue;
        const saved = this.db.saveAudioNote(norm);
        out.merged++;
        out.records.push(saved || norm);
      }
    }

    const delList = incomingData && Array.isArray(incomingData.deleted_audio_notes) ? incomingData.deleted_audio_notes : [];
    for (const delItem of delList) {
      const delId = typeof delItem === 'string' ? delItem.trim() : String((delItem && (delItem.uuid || delItem.id)) || '').trim();
      if (!delId) continue;
      if (!out.acceptedIds.includes(delId)) out.acceptedIds.push(delId);
      const delMs = typeof delItem === 'object' ? toEpochMs(delItem.updatedAt ?? delItem.deleted_at, Date.now()) : Date.now();
      if (typeof this.db.deleteAudioNote === 'function') this.db.deleteAudioNote(delId, null, delMs);
      out.deletedIdsMap[delId] = new Date(delMs).toISOString();
      out.deleted++;
    }
    return out;
  }

  _ingestFieldExpensesDirect(incomingData, authCtx) {
    const records = [incomingData && incomingData.field_expenses, incomingData && incomingData.fieldExpenses]
      .find((l) => Array.isArray(l) && l.length > 0) || [];
    const result = { acceptedIds: [], records: [], merged: 0, deleted: 0, deletedIdsMap: {} };
    if (typeof this.db.saveExpense !== 'function') return result;

    const current = this.db.getAllData && this.db.getAllData({ includeDeleted: true }).finance_transactions;
    const existingById = {};
    if (Array.isArray(current)) {
      current.forEach((item) => { if (item && item.id) existingById[item.id] = item; });
    } else if (current && typeof current === 'object') {
      Object.assign(existingById, current);
    }

    for (const raw of records) {
      if (!raw || typeof raw !== 'object') continue;
      const normalized = normalizeFieldExpenseRecord({
        ...raw,
        device_name: raw.device_name || authCtx.lawyerName || 'تطبيق الأندرويد',
        created_by: raw.created_by || authCtx.lawyerName || 'تطبيق الأندرويد',
      }, 'mobile');
      if (!normalized || !normalized.id) continue;
      const id = normalized.id;
      if (!result.acceptedIds.includes(id)) result.acceptedIds.push(id);

      if (normalized.isDeleted) {
        const delMs = toEpochMs(normalized.updatedAt ?? normalized.updated_at, Date.now());
        if (typeof this.db.deleteExpense === 'function') this.db.deleteExpense(id, delMs);
        else this.db.saveExpense({ ...normalized, isDeleted: true });
        result.deletedIdsMap[id] = new Date(delMs).toISOString();
        result.deleted++;
        continue;
      }

      const existing = existingById[id];
      if (existing && toEpochMs(existing.updatedAt ?? existing.updated_at, 0) > normalized.updatedAt) continue;
      const saved = this.db.saveExpense(normalized);
      result.records.push(saved || normalized);
      result.merged++;
    }

    const delList = [
      ...(incomingData && Array.isArray(incomingData.deleted_field_expenses) ? incomingData.deleted_field_expenses : []),
      ...(incomingData && Array.isArray(incomingData.deletedFieldExpenses) ? incomingData.deletedFieldExpenses : []),
    ];
    for (const delItem of delList) {
      const delId = typeof delItem === 'string' ? delItem.trim() : String((delItem && (delItem.uuid || delItem.id)) || '').trim();
      if (!delId) continue;
      if (!result.acceptedIds.includes(delId)) result.acceptedIds.push(delId);
      const delMs = typeof delItem === 'object' ? toEpochMs(delItem.updatedAt ?? delItem.deleted_at, Date.now()) : Date.now();
      if (typeof this.db.deleteExpense === 'function') this.db.deleteExpense(delId, delMs);
      result.deletedIdsMap[delId] = new Date(delMs).toISOString();
      result.deleted++;
    }

    return result;
  }

  _processIncomingData(incomingDataRaw, authCtx) {
    // Field expenses & audio notes are stored immediately in Desktop Treasury / Case Audio Notes
    // so office balances reflect field spending without waiting in the review queue.
    const audio = this._ingestAudioNotesDirect(incomingDataRaw, authCtx);
    const fieldExpenses = this._ingestFieldExpensesDirect(incomingDataRaw, authCtx);
    const incomingData = incomingDataRaw && typeof incomingDataRaw === 'object'
      ? {
          ...incomingDataRaw,
          audio_notes: undefined,
          audioNotes: undefined,
          deleted_audio_notes: undefined,
          field_expenses: undefined,
          fieldExpenses: undefined,
          deleted_field_expenses: undefined,
          deletedFieldExpenses: undefined,
          queue: Array.isArray(incomingDataRaw.queue)
            ? incomingDataRaw.queue.filter((item) => {
                const eName = String((item && (item.entity_name || item.entityName)) || '').toLowerCase();
                return !['field_expenses', 'field_expense', 'audio_notes', 'audio_note'].includes(eName);
              })
            : incomingDataRaw.queue,
        }
      : incomingDataRaw;

    const result = this._processIncomingDataCore(incomingData, authCtx, { deferNotify: true });

    if (audio.acceptedIds.length > 0) {
      result.acceptedIds = [...new Set([...(result.acceptedIds || []), ...audio.acceptedIds])];
      result.stats.audioNotesMerged = (result.stats.audioNotesMerged || 0) + audio.merged;
      result.stats.deletedMerged = (result.stats.deletedMerged || 0) + (audio.deleted || 0);
      result.stats.totalReceived = (result.stats.totalReceived || 0) + audio.merged + (audio.deleted || 0);
      result.stats.ingestedAudioNotes = [...(result.stats.ingestedAudioNotes || []), ...audio.records];
      result.stats.deletedIds = { ...(result.stats.deletedIds || {}), ...(audio.deletedIdsMap || {}) };
    }
    if (fieldExpenses.acceptedIds.length > 0) {
      result.acceptedIds = [...new Set([...(result.acceptedIds || []), ...fieldExpenses.acceptedIds])];
      result.stats.fieldExpensesMerged = fieldExpenses.merged;
      result.stats.deletedMerged = (result.stats.deletedMerged || 0) + (fieldExpenses.deleted || 0);
      result.stats.totalReceived = (result.stats.totalReceived || 0) + fieldExpenses.merged + (fieldExpenses.deleted || 0);
      result.stats.ingestedFieldExpenses = fieldExpenses.records;
      result.stats.deletedIds = { ...(result.stats.deletedIds || {}), ...(fieldExpenses.deletedIdsMap || {}) };
    }

    const s = result.stats || {};
    const hasDirectUpdates =
      audio.merged > 0 ||
      audio.deleted > 0 ||
      fieldExpenses.merged > 0 ||
      fieldExpenses.deleted > 0;
    const hasMergedCore = result.mode === 'direct_merged' && s.totalReceived > 0;

    if (hasDirectUpdates || hasMergedCore) {
      const eventPayload = {
        deviceId: authCtx.deviceId,
        recordsReceived: s.totalReceived || 0,
        casesMerged: s.casesMerged || 0,
        clientsMerged: s.clientsMerged || 0,
        sessionsMerged: s.sessionsMerged || 0,
        archiveMerged: s.archiveMerged || 0,
        documentsMerged: s.documentsMerged || 0,
        executionsMerged: s.executionsMerged || 0,
        borrowingsMerged: s.borrowingsMerged || 0,
        notesMerged: s.notesMerged || 0,
        audioNotesMerged: s.audioNotesMerged || 0,
        reviewCasesMerged: s.reviewCasesMerged || 0,
        fieldExpensesMerged: s.fieldExpensesMerged || 0,
        deletedMerged: s.deletedMerged || 0,
        totalMerged: s.totalReceived || 0,
        cases: hasMergedCore ? (s.ingestedCases || []) : [],
        clients: hasMergedCore ? (s.ingestedClients || []) : [],
        sessions: hasMergedCore ? (s.ingestedSessions || []) : [],
        archive: hasMergedCore ? (s.ingestedArchive || []) : [],
        documents: hasMergedCore ? (s.ingestedDocuments || []) : [],
        executions: hasMergedCore ? (s.ingestedExecutions || []) : [],
        borrowings: hasMergedCore ? (s.ingestedBorrowings || []) : [],
        notes: hasMergedCore ? (s.ingestedNotes || []) : [],
        audio_notes: s.ingestedAudioNotes || [],
        reviewCases: s.ingestedReviewCases || [],
        field_expenses: s.ingestedFieldExpenses || [],
        financeTransactions: s.ingestedFieldExpenses || [],
        deletedIds: s.deletedIds || {},
        timestamp: new Date().toISOString(),
      };
      this._notifyWindow('p2p:data-synced', eventPayload);
      this._notifyWindow('p2p:data-pushed', eventPayload);
    }

    return result;
  }

  _processIncomingDataCore(incomingData, authCtx, options = {}) {
    const meshConfig = this.db && typeof this.db.getMeshConfig === 'function' ? this.db.getMeshConfig() : { requireApproval: false };
    const canQueueApprovals = this.db && typeof this.db.enqueuePendingSubmission === 'function';
    const requireApproval = canQueueApprovals && meshConfig.requireApproval !== false;

    if (requireApproval && this._hasIncomingRecords(incomingData)) {
      const queued = this.db.enqueuePendingSubmission(incomingData, {
        lawyerId: authCtx.lawyerId || (authCtx.device && authCtx.device.lawyerId),
        lawyerName: authCtx.lawyerName || (authCtx.device && (authCtx.device.lawyerName || authCtx.device.deviceName)),
        deviceId: authCtx.deviceId,
      });

      if (queued.queuedCount > 0) {
        this._notifyWindow('mesh:pending-received', {
          deviceId: authCtx.deviceId,
          lawyerId: authCtx.lawyerId,
          lawyerName: authCtx.lawyerName,
          queuedCount: queued.queuedCount,
          items: queued.queuedItems,
          timestamp: new Date().toISOString(),
        });
      }

      return {
        mode: 'pending_review',
        queuedCount: queued.queuedCount,
        acceptedIds: queued.acceptedIds || [],
        deduplicatedCount: queued.deduplicatedCount || 0,
        stats: {
          casesMerged: 0,
          clientsMerged: 0,
          sessionsMerged: 0,
          archiveMerged: 0,
          documentsMerged: 0,
          executionsMerged: 0,
          borrowingsMerged: 0,
          notesMerged: 0,
          audioNotesMerged: 0,
          fieldExpensesMerged: 0,
          deletedMerged: 0,
          totalReceived: queued.queuedCount,
          ingestedCases: [],
          ingestedClients: [],
          ingestedSessions: [],
          ingestedArchive: [],
          ingestedDocuments: [],
          ingestedExecutions: [],
          ingestedBorrowings: [],
          ingestedNotes: [],
          ingestedAudioNotes: [],
          ingestedFieldExpenses: [],
          deletedIds: {},
        },
      };
    }

    const stats = this._ingestSyncData(incomingData, authCtx.device);
    if (!options.deferNotify && stats.totalReceived > 0) {
      const eventPayload = {
        deviceId: authCtx.deviceId,
        recordsReceived: stats.totalReceived,
        casesMerged: stats.casesMerged,
        clientsMerged: stats.clientsMerged,
        sessionsMerged: stats.sessionsMerged,
        archiveMerged: stats.archiveMerged,
        documentsMerged: stats.documentsMerged,
        executionsMerged: stats.executionsMerged || 0,
        borrowingsMerged: stats.borrowingsMerged || 0,
        notesMerged: stats.notesMerged || 0,
        audioNotesMerged: stats.audioNotesMerged || 0,
        reviewCasesMerged: stats.reviewCasesMerged || 0,
        deletedMerged: stats.deletedMerged,
        totalMerged: stats.totalReceived,
        cases: stats.ingestedCases,
        clients: stats.ingestedClients,
        sessions: stats.ingestedSessions,
        archive: stats.ingestedArchive,
        documents: stats.ingestedDocuments,
        executions: stats.ingestedExecutions || [],
        borrowings: stats.ingestedBorrowings || [],
        notes: stats.ingestedNotes || [],
        audio_notes: stats.ingestedAudioNotes || [],
        reviewCases: stats.ingestedReviewCases || [],
        deletedIds: stats.deletedIds || {},
        timestamp: new Date().toISOString(),
      };
      this._notifyWindow('p2p:data-synced', eventPayload);
      this._notifyWindow('p2p:data-pushed', eventPayload);
    }

    return {
      mode: 'direct_merged',
      queuedCount: 0,
      acceptedIds: stats.acceptedIds || [],
      deduplicatedCount: 0,
      stats,
    };
  }

  async _handleSync(req, res) {
    try {
      const authCtx = this._authenticateDevice(req);
      const body = req.body || {};
      let incomingData = body.payload || body.data || body.delta || body || {};
      const encryptedPayload = body.encrypted_payload || body.encryptedPayload;

      if (encryptedPayload && encryptedPayload.ciphertext && authCtx.sessionKey) {
        try {
          incomingData = this.cryptoManager.decryptPayload(encryptedPayload, authCtx.sessionKey);
        } catch (decryptErr) {
          return res.status(400).json({ success: false, error: 'DECRYPTION_FAILED', message: decryptErr.message });
        }
      }
      if (typeof incomingData === 'string') {
        try { incomingData = JSON.parse(incomingData); } catch {}
      }

      incomingData = this._resolveIncomingFileTransfers(incomingData, authCtx);
      const processed = this._processIncomingData(incomingData, authCtx);
      const stats = processed.stats;

      this.db.addOrUpdateTrustedDevice({
        ...authCtx.device,
        lastSyncAt: new Date().toISOString(),
        isOnline: true,
      });

      const serverData = await this._attachOutboundFileTransfers(this._extractApprovedRecords(0), authCtx.deviceId);
      const shouldEncryptResponse = Boolean(body.encrypt_response && authCtx.sessionKey && this.cryptoManager);
      const encryptedResponsePayload = shouldEncryptResponse
        ? this.cryptoManager.encryptPayload(serverData, authCtx.sessionKey)
        : undefined;

      return res.status(200).json({
        success: true,
        encrypted: shouldEncryptResponse,
        ...(encryptedResponsePayload ? { encrypted_payload: encryptedResponsePayload } : {}),
        approval_mode: processed.mode,
        queuedCount: processed.queuedCount,
        acceptedIds: processed.acceptedIds || [],
        deduplicatedCount: processed.deduplicatedCount || 0,
        recordsReceived: stats.totalReceived,
        casesReceived: stats.casesMerged,
        sessionsReceived: stats.sessionsMerged,
        clientsReceived: stats.clientsMerged,
        deletedReceived: stats.deletedMerged || 0,
        casesSent: serverData.cases.length,
        sessionsSent: serverData.sessions.length,
        clientsSent: serverData.clients.length,
        cases: serverData.cases,
        sessions: serverData.sessions,
        hearings: serverData.hearings,
        clients: serverData.clients,
        archive: serverData.archive,
        documents: serverData.documents,
        legal_actions: serverData.legal_actions,
        document_loans: serverData.document_loans,
        notebook_notes: serverData.notebook_notes,
        audio_notes: serverData.audio_notes,
        deleted_cases: serverData.deleted_cases,
        deleted_sessions: serverData.deleted_sessions,
        deleted_hearings: serverData.deleted_hearings,
        deleted_clients: serverData.deleted_clients,
        deleted_documents: serverData.deleted_documents,
        deleted_archive: serverData.deleted_archive,
        deleted_audio_notes: serverData.deleted_audio_notes,
        deleted_legal_actions: serverData.deleted_legal_actions,
        deleted_document_loans: serverData.deleted_document_loans,
        deleted_notebook_notes: serverData.deleted_notebook_notes,
        deleted_uuids: serverData.deleted_uuids,
        deletions: serverData.deletions,
        deletedIds: serverData.deletedIds || {},
        payload: serverData,
        serverData,
        data: serverData,
        server_time: serverData.serverTimeIso,
        timestamp: serverData.serverTimeIso,
      });
    } catch (err) {
      return res.status(err.status || 500).json({
        success: false,
        error: err.error || 'SERVER_SYNC_ERROR',
        message: err.message,
        access_status: err.accessStatus || undefined,
        blocked_until: err.blockedUntil || undefined,
        block_reason: err.blockReason || undefined,
      });
    }
  }

  async _handleSyncPush(req, res) {
    try {
      const authCtx = String(req.path || '').includes('/api/mesh/')
        ? this._authenticateMeshRequest(req)
        : this._authenticateDevice(req);

      const body = req.body || {};
      let incomingData = body.payload || body.data || body.delta || body || {};
      const encryptedPayload = body.encrypted_payload || body.encryptedPayload;

      if (encryptedPayload && encryptedPayload.ciphertext && authCtx.sessionKey) {
        try {
          incomingData = this.cryptoManager.decryptPayload(encryptedPayload, authCtx.sessionKey);
        } catch (decryptErr) {
          return res.status(400).json({ success: false, error: 'DECRYPTION_FAILED', message: decryptErr.message });
        }
      }
      if (typeof incomingData === 'string') {
        try { incomingData = JSON.parse(incomingData); } catch {}
      }

      incomingData = this._resolveIncomingFileTransfers(incomingData, authCtx);
      const processed = this._processIncomingData(incomingData, authCtx);
      const stats = processed.stats;

      this.db.addOrUpdateTrustedDevice({
        ...authCtx.device,
        lastSyncAt: new Date().toISOString(),
        isOnline: true,
      });

      return res.status(200).json({
        success: true,
        approval_mode: processed.mode,
        queuedCount: processed.queuedCount,
        acceptedIds: processed.acceptedIds || [],
        deduplicatedCount: processed.deduplicatedCount || 0,
        message:
          processed.mode === 'pending_review'
            ? processed.queuedCount > 0
              ? 'تم استلام تعديلات المحامي وإدراجها في طابور مراجعة واعتماد المدير.'
              : 'جميع السجلات المرسلة تمت مراجعتها أو إدراجها مسبقاً.'
            : 'تم استقبال ودمج البيانات بنجاح في قاعدة بيانات المكتب.',
        recordsReceived: stats.totalReceived,
        casesMerged: stats.casesMerged,
        clientsMerged: stats.clientsMerged,
        sessionsMerged: stats.sessionsMerged,
        archiveMerged: stats.archiveMerged,
        documentsMerged: stats.documentsMerged,
        executionsMerged: stats.executionsMerged || 0,
        borrowingsMerged: stats.borrowingsMerged || 0,
        notesMerged: stats.notesMerged || 0,
        audioNotesMerged: stats.audioNotesMerged || 0,
        fieldExpensesMerged: stats.fieldExpensesMerged || 0,
        deletedMerged: stats.deletedMerged || 0,
        server_time: new Date().toISOString(),
        timestamp: new Date().toISOString(),
      });
    } catch (err) {
      return res.status(err.status || 500).json({
        success: false,
        error: err.error || 'PUSH_ERROR',
        message: err.message,
        access_status: err.accessStatus || undefined,
        blocked_until: err.blockedUntil || undefined,
        block_reason: err.blockReason || undefined,
      });
    }
  }

  async _handleSyncPull(req, res) {
    try {
      const authCtx = String(req.path || '').includes('/api/mesh/')
        ? this._authenticateMeshRequest(req)
        : this._authenticateDevice(req);

      const queryParams = req.query || {};
      const body = req.body || {};
      const sinceRaw = queryParams.since || queryParams.sinceTimestamp || queryParams.last_sync_at || body.since || body.sinceTimestamp;
      const sinceTimestamp = toEpochMs(sinceRaw, 0);

      const deltaData = await this._attachOutboundFileTransfers(this._extractApprovedRecords(sinceTimestamp), authCtx.deviceId);

      this.db.addOrUpdateTrustedDevice({
        ...authCtx.device,
        lastSyncAt: new Date().toISOString(),
        isOnline: true,
      });

      const totalDelta =
        deltaData.cases.length +
        deltaData.clients.length +
        deltaData.sessions.length +
        deltaData.archive.length +
        deltaData.documents.length +
        deltaData.legal_actions.length +
        deltaData.document_loans.length +
        deltaData.notebook_notes.length +
        deltaData.audio_notes.length;
      const recordsSent = totalDelta + deltaData.reviewCases.length;

      return res.status(200).json({
        success: true,
        encrypted: false,
        recordsSent,
        casesCount: deltaData.cases.length,
        clientsCount: deltaData.clients.length,
        sessionsCount: deltaData.sessions.length,
        archiveCount: deltaData.archive.length,
        documentsCount: deltaData.documents.length,
        audioNotesCount: deltaData.audio_notes.length,
        data: deltaData,
        server_time: deltaData.serverTimeIso,
        last_sync_at: deltaData.serverTimeIso,
        serverTimestamp: deltaData.serverTimestamp,
        timestamp: deltaData.serverTimeIso,
      });
    } catch (err) {
      return res.status(err.status || 500).json({
        success: false,
        error: err.error || 'PULL_ERROR',
        message: err.message,
        access_status: err.accessStatus || undefined,
        blocked_until: err.blockedUntil || undefined,
        block_reason: err.blockReason || undefined,
      });
    }
  }

  start() {
    if (this.isRunning && this.httpServer && this.httpServer.listening) {
      return;
    }

    if (this.httpServer) {
      try {
        if (typeof this.httpServer.closeAllConnections === 'function') {
          this.httpServer.closeAllConnections();
        }
        this.httpServer.close();
      } catch {}
      this.httpServer = null;
    }

    try {
      this.httpServer = http.createServer(this.app);
      this.httpServer.on('error', (err) => {
        console.warn(`[Mesh Hub Listener] Port ${this.port} notice:`, err.message);
        if (err.code === 'EADDRINUSE') {
          this.isRunning = true;
        } else {
          this.isRunning = false;
        }
      });

      this.httpServer.listen(this.port, this.host, () => {
        this.isRunning = true;
        console.log(`[Mesh Hub Listener] Active on ${this.host}:${this.port} (WireGuard / Tailscale Hub-and-Spoke).`);
      });

      this.isRunning = true;
    } catch (err) {
      console.warn('[Mesh Hub Listener] Failed to listen:', err.message);
      this.isRunning = false;
    }
  }

  stop() {
    return new Promise((resolve) => {
      if (!this.httpServer) {
        this.isRunning = false;
        resolve();
        return;
      }
      const srv = this.httpServer;
      this.httpServer = null;
      this.isRunning = false;
      try {
        if (typeof srv.closeAllConnections === 'function') {
          srv.closeAllConnections();
        }
        srv.close(() => resolve());
      } catch {
        resolve();
      }
    });
  }

  async reconfigure(nextConfig = {}) {
    if (nextConfig.port !== undefined) {
      const p = Number(nextConfig.port);
      if (Number.isInteger(p) && p >= 1024 && p <= 65535) {
        this.port = p;
        if (this.qrService) this.qrService.port = p;
      }
    }
    if (nextConfig.meshIp) {
      this.meshIp = String(nextConfig.meshIp).trim();
    }
    if (nextConfig.bindMode) {
      this.bindMode = nextConfig.bindMode === 'mesh_only' ? 'mesh_only' : 'all';
    }
    this.host = this.bindMode === 'mesh_only' && this.meshIp ? this.meshIp : '0.0.0.0';

    await this.stop();
    await new Promise((resolve) => {
      this.httpServer = http.createServer(this.app);
      this.httpServer.on('error', (err) => {
        console.warn(`[Mesh Hub Listener] Reconfigure error on ${this.host}:${this.port}:`, err.message);
        resolve();
      });
      this.httpServer.listen(this.port, this.host, () => {
        this.isRunning = true;
        console.log(`[Mesh Hub Listener] Reconfigured on ${this.host}:${this.port}.`);
        resolve();
      });
    });

    return {
      isRunning: this.isRunning,
      host: this.host,
      port: this.port,
      meshIp: this.meshIp,
      bindMode: this.bindMode,
    };
  }

  revokeDeviceSession(deviceId) {
    if (!deviceId) return false;
    try {
      const res = this.db.revokeLawyerDevice ? this.db.revokeLawyerDevice(deviceId) : { success: false };
      return Boolean(res && res.success);
    } catch {
      return false;
    }
  }
}

module.exports = {
  P2pServer,
};
