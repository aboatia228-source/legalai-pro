import type {
  MeshConfig,
  MeshInterfaceInfo,
  MeshServerStatus,
  MeshTestResult,
  LawyerDeviceCredential,
  PendingApprovalItem,
  LocalBackupInfo,
  BackupFileInspection,
  P2pNodeStatus,
  AuditLogEntry,
} from '../types';
import { hubHeaders, readHubIdentity } from '../auth/hubClient';

/**
 * كل نداءات الشبكة في هذا الملف تحمل هوية هذا الجهاز (معرّف الجهاز + توكن الربط)،
 * حتى يفرّق المكتب بين جهاز المدير العام وجهاز مساعد وجهاز غير مربوط.
 */
function meshFetch(input: string, init?: RequestInit): Promise<Response> {
  const headers = {
    ...hubHeaders(readHubIdentity()),
    ...((init?.headers as Record<string, string>) || {}),
  };
  return fetch(input, { ...init, headers });
}


/**
 * قراءة رد المكتب بأمان: لو الخادم رد بصفحة HTML بدل JSON (يحصل لما نسخة
 * المكتب تكون قديمة أو العنوان يكون عنوان الواجهة مش الـAPI)، بنقول السبب
 * الحقيقي بدل «Unexpected token '<'».
 */
async function readJsonSafe(resp: Response, path?: string): Promise<any> {
  const type = String(resp.headers.get('content-type') || '').toLowerCase();
  if (type.includes('json')) {
    try {
      return await resp.json();
    } catch {
      throw new Error(
        `رد المكتب كبير أو متداخل أكثر من اللازم${path ? ` (${path})` : ''} — حدّث نسخة المكتب على الكمبيوتر ثم أعد المحاولة.`
      );
    }
  }
  let text = '';
  try {
    text = await resp.text();
  } catch {
    /* ignore */
  }
  const head = text.trim().slice(0, 80).toLowerCase();
  const where = path ? ` (${path})` : '';
  if (head.startsWith('<!doctype') || head.startsWith('<html')) {
    throw new Error(
      `المكتب رد بصفحة ويب بدل بيانات${where}. السبب الغالب: نسخة المكتب على الكمبيوتر قديمة ومفيهاش المسار ده، أو عنوان المكتب متسجل غلط. حدّث نسخة المكتب على الكمبيوتر ثم أعد المحاولة.`
    );
  }
  throw new Error(`رد غير متوقع من المكتب${where} (${type || 'بدون نوع محتوى'}).`);
}

function getElectronMesh() {
  if (typeof window !== 'undefined' && window.electronAPI?.mesh) {
    return window.electronAPI.mesh;
  }
  return null;
}

function getElectronP2p() {
  if (typeof window !== 'undefined' && window.electronAPI?.p2p) {
    return window.electronAPI.p2p;
  }
  return null;
}

export interface MeshConfigResponse {
  success: boolean;
  config: MeshConfig;
  interfaces: MeshInterfaceInfo;
  serverStatus: MeshServerStatus;
  error?: string;
}

export async function fetchMeshConfig(): Promise<MeshConfigResponse> {
  const electronMesh = getElectronMesh();
  if (electronMesh) {
    const res = await electronMesh.getConfig();
    return {
      success: Boolean(res.success),
      config: res.config || { meshIp: '100.64.0.1', port: 5050, bindMode: 'all', requireApproval: true, autoBackupHours: 24 },
      interfaces: res.interfaces || { localIp: '127.0.0.1', meshIp: '100.64.0.1', hasDedicatedMesh: false },
      serverStatus: res.serverStatus || { isRunning: false, host: '0.0.0.0', port: 5050 },
      error: res.error,
    };
  }
  const resp = await meshFetch('/api/mesh/config');
  if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
  return readJsonSafe(resp);
}

