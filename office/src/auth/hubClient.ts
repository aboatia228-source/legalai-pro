/**
 * Client for the office hub (the embedded server on the office PC).
 *
 * The hub is the authority on roles: every install asks it "who am I?", caches
 * the answer locally, and re-checks on every sync. When the hub is unreachable
 * the cached role is used, so the app keeps working offline.
 *
 * This file is the only place that knows the hub's HTTP shape. If enforcement
 * later moves to Firestore or another backend, replace this module.
 */
import { DEFAULT_BRANCH_ID, normalizeRole, type RoleProfile, type UserRole } from './roles';
import { syncChannelOfRole } from '../config/syncChannels';
import { clearSecure, isSecureStoreAvailable, readSecure, writeSecure } from '../lib/secureStore';
import { STORAGE_KEYS } from '../lib/storageKeys';
import { getHubBaseUrl } from '../lib/hubEndpoint';

const DEVICE_ID_KEY = STORAGE_KEYS.deviceId;
const DEVICE_TOKEN_KEYS = ['legalai_device_token', 'legalai_auth_token', 'legalai_mesh_token'];

export interface HubIdentity {
  deviceId: string;
  token: string;
}

export interface HubWhoami {
  available: boolean;
  authenticated: boolean;
  claimed: boolean;
  mode: string;
  profile: RoleProfile | null;
  modules: string[];
  /** true when the manager revoked this device from the office screen. */
  revoked: boolean;
  /** true when the account itself was deleted from the office: the device must wipe everything. */
  deleted?: boolean;
  /** true when the account itself is stopped — a different message from "not paired". */
  disabled: boolean;
}

function safeStorage(): Storage | null {
  try {
    return typeof window !== 'undefined' ? window.localStorage : null;
  } catch {
    return null;
  }
}

/** Stable per-install device id, created on first use. */
let deviceIdReadFailure = '';

/** سبب فشل قراءة هوية الجهاز — فاضي يعني القراءة نجحت. الشاشة بتقراه وتعرضه. */
export function getDeviceIdReadFailure(): string {
  return deviceIdReadFailure;
}

export function ensureDeviceId(): string {
  // قاعدة القراءة الفاشلة: فشل القراءة ما يوقفش التطبيق ولا يخترع هوية.
  // بترجّع نص فاضي ومعاه سبب مقروء، والشاشة بتقول للمستخدم إن المزامنة واقفة.
  try {
    deviceIdReadFailure = '';
    return ensureDeviceIdUnsafe();
  } catch (err) {
    deviceIdReadFailure = String((err as Error)?.message || err) || 'unknown';
    return '';
  }
}

function ensureDeviceIdUnsafe(): string {
  // على التليفون: معرّف الجهاز في التخزين المشفّر (Keystore)، مش في localStorage.
  if (isSecureStoreAvailable()) {
    let secureId = readSecure('deviceId');
    if (!secureId) {
      const rand =
        typeof crypto !== 'undefined' && 'randomUUID' in crypto
          ? crypto.randomUUID().replace(/-/g, '').slice(0, 16)
          : Math.random().toString(36).slice(2, 18);
      secureId = `dev_${rand}`;
      void writeSecure('deviceId', secureId);
    }
    return secureId;
  }
  const storage = safeStorage();
  if (!storage) return '';
  let id = storage.getItem(DEVICE_ID_KEY) || '';
  if (!id) {
    const rand =
      typeof crypto !== 'undefined' && 'randomUUID' in crypto
        ? crypto.randomUUID().replace(/-/g, '').slice(0, 16)
        : Math.random().toString(36).slice(2, 18);
    id = `dev_${rand}`;
    storage.setItem(DEVICE_ID_KEY, id);
  }
  return id;
}

/** يمسح توكن الربط من الجهاز: بيستخدم لما المكتب يرفض الجهاز (DEVICE_NOT_PAIRED). */
export function clearHubIdentityToken(): void {
  if (isSecureStoreAvailable()) void clearSecure('token');
  const storage = safeStorage();
  if (!storage) return;
  for (const key of DEVICE_TOKEN_KEYS) {
    try {
      storage.removeItem(key);
    } catch {
      /* ignore */
    }
  }
}

export function readHubIdentity(): HubIdentity | null {
  // نفس القاعدة: فشل قراءة التوكن أو معرّف الجهاز ما يوقفش التطبيق —
  // بنرجّع «مش عارفين» والسبب بيتعرض على الشاشة.
  try {
    return readHubIdentityUnsafe();
  } catch (err) {
    deviceIdReadFailure = String((err as Error)?.message || err) || 'unknown';
    return null;
  }
}

