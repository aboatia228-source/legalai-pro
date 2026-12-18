/**
 * ==============================================================================
 * LegalAI Pro - P2P Electron Main Process IPC Handlers (CommonJS)
 * ==============================================================================
 */

const path = require('path');
const fs = require('fs');
const os = require('os');
const QRCode = require('qrcode');
const { getDatabaseEngine } = require('./db.cjs');
const { getCryptoManager, CryptoManager } = require('./cryptoManager.cjs');
const { getQrPairingService, QrPairingService } = require('./qrPairingService.cjs');
const { P2pServer } = require('./p2pServer.cjs');

function registerP2pIpcHandlers(ipcMain, getMainWindow, options = {}) {
  const storageDir = options.storageDir;
  const db = getDatabaseEngine(storageDir);
  const meshCfg = db.getMeshConfig();
  const port = options.port || meshCfg.port || 5050;

  let cryptoManager = getCryptoManager(storageDir);
  let qrService = getQrPairingService({ port, cryptoManager });
  let allowNewPairing = true;

  function loadTrustedDevices() {
    return db.listLawyerDevices();
  }

  function saveTrustedDevices(devices) {
    db.saveTrustedDevices(devices);
  }

  // Instantiate and start local Mesh Hub HTTP Server
  const p2pServer = new P2pServer({
    port,
    meshIp: meshCfg.meshIp,
    bindMode: meshCfg.bindMode,
    db,
    cryptoManager,
    qrService,
    getTrustedDevices: loadTrustedDevices,
    saveTrustedDevices: saveTrustedDevices,
    getMainWindow,
    officeName: options.officeName || meshCfg.officeName || 'المكتب القانوني الرئيسي',
  });

  try {
    p2pServer.start();
  } catch (err) {
    console.warn('[Mesh Server Start Warning]:', err.message);
  }

  if (!ipcMain) return { db, cryptoManager, qrService, p2pServer };

  const getP2pNodeStatus = () => {
    const identity = cryptoManager.getIdentity();
    const netInfo = qrService.getNetworkInterfacesInfo();
    const currentCfg = db.getMeshConfig();
    const devices = loadTrustedDevices().filter((d) => d.isActive !== false);

    return {
      isActive: Boolean(p2pServer && p2pServer.isRunning),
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
      statusText: `محطة Mesh نشطة • المنفذ ${p2pServer.port || 5050}`,
      isOnline: Boolean(p2pServer && p2pServer.isRunning),
    };
  };

  // ============================================================================
  // DATABASE IPC HANDLERS (Cases, Sessions, Hearings, AllData)
  // ============================================================================

  ipcMain.handle('save-case', async (_event, caseData) => {
    try {
      const record = db.saveCase(caseData);
      return { success: true, record, timestamp: new Date().toISOString() };
    } catch (err) {
      return { success: false, error: err.message };
    }
  });

  ipcMain.handle('update-case', async (_event, { id, updates }) => {
    try {
      const record = db.updateCase(id, updates);
      return { success: true, record, timestamp: new Date().toISOString() };
    } catch (err) {
      return { success: false, error: err.message };
    }
  });

  ipcMain.handle('delete-case', async (_event, caseId) => {
    try {
      const success = db.deleteCase(caseId);
      return { success, deletedAt: new Date().toISOString() };
    } catch (err) {
      return { success: false, error: err.message };
    }
  });

  ipcMain.handle('save-session', async (_event, sessionData) => {
    try {
      const record = db.saveSession(sessionData);
      return { success: true, record, timestamp: new Date().toISOString() };
    } catch (err) {
      return { success: false, error: err.message };
    }
  });

  ipcMain.handle('update-session', async (_event, { id, updates }) => {
    try {
      const record = db.updateSession(id, updates);
      return { success: true, record, timestamp: new Date().toISOString() };
    } catch (err) {
      return { success: false, error: err.message };
    }
  });

  ipcMain.handle('delete-session', async (_event, sessionId) => {
    try {
      const success = db.deleteSession(sessionId);
      return { success, deletedAt: new Date().toISOString() };
    } catch (err) {
      return { success: false, error: err.message };
    }
  });

  ipcMain.handle('delete-hearing', async (_event, hearingId) => {
    try {
      const success = db.deleteSession(hearingId);
      return { success, deletedAt: new Date().toISOString() };
    } catch (err) {
      return { success: false, error: err.message };
    }
  });

  ipcMain.handle('get-all-data', async () => {
    try {
      return { success: true, data: db.getAllData() };
    } catch (err) {
      return { success: false, error: err.message };
    }
  });

  ipcMain.handle('save-all-data', async (_event, data) => {
    try {
      const success = db.saveAllData(data);
      return { success };
    } catch (err) {
      return { success: false, error: err.message };
    }
  });

  ipcMain.handle('clear-all-data', async () => {
    try {
      if (typeof db.clearAllData !== 'function') {
        return { success: false, error: 'CLEAR_NOT_SUPPORTED' };
      }
      return db.clearAllData();
    } catch (err) {
      return { success: false, error: err.message };
    }
  });

  // ============================================================================
  // P2P IPC HANDLERS
  // ============================================================================

  function safeHandle(channel, handler) {
    try {
      ipcMain.removeHandler(channel);
    } catch {}
    ipcMain.handle(channel, handler);
  }

  safeHandle('p2p:get-status', async () => {
    try {
      const statusObj = getP2pNodeStatus();

      const win = getMainWindow();
      if (win && win.webContents && !win.isDestroyed()) {
        try {
          win.webContents.send('p2p:status-changed', statusObj);
        } catch {}
      }

      return statusObj;
    } catch (err) {
      return {
        isActive: false,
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
        statusText: 'غير متصل بالشبكة',
        isOnline: false,
      };
    }
  });

  safeHandle('p2p:generate-qr', async (event, customOptions = {}) => {
    if (!allowNewPairing) {
      return {
        success: false,
        error: 'PAIRING_DISABLED',
        message: 'تم تعطيل الاقتران الجديد من إعدادات المكتب.',
      };
    }

    try {
      const currentCfg = db.getMeshConfig();
      const qrData = await qrService.generatePairingQr({
        port: customOptions.port || currentCfg.port || 5050,
        meshIp: customOptions.meshIp || customOptions.ipAddress || currentCfg.meshIp,
        ipAddress: customOptions.ipAddress || currentCfg.meshIp,
        officeName: customOptions.officeName || currentCfg.officeName || 'المكتب القانوني الرئيسي',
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
        error: err.message || 'فشل توليد رمز الربط الشبكي',
      };
    }
  });

  safeHandle('p2p:get-devices', async () => {
    return loadTrustedDevices();
  });

  safeHandle('p2p:revoke-device', async (event, deviceId) => {
    try {
      if (!deviceId) {
        return { success: false, error: 'معرف الجهاز مطلوب' };
      }

      // 1. Mark device as revoked non-destructively (keep device visible in list)
      if (typeof db.revokeLawyerDevice === 'function') {
        const res = db.revokeLawyerDevice(deviceId);
        if (!res || !res.success) {
          return { success: false, error: (res && res.error) || 'DEVICE_NOT_FOUND' };
        }
      } else {
        db.removeTrustedDevice(deviceId);
      }

      // 2. Break active network connection and close WebSocket sessions
      if (p2pServer && typeof p2pServer.revokeDeviceSession === 'function') {
        p2pServer.revokeDeviceSession(deviceId);
      }

      // 3. Notify Desktop Renderer UI
      const win = getMainWindow();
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
        message: 'تم إيقاف صلاحية الجهاز بنجاح مع الإبقاء على سجله في القائمة',
      };
    } catch (err) {
      console.error('[p2p:revoke-device] Error:', err);
      return { success: false, error: err.message };
    }
  });

  safeHandle('p2p:set-allow-pairing', async (event, allowed) => {
    allowNewPairing = Boolean(allowed);
    return { success: true, allowNewPairing };
  });

  safeHandle('p2p:regenerate-keys', async () => {
    try {
      saveTrustedDevices([]);

      const identity = cryptoManager.getIdentity();
      return {
        success: true,
        deviceId: identity.deviceId,
        publicKeyBase64: identity.publicKeyBase64,
      };
    } catch (err) {
      throw new Error('فشل تجديد المفاتيح: ' + err.message);
    }
  });

  return {
    db,
    cryptoManager,
    qrService,
    p2pServer,
    loadTrustedDevices,
    saveTrustedDevices,
    getP2pNodeStatus,
  };
}

module.exports = {
  registerP2pIpcHandlers,
};