export async function saveMeshConfig(config: Partial<MeshConfig>): Promise<MeshConfigResponse> {
  const electronMesh = getElectronMesh();
  if (electronMesh) {
    const res = await electronMesh.saveConfig(config);
    return {
      success: Boolean(res.success),
      config: res.config || { meshIp: '100.64.0.1', port: 5050, bindMode: 'all', requireApproval: true, autoBackupHours: 24 },
      interfaces: res.interfaces || { localIp: '127.0.0.1', meshIp: '100.64.0.1', hasDedicatedMesh: false },
      serverStatus: res.serverStatus || { isRunning: true, host: '0.0.0.0', port: Number(config.port || 5050) },
      error: res.error,
    };
  }
  const resp = await meshFetch('/api/mesh/config', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(config),
  });
  return readJsonSafe(resp);
}

export async function testMeshConnection(target: { meshIp: string; port: number }): Promise<MeshTestResult> {
  const electronMesh = getElectronMesh();
  if (electronMesh) {
    return electronMesh.testConnection(target);
  }
  const resp = await meshFetch('/api/mesh/test', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...target, fallbackLocalProxy: true }),
  });
  return readJsonSafe(resp);
}

/**
 * الأجهزة المربوطة: المصدر الواحد هو مخزن المكتب (store.lawyerDevices) اللي
 * الربط بيكتب فيه. قبل كده تطبيق سطح المكتب كان بيقرا مخزن إلكترون المنفصل،
 * فالقائمة كانت تفضل فاضية والتليفون مربوط فعلاً. لو المكتب مش متاح (مش في
 * تطبيق المكتب)، بنرجع لمخزن إلكترون كاحتياطي.
 */
export async function listLawyerDevices(): Promise<LawyerDeviceCredential[]> {
  try {
    const resp = await meshFetch('/api/mesh/devices');
    if (resp && resp.ok) {
      const json = await readJsonSafe(resp);
      if (Array.isArray(json?.devices)) return json.devices;
    }
  } catch {
    /* المكتب مش متاح: بنجرّب مخزن إلكترون تحت */
  }
  const electronMesh = getElectronMesh();
  if (electronMesh) {
    const res = await electronMesh.listDevices();
    return res.devices || [];
  }
  return [];
}

export async function issueLawyerDevice(options: {
  lawyerId?: string;
  lawyerName: string;
  deviceName: string;
  meshIp?: string;
  serverMeshIp?: string;
}): Promise<{ success: boolean; device?: LawyerDeviceCredential; qrDataUrl?: string; payload?: any; error?: string }> {
  const electronMesh = getElectronMesh();
  if (electronMesh) {
    return electronMesh.issueDevice(options);
  }
  const resp = await meshFetch('/api/mesh/devices', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(options),
  });
  return readJsonSafe(resp);
}

export async function revokeLawyerDevice(
  deviceId: string
): Promise<{ success: boolean; device?: LawyerDeviceCredential; error?: string }> {
  // الفصل لازم يستهدف نفس الصف اللي الربط كتبه: مخزن المكتب أولاً.
  try {
    const resp = await meshFetch(`/api/mesh/devices/${encodeURIComponent(deviceId)}`, { method: 'DELETE' });
    if (resp && resp.ok) return readJsonSafe(resp);
  } catch {
    /* بنجرّب مخزن إلكترون تحت */
  }
  const electronMesh = getElectronMesh();
  if (electronMesh) {
    return electronMesh.revokeDevice(deviceId);
  }
  return { success: false, error: 'المكتب مش متاح، ومفيش مخزن محلي للفصل.' };
}

export async function activateLawyerDevice(
  deviceId: string
): Promise<{ success: boolean; device?: LawyerDeviceCredential; error?: string }> {
  const electronMesh = getElectronMesh();
  if (electronMesh?.activateDevice) {
    return electronMesh.activateDevice(deviceId);
  }
  const resp = await meshFetch(`/api/mesh/devices/${encodeURIComponent(deviceId)}/activate`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
  });
  return readJsonSafe(resp);
}