function readHubIdentityUnsafe(): HubIdentity | null {
  const deviceId = ensureDeviceId();
  if (isSecureStoreAvailable()) {
    const token = readSecure('token');
    if (!deviceId && !token) return null;
    return { deviceId, token };
  }
  const storage = safeStorage();
  if (!storage) return null;
  let token = '';
  for (const key of DEVICE_TOKEN_KEYS) {
    const value = storage.getItem(key);
    if (value) {
      token = value;
      break;
    }
  }
  if (!deviceId && !token) return null;
  return { deviceId, token };
}

const DEVICE_ROLE_KEY = 'legalai_device_role';
const DEVICE_CHANNEL_KEY = 'legalai_device_channel';

/** الدور اللي المكتب قاله لنا آخر مرة — بيتحفظ عشان الشغل الأوفلاين. */
export function readCachedDeviceRole(): string {
  const storage = safeStorage();
  try {
    return storage ? String(storage.getItem(DEVICE_ROLE_KEY) || '') : '';
  } catch {
    return '';
  }
}

function rememberDeviceRole(role: string): void {
  const storage = safeStorage();
  try {
    if (storage && role) storage.setItem(DEVICE_ROLE_KEY, role);
  } catch {
    /* التخزين مقفول: الشغل بيكمل، والقناة بتتحدد من سجل الجهاز عند المكتب. */
  }
}

/**
 * قناة الفرز اللي الجهاز بيبعت عليها. بتتحدد من الدور اللي المكتب أداه وقت
 * الربط، مش من أي حاجة الجهاز بيقولها في الطلب: المكتب بيتحقق من سجله ويرفض
 * أي قناة تانية. الغياب معناه «مش عارف دوري» والمكتب بياخدها من سجله.
 */
/** رقم القناة اللي المكتب قاله آخر مرة (1 مدير عام، 2 مدير فرع، 3 مساعد). */
export function readCachedDeviceChannel(): number {
  const storage = safeStorage();
  try {
    return Number(storage ? storage.getItem(DEVICE_CHANNEL_KEY) || 0 : 0) || 0;
  } catch {
    return 0;
  }
}

/** المكتب هو السلطة على الرقم: بنحفظه زي ما بعته ونعيد الإرسال بيه. */
export function rememberDeviceChannel(number: number): void {
  const storage = safeStorage();
  try {
    if (storage && number > 0) storage.setItem(DEVICE_CHANNEL_KEY, String(number));
  } catch {
    /* التخزين مقفول: المحاولة الجاية بتاخد القناة من دور الجهاز. */
  }
}

const CHANNEL_NAME_BY_NUMBER: Record<number, string> = {
  1: 'general_manager',
  2: 'branch_manager',
  3: 'assistant',
};

/**
 * تصحيح القناة من رد المكتب: الرد بيقول الرقم الصح، والتطبيق بياخده ويحفظه.
 * بيرجع الرقم لو الرد رفض بسبب القناة، وإلا null.
 */
export function channelCorrectionFrom(body: any): number | null {
  if (!body || typeof body !== 'object') return null;
  const error = String((body as any).error || '');
  if (error !== 'CHANNEL_MISMATCH' && error !== 'TOKEN_CHANNEL_MISMATCH') return null;
  const number = Number((body as any).expectedChannel || 0);
  return Number.isFinite(number) && number > 0 ? number : null;
}

export function deviceChannelHeaders(): Record<string, string> {
  const fromOffice = CHANNEL_NAME_BY_NUMBER[readCachedDeviceChannel()] || '';
  const channel = fromOffice || syncChannelOfRole(readCachedDeviceRole());
  return channel ? { 'x-legalai-channel': channel } : {};
}

export function hubHeaders(identity: HubIdentity | null): Record<string, string> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (identity?.deviceId) {
    headers['x-legalai-device-id'] = identity.deviceId;
    headers['x-device-id'] = identity.deviceId;
  }
  if (identity?.token) headers['Authorization'] = `Bearer ${identity.token}`;
  return headers;
}

function isHttpRuntime(): boolean {
  return typeof window !== 'undefined' && window.location.protocol.startsWith('http');
}

