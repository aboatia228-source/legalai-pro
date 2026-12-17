const { contextBridge, ipcRenderer } = require('electron');

// Expose safe desktop system APIs to the frontend
contextBridge.exposeInMainWorld('electronAPI', {
  isElectron: true,
  // سر واجهة المكتب المحلية (بيتولد لما LEGALAI_OFFICE_UI_SECRET=1). الواجهة بتحقنه
  // في كل طلب، فمفيش برنامج تاني على الجهاز ياخد سلطة المكتب.
  getOfficeUiSecret: () => ipcRenderer.invoke('app:office-ui-secret'),
  platform: process.platform,
  edition: 'main',
  openFolder: (path) => ipcRenderer.invoke('open-folder', path),
  createFolder: (path) => ipcRenderer.invoke('create-folder', path),
  ensureCaseFolders: (payload) => ipcRenderer.invoke('ensure-case-folders', payload),
  getAppVersion: () => ipcRenderer.invoke('get-app-version'),
  // المنافذ الحقيقية اللي النسخة شغالة عليها (بتتغيّر لو المنفذ الافتراضي مشغول)
  getPorts: () => ipcRenderer.invoke('app:get-ports'),
  notify: (payload) => ipcRenderer.invoke('app:notify', payload),
  setAutoStart: (enabled) => ipcRenderer.invoke('app:set-auto-start', enabled),
  getAutoStart: () => ipcRenderer.invoke('app:get-auto-start'),
  showWindow: () => ipcRenderer.invoke('app:show-window'),
  onReminderDismissed: (handler) => {
    const listener = (_event, payload) => handler(payload);
    ipcRenderer.on('reminder:dismissed', listener);
    return () => ipcRenderer.removeListener('reminder:dismissed', listener);
  },
  openExternal: (url) => ipcRenderer.invoke('open-external', url),
  openGovWindow: (url) => ipcRenderer.invoke('open-gov-window', url),
  backup: {
    state: () => ipcRenderer.invoke('backup:state'),
    chooseFolder: (payload) => ipcRenderer.invoke('backup:choose-folder', payload),
    externalEnabled: (enabled) => ipcRenderer.invoke('backup:external-enabled', enabled),
    passphrase: (payload) => ipcRenderer.invoke('backup:passphrase', payload),
    runNow: () => ipcRenderer.invoke('backup:run-now'),
    runPortable: (payload) => ipcRenderer.invoke('backup:run-portable', payload),
    inspect: (payload) => ipcRenderer.invoke('backup:inspect', payload),
    restore: (payload) => ipcRenderer.invoke('backup:restore', payload),
  },
  openPdf: (payload) => ipcRenderer.invoke('open-pdf', payload),
  savePdf: (payload) => ipcRenderer.invoke('save-pdf', payload),
  setZoomFactor: (factor) => ipcRenderer.invoke('ui:set-zoom-factor', factor),
  getZoomFactor: () => ipcRenderer.invoke('ui:get-zoom-factor'),

  // SQLite Persistence Engine & Transaction IPCs
  saveCase: (caseData) => ipcRenderer.invoke('save-case', caseData),
  updateCase: (payload) => ipcRenderer.invoke('update-case', payload),
  deleteCase: (caseId) => ipcRenderer.invoke('delete-case', caseId),
  getAllCases: (filters) => ipcRenderer.invoke('cases:get-all', filters),

  saveSession: (sessionData) => ipcRenderer.invoke('save-session', sessionData),
  updateSession: (payload) => ipcRenderer.invoke('update-session', payload),
  deleteHearing: (hearingId) => ipcRenderer.invoke('delete-hearing', hearingId),
  deleteSession: (sessionId) => ipcRenderer.invoke('delete-session', sessionId),
  getAllHearings: (filters) => ipcRenderer.invoke('hearings:get-all', filters),

  saveClient: (clientData) => ipcRenderer.invoke('clients:create', clientData),
  updateClient: (payload) => ipcRenderer.invoke('clients:update', payload),
  deleteClient: (clientId) => ipcRenderer.invoke('clients:delete', clientId),
  getAllClients: (searchQuery) => ipcRenderer.invoke('clients:get-all', searchQuery),

  savePoa: (poaData) => ipcRenderer.invoke('poa:create', poaData),
  getPoaByClient: (clientId) => ipcRenderer.invoke('poa:get-by-client', clientId),
  deletePoa: (poaId) => ipcRenderer.invoke('poa:delete', poaId),
  saveDocumentFile: (filePayload) => ipcRenderer.invoke('documents:save-file', filePayload),
  deleteDocumentItem: (docId) => ipcRenderer.invoke('documents:delete', docId),
  getAllAudioNotes: () => ipcRenderer.invoke('audio-notes:get-all'),
  saveAudioNote: (audioData) => ipcRenderer.invoke('audio-notes:save', audioData),
  deleteAudioNote: (audioId) => ipcRenderer.invoke('audio-notes:delete', audioId),
  readMediaDataUrl: (payload) => ipcRenderer.invoke('media:read-data-url', payload),

  saveExpense: (expenseData) => ipcRenderer.invoke('expenses:create', expenseData),
  updateExpense: (payload) => ipcRenderer.invoke('expenses:update', payload),
  deleteExpense: (expenseId) => ipcRenderer.invoke('expenses:delete', expenseId),
  getAllExpenses: (filters) => ipcRenderer.invoke('expenses:get-all', filters),
  getFinancialSummary: () => ipcRenderer.invoke('financials:get-summary'),

  getAllData: () => ipcRenderer.invoke('get-all-data'),
  saveAllData: (data) => ipcRenderer.invoke('save-all-data', data),
  snapshotOfficeStore: (tag) => ipcRenderer.invoke('snapshot-office-store', tag),
  clearAllData: () => ipcRenderer.invoke('clear-all-data'),

  // Desktop scanner (NAPS2 console or the built-in Windows WIA engine)
  scanner: {
    status: () => ipcRenderer.invoke('scanner:status'),
    listDevices: () => ipcRenderer.invoke('scanner:list-devices'),
    scan: (options) => ipcRenderer.invoke('scanner:scan', options),
  },

  // P2P Local & Mesh Connectivity APIs
  p2p: {
    getStatus: () => ipcRenderer.invoke('p2p:get-status'),
    startServer: () => ipcRenderer.invoke('p2p:start-server'),
    restartServer: () => ipcRenderer.invoke('p2p:restart-server'),
    generateQr: (options) => ipcRenderer.invoke('p2p:generate-qr', options),
    getDevices: () => ipcRenderer.invoke('p2p:get-devices'),
    revokeDevice: (deviceId) => ipcRenderer.invoke('p2p:revoke-device', deviceId),
    syncPayload: (payload) => ipcRenderer.invoke('p2p:sync-payload', payload),
    setAllowPairing: (allowed) => ipcRenderer.invoke('p2p:set-allow-pairing', allowed),
    regenerateKeys: () => ipcRenderer.invoke('p2p:regenerate-keys'),
    onDevicePaired: (callback) => {
      const listener = (event, data) => callback(data);
      ipcRenderer.on('p2p:device-paired', listener);
      return () => ipcRenderer.removeListener('p2p:device-paired', listener);
    },
    onDataSynced: (callback) => {
      const listener = (event, data) => callback(data);
      ipcRenderer.on('p2p:data-synced', listener);
      return () => ipcRenderer.removeListener('p2p:data-synced', listener);
    },
    onDataPushed: (callback) => {
      const listener = (event, data) => callback(data);
      ipcRenderer.on('p2p:data-pushed', listener);
      return () => ipcRenderer.removeListener('p2p:data-pushed', listener);
    },
    onStatusChanged: (callback) => {
      const listener = (event, data) => callback(data);
      ipcRenderer.on('p2p:status-changed', listener);
      return () => ipcRenderer.removeListener('p2p:status-changed', listener);
    },
    onDeviceRevoked: (callback) => {
      const listener = (event, data) => callback(data);
      ipcRenderer.on('p2p:device-revoked', listener);
      return () => ipcRenderer.removeListener('p2p:device-revoked', listener);
    },
  },

  // Mesh VPN Hub-and-Spoke APIs (WireGuard / Tailscale / NetBird + Approval Queue + Backups)
  mesh: {
    getConfig: () => ipcRenderer.invoke('mesh:get-config'),
    saveConfig: (config) => ipcRenderer.invoke('mesh:save-config', config),
    detectInterfaces: () => ipcRenderer.invoke('mesh:detect-interfaces'),
    testConnection: (target) => ipcRenderer.invoke('mesh:test-connection', target),
    listDevices: () => ipcRenderer.invoke('mesh:list-devices'),
    issueDevice: (options) => ipcRenderer.invoke('mesh:issue-device', options),
    revokeDevice: (deviceId) => ipcRenderer.invoke('mesh:revoke-device', deviceId),
    activateDevice: (deviceId) => ipcRenderer.invoke('mesh:activate-device', deviceId),
    blockDevice: (payload) => ipcRenderer.invoke('mesh:block-device', payload),
    unblockDevice: (deviceId) => ipcRenderer.invoke('mesh:unblock-device', deviceId),
    deleteDevice: (deviceId) => ipcRenderer.invoke('mesh:delete-device', deviceId),
    generateProvisionQr: (options) => ipcRenderer.invoke('mesh:generate-provision-qr', options),
    getApprovals: (statusFilter) => ipcRenderer.invoke('mesh:get-approvals', statusFilter),
    approveSubmission: (approvalId) => ipcRenderer.invoke('mesh:approve-item', approvalId),
    rejectSubmission: (approvalId, reason) => ipcRenderer.invoke('mesh:reject-item', { approvalId, reason }),
    createBackup: (label) => ipcRenderer.invoke('mesh:create-backup', label),
    listBackups: () => ipcRenderer.invoke('mesh:list-backups'),
    getAuditLog: (limit) => ipcRenderer.invoke('mesh:audit-log', limit),
    restoreBackup: (fileNameOrId) => ipcRenderer.invoke('mesh:restore-backup', fileNameOrId),
    chooseBackupDirectory: () => ipcRenderer.invoke('mesh:choose-backup-directory'),
    chooseBackupFile: (initialPath) => ipcRenderer.invoke('mesh:choose-backup-file', initialPath),
    inspectBackupFile: (backupPath) => ipcRenderer.invoke('mesh:inspect-backup-file', backupPath),
    openBackupDirectory: () => ipcRenderer.invoke('mesh:open-backup-directory'),
    restoreBackupFromPath: (backupPath) => ipcRenderer.invoke('mesh:restore-backup-from-path', backupPath),
    deleteBackup: (fileNameOrId) => ipcRenderer.invoke('mesh:delete-backup', fileNameOrId),
    deleteAllBackups: () => ipcRenderer.invoke('mesh:delete-all-backups'),
    onPendingReceived: (callback) => {
      const listener = (_event, data) => callback(data);
      ipcRenderer.on('mesh:pending-received', listener);
      return () => ipcRenderer.removeListener('mesh:pending-received', listener);
    },
    onDataSynced: (callback) => {
      const listener = (_event, data) => callback(data);
      ipcRenderer.on('p2p:data-synced', listener);
      return () => ipcRenderer.removeListener('p2p:data-synced', listener);
    },
  },
});

// Also expose as nativeAPI for existing bindings
contextBridge.exposeInMainWorld('nativeAPI', {
  isElectron: true,
  openFolder: (path) => ipcRenderer.invoke('open-folder', path),
});