export async function blockLawyerDevice(
  deviceId: string,
  durationMinutes: number,
  reason?: string
): Promise<{ success: boolean; device?: LawyerDeviceCredential; blockedUntil?: string; error?: string }> {
  const electronMesh = getElectronMesh();
  if (electronMesh?.blockDevice) {
    return electronMesh.blockDevice(deviceId, durationMinutes, reason);
  }
  const resp = await meshFetch(`/api/mesh/devices/${encodeURIComponent(deviceId)}/block`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ durationMinutes, reason }),
  });
  return readJsonSafe(resp);
}

export async function unblockLawyerDevice(
  deviceId: string
): Promise<{ success: boolean; device?: LawyerDeviceCredential; error?: string }> {
  const electronMesh = getElectronMesh();
  if (electronMesh?.unblockDevice) {
    return electronMesh.unblockDevice(deviceId);
  }
  const resp = await meshFetch(`/api/mesh/devices/${encodeURIComponent(deviceId)}/unblock`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
  });
  return readJsonSafe(resp);
}

export async function deleteLawyerDevice(
  deviceId: string
): Promise<{ success: boolean; deviceId?: string; deleted?: boolean; error?: string; message?: string }> {
  const electronMesh = getElectronMesh();
  if (electronMesh?.deleteDevice) {
    return electronMesh.deleteDevice(deviceId);
  }
  const resp = await meshFetch(`/api/mesh/devices/${encodeURIComponent(deviceId)}/permanent`, {
    method: 'DELETE',
  });
  return readJsonSafe(resp);
}

export async function listPendingApprovals(statusFilter = 'pending_review'): Promise<PendingApprovalItem[]> {
  // طابور الاعتماد اتشال من المكتب (الصلاحيات بقت رفض من المصدر)، والمسار
  // /api/mesh/approvals مش موجود خلاص. النداء القديم كان بيرجع 403 ويسيب
  // خطأ في الكونسول على كل تحميل، من غير أي فايدة. القايمة فاضية عن قصد.
  if (!getElectronMesh()) return [];
  const electronMesh = getElectronMesh();
  if (electronMesh) {
    const res = await electronMesh.getApprovals(statusFilter);
    return res.items || [];
  }
  const resp = await meshFetch(`/api/mesh/approvals?status=${encodeURIComponent(statusFilter)}`);
  const json = await readJsonSafe(resp);
  const items = Array.isArray(json?.items) ? json.items : [];
  // المكتب بيبعت مرجع مسطّح + معاينة. لو نسخة مكتب قديمة بعتت السجل الكامل،
  // بنشيله هنا برضه عشان ما نمرّش على شجرة علاقات على الجهاز.
  const normalized: any[] = [];
  for (const item of items) {
    try {
      const { record, ...rest } = item || {};
      normalized.push({
        ...rest,
        record: undefined,
        recordPreview: item?.recordPreview || null,
      });
    } catch {
      // سجل مش قابل للقراءة: نتخطاه بدل ما نفشّل القائمة كلها.
    }
  }
  return normalized;
}

export async function approvePendingSubmission(
  approvalId: string
): Promise<{
  success: boolean;
  item?: PendingApprovalItem;
  savedRecord?: any;
  deletedId?: string;
  deletedEntityType?: string;
  deletedAt?: string;
  error?: string;
}> {
  const electronMesh = getElectronMesh();
  if (electronMesh) {
    return electronMesh.approveSubmission(approvalId);
  }
  const resp = await meshFetch(`/api/mesh/approvals/${encodeURIComponent(approvalId)}/approve`, {
    method: 'POST',
  });
  return readJsonSafe(resp);
}

export async function rejectPendingSubmission(
  approvalId: string,
  reason?: string
): Promise<{ success: boolean; item?: PendingApprovalItem; error?: string }> {
  const electronMesh = getElectronMesh();
  if (electronMesh) {
    return electronMesh.rejectSubmission(approvalId, reason);
  }
  const resp = await meshFetch(`/api/mesh/approvals/${encodeURIComponent(approvalId)}/reject`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ reason }),
  });
  return readJsonSafe(resp);
}