/**
 * الهب البارد: أول طلب بعد تشغيل المكتب بيصطدم بمخزن لسه بيتفتح، فالمهللة
 * بتخلص والشبكة بترجع فاضية — مش لأن المكتب مش شغال. محاولة واحدة كانت بتسيب
 * الشاشة على «مش واصل» لآخر الجلسة، والحل عند المستخدم كان يقفل البرنامج
 * ويفتحه تاني. بنعيد على القراءات بس (مش على أي طلب بيكتب) بفواصل قصيرة.
 */
const RETRY_BACKOFF_MS = [400, 1600];
const NET_FAIL = Symbol('hub-network-failure');

async function request(path: string, init?: RequestInit, timeoutMs = 2500): Promise<any | null> {
  if (!isHttpRuntime()) return null;
  const method = String(init?.method || 'GET').toUpperCase();
  const attempts = method === 'GET' ? RETRY_BACKOFF_MS.length + 1 : 1;
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    const result = await requestOnce(path, init, timeoutMs);
    if (result !== NET_FAIL) return result;
    if (attempt < attempts - 1) {
      await new Promise((resolve) => setTimeout(resolve, RETRY_BACKOFF_MS[attempt]));
    }
  }
  return null;
}

async function requestOnce(path: string, init: RequestInit | undefined, timeoutMs: number): Promise<any | null | typeof NET_FAIL> {
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
  try {
    const res = await fetch(path, {
      ...init,
      signal: controller ? controller.signal : undefined,
      headers: { ...hubHeaders(readHubIdentity()), ...(init?.headers as Record<string, string> | undefined) },
    });
    if (!res.ok) return { __status: res.status };
    // لو الخادم رد بصفحة HTML بدل JSON، الجهاز بيكلم حاجة مش الـAPI (نسخة مكتب
    // قديمة أو عنوان غلط) — منرجّع علامة واضحة بدل ما نكسر JSON.
    const type = String(res.headers.get('content-type') || '').toLowerCase();
    if (!type.includes('json')) {
      try {
        const text = await res.text();
        const head = text.trim().slice(0, 80).toLowerCase();
        if (head.startsWith('<!doctype') || head.startsWith('<html')) return { __html: true, __path: path };
      } catch {
        /* ignore */
      }
      return null;
    }
    return await res.json();
  } catch {
    return NET_FAIL;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export interface HubHealth {
  available: boolean;
  apiVersion: number;
  capabilities: string[];
  claimed: boolean;
  mode: string;
  status: number;
}

/** Fast, uncached probe: is the hub up, and which routes does this build have? */
export async function hubHealth(): Promise<HubHealth> {
  const { status, body } = await rawRequest('/api/health', { method: 'GET' }, 8000);
  if (body && body.__html) {
    // العنوان بيرد بصفحة الواجهة: المكتب شغّال لكن نسخته قديمة (مفيهاش /api/health).
    return { available: true, apiVersion: 0, capabilities: [], claimed: false, mode: 'off', status };
  }
  if (status !== 200 || !body || body.success === false) {
    return { available: false, apiVersion: 0, capabilities: [], claimed: false, mode: 'off', status };
  }
  return {
    available: true,
    apiVersion: Number(body.apiVersion || 0),
    capabilities: Array.isArray(body.capabilities) ? body.capabilities.map(String) : [],
    claimed: Boolean(body.claimed),
    mode: String(body.mode || 'warn'),
    status,
  };
}

export async function hubWhoami(): Promise<HubWhoami> {
  const identity = readHubIdentity();
  let body = await request('/api/access/whoami', undefined, 8000);
  if (!body || body.__status) {
    // A cold hub on a slow disk can miss the first call; one retry is enough.
    await new Promise((resolve) => setTimeout(resolve, 600));
    body = await request('/api/access/whoami', undefined, 8000);
  }
  if (!body || body.__status) {
    return { available: false, authenticated: false, claimed: false, mode: 'off', profile: null, modules: [], revoked: false, disabled: false };
  }
  const role = normalizeRole(body.role);
  if (role) rememberDeviceRole(role);
  const modules = Array.isArray(body.modules) ? body.modules.map(String) : null;
  // الحساب الموقوف: البروفايل بيوصل عشان الشاشة تقول «موقوف»، بس مش بيتحسب
  // مستخدم نشط في أي مكان.
  const accountDisabled = Boolean(body.disabled) || Boolean(body.profile?.disabled);
  const profile: RoleProfile | null =
    (body.authenticated || accountDisabled) && role
      ? {
          uid: String(body.uid || identity?.deviceId || ''),
          email: String(body.email || ''),
          displayName: body.displayName || undefined,
          role,
          branchId: String(body.branchId || DEFAULT_BRANCH_ID),
          disabled: accountDisabled,
          ...(modules ? { modules: modules as any } : {}),
        }
      : null;
  return {
    available: true,
    authenticated: Boolean(profile),
    claimed: Boolean(body.claimed),
    mode: String(body.mode || 'warn'),
    profile,
    modules: Array.isArray(body.modules) ? body.modules : [],
    revoked: Boolean(body.revoked),
    deleted: Boolean(body.deleted),
    disabled: accountDisabled,
  };
}

export interface BindOwnerResult {
  ok: boolean;
  status: number;
  error?: string;
  message?: string;
}

/** Office PC only: binds this browser (loopback) to the general manager. */
export async function hubBindLocalOwner(): Promise<BindOwnerResult> {
  const { status, body } = await rawRequest('/api/access/bind-local-owner', {
    method: 'POST',
    body: JSON.stringify({ deviceId: ensureDeviceId() }),
  });
  if (status === 200 && body?.success) return { ok: true, status };
  if (status === 404) {
    return {
      ok: false,
      status,
      error: 'HUB_OUTDATED',
      message:
        'نسخة جهاز المكتب أقدم من نسخة الواجهة (المسار غير موجود). شغّل نسخة المكتب الجديدة أو حدّث الصفحة بعد مسح الكاش.',
    };
  }
  return {
    ok: false,
    status,
    error: body?.error ? String(body.error) : 'BIND_FAILED',
    message: body?.message
      ? String(body.message)
      : status === 0
      ? 'تعذر الوصول إلى جهاز المكتب. تأكد أن البرنامج يعمل على الجهاز وأن العنوان صحيح.'
      : `تعذر ربط جهاز المكتب (رمز الخطأ ${status}).`,
  };
}

export async function hubClaimOwner(input: { displayName?: string; email?: string }): Promise<BindOwnerResult> {
  const { status, body } = await rawRequest('/api/access/claim-owner', {
    method: 'POST',
    body: JSON.stringify({ ...input, deviceId: readHubIdentity()?.deviceId || ensureDeviceId() }),
  });
  if (status === 200 && body?.success) return { ok: true, status };
  return {
    ok: false,
    status,
    error: body?.error ? String(body.error) : 'CLAIM_FAILED',
    message: body?.message
      ? String(body.message)
      : status === 0
      ? 'تعذر الوصول إلى جهاز المكتب.'
      : `تعذر تعيين المدير العام (رمز الخطأ ${status}).`,
  };
}

/** رسالة مفهومة لأي رفض من المكتب، بدل «تعذر…» العامة. */
export function describeAccessError(status: number, body: any): string {
  const serverMessage = body?.message ? String(body.message) : '';
  if (status === 401) {
    return (
      serverMessage ||
      'هذا الجهاز غير مربوط بحساب على المكتب. اربطه أولاً: من جهاز المكتب نفسه اضغط «ربط هذا المتصفح بالمدير العام»، أو امسح رمز ربط من شاشة المستخدمين.'
    );
  }
  if (status === 403) {
    return serverMessage
      ? `${serverMessage} — لو أنت المدير العام، اربط هذا الجهاز بحسابك على المكتب أولاً.`
      : 'هذه العملية للمدير العام على جهاز المكتب، وهذا الجهاز غير مربوط بحسابه.';
  }
  if (status === 404) return serverMessage || 'المسار غير موجود على نسخة المكتب. حدّث نسخة المكتب.';
  if (status === 0) return 'تعذر الوصول إلى جهاز المكتب. تأكد أنه يعمل وأن الاتصال بالشبكة سليم.';
  return serverMessage || `تعذر تنفيذ العملية (رمز ${status}).`;
}

export interface AccessActionResult {
  ok: boolean;
  status: number;
  message: string;
}

/** إنشاء/تحديث حساب على المكتب، مع رسالة الرفض الحقيقية. */
export async function hubUpsertUserResult(record: HubUserRecord): Promise<AccessActionResult> {
  const { status, body } = await rawRequest('/api/access/users', {
    method: 'POST',
    body: JSON.stringify(record),
  });
  if (status === 200 && body?.success) return { ok: true, status, message: '' };
  return { ok: false, status, message: describeAccessError(status, body) };
}

/** إلغاء ربط جهاز على المكتب، مع رسالة الرفض الحقيقية. */
export async function hubUnbindDeviceResult(deviceId: string): Promise<AccessActionResult> {
  const { status, body } = await rawRequest(`/api/access/devices/${encodeURIComponent(deviceId)}`, {
    method: 'DELETE',
  });
  if (status === 200 && body?.success) return { ok: true, status, message: '' };
  return { ok: false, status, message: describeAccessError(status, body) };
}

export interface HubUserRecord {
  uid?: string;
  /** هوية الحساب: اسم مستخدم زي lawyer1. البريد بقى اختياري. */
  username?: string;
  email?: string;
  displayName?: string;
  role: UserRole;
  branchId: string;
  disabled?: boolean;
  deviceId?: string;
}

export async function hubUpsertUser(record: HubUserRecord): Promise<boolean> {
  const body = await request('/api/access/users', { method: 'POST', body: JSON.stringify(record) });
  return Boolean(body && body.success);
}

export async function hubListUsers(): Promise<HubUserRecord[] | null> {
  const body = await request('/api/access/users');
  if (!body || body.__status || !Array.isArray(body.users)) return null;
  return body.users;
}

export async function hubBindDevice(uid: string, deviceId: string): Promise<boolean> {
  const body = await request('/api/access/bind-device', {
    method: 'POST',
    body: JSON.stringify({ uid, deviceId }),
  });
  return Boolean(body && body.success);
}

export async function hubListBranches(): Promise<{ id: string; name: string }[] | null> {
  const body = await request('/api/access/branches');
  if (!body || body.__status || !Array.isArray(body.branches)) return null;
  return body.branches.map((b: any) => ({ id: String(b.id || ''), name: String(b.name || b.id || '') }));
}

export async function hubCreateBranch(name: string): Promise<boolean> {
  const body = await request('/api/access/branches', { method: 'POST', body: JSON.stringify({ name }) });
  return Boolean(body && body.success);
}

export interface PendingConflictRecord {
  id: string;
  collection: string;
  recordId: string;
  createdAt: string;
  deviceId: string;
  reason: 'concurrent-edit' | 'stale-edit' | 'sensitive-record';
  existing: Record<string, any>;
  incoming: Record<string, any>;
}

export async function hubListConflicts(): Promise<PendingConflictRecord[] | null> {
  const body = await request('/api/access/conflicts');
  if (!body || body.__status || !Array.isArray(body.conflicts)) return null;
  return body.conflicts as PendingConflictRecord[];
}

export async function hubResolveConflict(
  id: string,
  decision: 'incoming' | 'existing'
): Promise<boolean> {
  const body = await request('/api/access/conflicts/resolve', {
    method: 'POST',
    body: JSON.stringify({ id, decision }),
  });
  return Boolean(body && body.success);
}

export interface OfficeResetReport {
  success: boolean;
  cleared: Record<string, number>;
  total: number;
  snapshotPath: string;
  snapshotBytes: number;
  persistedEmpty: boolean;
  kept: { devices: number; users: number };
  failed: string[];
}

/**
 * تفريغ سجل المكتب فعلياً: الخادم بياخد نسخة كاملة الأول، وبعدين بيمسح
 * المجموعات ودفتر المزامنة. بيرجّع عدّ اللي اتشال واللي فشل، عشان الرسالة
 * تقول الحقيقة بدل «تم».
 */
export async function hubResetOfficeStore(): Promise<OfficeResetReport | null> {
  const body = await request(
    '/api/office/reset-all',
    { method: 'POST', body: JSON.stringify({ confirm: 'RESET_ALL_OFFICE_DATA' }) },
    30000
  );
  if (!body || body.__status || body.__html) return null;
  return body as OfficeResetReport;
}


/** Saves the device token the hub issues at pairing; every sync sends it. */
export function saveDeviceToken(token: string): void {
  if (!token) return;
  if (isSecureStoreAvailable()) {
    // التخزين المشفّر بس: مفيش نسخة في localStorage على التليفون.
    void writeSecure('token', token);
    try {
      const storage = safeStorage();
      for (const key of DEVICE_TOKEN_KEYS) storage?.removeItem(key);
      storage?.removeItem(STORAGE_KEYS.syncCursor);
    } catch {
      /* ignore */
    }
    window.dispatchEvent(new Event('legalai-notice-identity-changed'));
    return;
  }
  const storage = safeStorage();
  if (!storage) return;
  try {
    const previous = storage.getItem(DEVICE_TOKEN_KEYS[0]) || '';
    storage.setItem(DEVICE_TOKEN_KEYS[0], token);
    window.dispatchEvent(new Event('legalai-notice-identity-changed'));
    // ربط جديد = سحبة كاملة: مؤشر المزامنة القديم يتمسح عشان الجهاز ما يبدأش
    // بـ«فرق» على بيانات مش موجودة عنده.
    if (previous !== token) {
      storage.removeItem(STORAGE_KEYS.syncCursor);
    }
  } catch {
    /* storage is best-effort */
  }
}

export function clearDeviceToken(): void {
  if (isSecureStoreAvailable()) void clearSecure('token');
  const storage = safeStorage();
  if (storage) {
    DEVICE_TOKEN_KEYS.forEach((key) => {
      try {
        storage.removeItem(key);
      } catch {
        /* ignore */
      }
    });
  }
  window.dispatchEvent(new Event('legalai-notice-identity-changed'));
}

export interface ModuleOverrideResult {
  ok: boolean;
  status: number;
  modules?: string[];
  custom?: boolean;
  message?: string;
}

/** General manager only: set (or reset) one account's module list. */
export async function hubSetUserModules(uid: string, modules: string[] | null): Promise<ModuleOverrideResult> {
  const { status, body } = await rawRequest(`/api/access/users/${encodeURIComponent(uid)}/modules`, {
    method: 'PATCH',
    body: JSON.stringify({ modules }),
  });
  if (status === 200 && body?.success) {
    return {
      ok: true,
      status,
      modules: Array.isArray(body.modules) ? body.modules.map(String) : [],
      custom: Boolean(body.custom),
    };
  }
  return {
    ok: false,
    status,
    message: body?.message ? String(body.message) : `تعذر حفظ الصلاحيات (رمز ${status}).`,
  };
}

export interface DeleteUserResult {
  ok: boolean;
  status: number;
  error?: string;
  message?: string;
  revokedDevices?: number;
}

/** General manager only: deletes the account and revokes its paired devices. */
export async function hubDeleteUser(uid: string): Promise<DeleteUserResult> {
  const { status, body } = await rawRequest(`/api/access/users/${encodeURIComponent(uid)}`, { method: 'DELETE' });
  if (status === 200 && body?.success) {
    return { ok: true, status, revokedDevices: Number(body.revokedDevices || 0), message: body.message };
  }
  return {
    ok: false,
    status,
    error: body?.error ? String(body.error) : 'DELETE_FAILED',
    message: body?.message ? String(body.message) : `تعذر حذف الحساب (رمز ${status}).`,
  };
}

export interface PairingOffer {
  code: string;
  role: UserRole;
  branchId: string;
  displayName?: string;
  email?: string;
  uid?: string;
  hubUrl: string;
  expiresAt: string;
}

export interface PairingResult {
  ok: boolean;
  status: number;
  error?: string;
  message?: string;
  profile?: RoleProfile;
  deviceToken?: string;
  hubUrl?: string;
}

async function rawRequest(
  path: string,
  init?: RequestInit,
  timeoutMs = 12000
): Promise<{ status: number; body: any }> {
  if (!isHttpRuntime()) {
    return { status: 0, body: { message: 'التطبيق يعمل بدون اتصال شبكي.' } };
  }
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
  try {
    const res = await fetch(path, {
      ...init,
      signal: controller ? controller.signal : undefined,
      headers: { ...hubHeaders(readHubIdentity()), ...(init?.headers as Record<string, string> | undefined) },
    });
    let body: any = null;
    try {
      const type = String(res.headers.get('content-type') || '').toLowerCase();
      if (type.includes('json')) {
        body = await res.json();
      } else {
        const text = await res.text();
        const head = text.trim().slice(0, 80).toLowerCase();
        // صفحة HTML معناها إن اللي رد هو الواجهة مش الـAPI: نسخة مكتب قديمة أو عنوان غلط.
        body = head.startsWith('<!doctype') || head.startsWith('<html') ? { __html: true } : null;
      }
    } catch {
      body = null;
    }
    return { status: res.status, body };
  } catch (err: any) {
    const timedOut = err?.name === 'AbortError';
    return {
      status: 0,
      body: {
        message: timedOut
          ? 'انتهت مهلة الاتصال بجهاز المكتب. تأكد أن المكتب يعمل وأن Tailscale متصل.'
          : 'تعذر الوصول إلى جهاز المكتب. تحقق من العنوان ومن اتصال Tailscale.',
      },
    };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/** Office PC: issues a short-lived pairing QR + code for one device. */
export interface PairingTokenResult {
  ok: boolean;
  status: number;
  /** كود الخطأ اللي المكتب رجّعه (USER_NOT_FOUND، OFFICE_IDENTITY_MISSING، …). */
  error?: string;
  /** رسالة المكتب العربي — بتتعرض زي ما هي بدل رسالة عامة. */
  message?: string;
  pairing?: PairingOffer;
  qrDataUrl?: string;
}

export async function hubCreatePairingToken(input: {
  role: UserRole;
  branchId: string;
  displayName?: string;
  email?: string;
  /** Target account. When set the hub issues the code with that account's own role and branch. */
  uid?: string;
  hubUrl?: string;
}): Promise<PairingTokenResult> {
  const { status, body } = await rawRequest('/api/access/pairing-token', {
    method: 'POST',
    body: JSON.stringify(input),
  });
  if (status === 200 && body?.success) {
    return { ok: true, status, pairing: body.pairing as PairingOffer, qrDataUrl: String(body.qrDataUrl || '') };
  }
  // الفشل بيتقال بسببه: كود المكتب ورسالته، مش «تأكد أن المكتب يعمل» على كل حاجة.
  return {
    ok: false,
    status,
    error: String(body?.error || ''),
    message: String(body?.message || ''),
  };
}

/** نص واحد للفشل: الحالة، وكود المكتب، ورسالته. */
export function describePairingTokenFailure(result: PairingTokenResult): string {
  const parts = [`تعذر إصدار رمز الربط`];
  if (result.status) parts.push(`(HTTP ${result.status})`);
  if (result.error) parts.push(result.error);
  if (result.message) parts.push(result.message);
  return parts.join(' — ');
}

export async function hubOfficeIdentityState(): Promise<{ officeId: string; missing: boolean; status: number }> {
  const { status, body } = await rawRequest('/api/office/identity');
  if (status === 200 && body?.success) {
    return { officeId: String(body.officeId || ''), missing: Boolean(body.missing), status };
  }
  return { officeId: '', missing: false, status };
}

export async function hubMintOfficeIdentity(): Promise<{ ok: boolean; officeId?: string; message?: string; status: number }> {
  const { status, body } = await rawRequest('/api/office/identity', { method: 'POST' });
  if (status === 200 && body?.success) return { ok: true, status, officeId: String(body.officeId || '') };
  return { ok: false, status, message: String(body?.message || body?.error || '') };
}

export async function hubListPairingTokens(): Promise<PairingOffer[] | null> {
  const { status, body } = await rawRequest('/api/access/pairing-tokens');
  if (status !== 200 || !body?.success || !Array.isArray(body.tokens)) return null;
  return body.tokens as PairingOffer[];
}

export async function hubRevokePairingToken(code: string): Promise<boolean> {
  const { status, body } = await rawRequest(`/api/access/pairing-tokens/${encodeURIComponent(code)}`, {
    method: 'DELETE',
  });
  return status === 200 && Boolean(body?.success);
}

/** Office PC: unbinds a device and stops its token. */
export async function hubUnbindDevice(deviceId: string): Promise<boolean> {
  const { status, body } = await rawRequest(`/api/access/devices/${encodeURIComponent(deviceId)}`, {
    method: 'DELETE',
  });
  return status === 200 && Boolean(body?.success);
}

/**
 * Phone: the scan (or the typed code) is the login. The hub binds this device
 * to the role and branch inside the token and hands back the device token.
 */
/**
 * محاولة ربط على عنوان واحد بعينه، وبترجع *ليه* فشلت: اترفض الاتصال، ولا
 * انتهت المهلة، ولا العنوان رد بحاجة مش رد المكتب، ولا المكتب نفسه رفض الكود.
 * الشاشة بتعرض سطر لكل عنوان، عشان الجدار يبان بدل ما يتخمّن.
 */
export type PairAttemptKind = 'ok' | 'refused' | 'timeout' | 'wrong_reply' | 'rejected' | 'error';

export interface PairAttemptResult {
  kind: PairAttemptKind;
  hubUrl: string;
  status: number;
  message: string;
  deviceToken?: string;
  profile?: PairingResult['profile'];
}

const attemptLabel = (kind: PairAttemptKind): string => {
  switch (kind) {
    case 'refused':
      return 'الاتصال اترفض (مفيش خدمة على العنوان)';
    case 'timeout':
      return 'انتهت المهلة (مفيش رد)';
    case 'wrong_reply':
      return 'رد غلط (اللي رد مش المكتب)';
    case 'rejected':
      return 'المكتب رفض';
    case 'error':
      return 'خطأ';
    default:
      return 'تم';
  }
};

export async function hubPairDeviceAt(
  hubUrl: string,
  input: { code?: string; token?: string; deviceName?: string },
  timeoutMs = 8000
): Promise<PairAttemptResult> {
  const base = String(hubUrl || '').trim().replace(/\/+$/, '');
  const url = `${base}/api/access/pair-device`;
  const deviceId = ensureDeviceId();
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ deviceId, code: input.code || '', token: input.token || '', deviceName: input.deviceName || '' }),
      signal: controller ? controller.signal : undefined,
    });
    const type = String(res.headers.get('content-type') || '').toLowerCase();
    const text = await res.text().catch(() => '');
    let body: any = null;
    try {
      body = type.includes('json') ? JSON.parse(text) : null;
    } catch {
      body = null;
    }
    if (!type.includes('json')) {
      return { kind: 'wrong_reply', hubUrl: base, status: res.status, message: attemptLabel('wrong_reply') };
    }
    if (res.status === 200 && body?.success) {
      try {
        console.info('[pair] status=' + res.status + ' ok=' + Boolean(body && body.success !== false) + ' hasToken=' + Boolean(body && body.deviceToken) + ' deviceId=' + deviceId);
      } catch { /* تشخيص بس */ }
      if (body.deviceToken) saveDeviceToken(String(body.deviceToken));
      const profileBody = body.profile || {};
      const role = normalizeRole(profileBody.role);
      return {
        kind: 'ok',
        hubUrl: body.hubUrl ? String(body.hubUrl) : base,
        status: res.status,
        message: 'تم الربط',
        deviceToken: body.deviceToken ? String(body.deviceToken) : '',
        profile: role
          ? {
              uid: String(profileBody.uid || ''),
              email: String(profileBody.email || ''),
              displayName: profileBody.displayName || undefined,
              role,
              branchId: String(profileBody.branchId || DEFAULT_BRANCH_ID),
              disabled: Boolean(profileBody.disabled),
            }
          : undefined,
      };
    }
    return {
      kind: 'rejected',
      hubUrl: base,
      status: res.status,
      message: `${attemptLabel('rejected')}: ${body?.message || body?.error || `HTTP ${res.status}`}`,
    };
  } catch (err: any) {
    const timedOut = err?.name === 'AbortError';
    return {
      kind: timedOut ? 'timeout' : 'refused',
      hubUrl: base,
      status: 0,
      message: attemptLabel(timedOut ? 'timeout' : 'refused'),
    };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export async function hubPairDevice(input: {
  hubUrl?: string;
  token?: string;
  code?: string;
  deviceName?: string;
}): Promise<PairingResult> {
  // قاعدة أمنية: الربط بيتم على المكتب بس. أي عنوان جاي من كود الربط (أو العنوان
  // المحفوظ للمكتب) هو اللي بيتكلم، مش عنوان التطبيق نفسه — وإلا التليفون كان
  // بيربط على نفسه ويبقى هو المكتب.
  const officeBase = String(input.hubUrl || getHubBaseUrl() || '').trim().replace(/\/+$/, '');
  if (officeBase) {
    const attempt = await hubPairDeviceAt(officeBase, {
      code: input.code,
      token: input.token,
      deviceName: input.deviceName,
    });
    const ok = attempt.kind === 'ok';
    return {
      ok,
      status: attempt.status,
      message: attempt.message,
      deviceToken: attempt.deviceToken || '',
      hubUrl: attempt.hubUrl || officeBase,
      profile: attempt.profile,
    };
  }
  // مفيش عنوان مكتب معروف: مفيش ربط. الطلب ما يروحش للجهاز نفسه أبداً —
  // التليفون لو ربط على نفسه يبقى هو المكتب، وده بالظبط اللي بنمنعه.
  return {
    ok: false,
    status: 0,
    error: 'NO_OFFICE_ADDRESS',
    message: 'اكتب عنوان جهاز المكتب الأول (زي 192.168.1.10:3000) أو امسح رمز الربط من شاشته.',
  };
}
