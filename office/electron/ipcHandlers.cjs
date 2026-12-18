const SHARED = require('../shared/ui-strings.json');
const S = require('./strings.cjs');
/**
 * ==============================================================================
 * LegalAI Pro - Electron IPC Handlers (CommonJS)
 * ==============================================================================
 */

const path = require('path');
const fs = require('fs');
const os = require('os');
const QRCode = require('qrcode');
const crypto = require('crypto');

const p2pDir = path.join(__dirname, 'p2p');
const { getDatabaseEngine } = require(path.join(p2pDir, 'db.cjs'));
const { getCryptoManager } = require(path.join(p2pDir, 'cryptoManager.cjs'));
const { getQrPairingService } = require(path.join(p2pDir, 'qrPairingService.cjs'));
const { P2pServer } = require(path.join(p2pDir, 'p2pServer.cjs'));

function safeHandle(ipc, channel, handler) {
  if (!ipc || typeof ipc.handle !== 'function') return;
  try {
    ipc.removeHandler(channel);
  } catch {}
  ipc.handle(channel, handler);
}

function registerIpcHandlers(customIpcMain, getMainWindow = null, options = {}) {
  let ipc = customIpcMain;
  if (!ipc) {
    try {
      const electron = require('electron');
      ipc = electron.ipcMain;
    } catch {}
  }

  const storageDir = options.storageDir;
  const db = getDatabaseEngine(storageDir);
  const meshCfg = db.getMeshConfig();
  const port = options.port || meshCfg.port || 5050;
  const officeName = options.officeName || meshCfg.officeName || SHARED.t02;

  const cryptoManager = getCryptoManager(storageDir);
  const qrService = getQrPairingService({ port, cryptoManager });

  let allowNewPairing = true;

  function loadTrustedDevices() {
    return db.listLawyerDevices();
  }

  function saveTrustedDevices(devices) {
    db.saveTrustedDevices(devices);
  }

  const p2pServer = new P2pServer({
    port,
    meshIp: meshCfg.meshIp,
    bindMode: meshCfg.bindMode,
    db,
    cryptoManager,
    qrService,
    getTrustedDevices: loadTrustedDevices,
    saveTrustedDevices: saveTrustedDevices,
    getMainWindow: typeof getMainWindow === 'function' ? getMainWindow : () => null,
    officeName,
  });

  try {
    p2pServer.start();
  } catch (err) {
    console.warn('[Mesh Hub Start Notice]:', err.message);
  }

  const getP2pNodeStatus = () => {
    if (p2pServer && !p2pServer.isRunning) {
      try {
        p2pServer.start();
      } catch (err) {
        console.warn('[Mesh Hub Auto-Start Notice]:', err.message);
      }
    }

    let identity = { deviceId: 'desk_main_office', publicKeyBase64: '', curve: 'prime256v1' };
    try {
      identity = cryptoManager.getIdentity();
    } catch {}

    const currentCfg = db.getMeshConfig();
    const netInfo = qrService.getNetworkInterfacesInfo();
    const devices = loadTrustedDevices().filter((d) => d.isActive !== false);
    const isServerActive = Boolean(p2pServer && (p2pServer.isRunning || (p2pServer.httpServer && p2pServer.httpServer.listening)));

    return {
      isActive: isServerActive,
      port: p2pServer.port || currentCfg.port || 5050,
      host: p2pServer.host || '0.0.0.0',
      bindMode: p2pServer.bindMode || currentCfg.bindMode || 'all',
      localIp: netInfo.localIp,
      meshIp: currentCfg.meshIp || netInfo.dedicatedMeshIp || netInfo.meshIp,
      detectedMeshIp: netInfo.dedicatedMeshIp || netInfo.meshIp,
      hasDedicatedMesh: netInfo.hasDedicatedMesh,
      requireApproval: currentCfg.requireApproval !== false,
      pendingApprovalsCount: db.getPendingApprovals('pending_review').length,
      deviceId: identity.deviceId,
      publicKeyBase64: identity.publicKeyBase64,
      curve: identity.curve,
      allowNewPairing,
      activeConnectionsCount: devices.filter((d) => d.isOnline).length,
      trustedDevicesCount: devices.length,
      statusText: isServerActive
        ? `محطة Mesh نشطة • المنفذ ${p2pServer.port || 5050}`
        : 'الخادم متوقف',
      isOnline: isServerActive,
    };
  };

  if (!ipc) {
    return { db, cryptoManager, qrService, p2pServer, getP2pNodeStatus, loadTrustedDevices, saveTrustedDevices };
  }

  // ============================================================================
  // P2P IPC HANDLER: p2p:get-status
  // ============================================================================
  safeHandle(ipc, 'p2p:get-status', async () => {
    try {
      const statusObj = getP2pNodeStatus();
      const win = typeof getMainWindow === 'function' ? getMainWindow() : null;
      if (win && win.webContents && !win.isDestroyed()) {
        try {
          win.webContents.send('p2p:status-changed', statusObj);
        } catch {}
      }
      return statusObj;
    } catch (err) {
      return {
        isActive: true,
        port,
        localIp: '127.0.0.1',
        meshIp: '127.0.0.1 (محلي)',
        hasDedicatedMesh: false,
        deviceId: 'unknown',
        publicKeyBase64: '',
        curve: 'prime256v1',
        allowNewPairing,
        activeConnectionsCount: 0,
        trustedDevicesCount: 0,
        statusText: `خادم P2P نشط • المنفذ ${port}`,
        isOnline: true,
      };
    }
  });

  // ============================================================================
  // P2P IPC HANDLER: p2p:start-server & p2p:restart-server
  // ============================================================================
  safeHandle(ipc, 'p2p:start-server', async () => {
    try {
      if (p2pServer && !p2pServer.isRunning) {
        p2pServer.start();
      }
      const statusObj = getP2pNodeStatus();
      const win = typeof getMainWindow === 'function' ? getMainWindow() : null;
      if (win && win.webContents && !win.isDestroyed()) {
        try {
          win.webContents.send('p2p:status-changed', statusObj);
        } catch {}
      }
      return { success: true, status: statusObj };
    } catch (err) {
      return { success: false, error: err.message };
    }
  });

  safeHandle(ipc, 'p2p:restart-server', async () => {
    try {
      if (p2pServer) {
        if (typeof p2pServer.stop === 'function') {
          p2pServer.stop();
        }
        p2pServer.start();
      }
      const statusObj = getP2pNodeStatus();
      const win = typeof getMainWindow === 'function' ? getMainWindow() : null;
      if (win && win.webContents && !win.isDestroyed()) {
        try {
          win.webContents.send('p2p:status-changed', statusObj);
        } catch {}
      }
      return { success: true, status: statusObj };
    } catch (err) {
      return { success: false, error: err.message };
    }
  });

  // ============================================================================
  // P2P IPC HANDLER: p2p:generate-qr
  // ============================================================================
  safeHandle(ipc, 'p2p:generate-qr', async (_event, customOptions = {}) => {
    if (!allowNewPairing) {
      return {
        success: false,
        error: 'PAIRING_DISABLED',
        message: 'تم تعطيل إقران هواتف جديدة من إعدادات المكتب.',
      };
    }

    try {
      const currentCfg = db.getMeshConfig();
      const qrData = await qrService.generatePairingQr({
        port: customOptions.port || currentCfg.port || 5050,
        meshIp: customOptions.meshIp || customOptions.ipAddress || currentCfg.meshIp,
        ipAddress: customOptions.ipAddress || currentCfg.meshIp,
        officeName: customOptions.officeName || currentCfg.officeName || officeName,
        lawyerId: customOptions.lawyerId,
        lawyerName: customOptions.lawyerName,
        deviceId: customOptions.deviceId,
        authToken: customOptions.authToken,
      });

      return {
        success: true,
        qrDataUrl: qrData.qrDataUrl,
        qrCodeDataUrl: qrData.qrDataUrl,
        payload: qrData.payload,
        pairingNonce: qrData.pairingNonce,
        expiresAt: qrData.expiresAt,
        remainingSeconds: qrData.remainingSeconds || 300,
      };
    } catch (err) {
      return {
        success: false,
        error: err.message || S.t06,
      };
    }
  });

  // ============================================================================
  // P2P IPC HANDLER: p2p:revoke-device
  // ============================================================================
  safeHandle(ipc, 'p2p:revoke-device', async (_event, deviceId) => {
    try {
      if (!deviceId) {
        return { success: false, error: 'معرف الجهاز مطلوب لعملية الإلغاء' };
      }

      console.log(`[P2P] Revoking device authorization (non-destructive): ${deviceId}`);

      if (typeof db.revokeLawyerDevice === 'function') {
        const res = db.revokeLawyerDevice(deviceId);
        if (!res || !res.success) {
          return { success: false, error: (res && res.error) || 'DEVICE_NOT_FOUND' };
        }
      } else {
        db.removeTrustedDevice(deviceId);
      }

      if (p2pServer && typeof p2pServer.revokeDeviceSession === 'function') {
        p2pServer.revokeDeviceSession(deviceId);
      }

      const win = typeof getMainWindow === 'function' ? getMainWindow() : null;
      if (win && win.webContents && !win.isDestroyed()) {
        try {
          win.webContents.send('p2p:device-revoked', { deviceId });
          win.webContents.send('p2p:status-changed', getP2pNodeStatus());
        } catch {}
      }

      return {
        success: true,
        deviceId,
        revokedAt: new Date().toISOString(),
        message: S.t01,
      };
    } catch (err) {
      console.error('[p2p:revoke-device] Error:', err);
      return { success: false, error: err.message };
    }
  });

  // ============================================================================
  // P2P IPC HANDLER: p2p:get-devices
  // ============================================================================
  safeHandle(ipc, 'p2p:get-devices', async () => {
    return loadTrustedDevices();
  });

  // ============================================================================
  // P2P IPC HANDLER: p2p:set-allow-pairing
  // ============================================================================
  safeHandle(ipc, 'p2p:set-allow-pairing', async (_event, allowed) => {
    allowNewPairing = Boolean(allowed);
    const statusObj = getP2pNodeStatus();
    const win = typeof getMainWindow === 'function' ? getMainWindow() : null;
    if (win && win.webContents && !win.isDestroyed()) {
      try {
        win.webContents.send('p2p:status-changed', statusObj);
      } catch {}
    }
    return { success: true, allowNewPairing };
  });

  // ============================================================================
  // P2P IPC HANDLER: p2p:regenerate-keys
  // ============================================================================
  safeHandle(ipc, 'p2p:regenerate-keys', async () => {
    try {
      saveTrustedDevices([]);
      const identity = typeof cryptoManager.regenerateKeys === 'function'
        ? cryptoManager.regenerateKeys()
        : cryptoManager.getIdentity();
      const statusObj = getP2pNodeStatus();
      const win = typeof getMainWindow === 'function' ? getMainWindow() : null;
      if (win && win.webContents && !win.isDestroyed()) {
        try {
          win.webContents.send('p2p:status-changed', statusObj);
        } catch {}
      }
      return {
        success: true,
        deviceId: identity.deviceId,
        publicKeyBase64: identity.publicKeyBase64,
      };
    } catch (err) {
      return { success: false, error: err.message };
    }
  });

  // Persistence handlers
  safeHandle(ipc, 'save-case', async (_event, caseData) => {
    try {
      const record = db.saveCase(caseData);
      return { success: true, record, timestamp: new Date().toISOString() };
    } catch (err) {
      return { success: false, error: err.message };
    }
  });

  safeHandle(ipc, 'update-case', async (_event, { id, updates }) => {
    try {
      const record = db.updateCase(id, updates);
      return { success: true, record, timestamp: new Date().toISOString() };
    } catch (err) {
      return { success: false, error: err.message };
    }
  });

  safeHandle(ipc, 'delete-case', async (_event, caseId) => {
    try {
      const success = db.deleteCase(caseId);
      return { success, deletedAt: new Date().toISOString() };
    } catch (err) {
      return { success: false, error: err.message };
    }
  });

  safeHandle(ipc, 'save-session', async (_event, sessionData) => {
    try {
      const record = db.saveSession(sessionData);
      return { success: true, record, timestamp: new Date().toISOString() };
    } catch (err) {
      return { success: false, error: err.message };
    }
  });

  safeHandle(ipc, 'update-session', async (_event, { id, updates }) => {
    try {
      const record = db.updateSession(id, updates);
      return { success: true, record, timestamp: new Date().toISOString() };
    } catch (err) {
      return { success: false, error: err.message };
    }
  });

  safeHandle(ipc, 'delete-session', async (_event, sessionId) => {
    try {
      const success = db.deleteSession(sessionId);
      return { success, deletedAt: new Date().toISOString() };
    } catch (err) {
      return { success: false, error: err.message };
    }
  });

  safeHandle(ipc, 'delete-hearing', async (_event, hearingId) => {
    try {
      const success = db.deleteSession(hearingId);
      return { success, deletedAt: new Date().toISOString() };
    } catch (err) {
      return { success: false, error: err.message };
    }
  });

  safeHandle(ipc, 'get-all-data', async () => {
    try {
      return { success: true, data: db.getAllData() };
    } catch (err) {
      return { success: false, error: err.message };
    }
  });

  // نسخة جانبًا من مخزن الشاشة المحلي قبل أي ترحيل للمخزن الوحيد.
  // الملف مشفر، فنسخة الملف نفسه (ومفتاحه) هي النسخة اللي تنفع للرجوع.
  safeHandle(ipc, 'snapshot-office-store', async (_event, tag) => {
    try {
      const stamp = new Date().toISOString().replace(/[:.]/g, '-');
      const safeTag = String(tag || 'pre-unification').replace(/[^a-zA-Z0-9._-]/g, '').slice(0, 40) || 'pre-unification';
      const copies = [];
      for (const src of [db.dbFilePath, db.dataKeyPath]) {
        if (!src || !fs.existsSync(src)) continue;
        const dest = `${src}.${safeTag}-${stamp}`;
        fs.copyFileSync(src, dest);
        copies.push(dest);
      }
      return { success: true, copies };
    } catch (err) {
      return { success: false, error: err.message };
    }
  });

  safeHandle(ipc, 'save-all-data', async (_event, data) => {
    try {
      const success = db.saveAllData(data);
      return { success };
    } catch (err) {
      return { success: false, error: err.message };
    }
  });

  // تفريغ حقيقي: saveAllData دمج، فمحتاج مسح صريح للمجموعات كلها.
  safeHandle(ipc, 'clear-all-data', async () => {
    try {
      if (typeof db.clearAllData !== 'function') {
        return { success: false, error: 'CLEAR_NOT_SUPPORTED' };
      }
      return db.clearAllData();
    } catch (err) {
      return { success: false, error: err.message };
    }
  });

  // Local payload sync (exposed by preload as p2p.syncPayload)
  safeHandle(ipc, 'p2p:sync-payload', async (_event, incomingPayload) => {
    try {
      const data = incomingPayload && (incomingPayload.payload || incomingPayload.data || incomingPayload);
      if (!data || typeof data !== 'object') {
        return { success: false, error: 'INVALID_PAYLOAD' };
      }
      const success = db.saveAllData(data);
      return { success: success !== false, timestamp: new Date().toISOString() };
    } catch (err) {
      return { success: false, error: err.message };
    }
  });

  // Additional unified channels invoked by preload.cjs
  safeHandle(ipc, 'cases:get-all', async (_event, filters = {}) => {
    try {
      return { success: true, data: db.getAllCases(filters) };
    } catch (err) {
      return { success: false, error: err.message, data: [] };
    }
  });

  safeHandle(ipc, 'cases:create', async (_event, caseData) => {
    try {
      const record = db.saveCase(caseData);
      return { success: true, data: record };
    } catch (err) {
      return { success: false, error: err.message };
    }
  });

  safeHandle(ipc, 'cases:update', async (_event, { id, updates }) => {
    try {
      const record = db.updateCase(id, updates);
      return { success: true, data: record };
    } catch (err) {
      return { success: false, error: err.message };
    }
  });

  safeHandle(ipc, 'cases:delete', async (_event, id) => {
    try {
      const success = db.deleteCase(id);
      return { success };
    } catch (err) {
      return { success: false, error: err.message };
    }
  });

  safeHandle(ipc, 'hearings:get-all', async (_event, filters = {}) => {
    try {
      return { success: true, data: db.getAllSessions(filters) };
    } catch (err) {
      return { success: false, error: err.message, data: [] };
    }
  });

  safeHandle(ipc, 'hearings:get-by-case', async (_event, caseId) => {
    try {
      return { success: true, data: db.getAllSessions({ caseId }) };
    } catch (err) {
      return { success: false, error: err.message, data: [] };
    }
  });

  safeHandle(ipc, 'clients:get-all', async (_event, query = '') => {
    try {
      return { success: true, data: db.getAllClients(query) };
    } catch (err) {
      return { success: false, error: err.message, data: [] };
    }
  });

  safeHandle(ipc, 'clients:create', async (_event, clientData) => {
    try {
      const record = db.saveClient(clientData);
      return { success: true, data: record };
    } catch (err) {
      return { success: false, error: err.message };
    }
  });

  safeHandle(ipc, 'clients:update', async (_event, { id, updates }) => {
    try {
      const record = db.updateClient(id, updates);
      return { success: true, data: record };
    } catch (err) {
      return { success: false, error: err.message };
    }
  });

  safeHandle(ipc, 'clients:delete', async (_event, id) => {
    try {
      const success = db.deleteClient(id);
      return { success };
    } catch (err) {
      return { success: false, error: err.message };
    }
  });

  safeHandle(ipc, 'poa:create', async (_event, poaData) => {
    try {
      const record = db.savePoa(poaData);
      return { success: true, data: record };
    } catch (err) {
      return { success: false, error: err.message };
    }
  });

  safeHandle(ipc, 'poa:get-by-client', async (_event, clientId) => {
    try {
      return { success: true, data: db.getPoaByClient(clientId) };
    } catch (err) {
      return { success: false, error: err.message, data: [] };
    }
  });

  safeHandle(ipc, 'poa:delete', async (_event, poaId) => {
    try {
      const success = db.deletePoa(poaId);
      return { success };
    } catch (err) {
      return { success: false, error: err.message };
    }
  });

  safeHandle(ipc, 'expenses:get-all', async (_event, filters = {}) => {
    try {
      return { success: true, data: db.getAllExpenses(filters) };
    } catch (err) {
      return { success: false, error: err.message, data: [] };
    }
  });

  safeHandle(ipc, 'expenses:create', async (_event, expenseData) => {
    try {
      const record = db.saveExpense(expenseData);
      return { success: true, data: record };
    } catch (err) {
      return { success: false, error: err.message };
    }
  });

  safeHandle(ipc, 'expenses:update', async (_event, { id, updates }) => {
    try {
      const record = db.updateExpense(id, updates);
      return { success: true, data: record };
    } catch (err) {
      return { success: false, error: err.message };
    }
  });

  safeHandle(ipc, 'expenses:delete', async (_event, id) => {
    try {
      const success = db.deleteExpense(id);
      return { success };
    } catch (err) {
      return { success: false, error: err.message };
    }
  });

  safeHandle(ipc, 'financials:get-summary', async () => {
    try {
      return { success: true, data: db.getFinancialSummary() };
    } catch (err) {
      return { success: false, error: err.message, data: { totalRevenues: 0, totalExpenses: 0, netBalance: 0, categoryBreakdown: [] } };
    }
  });

  safeHandle(ipc, 'documents:save-file', async (_event, filePayload = {}) => {
    try {
      const caseDir = typeof filePayload.caseDir === 'string' ? filePayload.caseDir.trim() : '';
      const clientDir = typeof filePayload.clientDir === 'string' ? filePayload.clientDir.trim() : '';
      const categoryFolders = {
        petition: path.join('1 - مستندات وأدلة الدعوى', 'ملف العريضة وصحف الدعاوى'),
        notices: path.join('1 - مستندات وأدلة الدعوى', 'ملف الإعلانات والإنذارات'),
        rulings: path.join('1 - مستندات وأدلة الدعوى', 'ملف الأحكام والقرارات'),
        portfolio: path.join('1 - مستندات وأدلة الدعوى', 'حوافظ المستندات'),
        minutes: path.join('1 - مستندات وأدلة الدعوى', 'محاضر الجلسات والخبراء'),
        invoices: path.join('1 - مستندات وأدلة الدعوى', 'فواتير ورسوم'),
        contracts: path.join('1 - مستندات وأدلة الدعوى', 'عقود ومستندات'),
        ids: path.join('1 - مستندات وأدلة الدعوى', 'هويات وتوكيلات'),
        notes: '3 - مذكرات الدفاع وطلبات المحكمة',
        general: path.join('1 - مستندات وأدلة الدعوى', 'مستندات عامة'),
      };
      const docsDir = caseDir
        ? path.join(path.resolve(caseDir), categoryFolders[filePayload.categoryId] || categoryFolders.general)
        : clientDir
        ? path.join(path.resolve(clientDir), 'مستندات خاصة بالموكل')
        : path.join(os.homedir(), '.legalai-pro', 'documents');
      if (!fs.existsSync(docsDir)) fs.mkdirSync(docsDir, { recursive: true });
      const rawName = path.basename(String(filePayload.fileName || `doc_${Date.now()}.pdf`));
      const stableId = String(filePayload.id || `doc_${Date.now()}`).replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 48);
      const safeName = `${stableId}_${rawName.replace(/[<>:"/\\|?*]/g, '_').slice(0, 120)}`;
      const filePath = path.join(docsDir, safeName);
      let fileSize = Number(filePayload.sizeBytes || 0);
      if (filePayload.contentBase64) {
        const cleanB64 = String(filePayload.contentBase64).replace(/^data:[^;]+;base64,/, '');
        const buffer = Buffer.from(cleanB64, 'base64');
        fileSize = buffer.byteLength;
        const sameContent = fs.existsSync(filePath) && fs.statSync(filePath).size === buffer.byteLength && Buffer.compare(fs.readFileSync(filePath), buffer) === 0;
        if (!sameContent) {
          const tempPath = `${filePath}.${process.pid}.tmp`;
          fs.writeFileSync(tempPath, buffer, { mode: 0o600 });
          fs.renameSync(tempPath, filePath);
        }
      }

      // A scan belongs to desktop backup even when the user disables Android sync. The working
      // PDF still stays in the selected case/client folder; this app-owned copy survives restore.
      const scannerSource = filePayload.scannerSource;
      if (['client-scanner', 'case-scanner'].includes(scannerSource) && filePayload.contentBase64 &&
          !safeName.toLowerCase().endsWith('.pdf')) {
        throw new Error('اسم ملف المسح غير صالح للحفظ.');
      }
      if (['client-scanner', 'case-scanner'].includes(scannerSource) && filePayload.contentBase64 && safeName.toLowerCase().endsWith('.pdf')) {
        const managed = path.join(db.storageDir, 'ScannerBackupFiles');
        fs.mkdirSync(managed, { recursive: true, mode: 0o700 });
        const copy = path.join(managed, `${stableId}.pdf`);
        const temp = `${copy}.tmp-${process.pid}-${Date.now()}`;
        try {
          fs.copyFileSync(filePath, temp, fs.constants.COPYFILE_EXCL);
          fs.renameSync(temp, copy);
        } finally { fs.rmSync(temp, { force: true }); }
      }

      const syncWithMobile = filePayload.syncWithMobile !== false;
      const docId = String(filePayload.id || `doc_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`);
      const docRecord = {
        id: docId,
        uuid: String(filePayload.uuid || docId),
        title: filePayload.title || rawName,
        file_url: filePath,
        file_path: filePath,
        file_name: safeName,
        mime_type: filePayload.mimeType || 'application/pdf',
        case_no: filePayload.caseNo || '',
        client_name: filePayload.clientName || '',
        client_id: filePayload.clientId || '',
        case_id: filePayload.caseId || '',
        extracted_text: filePayload.extractedText || '',
        document_category: filePayload.categoryId || 'general',
        scanner_source: filePayload.scannerSource || '',
        document_scope: filePayload.documentScope || (filePayload.caseId ? 'case' : 'client'),
        file_type: filePayload.mimeType || 'application/pdf',
        size_bytes: fileSize,
        file_size_bytes: fileSize,
        syncWithMobile,
        uploaded_by: filePayload.senderName || 'LegalAI Pro — ماسح المستندات',
        device_type: filePayload.deviceType || 'desktop',
        device_name: filePayload.senderName || 'LegalAI Pro',
        created_at: filePayload.createdAt || new Date().toISOString(),
        updated_at: filePayload.updatedAt || new Date().toISOString(),
      };
      let savedDoc = docRecord;
      if (syncWithMobile && typeof db.saveDocumentItem === 'function') {
        savedDoc = db.saveDocumentItem(docRecord) || docRecord;
      }
      return { success: true, filePath, fileName: safeName, document: savedDoc };
    } catch (err) {
      return { success: false, error: err.message };
    }
  });

  safeHandle(ipc, 'documents:delete', async (_event, docId) => {
    try {
      const success = typeof db.deleteDocumentItem === 'function' ? db.deleteDocumentItem(docId) : false;
      return { success };
    } catch (err) {
      return { success: false, error: err.message };
    }
  });

  safeHandle(ipc, 'audio-notes:get-all', async () => {
    try {
      const all = typeof db.getAllData === 'function' ? db.getAllData() : {};
      return { success: true, data: Array.isArray(all.audio_notes) ? all.audio_notes : [] };
    } catch (err) {
      return { success: false, error: err.message, data: [] };
    }
  });

  safeHandle(ipc, 'audio-notes:save', async (_event, audioData) => {
    try {
      const saved = typeof db.saveAudioNote === 'function' ? db.saveAudioNote(audioData) : null;
      return { success: Boolean(saved), data: saved };
    } catch (err) {
      return { success: false, error: err.message };
    }
  });

  safeHandle(ipc, 'audio-notes:delete', async (_event, audioId) => {
    try {
      const success = typeof db.deleteAudioNote === 'function' ? db.deleteAudioNote(audioId) : false;
      return { success };
    } catch (err) {
      return { success: false, error: err.message };
    }
  });

  safeHandle(ipc, 'media:read-data-url', async (_event, payload = {}) => {
    try {
      const filePath = typeof payload === 'string' ? payload : payload.filePath;
      const mimeType = typeof payload === 'object' && payload ? payload.mimeType : '';
      return db.readSafeMediaDataUrl(filePath, mimeType || '');
    } catch (err) {
      return { success: false, error: err.message };
    }
  });

  // ============================================================================
  // DESKTOP SCANNER IPC HANDLERS (scanner:*)
  // ============================================================================

  const scannerService = require(path.join(__dirname, 'scanner', 'scannerService.cjs'));

  safeHandle(ipc, 'scanner:status', async () => {
    try {
      return { success: true, ...scannerService.status() };
    } catch (err) {
      return { success: false, error: err.message };
    }
  });

  safeHandle(ipc, 'scanner:list-devices', async () => {
    try {
      return await scannerService.listDevices();
    } catch (err) {
      return { success: false, devices: [], error: err.message };
    }
  });

  safeHandle(ipc, 'scanner:scan', async (_event, payload = {}) => {
    try {
      return await scannerService.scan(payload || {});
    } catch (err) {
      return { success: false, pages: [], error: err.message };
    }
  });

  // ============================================================================
  // MESH VPN HUB-AND-SPOKE IPC HANDLERS (mesh:*)
  // ============================================================================

  safeHandle(ipc, 'mesh:get-config', async () => {
    try {
      return {
        success: true,
        config: db.getMeshConfig(),
        interfaces: qrService.getNetworkInterfacesInfo(),
        serverStatus: {
          isRunning: p2pServer.isRunning,
          host: p2pServer.host,
          port: p2pServer.port,
          bindMode: p2pServer.bindMode,
        },
      };
    } catch (err) {
      return { success: false, error: err.message };
    }
  });

  safeHandle(ipc, 'mesh:save-config', async (_event, nextConfig = {}) => {
    try {
      const saved = db.saveMeshConfig(nextConfig);
      const listenerState = await p2pServer.reconfigure({
        meshIp: saved.meshIp,
        port: saved.port,
        bindMode: saved.bindMode,
      });
      const win = typeof getMainWindow === 'function' ? getMainWindow() : null;
      if (win && win.webContents && !win.isDestroyed()) {
        try {
          win.webContents.send('p2p:status-changed', getP2pNodeStatus());
        } catch {}
      }
      return {
        success: true,
        config: saved,
        interfaces: qrService.getNetworkInterfacesInfo(),
        serverStatus: listenerState,
      };
    } catch (err) {
      return { success: false, error: err.message };
    }
  });

  safeHandle(ipc, 'mesh:detect-interfaces', async () => {
    return {
      success: true,
      interfaces: qrService.getNetworkInterfacesInfo(),
    };
  });

  safeHandle(ipc, 'mesh:test-connection', async (_event, target = {}) => {
    const http = require('http');
    const cfg = db.getMeshConfig();
    const host = (target.meshIp || target.ip || cfg.meshIp || '127.0.0.1').trim();
    const targetPort = Number(target.port) > 0 ? Number(target.port) : (p2pServer.port || cfg.port || 5050);
    const probeUrl = `http://${host}:${targetPort}/api/mesh/ping`;
    const started = Date.now();

    return await new Promise((resolve) => {
      const req = http.get(probeUrl, { timeout: 4500 }, (res) => {
        let raw = '';
        res.on('data', (chunk) => { raw += chunk; });
        res.on('end', () => {
          const latencyMs = Date.now() - started;
          let parsed = null;
          try { parsed = JSON.parse(raw); } catch {}
          resolve({
            success: res.statusCode >= 200 && res.statusCode < 400,
            reachable: res.statusCode >= 200 && res.statusCode < 400,
            statusCode: res.statusCode,
            latencyMs,
            url: probeUrl,
            remoteStatus: parsed,
          });
        });
      });

      req.on('timeout', () => {
        req.destroy();
        resolve({
          success: false,
          reachable: false,
          latencyMs: Date.now() - started,
          url: probeUrl,
          error: 'انتهت مهلة الاتصال (Timeout 4.5s) — تحقق من تشغيل WireGuard/Tailscale وجدار الحماية',
        });
      });

      req.on('error', (err) => {
        resolve({
          success: false,
          reachable: false,
          latencyMs: Date.now() - started,
          url: probeUrl,
          error: err.message,
        });
      });
    });
  });

  safeHandle(ipc, 'mesh:list-devices', async () => {
    return { success: true, devices: db.listLawyerDevices() };
  });

  safeHandle(ipc, 'mesh:issue-device', async (_event, options = {}) => {
    try {
      const cfg = db.getMeshConfig();
      const device = db.issueLawyerDevice(options);
      const qr = await qrService.generateMeshProvisionQr({
        officeName: cfg.officeName,
        officeId: p2pServer.officeId,
        meshIp: options.serverMeshIp || cfg.meshIp,
        port: cfg.port || p2pServer.port || 5050,
        lawyerId: device.lawyerId,
        lawyerName: device.lawyerName,
        deviceId: device.deviceId,
        authToken: device.authToken,
      });
      return {
        success: true,
        device,
        qrDataUrl: qr.qrDataUrl,
        payload: qr.payload,
      };
    } catch (err) {
      return { success: false, error: err.message };
    }
  });

  safeHandle(ipc, 'mesh:revoke-device', async (_event, deviceId) => {
    const res = db.revokeLawyerDevice(deviceId);
    if (res.success && p2pServer && typeof p2pServer.revokeDeviceSession === 'function') {
      p2pServer.revokeDeviceSession(deviceId);
    }
    const win = typeof getMainWindow === 'function' ? getMainWindow() : null;
    if (res.success && win && win.webContents && !win.isDestroyed()) {
      try {
        win.webContents.send('p2p:device-revoked', { deviceId });
        win.webContents.send('p2p:status-changed', getP2pNodeStatus());
      } catch {}
    }
    return res;
  });

  safeHandle(ipc, 'mesh:activate-device', async (_event, deviceId) => {
    const res = db.activateLawyerDevice(deviceId);
    const win = typeof getMainWindow === 'function' ? getMainWindow() : null;
    if (res.success && win && win.webContents && !win.isDestroyed()) {
      try {
        win.webContents.send('p2p:status-changed', getP2pNodeStatus());
      } catch {}
    }
    return res;
  });

  safeHandle(ipc, 'mesh:block-device', async (_event, payload = {}) => {
    const deviceId = typeof payload === 'string' ? payload : payload.deviceId;
    const durationMinutes = typeof payload === 'object' ? payload.durationMinutes : 60;
    const reason = typeof payload === 'object' ? payload.reason : '';
    const res = db.blockLawyerDevice(deviceId, durationMinutes, reason);
    if (res.success && p2pServer && typeof p2pServer.revokeDeviceSession === 'function') {
      p2pServer.revokeDeviceSession(deviceId);
    }
    const win = typeof getMainWindow === 'function' ? getMainWindow() : null;
    if (res.success && win && win.webContents && !win.isDestroyed()) {
      try {
        win.webContents.send('p2p:status-changed', getP2pNodeStatus());
      } catch {}
    }
    return res;
  });

  safeHandle(ipc, 'mesh:unblock-device', async (_event, deviceId) => {
    const res = db.unblockLawyerDevice(deviceId);
    const win = typeof getMainWindow === 'function' ? getMainWindow() : null;
    if (res.success && win && win.webContents && !win.isDestroyed()) {
      try {
        win.webContents.send('p2p:status-changed', getP2pNodeStatus());
      } catch {}
    }
    return res;
  });

  safeHandle(ipc, 'mesh:delete-device', async (_event, deviceId) => {
    const res = db.deleteLawyerDevice(deviceId);
    const win = typeof getMainWindow === 'function' ? getMainWindow() : null;
    if (res.success && win && win.webContents && !win.isDestroyed()) {
      try {
        win.webContents.send('p2p:status-changed', getP2pNodeStatus());
      } catch {}
    }
    return res;
  });

  safeHandle(ipc, 'mesh:generate-provision-qr', async (_event, options = {}) => {
    const cfg = db.getMeshConfig();
    return qrService.generateMeshProvisionQr({
      officeName: cfg.officeName,
      officeId: p2pServer.officeId,
      meshIp: options.meshIp || cfg.meshIp,
      port: options.port || cfg.port || 5050,
      lawyerId: options.lawyerId,
      lawyerName: options.lawyerName,
      deviceId: options.deviceId,
      authToken: options.authToken,
    });
  });

  safeHandle(ipc, 'mesh:get-approvals', async (_event, statusFilter = 'pending_review') => {
    return { success: true, items: db.getPendingApprovals(statusFilter) };
  });

  safeHandle(ipc, 'mesh:approve-item', async (_event, approvalId) => {
    const res = db.approvePendingItem(approvalId);
    if (res.success && (res.savedRecord || res.deletedId)) {
      const win = typeof getMainWindow === 'function' ? getMainWindow() : null;
      if (win && win.webContents && !win.isDestroyed()) {
        try {
          const et = res.item.entityType;
          if (res.deletedId) {
            win.webContents.send('p2p:data-synced', {
              approved: true,
              approvalId,
              deletedIds: { [res.deletedId]: res.deletedAt || new Date().toISOString() },
              cases: [],
              clients: [],
              sessions: [],
              archive: [],
              documents: [],
              executions: [],
              borrowings: [],
              notes: [],
              audio_notes: [],
            });
          } else {
            win.webContents.send('p2p:data-synced', {
              approved: true,
              approvalId,
              cases: et === 'case' ? [res.savedRecord] : [],
              clients: et === 'client' ? [res.savedRecord] : [],
              sessions: et === 'session' ? [res.savedRecord] : [],
              archive: et === 'archive' ? [res.savedRecord] : [],
              documents: et === 'document' ? [res.savedRecord] : [],
              executions: et === 'execution' ? [res.savedRecord] : [],
              borrowings: et === 'borrow' ? [res.savedRecord] : [],
              notes: et === 'note' ? [res.savedRecord] : [],
              audio_notes: et === 'audio_note' ? [res.savedRecord] : [],
            });
          }
        } catch {}
      }
    }
    return res;
  });

  safeHandle(ipc, 'mesh:reject-item', async (_event, { approvalId, reason } = {}) => {
    return db.rejectPendingItem(approvalId, reason);
  });

  safeHandle(ipc, 'mesh:create-backup', async (_event, label = 'manual') => {
    try {
      return db.createLocalBackup(label, { skipPrune: label === 'pre_restore' });
    } catch (err) {
      return { success: false, error: err.message };
    }
  });

  safeHandle(ipc, 'mesh:list-backups', async () => {
    return { success: true, backups: db.listLocalBackups() };
  });

  safeHandle(ipc, 'mesh:audit-log', async (_event, limit = 100) => {
    return { success: true, entries: db.getRecentAuditEntries(limit) };
  });

  safeHandle(ipc, 'mesh:inspect-backup-file', async (_event, backupPath) => {
    return db.inspectLocalBackupFromPath(backupPath);
  });

  safeHandle(ipc, 'mesh:open-backup-directory', async () => {
    const { shell } = require('electron');
    const fs = require('fs');
    const backupDirectory = typeof db._getActiveBackupsDir === 'function'
      ? db._getActiveBackupsDir()
      : db.getMeshConfig().backupDirectory;
    if (!backupDirectory) {
      return { success: false, error: 'BACKUP_DIRECTORY_NOT_FOUND' };
    }
    if (!fs.existsSync(backupDirectory)) {
      try { fs.mkdirSync(backupDirectory, { recursive: true, mode: 0o700 }); } catch {}
    }
    if (!fs.existsSync(backupDirectory)) {
      return { success: false, error: 'BACKUP_DIRECTORY_NOT_FOUND' };
    }
    const error = await shell.openPath(backupDirectory);
    return error ? { success: false, error } : { success: true };
  });

  safeHandle(ipc, 'mesh:choose-backup-directory', async () => {
    const { dialog } = require('electron');
    const win = typeof getMainWindow === 'function' ? getMainWindow() : null;
    const result = await dialog.showOpenDialog(win || undefined, { title: 'اختيار مجلد النسخ الاحتياطي', properties: ['openDirectory', 'createDirectory'] });
    return result.canceled ? null : result.filePaths[0];
  });

  safeHandle(ipc, 'mesh:choose-backup-file', async (_event, initialPath) => {
    const { dialog } = require('electron');
    const fs = require('fs');
    const win = typeof getMainWindow === 'function' ? getMainWindow() : null;
    const options = { title: 'اختيار ملف نسخة احتياطية', properties: ['openFile'], filters: [{ name: 'LegalAI Backup', extensions: ['json'] }] };
    const candidatePath = typeof initialPath === 'string' && initialPath.trim()
      ? initialPath.trim()
      : (typeof db._getActiveBackupsDir === 'function' ? db._getActiveBackupsDir() : '');
    if (candidatePath && fs.existsSync(candidatePath)) options.defaultPath = candidatePath;
    const result = await dialog.showOpenDialog(win || undefined, options);
    return result.canceled ? null : result.filePaths[0];
  });

  safeHandle(ipc, 'mesh:restore-backup-from-path', async (_event, backupPath) => {
    try {
      const res = db.restoreLocalBackupFromPath(backupPath);
      if (res.success) {
        const win = typeof getMainWindow === 'function' ? getMainWindow() : null;
        if (win && win.webContents && !win.isDestroyed()) win.webContents.send('p2p:data-synced', { restored: true, ...db.getAllData() });
      }
      return res;
    } catch (err) { return { success: false, error: err.message }; }
  });

  safeHandle(ipc, 'mesh:restore-backup', async (_event, fileNameOrId) => {
    try {
      const res = db.restoreLocalBackup(fileNameOrId);
      if (res.success) {
        const win = typeof getMainWindow === 'function' ? getMainWindow() : null;
        if (win && win.webContents && !win.isDestroyed()) {
          try {
            const all = db.getAllData();
            win.webContents.send('p2p:data-synced', { restored: true, ...all });
          } catch {}
        }
      }
      return res;
    } catch (err) {
      return { success: false, error: err.message };
    }
  });

  safeHandle(ipc, 'mesh:delete-backup', async (_event, fileNameOrId) => {
    try {
      return db.deleteLocalBackup(fileNameOrId);
    } catch (err) {
      return { success: false, error: err.message };
    }
  });

  safeHandle(ipc, 'mesh:delete-all-backups', async () => {
    try {
      return db.deleteAllLocalBackups();
    } catch (err) {
      return { success: false, error: err.message };
    }
  });

  return {
    db,
    cryptoManager,
    qrService,
    p2pServer,
    getP2pNodeStatus,
    loadTrustedDevices,
    saveTrustedDevices,
  };
}

try {
  const electron = require('electron');
  if (electron && electron.ipcMain) {
    registerIpcHandlers(electron.ipcMain);
  }
} catch {}

module.exports = {
  safeHandle,
  registerIpcHandlers,
  registerP2pIpcHandlers: registerIpcHandlers,
};