export async function listLocalBackups(): Promise<LocalBackupInfo[]> {
  const electronMesh = getElectronMesh();
  if (electronMesh) {
    const res = await electronMesh.listBackups();
    return res.backups || [];
  }
  const resp = await meshFetch('/api/mesh/backups');
  const json = await readJsonSafe(resp);
  return json.backups || [];
}

export async function createLocalBackup(label = 'manual'): Promise<{ success: boolean; backupType?: string; fileName?: string; createdAt?: string; prunedCount?: number; activeDirectory?: string; error?: string }> {
  const electronMesh = getElectronMesh();
  if (electronMesh) {
    return electronMesh.createBackup(label);
  }
  const resp = await meshFetch('/api/mesh/backups', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ label }),
  });
  return readJsonSafe(resp);
}

export async function restoreLocalBackup(fileNameOrId: string): Promise<{ success: boolean; restoredFrom?: string; error?: string; details?: string; rollbackPersisted?: boolean; recoveredFromLocked?: boolean; lockedFilePreservedAs?: string }> {
  const electronMesh = getElectronMesh();
  if (electronMesh) {
    return electronMesh.restoreBackup(fileNameOrId);
  }
  const resp = await meshFetch(`/api/mesh/backups/${encodeURIComponent(fileNameOrId)}/restore`, {
    method: 'POST',
  });
  return readJsonSafe(resp);
}

export async function chooseBackupDirectory(): Promise<string | null> {
  return getElectronMesh()?.chooseBackupDirectory?.() || null;
}

export async function chooseBackupFile(initialPath?: string): Promise<string | null> {
  return getElectronMesh()?.chooseBackupFile?.(initialPath) || null;
}

export async function inspectBackupFile(backupPath: string): Promise<BackupFileInspection> {
  return getElectronMesh()?.inspectBackupFile?.(backupPath) || { success: false, error: 'فحص النسخ الاحتياطية متاح في تطبيق سطح المكتب فقط' };
}

export async function openBackupDirectory() {
  return getElectronMesh()?.openBackupDirectory?.() || { success: false, error: 'فتح مجلد النسخ الاحتياطية متاح في تطبيق سطح المكتب فقط' };
}

export async function restoreLocalBackupFromPath(backupPath: string): Promise<{ success: boolean; restoredFrom?: string; error?: string; details?: string; rollbackPersisted?: boolean; recoveredFromLocked?: boolean; lockedFilePreservedAs?: string }> {
  const api = getElectronMesh();
  if (!api?.restoreBackupFromPath) return { success: false, error: 'الاستعادة من مسار خارجي متاحة في تطبيق سطح المكتب فقط' };
  return api.restoreBackupFromPath(backupPath);
}

export async function deleteLocalBackup(fileNameOrId: string): Promise<{ success: boolean; deletedFileName?: string; error?: string }> {
  const electronMesh = getElectronMesh();
  if (electronMesh?.deleteBackup) {
    return electronMesh.deleteBackup(fileNameOrId);
  }
  const resp = await meshFetch(`/api/mesh/backups/${encodeURIComponent(fileNameOrId)}`, {
    method: 'DELETE',
  });
  return readJsonSafe(resp);
}

export async function deleteAllLocalBackups(): Promise<{ success: boolean; deletedCount?: number; error?: string }> {
  const electronMesh = getElectronMesh();
  if (electronMesh?.deleteAllBackups) {
    return electronMesh.deleteAllBackups();
  }
  const resp = await meshFetch('/api/mesh/backups', {
    method: 'DELETE',
  });
  return readJsonSafe(resp);
}

export async function getP2pStatus(): Promise<P2pNodeStatus> {
  const p2p = getElectronP2p();
  if (p2p?.getStatus) {
    return p2p.getStatus();
  }
  const resp = await meshFetch('/api/p2p/status');
  if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
  return readJsonSafe(resp);
}

export async function startMeshListener(): Promise<{ success: boolean; status?: P2pNodeStatus; serverStatus?: MeshServerStatus; error?: string }> {
  const p2p = getElectronP2p();
  if (p2p?.startServer) {
    return p2p.startServer();
  }
  const resp = await meshFetch('/api/mesh/listener/start', { method: 'POST' });
  return readJsonSafe(resp);
}

export async function restartMeshListener(): Promise<{ success: boolean; status?: P2pNodeStatus; serverStatus?: MeshServerStatus; error?: string }> {
  const p2p = getElectronP2p();
  if (p2p?.restartServer) {
    return p2p.restartServer();
  }
  const resp = await meshFetch('/api/mesh/listener/restart', { method: 'POST' });
  return readJsonSafe(resp);
}

export async function detectMeshInterfaces(): Promise<{ success: boolean; interfaces: MeshInterfaceInfo }> {
  const electronMesh = getElectronMesh();
  if (electronMesh?.detectInterfaces) {
    return electronMesh.detectInterfaces();
  }
  const resp = await meshFetch('/api/p2p/network-info');
  const data = await readJsonSafe(resp, '/api/p2p/network-info');
  return {
    success: Boolean(data.success),
    interfaces: {
      localIp: data.localIp || '127.0.0.1',
      meshIp: data.meshIp || data.dedicatedMeshIp || data.localIp || '127.0.0.1',
      dedicatedMeshIp: data.dedicatedMeshIp || null,
      hasDedicatedMesh: Boolean(data.hasDedicatedMesh),
      allMeshInterfaces: data.allMeshInterfaces || [],
      allLanInterfaces: data.allLanInterfaces || [],
    },
  };
}

export async function setAllowNewPairing(
  allowed: boolean
): Promise<{ success: boolean; allowNewPairing: boolean; status?: P2pNodeStatus; error?: string }> {
  const p2p = getElectronP2p();
  if (p2p?.setAllowPairing) {
    return p2p.setAllowPairing(allowed);
  }
  const resp = await meshFetch('/api/mesh/pairing-policy', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ allowNewPairing: allowed }),
  });
  return readJsonSafe(resp);
}

export async function generateDeviceProvisionQr(options: {
  deviceId: string;
  lawyerId?: string;
  lawyerName?: string;
  meshIp?: string;
  port?: number;
  authToken?: string;
}): Promise<{ success: boolean; device?: LawyerDeviceCredential; qrDataUrl?: string; payload?: any; error?: string }> {
  const electronMesh = getElectronMesh();
  if (electronMesh?.generateProvisionQr) {
    return electronMesh.generateProvisionQr(options);
  }
  const resp = await meshFetch(`/api/mesh/devices/${encodeURIComponent(options.deviceId)}/qr`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(options),
  });
  return readJsonSafe(resp);
}

export async function regenerateP2pKeys(): Promise<{ success: boolean; deviceId?: string; publicKeyBase64?: string; regeneratedAt?: string; error?: string }> {
  const p2p = getElectronP2p();
  if (p2p?.regenerateKeys) {
    return p2p.regenerateKeys();
  }
  const resp = await meshFetch('/api/mesh/keys/regenerate', { method: 'POST' });
  return readJsonSafe(resp);
}

export async function fetchMeshAuditLog(limit = 60): Promise<AuditLogEntry[]> {
  const electronMesh = getElectronMesh();
  if (electronMesh?.getAuditLog) {
    const res = await electronMesh.getAuditLog(limit);
    return res.entries || [];
  }
  const resp = await meshFetch(`/api/mesh/audit-log?limit=${encodeURIComponent(String(limit))}`);
  const json = await readJsonSafe(resp);
  return json.entries || [];
}
