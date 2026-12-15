import express from 'express';
import http from 'http';
import https from 'https';
import zlib from 'zlib';
import dns from 'dns';
import net from 'net';
import path from 'path';
import os from 'os';
import fs from 'fs';
import crypto from 'crypto';
import dgram from 'dgram';
import dotenv from 'dotenv';
import { exec } from 'child_process';
import { createClient } from '@supabase/supabase-js';
import QRCode from 'qrcode';
import {
  toEpochMs,
  toIsoTimestamp,
  recordFingerprint,
  firstNonEmpty,
  expandSyncExtraFields,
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
  toAndroidWire,
  sortByUpdatedDesc,
  sortSessionsByDateDesc,
  mergeSortedLists,
} from './src/utils/syncNormalizer';
import {
  createAccessController,
  createStoreRoleDirectory,
  type AccessMode,
} from './src/server/accessControl';
import {
  applyVersionGuard,
  appendAuditLog,
  appendConflicts,
  recordTime,
  recordVersion,
  resolveConflict,
} from './src/server/syncMerge';
import {
  aiConfigSummary,
  checkAiHealth,
  generateText as generateAiText,
  resolveAiConfig,
  type AiConfig,
} from './src/server/aiService';
import { registerJudicialAiRoutes } from './server/judicialAiRoutes';
import { mergeStore as authorityMergeStore, decideReview as authorityDecideReview } from './src/core/authority/merge';
import { partitionRecords } from './src/core/authority/validate';
import { canAccessModule, isActiveProfile, roleDefaultModules } from './src/auth/roles';
import { makeNoticeFeed } from './src/server/noticeFeed';

dotenv.config();

// Re-read a short window on delta pulls so equal-millisecond updates are not
// skipped by strict cursor comparisons. Receivers merge by stable record ID.
const SYNC_CURSOR_OVERLAP_MS = 2_000;

function isLinkLocalIPv4(ip: string): boolean {
  return /^169\.254\./.test(String(ip || ''));
}

function isUsableHubIPv4(ip: string): boolean {
  const value = String(ip || '').trim();
  if (!value) return false;
  if (value === '0.0.0.0' || value === '127.0.0.1') return false;
  if (!/^\d+\.\d+\.\d+\.\d+$/.test(value)) return false;
  if (isLinkLocalIPv4(value)) return false;
  return true;
}

/**
 * Address of the interface that carries the default route. A UDP "connect" sends
 * no packet; it only asks the OS which local address it would use. This is the
 * adapter that actually reaches the network, so a link-local 169.254 fallback
 * never gets picked as the hub address.
 */
function detectDefaultRouteIp(): string | null {
  const probes = ['8.8.8.8', '1.1.1.1'];
  for (const host of probes) {
    try {
      const socket = dgram.createSocket('udp4');
      socket.connect(53, host);
      const address = socket.address();
      socket.close();
      const ip = address && typeof address === 'object' ? String((address as any).address || '') : '';
      if (isUsableHubIPv4(ip)) return ip;
    } catch {
      /* try the next probe */
    }
  }
  return null;
}

function detectServerNetworkInterfaces() {
  const interfaces = os.networkInterfaces();
  const allMeshInterfaces: Array<{ name: string; ip: string; isMesh: boolean }> = [];
  const allLanInterfaces: Array<{ name: string; ip: string; isMesh: boolean }> = [];

  for (const [name, addrs] of Object.entries(interfaces)) {
    if (!addrs) continue;
    for (const addr of addrs as any[]) {
      if (addr.internal || addr.family !== 'IPv4') continue;
      const lower = name.toLowerCase();
      const ip = String(addr.address);
      const secondOctet = ip.startsWith('100.') ? Number(ip.split('.')[1]) : -1;
      const isMesh =
        lower.includes('tailscale') ||
        lower.includes('wireguard') ||
        lower.includes('wg') ||
        lower.includes('netbird') ||
        lower.includes('zerotier') ||
        lower.includes('zt') ||
        lower.includes('tun') ||
        lower.includes('vpn') ||
        (secondOctet >= 64 && secondOctet <= 127);
      if (isMesh) {
        allMeshInterfaces.push({ name, ip, isMesh: true });
      } else {
        allLanInterfaces.push({ name, ip, isMesh: false });
      }
    }
  }

  const dedicatedMeshIp = allMeshInterfaces[0]?.ip || null;
  const defaultRouteIp = detectDefaultRouteIp();
  const firstUsableLan = allLanInterfaces.map((entry) => entry.ip).find((ip) => isUsableHubIPv4(ip)) || null;
  // Prefer the default-route adapter, then a real private LAN address. Never 169.254.
  const localIp = defaultRouteIp || firstUsableLan || '127.0.0.1';
  return {
    localIp,
    defaultRouteIp,
    meshIp: dedicatedMeshIp || (isUsableHubIPv4(localIp) ? localIp : '100.64.0.1'),
    dedicatedMeshIp,
    hasDedicatedMesh: Boolean(dedicatedMeshIp),
    allMeshInterfaces,
    allLanInterfaces,
  };
}

async function startServer() {
  const app = express();
  const PORT = Number(process.env.PORT) || 3000;

  // ---------- CORS: التطبيق على الهاتف يعمل من أصل مختلف عن المكتب ----------
  // الواجهة داخل الـ WebView تُحمَّل من http://localhost، والمكتب على
  // http://100.x.x.x:3001، فأي نداء /api هو طلب cross-origin ولازم المكتب يسمح به.
  const CORS_LOCAL_ORIGIN_PATTERNS = [
    /^https?:\/\/localhost(:\d+)?$/i,
    /^https?:\/\/127\.0\.0\.1(:\d+)?$/i,
    /^https?:\/\/\[::1\](:\d+)?$/i,
    /^capacitor:\/\/localhost$/i,
    /^ionic:\/\/localhost$/i,
  ];

  function isPrivateOrMeshHost(hostname: string): boolean {
    const host = String(hostname || '').toLowerCase().replace(/^\[|\]$/g, '');
    if (host === 'localhost') return true;
    if (/^127\./.test(host)) return true;
    if (/^10\./.test(host)) return true;
    if (/^192\.168\./.test(host)) return true;
    if (/^172\.(1[6-9]|2\d|3[01])\./.test(host)) return true;
    // Tailscale / CGNAT 100.64.0.0/10
    const second = host.startsWith('100.') ? Number(host.split('.')[1]) : NaN;
    if (Number.isFinite(second) && second >= 64 && second <= 127) return true;
    return false;
  }

  function isAllowedCorsOrigin(origin: string): boolean {
    if (!origin) return false;
    if (CORS_LOCAL_ORIGIN_PATTERNS.some((pattern) => pattern.test(origin))) return true;
    try {
      const parsed = new URL(origin);
      // المكتب نفسه: أي عنوان خاص/شبكة داخلية على نفس المنفذ
      if (parsed.port && Number(parsed.port) === PORT && isPrivateOrMeshHost(parsed.hostname)) return true;
      // أجهزة المكتب/الفرع تفتح الواجهة من عنوان المكتب أو من جهازها في نفس الشبكة
      if (isPrivateOrMeshHost(parsed.hostname)) return true;
      return false;
    } catch {
      return false;
    }
  }

  const CORS_ALLOWED_HEADERS =
    'Content-Type, Authorization, x-legalai-device-id, x-device-id, x-legalai-uid, x-lawyer-id, x-office-id, x-requested-with';

  app.use((req, res, next) => {
    const origin = String(req.headers.origin || '');
    if (origin && isAllowedCorsOrigin(origin)) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Credentials', 'true');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
      res.setHeader(
        'Access-Control-Allow-Headers',
        String(req.headers['access-control-request-headers'] || '') || CORS_ALLOWED_HEADERS
      );
      res.setHeader('Access-Control-Expose-Headers', 'Content-Type, Content-Length, X-LegalAI-Build');
      res.setHeader('Access-Control-Max-Age', '600');
    }
    if (req.method === 'OPTIONS') return res.status(204).end();
    return next();
  });

  app.use((req, res, next) => {
    if (req.path === '/api/gov-proxy' || (req.method === 'PUT' && req.path.startsWith('/api/mesh/files/'))) return next();
    return express.json({ limit: '50mb' })(req, res, next);
  });

  const documentAiRequests = new Map<string, { startedAt: number; count: number }>();
  app.post('/api/ai/analyze-document', async (req, res) => {
    try {
      const caller = req.ip || req.socket.remoteAddress || 'unknown';
      const remoteAddress = String(req.socket.remoteAddress || '');
      if (!['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(remoteAddress)) {
        return res.status(403).json({ error: 'خدمة تحليل المستند متاحة من جهاز المكتب فقط.' });
      }
      const now = Date.now();
      const quota = documentAiRequests.get(caller);
      if (quota && now - quota.startedAt < 60_000 && quota.count >= 8) {
        return res.status(429).json({ error: 'تم بلوغ حد التحليل المؤقت. حاول بعد دقيقة.' });
      }
      documentAiRequests.set(caller, quota && now - quota.startedAt < 60_000
        ? { ...quota, count: quota.count + 1 }
        : { startedAt: now, count: 1 });
      const imageBase64 = typeof req.body?.imageBase64 === 'string' ? req.body.imageBase64 : '';
      if (!imageBase64) return res.status(400).json({ error: 'لم يتم إرسال صورة المستند.' });
      // تحليل صورة المستند بالذكاء الصناعي يحتاج موديل رؤية محلياً (مثل llava أو qwen2-vl)
      // على جهاز المكتب. بدون ذلك تعمل الواجهة بالقص اليدوي بدون تحليل.
      return res.status(503).json({
        error: 'تحليل صورة المستند يحتاج موديل رؤية محلياً على جهاز المكتب.',
        hint: 'ثبّت موديل رؤية في Ollama واضبطه في LEGALAI_AI_VISION_MODEL.',
        fallback: 'manual-crop',
      });

    } catch (error: any) {
      console.error('Document scan analysis failed:', error);
      res.status(500).json({ error: `تعذر تحليل المستند: ${error?.message || 'خطأ غير معروف'}` });
    }
  });

  // ---------- طبقة الصلاحيات: جهاز المكتب هو السلطة ----------
  const accessMode: AccessMode = (() => {
    const raw = String(process.env.LEGALAI_ACCESS_MODE || 'enforce').toLowerCase();
    return raw === 'off' || raw === 'enforce' ? (raw as AccessMode) : 'warn';
  })();

  const accessControl = createAccessController({
    directory: createStoreRoleDirectory(() => officeDbStore),
    mode: accessMode,
    trustUidHeader: String(process.env.LEGALAI_TRUST_UID_HEADER || '') === '1',
    logger: (message, detail) => console.warn(message, detail || ''),
  });

  app.use('/api', accessControl.attachActor);

  // Device pairing / mesh administration: general manager, or an account that was
  // explicitly granted the mesh-sync module. Enforced on the hub itself, so a
  // restricted device gets 403 even when it calls the endpoint directly.
  const requireMeshAdmin = (req: any, res: any, next: any) => {
    if (accessMode === 'off') return next();
    const profile = (req as any).legalaiActor?.profile || null;
    // لا توكن ولا جهاز معروف: الهوية ناقصة (401)، لا صلاحية مرفوضة (403).
    if (!profile) {
      return res.status(401).json({
        success: false,
        error: 'UNAUTHENTICATED',
        message: 'هذا الجهاز غير مربوط. اربطه من جهاز المكتب أولاً (رمز QR أو الكود)، ثم أعد المحاولة.',
      });
    }
    // عمليات الإدارة (المفاتيح، النسخ الاحتياطية، السجل، الاعتمادات، المستمع،
    // كتابة الإعدادات) للمدير العام فقط. مدير الفرع له مسار الربط وحده أدناه.
    if (profile.role === 'general_manager') return next();
    return res.status(403).json({
      success: false,
      error: 'FORBIDDEN',
      message: 'إدارة الشبكة والأجهزة للمدير العام فقط.',
    });
  };

  // مسارات الاتصال: قراءة عنوان المكتب وحالته واختبار الوصول. لا تحمل أي سر
  // (عنوان ومنفذ ووضع استماع فقط)، ويحتاجها الجهاز قبل الربط وبعده حتى يعرف
  // أين يذهب. لذلك لا يغلقها حارس الإدارة.
  const MESH_CONNECT_ROUTES = new Set([
    'GET /config',
    'POST /test',
    'GET /ping',
    'GET /status',
  ]);
  // مسارات الجهاز نفسه: كل واحدة تتحقق من توكن الجهاز داخلها (authenticateMeshReq)
  // أو من توكن الربط، فلا معنى لحارس إدارة فوقها.
  const isDeviceOwnedMeshRoute = (req: any) => {
    const p = String(req.path || '');
    if (p === '/wipe-command') return true;
    if (p.startsWith('/files/')) return true;
    if (p === '/sync/push' || p === '/sync/pull') return true;
    return false;
  };
  app.use('/api/mesh', (req: any, res: any, next: any) => {
    const key = `${String(req.method || '').toUpperCase()} ${String(req.path || '')}`;
    if (MESH_CONNECT_ROUTES.has(key)) return next();
    if (isDeviceOwnedMeshRoute(req)) return next();
    return requireMeshAdmin(req, res, next);
  });

  // إمكانات هذا البناء: الواجهة تتحقق منها قبل أن تعرض أزرار الدخول، فلا يظهر
  // زر لمسار غير موجود في نسخة المكتب القديمة.
  const HUB_API_VERSION = 2;
  const HUB_CAPABILITIES = [
    'whoami',
    'claim-owner',
    'bind-local-owner',
    'pairing-token',
    'pair-device',
    'device-revoke',
    'branch-migration',
    'sync-filter',
  ];

  // نفس جهاز المكتب عبر واجهة أخرى (LAN أو Tailscale): يبقى سلطة محلية.
  function isOwnMachineAddress(req: express.Request): boolean {
    const raw = String(req.socket.remoteAddress || '').trim().replace(/^::ffff:/i, '');
    if (!raw) return false;
    try {
      const net: any = detectServerNetworkInterfaces();
      const ips = [net?.localIp, net?.meshIp, net?.defaultRouteIp, net?.dedicatedMeshIp]
        .filter(Boolean)
        .map((v: any) => String(v).replace(/^::ffff:/i, ''));
      return ips.includes(raw);
    } catch {
      return false;
    }
  }

  // الاتصال من داخل جهاز المكتب: كل 127/8 و ::1 وأشكاله IPv4-mapped.
  function isLoopbackRequest(req: express.Request): boolean {
    const raw = String(req.socket.remoteAddress || '').trim();
    const addr = raw.replace(/^::ffff:/i, '');
    if (!addr) return false;
    if (addr === '::1' || addr === '0:0:0:0:0:0:0:1') return true;
    if (/^127\./.test(addr)) return true;
    return false;
  }

  // ---------- خدمة الذكاء الصناعي المحلية (Ollama / سيرفر متوافق) ----------
  function currentAiConfig(): AiConfig {
    // النسخة المدمجة (محرك + موديل جوّا التطبيق) هي المصدر الوحيد للإعدادات،
    // فأي إعداد قديم متخزّن من شاشة الإعدادات ما يلخبطهاش.
    if (process.env.LEGALAI_AI_MANAGED === '1') return resolveAiConfig();
    const stored = (officeDbStore && (officeDbStore as any).aiConfig) || {};
    return resolveAiConfig(stored);
  }

  // آخر حالة لمحرك الذكاء المدمج، بيكتبها برنامج النسخة (Electron) في ملف جوه
  // مجلد البيانات، فالواجهة بتعرف منها: بينزّل، بيحمّل، جاهز، ولا فيه مشكلة.
  function readAiRuntimeState(): any {
    try {
      const dir = String(process.env.LEGALAI_DATA_DIR || process.cwd());
      return JSON.parse(fs.readFileSync(path.join(dir, 'ai-runtime-state.json'), 'utf-8'));
    } catch {
      return null;
    }
  }

  app.post('/api/ai', async (req, res) => {
    try {
      const { system, prompt, messages, temperature, maxTokens, model } = req.body || {};
      const result = await generateAiText(
        { system, prompt, messages, temperature, maxTokens, model },
        currentAiConfig()
      );
      return res.json({ success: true, text: result.text, model: result.model, provider: result.provider });
    } catch (err: any) {
      return res.status(502).json({
        success: false,
        error: err?.message || 'تعذر توليد الرد من النموذج المحلي',
        hint: 'الموديل المدمج qwen3-4b لسه بيجهز أو وقف — بص على حالة الذكاء الصناعي في البرنامج.',
      });
    }
  });

  app.get('/api/ai/status', async (_req, res) => {
    const config = currentAiConfig();
    const health = await checkAiHealth(config);
    return res.json({ success: true, config: aiConfigSummary(config), health, runtime: readAiRuntimeState() });
  });

  app.post('/api/ai/config', (req, res) => {
    const actor: any = (req as any).legalaiActor?.profile;
    if (actor && actor.role !== 'general_manager') {
      return res.status(403).json({ success: false, error: 'FORBIDDEN' });
    }
    const body = (req.body || {}) as any;
    const store = ensureStoreInitialized();
    const next = { ...(store.aiConfig || {}) };
    if (body.provider === 'ollama' || body.provider === 'openai') next.provider = body.provider;
    if (typeof body.baseUrl === 'string' && body.baseUrl.trim()) next.baseUrl = body.baseUrl.trim();
    if (typeof body.model === 'string') next.model = body.model.trim();
    if (body.temperature !== undefined) next.temperature = Number(body.temperature);
    if (body.maxTokens !== undefined) next.maxTokens = Number(body.maxTokens);
    if (body.timeoutMs !== undefined) next.timeoutMs = Number(body.timeoutMs);
    store.aiConfig = next;
    persistOfficeDbStoreSync();
    return res.json({ success: true, config: aiConfigSummary(resolveAiConfig(next)) });
  });

  // ---------- المستخدمون: يُعرَّفون هنا فقط، وتُدفع أدوارهم للأجهزة ----------
  const HUB_ROLES = ['general_manager', 'branch_manager', 'assistant_lawyer'];
  const HUB_MODULES = [
    'dashboard',
    'clients',
    'calendar-sessions',
    'cases',
    'finance',
    'field-expenses',
    'notes',
    'execution-notices',
    'borrowing',
    'ai-assistant',
    'gov-browser',
    'encyclopedia',
    'mesh-sync',
    'settings',
    'users-permissions',
    'case-document-scanner',
    'review-cases',
  ];

  function hubUsersStore(): any[] {
    const store = ensureStoreInitialized();
    if (!Array.isArray(store.users)) store.users = [];
    return store.users;
  }

  function publicUser(row: any) {
    if (!row) return null;
    return {
      uid: String(row.uid || ''),
      email: String(row.email || ''),
      displayName: row.displayName || '',
      role: row.role,
      branchId: String(row.branchId || 'main'),
      disabled: Boolean(row.disabled),
      deviceIds: Array.isArray(row.deviceIds) ? row.deviceIds : [],
      updatedAt: row.updatedAt || null,
      modules: Array.isArray(row.modules) && row.modulesCustom ? row.modules.map(String) : null,
      modulesCustom: Boolean(row.modulesCustom),
    };
  }

  function hubActorOf(req: express.Request): { profile: any; deviceId: string } {
    const actor: any = (req as any).legalaiActor || {};
    return { profile: actor.profile || null, deviceId: actor.deviceId || '' };
  }

  function reqDeviceId(req: express.Request): string {
    return String(
      req.headers['x-legalai-device-id'] || req.headers['x-device-id'] || (req.body && (req.body.deviceId || req.body.device_id)) || ''
    ).trim();
  }

  app.get('/api/access/whoami', (req, res) => {
    // Never blank, never cached: the first-run screen depends on this answer.
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    res.setHeader('Pragma', 'no-cache');
    try {
      const deviceId = reqDeviceId(req);
      const revoked = Boolean(deviceId) && hubDeviceRevoked(deviceId);
      const described = accessControl.describeActor(req);
      return res.json({
        success: true,
        mode: accessControl.mode,
        claimed: hubUsersStore().length > 0,
        ...described,
        revoked,
        ...(revoked ? { authenticated: false, role: 'none', modules: [] } : {}),
      });
    } catch (err: any) {
      console.warn('[access] whoami failed:', String(err && err.message ? err.message : err));
      return res.status(200).json({
        success: false,
        error: 'WHOAMI_FAILED',
        message: String(err && err.message ? err.message : err),
        mode: accessControl.mode,
        claimed: false,
        authenticated: false,
        source: 'none',
        uid: '',
        email: '',
        displayName: '',
        role: 'none',
        branchId: '',
        modules: [],
        revoked: false,
      });
    }
  });

  // فحص سريع: هل جهاز المكتب يعمل، وأي إمكانات يدعمها؟ الواجهة تستخدمه قبل أي زر.
  // نسخة المكتب وساعة تشغيله: التليفون بيعرضهم عشان يبان لو النسخة القديمة
  // لسه شغالة (سيرفر قديم على نفس المنفذ) بدل ما نحزر.
  const HUB_STARTED_AT = new Date().toISOString();
  const HUB_VERSION_INFO = {
    version: String(process.env.LEGALAI_APP_VERSION || '').trim() || 'unknown',
    apiVersion: HUB_API_VERSION,
    startedAt: HUB_STARTED_AT,
    pid: process.pid,
  };

  app.get('/api/health', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    return res.json({
      success: true,
      app: 'legalai-hub',
      apiVersion: HUB_API_VERSION,
      hub: HUB_VERSION_INFO,
      mode: accessControl.mode,
      claimed: hubUsersStore().length > 0,
      capabilities: HUB_CAPABILITIES,
      time: new Date().toISOString(),
    });
  });

  app.get('/api/access/users', (req, res) => {
    const { profile } = hubActorOf(req);
    const users = hubUsersStore().map(publicUser).filter(Boolean);
    if (profile?.role === 'general_manager') return res.json({ success: true, users, mode: accessControl.mode });
    const deviceId = reqDeviceId(req);
    const own = users.filter(
      (u: any) => u.uid === profile?.uid || (deviceId && Array.isArray(u.deviceIds) && u.deviceIds.includes(deviceId))
    );
    return res.json({ success: true, users: own, mode: accessControl.mode });
  });

  app.post('/api/access/claim-owner', (req, res) => {
    const users = hubUsersStore();
    if (users.length > 0) return res.status(409).json({ success: false, error: 'ALREADY_CLAIMED' });
    const deviceId = reqDeviceId(req);
    const user = {
      uid: `user_${crypto.randomBytes(4).toString('hex')}`,
      email: String((req.body && req.body.email) || '').trim(),
      displayName: String((req.body && req.body.displayName) || 'المدير العام').trim(),
      role: 'general_manager',
      branchId: String((req.body && req.body.branchId) || 'main'),
      disabled: false,
      deviceIds: deviceId ? [deviceId] : [],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    users.push(user);
    persistOfficeDbStoreSync();
    return res.json({ success: true, user: publicUser(user) });
  });

  app.post('/api/access/users', (req, res) => {
    const { profile } = hubActorOf(req);
    if (profile?.role !== 'general_manager') {
      return res.status(403).json({ success: false, error: 'FORBIDDEN', message: 'إدارة المستخدمين للمدير العام فقط' });
    }
    const body = (req.body || {}) as any;
    const users = hubUsersStore();
    const uid = String(body.uid || '').trim();
    const email = String(body.email || '').trim().toLowerCase();
    const target = uid
      ? users.find((u: any) => u.uid === uid)
      : email
      ? users.find((u: any) => String(u.email || '').toLowerCase() === email)
      : null;

    if (target) {
      if (target.uid === profile.uid) {
        const roleChange = body.role && body.role !== target.role;
        const branchChange = body.branchId && body.branchId !== target.branchId;
        const disableChange = typeof body.disabled === 'boolean' && body.disabled !== target.disabled;
        if (roleChange || branchChange || disableChange) {
          return res.status(403).json({
            success: false,
            error: 'SELF_CHANGE_DENIED',
            message: 'لا يمكنك تغيير دورك أو فرعك أو حالة حسابك بنفسك',
          });
        }
      }
      if (body.role && !HUB_ROLES.includes(String(body.role))) return res.status(400).json({ success: false, error: 'BAD_ROLE' });
      if (typeof body.displayName === 'string') target.displayName = body.displayName.trim();
      if (typeof body.email === 'string') target.email = body.email.trim().toLowerCase();
      if (body.role) target.role = body.role;
      if (body.branchId) target.branchId = String(body.branchId);
      if (typeof body.disabled === 'boolean') target.disabled = body.disabled;
      if (body.deviceId) {
        const ids = Array.isArray(target.deviceIds) ? target.deviceIds : [];
        if (!ids.includes(String(body.deviceId))) ids.push(String(body.deviceId));
        target.deviceIds = ids;
      }
      target.updatedAt = new Date().toISOString();
      target.updatedBy = profile.uid;
      persistOfficeDbStoreSync();
      return res.json({ success: true, user: publicUser(target) });
    }

    const role = String(body.role || 'assistant_lawyer');
    if (!HUB_ROLES.includes(role)) return res.status(400).json({ success: false, error: 'BAD_ROLE' });
    const created = {
      uid: `user_${crypto.randomBytes(4).toString('hex')}`,
      email,
      displayName: String(body.displayName || '').trim(),
      role,
      branchId: String(body.branchId || 'main'),
      disabled: Boolean(body.disabled),
      deviceIds: body.deviceId ? [String(body.deviceId)] : [],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      updatedBy: profile.uid,
    };
    users.push(created);
    persistOfficeDbStoreSync();
    return res.json({ success: true, user: publicUser(created) });
  });

  // ---------- صلاحيات لكل حساب فوق الدور (المدير العام فقط) ----------
  // body: { modules: string[] | null }  — null يعني الرجوع لافتراضيات الدور.
  app.patch('/api/access/users/:uid/modules', (req, res) => {
    const { profile } = hubActorOf(req);
    if (profile?.role !== 'general_manager') {
      return res.status(403).json({ success: false, error: 'FORBIDDEN', message: 'تعديل الصلاحيات للمدير العام فقط' });
    }
    const uid = String(req.params.uid || '').trim();
    const users = hubUsersStore();
    const target = users.find((u: any) => u.uid === uid);
    if (!target) return res.status(404).json({ success: false, error: 'USER_NOT_FOUND', message: 'الحساب غير موجود.' });
    if (target.role === 'general_manager') {
      return res.status(409).json({
        success: false,
        error: 'GENERAL_MANAGER_UNRESTRICTED',
        message: 'حساب المدير العام غير مقيد، لا يمكن تقييد صلاحياته.',
      });
    }

    const body = (req.body || {}) as any;
    const requested = body.modules;
    const before: string[] = Array.isArray(target.modules) && target.modulesCustom
      ? target.modules.map(String)
      : roleDefaultModules(target.role);

    let after: string[] = before;
    if (requested === null || requested === undefined) {
      // reset to the role defaults
      delete target.modules;
      delete target.modulesCustom;
      after = roleDefaultModules(target.role);
    } else if (Array.isArray(requested)) {
      const valid = requested.map(String).filter((m: string) => HUB_MODULES.includes(m));
      const defaults = roleDefaultModules(target.role);
      const isDefaultSet =
        valid.length === defaults.length && defaults.every((m) => valid.includes(m));
      if (isDefaultSet) {
        delete target.modules;
        delete target.modulesCustom;
        after = defaults;
      } else {
        target.modules = valid;
        target.modulesCustom = true;
        after = valid;
      }
    } else {
      return res.status(400).json({ success: false, error: 'BAD_MODULES' });
    }

    target.updatedAt = new Date().toISOString();
    target.updatedBy = profile.uid;

    const added = after.filter((m) => !before.includes(m));
    const removed = before.filter((m) => !after.includes(m));
    const entry: any = appendAuditEntry('user', 'permissions', uid, 'web');
    entry.actorUid = profile.uid;
    entry.actorName = profile.displayName || profile.email || '';
    entry.targetUid = uid;
    entry.targetName = target.displayName || target.email || '';
    entry.targetRole = target.role;
    entry.added = added;
    entry.removed = removed;
    entry.custom = Boolean(target.modulesCustom);
    persistOfficeDbStoreSync();

    return res.json({
      success: true,
      user: publicUser(target),
      modules: after,
      custom: Boolean(target.modulesCustom),
      added,
      removed,
    });
  });

  // ---------- حذف حساب مستخدم (المدير العام فقط) ----------
  // الحذف يفكّ أجهزة المستخدم ويوقف توكناتها فوراً، ويسجّل في سجل التدقيق من حذف من ومتى.
  app.delete('/api/access/users/:uid', (req, res) => {
    const { profile } = hubActorOf(req);
    if (profile?.role !== 'general_manager') {
      return res.status(403).json({ success: false, error: 'FORBIDDEN', message: 'حذف الحسابات للمدير العام فقط' });
    }
    const uid = String(req.params.uid || '').trim();
    if (!uid) return res.status(400).json({ success: false, error: 'UID_REQUIRED' });
    if (uid === profile.uid) {
      return res.status(403).json({
        success: false,
        error: 'SELF_DELETE_DENIED',
        message: 'لا يمكنك حذف حسابك أنت. حذف حساب المدير العام نفسه غير مسموح.',
      });
    }
    const users = hubUsersStore();
    const target = users.find((u: any) => u.uid === uid);
    if (!target) return res.status(404).json({ success: false, error: 'USER_NOT_FOUND', message: 'الحساب غير موجود.' });
    const gmCount = users.filter((u: any) => u.role === 'general_manager' && !u.disabled).length;
    if (target.role === 'general_manager' && gmCount <= 1) {
      return res.status(409).json({
        success: false,
        error: 'LAST_GENERAL_MANAGER',
        message: 'لا يمكن حذف آخر مدير عام في المكتب.',
      });
    }

    // 1) إيقاف كل أجهزة المستخدم: الجهاز الموقوف لا يمرّر مزامنة ولا whoami.
    const store = ensureStoreInitialized();
    const deviceIds = Array.isArray(target.deviceIds) ? target.deviceIds.map(String) : [];
    const devices = Array.isArray(store.lawyerDevices) ? store.lawyerDevices : [];
    let revokedDevices = 0;
    deviceIds.forEach((deviceId: string) => {
      const idx = devices.findIndex((d: any) => d && d.deviceId === deviceId);
      if (idx >= 0) {
        const current = devices[idx];
        devices[idx] = {
          ...current,
          revokedToken: current.authToken || current.sessionToken || current.revokedToken || null,
          isActive: false,
          status: 'revoked',
          isOnline: false,
          authToken: null,
          sessionToken: null,
          revokedAt: new Date().toISOString(),
        };
        revokedDevices += 1;
      }
    });
    store.lawyerDevices = devices;

    // 2) إخراج الحساب من القائمة.
    store.users = users.filter((u: any) => u.uid !== uid);

    // 3) أثر التدقيق: من حذف من ومتى، ومن أي جهاز.
    const entry: any = appendAuditEntry('user', 'delete', uid, 'web');
    entry.actorUid = profile.uid;
    entry.actorName = profile.displayName || profile.email || '';
    entry.targetUid = uid;
    entry.targetName = target.displayName || target.email || '';
    entry.targetRole = target.role;
    entry.revokedDevices = revokedDevices;
    persistOfficeDbStoreSync();
    console.log('[access] user deleted:', uid, 'by', profile.uid, 'devices revoked:', revokedDevices);

    return res.json({
      success: true,
      deletedUid: uid,
      revokedDevices,
      message: 'تم حذف الحساب وإلغاء أجهزته.',
    });
  });

  app.get('/api/access/branches', (_req, res) => {
    const store = ensureStoreInitialized();
    if (!Array.isArray(store.branches)) store.branches = [{ id: 'main', name: 'الفرع الرئيسي' }];
    res.json({ success: true, branches: store.branches });
  });

  app.post('/api/access/branches', (req, res) => {
    const { profile } = hubActorOf(req);
    if (profile?.role !== 'general_manager') return res.status(403).json({ success: false, error: 'FORBIDDEN' });
    const name = String((req.body && req.body.name) || '').trim();
    if (name.length < 2) return res.status(400).json({ success: false, error: 'BAD_NAME' });
    const store = ensureStoreInitialized();
    if (!Array.isArray(store.branches)) store.branches = [{ id: 'main', name: 'الفرع الرئيسي' }];
    const branch = { id: `br_${crypto.randomBytes(3).toString('hex')}`, name, createdAt: new Date().toISOString() };
    store.branches.push(branch);
    persistOfficeDbStoreSync();
    return res.json({ success: true, branch });
  });

  // ---------- دخول الأجهزة بمسح QR: لا حساب بريد ولا جوجل ----------
  // جهاز المكتب يصدر رمز ربط قصير العمر (QR + كود مكتوب) يحمل الدور والفرع،
  // والجهاز يمسحه فيت bind مباشرة ويستلم توكن المزامنة. الإلغاء من الشاشة يوقف الجهاز.
  const PAIRING_TTL_MS = 60 * 60 * 1000;
  const PAIR_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

  function hubPairingTokens(): any[] {
    const store = ensureStoreInitialized();
    if (!Array.isArray(store.pairingTokens)) store.pairingTokens = [];
    return store.pairingTokens;
  }

  function makePairCode(list: any[]): string {
    const pick = () => PAIR_CODE_ALPHABET[crypto.randomInt(PAIR_CODE_ALPHABET.length)];
    for (let attempt = 0; attempt < 40; attempt++) {
      const code = `${pick()}${pick()}${pick()}-${pick()}${pick()}${pick()}`;
      if (!list.some((t: any) => String(t.code || '').toUpperCase() === code)) return code;
    }
    return `P${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
  }

  /** Every address a phone could use to reach this hub, best first, never 169.254. */
  function hubUrlCandidates(): string[] {
    const store = ensureStoreInitialized();
    const netInfo = detectServerNetworkInterfaces();
    const port = Number(store.meshConfig?.apiPort) || PORT;
    const ips: string[] = [];
    const push = (ip?: string | null) => {
      const value = String(ip || '').trim();
      if (!isUsableHubIPv4(value)) return;
      if (!ips.includes(value)) ips.push(value);
    };
    push(netInfo.defaultRouteIp);
    push(netInfo.dedicatedMeshIp);
    netInfo.allLanInterfaces.forEach((entry) => push(entry.ip));
    netInfo.allMeshInterfaces.forEach((entry) => push(entry.ip));
    push(netInfo.localIp);
    return ips.map((ip) => `http://${ip}:${port}`);
  }

  function hubPublicUrl(): string {
    const candidates = hubUrlCandidates();
    return candidates[0] || `http://127.0.0.1:${PORT}`;
  }

  function hubDeviceRecord(deviceId: string) {
    const store = ensureStoreInitialized();
    const list = Array.isArray(store.lawyerDevices) ? store.lawyerDevices : [];
    return list.find((d: any) => d && d.deviceId === deviceId) || null;
  }

  function hubDeviceRevoked(deviceId: string): boolean {
    const device = hubDeviceRecord(deviceId);
    if (!device) return false;
    if (device.status === 'revoked' || device.isActive === false) return true;
    if (device.blockedUntil && Date.parse(device.blockedUntil) > Date.now()) return true;
    return false;
  }

  // جهاز المكتب نفسه: يربط متصفحه المحلي بالمدير العام بدون أي حساب بريد أو جوجل.
  // مقصور على الاتصال من داخل الجهاز (loopback).
  app.post('/api/access/bind-local-owner', (req, res) => {
    // أول تشغيل (لا حسابات بعد) مسموح من أي وصول، مثل claim-owner تماماً.
    // إعادة ربط جهاز المكتب نفسه بحساب قائم مسموحة من داخل الجهاز فقط.
    const usersCount = hubUsersStore().length;
    if (usersCount > 0 && !isLoopbackRequest(req)) {
      return res.status(403).json({
        success: false,
        error: 'LOCAL_ONLY',
        message: 'ربط هذا المتصفح بالمدير العام متاح من جهاز المكتب نفسه فقط. امسح رمز ربط من شاشة المكتب.',
      });
    }
    const deviceId = reqDeviceId(req);
    if (!deviceId) return res.status(400).json({ success: false, error: 'DEVICE_ID_REQUIRED' });
    const users = hubUsersStore();
    const nowIso = new Date().toISOString();
    let gm = users.find((u: any) => u.role === 'general_manager');
    if (!gm) {
      gm = {
        uid: `user_${crypto.randomBytes(4).toString('hex')}`,
        email: '',
        displayName: String((req.body && req.body.displayName) || 'المدير العام').trim(),
        role: 'general_manager',
        branchId: 'main',
        disabled: false,
        deviceIds: [deviceId],
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      users.push(gm);
    } else {
      const ids = Array.isArray(gm.deviceIds) ? gm.deviceIds.filter((id: string) => id !== deviceId) : [];
      ids.push(deviceId);
      gm.deviceIds = ids;
      gm.disabled = false;
      gm.updatedAt = nowIso;
    }
    persistOfficeDbStoreSync();
    appendAuditEntry('access', 'bind_local_owner', deviceId, 'web');
    return res.json({ success: true, user: publicUser(gm) });
  });

  // ربط جهاز موجود بحساب: الواجهة بتنادي المسار ده من شاشة المستخدمين، وكان
  // مش موجود في المكتب فكان بيرد بصفحة HTML بدل JSON.
  app.post('/api/access/bind-device', (req, res) => {
    try {
      const { profile } = hubActorOf(req);
      if (!profile || !['general_manager', 'branch_manager'].includes(String(profile.role || ''))) {
        return res.status(403).json({ success: false, error: 'FORBIDDEN', message: 'ربط الأجهزة بالحسابات من المدير العام أو مدير الفرع.' });
      }
      const uid = String(req.body?.uid || '').trim();
      const deviceId = String(req.body?.deviceId || '').trim();
      if (!uid || !deviceId) {
        return res.status(400).json({ success: false, error: 'BAD_REQUEST', message: 'الحساب ومعرّف الجهاز مطلوبين.' });
      }
      const users = hubUsersStore();
      const user = users.find((u: any) => u.uid === uid || u.id === uid);
      if (!user) return res.status(404).json({ success: false, error: 'USER_NOT_FOUND', message: 'الحساب غير موجود.' });
      const ids = Array.isArray(user.deviceIds) ? user.deviceIds.filter((d: string) => d !== deviceId) : [];
      ids.push(deviceId);
      user.deviceIds = ids;
      user.updatedAt = new Date().toISOString();

      const store = ensureStoreInitialized();
      const devices: any[] = Array.isArray(store.lawyerDevices) ? store.lawyerDevices : [];
      const device = devices.find((d: any) => d && d.deviceId === deviceId);
      if (device) {
        device.uid = user.uid;
        device.role = user.role;
        device.branchId = user.branchId || 'main';
        device.lawyerId = user.uid;
      }
      persistOfficeDbStoreSync();
      appendAuditEntry('device_binding', 'bind', deviceId, 'manual');
      return res.json({ success: true, user: publicUser(user) });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: 'BIND_FAILED', message: String(err?.message || err) });
    }
  });

  app.post('/api/access/pairing-token', async (req, res) => {
    try {
      const { profile } = hubActorOf(req);
      const isBranchPairingAllowed = Boolean(profile && (profile.role === 'general_manager' || profile.role === 'branch_manager'));
      if (!isBranchPairingAllowed) {
        return res.status(403).json({
          success: false,
          error: 'FORBIDDEN',
          message: 'إصدار رموز الربط للمدير العام أو مدير الفرع.',
        });
      }
      const isBranchScoped = profile?.role === 'branch_manager';
      const body = (req.body || {}) as any;
      const store = ensureStoreInitialized();
      const users = hubUsersStore();
      const wantedUid = String(body.uid || '').trim();
      const wantedEmail = String(body.email || '').trim().toLowerCase();
      const account = wantedUid
        ? users.find((u: any) => u.uid === wantedUid)
        : wantedEmail
        ? users.find((u: any) => String(u.email || '').toLowerCase() === wantedEmail)
        : null;
      if ((wantedUid || wantedEmail) && !account) {
        return res.status(404).json({
          success: false,
          error: 'USER_NOT_FOUND',
          message: 'الحساب غير موجود. أضف المستخدم أولاً ثم أصدر رمز الربط من صفه.',
        });
      }
      // الرمز يتصدر دائماً بدور وفرع الحساب نفسه، فالربط لا يغيّر صلاحيات الحساب.
      const role = String((account && account.role) || body.role || 'assistant_lawyer');
      if (!HUB_ROLES.includes(role)) return res.status(400).json({ success: false, error: 'BAD_ROLE' });
      // مدير الفرع يربط أجهزة فرعه فقط، ولا يصدر رموزاً لمدير عام.
      if (isBranchScoped) {
        if (account && String(account.branchId || 'main') !== String(profile?.branchId || 'main')) {
          return res.status(403).json({
            success: false,
            error: 'FOREIGN_BRANCH',
            message: 'هذا الحساب في فرع آخر. تربط أجهزة فرعك فقط.',
          });
        }
        if (!account && !['assistant_lawyer', 'branch_manager'].includes(role)) {
          return res.status(403).json({
            success: false,
            error: 'ROLE_NOT_ALLOWED',
            message: 'مدير الفرع يصدر رموزاً للمحامين المساعدين أو مديري الفروع فقط.',
          });
        }
      }
      const list = hubPairingTokens();
      const hubUrl = String(body.hubUrl || '').trim() || hubPublicUrl();
      const entry = {
        token: crypto.randomBytes(24).toString('hex'),
        code: makePairCode(list),
        role,
        branchId: String((account && account.branchId) || (isBranchScoped ? profile?.branchId : body.branchId) || 'main'),
        displayName: String((account && account.displayName) || body.displayName || '').trim(),
        email: String((account && account.email) || wantedEmail || '').trim().toLowerCase(),
        uid: (account && account.uid) || '',
        hubUrl,
        createdAt: new Date().toISOString(),
        createdBy: profile.uid,
        expiresAt: new Date(Date.now() + PAIRING_TTL_MS).toISOString(),
        usedAt: null,
        deviceId: null,
        tokenCompact: '',
      };
      store.pairingTokens = [
        entry,
        ...list.filter((t: any) => t && !t.usedAt && Date.parse(t.expiresAt) > Date.now()),
      ].slice(0, 20);
      persistOfficeDbStoreSync();

      // The QR carries the same facts with a compact token (base64url of the same
      // 24 random bytes): fewer modules means it still scans after WhatsApp or a
      // camera shrinks the picture.
      const candidates = [hubUrl, ...hubUrlCandidates().filter((url) => url !== hubUrl)];
      const compactToken = Buffer.from(entry.token, 'hex').toString('base64url');
      entry.tokenCompact = compactToken;
      const payload = {
        proto: 'legalai-pair-v1',
        hub: hubUrl,
        ...(candidates.length > 1 ? { hubCandidates: candidates } : {}),
        token: compactToken,
        code: entry.code,
        role: entry.role,
        branchId: entry.branchId,
        name: entry.displayName,
        expiresAt: entry.expiresAt,
      };
      const qrDataUrl = await QRCode.toDataURL(JSON.stringify(payload), {
        errorCorrectionLevel: 'M',
        margin: 3,
        scale: 14,
        color: { dark: '#0f172a', light: '#ffffff' },
      });
      return res.json({
        success: true,
        pairing: {
          code: entry.code,
          role: entry.role,
          branchId: entry.branchId,
          displayName: entry.displayName,
          email: entry.email,
          uid: entry.uid,
          hubUrl,
          hubCandidates: payload.hubCandidates,
          expiresAt: entry.expiresAt,
        },
        qrDataUrl,
        payload,
      });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err.message });
    }
  });

  app.get('/api/access/pairing-tokens', (req, res) => {
    const { profile } = hubActorOf(req);
    const canPair = Boolean(profile && (profile.role === 'general_manager' || profile.role === 'branch_manager'));
    if (!canPair) {
      return res.status(403).json({ success: false, error: 'FORBIDDEN', message: 'رموز الربط للمدير العام أو مدير الفرع.' });
    }
    const branchFilter = profile?.role === 'branch_manager' ? String(profile.branchId || 'main') : '';
    const active = hubPairingTokens()
      .filter((t: any) => t && !t.usedAt && Date.parse(t.expiresAt) > Date.now())
      .filter((t: any) => !branchFilter || String(t.branchId || 'main') === branchFilter)
      .map((t: any) => ({
        code: t.code,
        role: t.role,
        branchId: t.branchId,
        displayName: t.displayName || '',
        email: t.email || '',
        uid: t.uid || '',
        hubUrl: t.hubUrl || '',
        expiresAt: t.expiresAt,
      }));
    return res.json({ success: true, tokens: active });
  });

  app.delete('/api/access/pairing-tokens/:code', (req, res) => {
    const { profile } = hubActorOf(req);
    const canPair = Boolean(profile && (profile.role === 'general_manager' || profile.role === 'branch_manager'));
    if (!canPair) {
      return res.status(403).json({ success: false, error: 'FORBIDDEN', message: 'رموز الربط للمدير العام أو مدير الفرع.' });
    }
    const store = ensureStoreInitialized();
    const code = String(req.params.code || '').toUpperCase();
    if (profile?.role === 'branch_manager') {
      const own = hubPairingTokens().find((t: any) => String(t.code || '').toUpperCase() === code);
      if (own && String(own.branchId || 'main') !== String(profile.branchId || 'main')) {
        return res.status(403).json({ success: false, error: 'FOREIGN_BRANCH', message: 'هذا الرمز لفرع آخر.' });
      }
    }
    const before = hubPairingTokens().length;
    store.pairingTokens = hubPairingTokens().filter((t: any) => String(t.code || '').toUpperCase() !== code);
    persistOfficeDbStoreSync();
    return res.json({ success: true, removed: before !== store.pairingTokens.length });
  });

  // الجهاز يمسح الرمز فينادي هذا المسار: يربط نفسه ويستلم توكن المزامنة.
  app.post('/api/access/pair-device', (req, res) => {
    try {
      const body = (req.body || {}) as any;
      const deviceId = String(body.deviceId || reqDeviceId(req) || '').trim();
      if (!deviceId) return res.status(400).json({ success: false, error: 'DEVICE_ID_REQUIRED', message: 'معرّف الجهاز مفقود.' });
      const token = String(body.token || '').trim();
      const code = String(body.code || '').trim().toUpperCase();
      if (!token && !code) {
        return res.status(400).json({ success: false, error: 'PAIRING_REQUIRED', message: 'امسح رمز الربط من جهاز المكتب أو اكتب الكود.' });
      }
      const list = hubPairingTokens();
      const entry = list.find(
        (t: any) =>
          (token && (t.token === token || t.tokenCompact === token)) ||
          (code && String(t.code || '').toUpperCase() === code)
      );
      if (!entry) {
        return res.status(404).json({ success: false, error: 'PAIRING_NOT_FOUND', message: 'رمز الربط غير صحيح. اطلب رمزاً جديداً من جهاز المكتب.' });
      }
      if (entry.usedAt) {
        return res.status(409).json({ success: false, error: 'PAIRING_USED', message: 'رمز الربط استُخدم بالفعل. اطلب رمزاً جديداً من جهاز المكتب.' });
      }
      if (Date.parse(entry.expiresAt) < Date.now()) {
        return res.status(410).json({ success: false, error: 'PAIRING_EXPIRED', message: 'انتهت صلاحية رمز الربط. اطلب رمزاً جديداً من جهاز المكتب.' });
      }
      // جهاز ملغى (بعد «فصل الربط») يقدر يرجع بكود جديد من المكتب: الكود نفسه
      // هو إذن المكتب، ومن غيره الجهاز ما يقدرش يعمل أي حاجة. الحظر المؤقت بس
      // هو اللي بيفضل شغال لحد ما ينتهي.
      const existingDeviceRow = hubDeviceRecord(deviceId);
      if (
        existingDeviceRow &&
        existingDeviceRow.blockedUntil &&
        Date.parse(existingDeviceRow.blockedUntil) > Date.now()
      ) {
        return res.status(403).json({
          success: false,
          error: 'DEVICE_TEMPORARILY_BLOCKED',
          message: `هذا الجهاز محظور مؤقتاً حتى ${new Date(existingDeviceRow.blockedUntil).toLocaleString('ar-EG')}.`,
        });
      }
      const wasRevoked = Boolean(
        existingDeviceRow && (existingDeviceRow.status === 'revoked' || existingDeviceRow.isActive === false)
      );

      const users = hubUsersStore();
      const email = String(entry.email || '').trim().toLowerCase();
      const entryUid = String(entry.uid || '').trim();
      let user = entryUid
        ? users.find((u: any) => u.uid === entryUid)
        : email
        ? users.find((u: any) => String(u.email || '').toLowerCase() === email)
        : users.find((u: any) => Array.isArray(u.deviceIds) && u.deviceIds.includes(deviceId));
      const nowIso = new Date().toISOString();
      if (!user) {
        user = {
          uid: `user_${crypto.randomBytes(4).toString('hex')}`,
          email,
          displayName: entry.displayName || 'مستخدم',
          role: entry.role,
          branchId: entry.branchId,
          disabled: false,
          deviceIds: [deviceId],
          createdAt: nowIso,
          updatedAt: nowIso,
          createdVia: 'pairing',
        };
        users.push(user);
      } else {
        // حساب موجود: الربط يضيف الجهاز فقط ولا يغيّر الدور أو الفرع أو حالة الحساب.
        if (!user.displayName && entry.displayName) user.displayName = entry.displayName;
        if (!user.email && email) user.email = email;
        const ids = Array.isArray(user.deviceIds) ? user.deviceIds.filter((id: string) => id !== deviceId) : [];
        ids.push(deviceId);
        user.deviceIds = ids;
        user.updatedAt = nowIso;
      }

      // توكن المزامنة لهذا الجهاز: هو ما يجعل الإلغاء ممكناً.
      const store = ensureStoreInitialized();
      const authToken = crypto.randomBytes(24).toString('hex');
      const device = {
        deviceId,
        // الحساب والدور والفرع محفوظين على الجهاز نفسه: ده اللي بيخلي المكتب
        // يعرف صلاحيات الجهاز بعد كده من غير ما يدوّر في مكان تاني.
        uid: user.uid,
        role: user.role,
        branchId: user.branchId || 'main',
        lawyerId: user.uid,
        lawyerName: user.displayName || 'مستخدم',
        deviceName: String(body.deviceName || '').trim() || `جهاز ${user.displayName || ''}`.trim(),
        meshIp: String(body.meshIp || '').trim(),
        authToken,
        sessionToken: authToken,
        revokedToken: null,
        isActive: true,
        status: 'active',
        isOnline: false,
        pairedAt: nowIso,
        lastSyncAt: null,
        revokedAt: null,
        blockedUntil: null,
        blockedAt: null,
        blockReason: null,
        pairedVia: 'qr',
      };
      // ربط جديد لنفس الحساب: الصفوف القديمة اللي ما سجلتش ولا مزامنة ناجحة
      // ولسه غير مفعّلة هي بقايا محاولات فاشلة، بتتشال عشان المكتب ما يتكومش
      // بصفوف ميتة لنفس الهاتف. الصفوف الملغاة أو المحظورة بتفضل زي ما هي.
      const previousRows = (Array.isArray(store.lawyerDevices) ? store.lawyerDevices : []).filter((d: any) => {
        if (!d || d.deviceId === deviceId) return false;
        const sameAccount = String(d.uid || d.lawyerId || '') === String(user.uid || '');
        const neverSynced = !d.lastSyncAt;
        const dead = d.isActive === false || d.status === 'inactive' || d.status === 'pending' || !d.status;
        const revoked = d.revokedAt || d.status === 'revoked' || d.status === 'blocked';
        return !(sameAccount && neverSynced && dead && !revoked);
      });
      store.lawyerDevices = [device, ...previousRows];

      entry.usedAt = nowIso;
      entry.deviceId = deviceId;
      persistOfficeDbStoreSync();
      appendAuditEntry('device_pairing', wasRevoked ? 'repair_after_revoke' : 'pair', deviceId, 'qr');

      return res.json({
        success: true,
        deviceToken: authToken,
        hubUrl: entry.hubUrl || hubPublicUrl(),
        profile: publicUser(user),
      });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err.message });
    }
  });

  // إلغاء ربط جهاز: يفكّ الارتباط بالحساب ويوقف توكنه.
  app.delete('/api/access/devices/:deviceId', (req, res) => {
    const { profile } = hubActorOf(req);
    const canPair = Boolean(profile && (profile.role === 'general_manager' || profile.role === 'branch_manager'));
    // الجهاز نفسه يقدر يفصل ربطه (المستخدم بيضغط «فصل الربط» على التليفون)،
    // مش بس المدير العام ومدير الفرع.
    const isSelfUnpair =
      Boolean(profile) && reqDeviceId(req) === String(req.params.deviceId || '').trim();
    if (!canPair && !isSelfUnpair) {
      return res.status(403).json({ success: false, error: 'FORBIDDEN', message: 'إلغاء ربط الأجهزة للمدير العام أو مدير الفرع.' });
    }
    const store = ensureStoreInitialized();
    const deviceId = String(req.params.deviceId || '').trim();
    if (!deviceId) return res.status(400).json({ success: false, error: 'DEVICE_ID_REQUIRED' });
    if (profile?.role === 'branch_manager') {
      const owner = hubUsersStore().find(
        (u: any) => Array.isArray(u.deviceIds) && u.deviceIds.includes(deviceId)
      );
      if (owner && String(owner.branchId || 'main') !== String(profile.branchId || 'main')) {
        return res.status(403).json({ success: false, error: 'FOREIGN_BRANCH', message: 'هذا الجهاز في فرع آخر.' });
      }
    }
    const users = hubUsersStore();
    users.forEach((u: any) => {
      if (Array.isArray(u.deviceIds) && u.deviceIds.includes(deviceId)) {
        u.deviceIds = u.deviceIds.filter((id: string) => id !== deviceId);
        u.updatedAt = new Date().toISOString();
      }
    });
    const list = Array.isArray(store.lawyerDevices) ? store.lawyerDevices : [];
    const idx = list.findIndex((d: any) => d && d.deviceId === deviceId);
    if (idx >= 0) {
      const current = list[idx];
      list[idx] = {
        ...current,
        revokedToken: current.authToken || current.sessionToken || current.revokedToken || null,
        isActive: false,
        status: 'revoked',
        isOnline: false,
        authToken: null,
        sessionToken: null,
        revokedAt: new Date().toISOString(),
      };
      store.lawyerDevices = list;
    }
    persistOfficeDbStoreSync();
    appendAuditEntry('device_pairing', 'revoke', deviceId, 'web');
    return res.json({ success: true, deviceId, revoked: true });
  });

  // ---------- ترحيل الفروع لمرة واحدة ----------
  // السجلات التي أُنشئت قبل وجود حقل الفرع تُربط بالفرع الرئيسي، ويُحفظ تقرير
  // بالعدد لكل مجموعة. يعمل تلقائياً عند أول تشغيل، ويمكن إعادته من الشاشة.
  const BRANCH_MIGRATION_FLAG = 'branchMigrationV1';
  const MIGRATION_COLLECTIONS = [
    'clients',
    'cases',
    'sessions',
    'hearings',
    'documents',
    'archive',
    'executions',
    'borrowings',
    'notes',
    'notebook_notes',
    'legal_actions',
    'document_loans',
    'financeTransactions',
    'reviewCases',
    'audio_notes',
  ];

  let branchMigrationRunning = false;

  // ==========================================================================
  // حذف سجلات التجربة التي وافق المستخدم على حذفها (١٤ ديسمبر ٢٠٢٦):
  //   ٣ موكلين باسم «موكل من التليفون» و٣ قضايا برقم 9001/2026.
  // المطابقة ضيقة بالاسم والرقم فقط (مفيش أي مطابقة جزئية على بيانات حقيقية)،
  // والحذف بيتم بالطريقة المعتادة: soft delete + tombstone عشان ينتشر للهاتف
  // ولنسخة المساعد في أول مزامنة. بيشتغل مرة واحدة لكل مخزن.
  // ==========================================================================
  function normalizeArabicLabel(value: unknown): string {
    return String(value || '')
      .replace(/[\u0640\u200f\u200e]/g, '')
      .replace(/\s+/g, ' ')
      .trim();
  }

  const PURGE_TEST_CLIENT_NAME = normalizeArabicLabel('موكل من التليفون');
  const PURGE_TEST_CASE_NO = normalizeArabicLabel('9001/2026');

  function isApprovedTestCaseNo(rawNo: unknown): boolean {
    const normalized = normalizeArabicLabel(rawNo).replace(/\s*\/\s*/g, '/');
    if (normalized === PURGE_TEST_CASE_NO) return true;
    return /^9001\s*(?:\/|لسنة\s*)\s*2026$/.test(normalized);
  }

  function purgeApprovedTestRecords(store: any): Record<string, number> {
    const counts: Record<string, number> = { clients: 0, cases: 0, sessions: 0, notes: 0, executions: 0, documents: 0 };
    const deletes: Record<string, { id: string; type: string }> = {};

    const clients = Array.isArray(store.clients) ? store.clients : [];
    const testClientIds = new Set<string>();
    for (const client of clients) {
      if (!client || client.isDeleted || client.is_deleted) continue;
      if (normalizeArabicLabel(client.name) !== PURGE_TEST_CLIENT_NAME) continue;
      const id = String(client.id || '').trim();
      if (!id) continue;
      testClientIds.add(id);
      deletes[id] = { id, type: 'client' };
      counts.clients++;
    }

    const cases = Array.isArray(store.cases) ? store.cases : [];
    const testCaseIds = new Set<string>();
    const testCaseNos = new Set<string>();
    for (const caseRow of cases) {
      if (!caseRow || caseRow.isDeleted || caseRow.is_deleted) continue;
      const no = String(caseRow.no || caseRow.case_no || '');
      if (!isApprovedTestCaseNo(no)) continue;
      const id = String(caseRow.id || '').trim();
      if (!id) continue;
      testCaseIds.add(id);
      testCaseNos.add(normalizeArabicLabel(no).replace(/\s*\/\s*/g, '/'));
      deletes[id] = { id, type: 'case' };
      counts.cases++;
    }

    if (testCaseIds.size === 0 && testClientIds.size === 0) return counts;

    const linkedCollections: Array<{ key: string; type: string; countKey: string }> = [
      { key: 'sessions', type: 'session', countKey: 'sessions' },
      { key: 'hearings', type: 'session', countKey: 'sessions' },
      { key: 'notes', type: 'note', countKey: 'notes' },
      { key: 'executions', type: 'execution', countKey: 'executions' },
      { key: 'documents', type: 'document', countKey: 'documents' },
    ];

    for (const collection of linkedCollections) {
      const rows = Array.isArray(store[collection.key]) ? store[collection.key] : [];
      for (const row of rows) {
        if (!row || row.isDeleted || row.is_deleted) continue;
        const id = String(row.id || '').trim();
        if (!id || deletes[id]) continue;
        const caseId = String(row.caseId || row.case_id || '').trim();
        const caseNo = normalizeArabicLabel(row.caseNo || row.case_no || row.no || '').replace(/\s*\/\s*/g, '/');
        const belongsToTestCase = (caseId && testCaseIds.has(caseId)) || (caseNo && testCaseNos.has(caseNo));
        const belongsToTestClient = testClientIds.size > 0 && testClientIds.has(String(row.clientId || row.client_id || '').trim());
        if (!belongsToTestCase && !belongsToTestClient) continue;
        deletes[id] = { id, type: collection.type };
        counts[collection.countKey] = (counts[collection.countKey] || 0) + 1;
      }
    }

    if (Object.keys(deletes).length === 0) return counts;
    applyDeletedIdsToStore(store, deletes);
    return counts;
  }

  function stampUntaggedBranches(store: any, targetBranch = 'main') {
    const counts: Record<string, number> = {};
    let total = 0;
    for (const key of MIGRATION_COLLECTIONS) {
      const rows = Array.isArray(store[key]) ? store[key] : null;
      if (!rows) continue;
      let stamped = 0;
      store[key] = rows.map((row: any) => {
        if (row && typeof row === 'object' && !row.branchId) {
          stamped++;
          return { ...row, branchId: targetBranch };
        }
        return row;
      });
      if (stamped > 0) {
        counts[key] = stamped;
        total += stamped;
      }
    }
    const report = {
      at: new Date().toISOString(),
      targetBranch,
      total,
      counts,
    };
    (store as any)[BRANCH_MIGRATION_FLAG] = report;
    return report;
  }

  function migrateUntaggedBranches(targetBranch = 'main') {
    const store = ensureStoreInitialized();
    if (branchMigrationRunning) return (store as any)[BRANCH_MIGRATION_FLAG] || { at: new Date().toISOString(), targetBranch, total: 0, counts: {} };
    branchMigrationRunning = true;
    try {
      const report = stampUntaggedBranches(store, targetBranch);
      if (report.total > 0) {
        persistOfficeDbStoreSync();
        console.log('[branch-migration] stamped', report.total, 'records ->', targetBranch, JSON.stringify(report.counts));
      }
      return report;
    } finally {
      branchMigrationRunning = false;
    }
  }

  function ensureBranchMigration() {
    const store = ensureStoreInitialized();
    if ((store as any)[BRANCH_MIGRATION_FLAG]) return (store as any)[BRANCH_MIGRATION_FLAG];
    return migrateUntaggedBranches('main');
  }

  app.get('/api/access/branch-migration', (req, res) => {
    const { profile } = hubActorOf(req);
    if (profile?.role !== 'general_manager') return res.status(403).json({ success: false, error: 'FORBIDDEN' });
    const store = ensureStoreInitialized();
    return res.json({ success: true, report: (store as any)[BRANCH_MIGRATION_FLAG] || null });
  });

  app.post('/api/access/migrate-branches', (req, res) => {
    const { profile } = hubActorOf(req);
    if (profile?.role !== 'general_manager') return res.status(403).json({ success: false, error: 'FORBIDDEN' });
    const targetBranch = String((req.body && req.body.branchId) || 'main');
    return res.json({ success: true, report: migrateUntaggedBranches(targetBranch) });
  });

  // ---------- قائمة التعارضات: المدير العام هو من يحسم ----------
  app.get('/api/access/conflicts', (req, res) => {
    const { profile } = hubActorOf(req);
    if (profile?.role !== 'general_manager') return res.status(403).json({ success: false, error: 'FORBIDDEN' });
    const store = ensureStoreInitialized();
    const conflicts = Array.isArray(store.pendingConflicts) ? store.pendingConflicts : [];
    return res.json({ success: true, conflicts });
  });

  app.post('/api/access/conflicts/resolve', (req, res) => {
    const { profile, deviceId } = hubActorOf(req);
    if (profile?.role !== 'general_manager') return res.status(403).json({ success: false, error: 'FORBIDDEN' });
    const body = (req.body || {}) as any;
    const id = String(body.id || '').trim();
    const decision = body.decision === 'incoming' ? 'incoming' : body.decision === 'existing' ? 'existing' : null;
    if (!id || !decision) return res.status(400).json({ success: false, error: 'MISSING_FIELDS' });
    const store = ensureStoreInitialized();
    const list = Array.isArray(store.pendingConflicts) ? store.pendingConflicts : [];
    const conflict = list.find((c: any) => c.id === id);
    if (!conflict) return res.status(404).json({ success: false, error: 'CONFLICT_NOT_FOUND' });

    const { winner, loser } = resolveConflict(conflict, decision, { uid: profile.uid, deviceId: deviceId || '' });
    const collection = String(conflict.collection || '');
    const rows = Array.isArray(store[collection]) ? store[collection] : [];
    const idx = rows.findIndex((row: any) => row && String(row.id) === String(conflict.recordId));
    if (idx >= 0) rows[idx] = winner;
    else rows.push(winner);
    store[collection] = rows;
    if (collection === 'sessions') store.hearings = rows;

    store.pendingConflicts = list.filter((c: any) => c.id !== id);
    const auditEntry: any = {
      kind: 'conflict-resolution',
      collection,
      id: conflict.recordId,
      at: new Date().toISOString(),
      deviceId: conflict.deviceId,
      reason: conflict.reason,
      decision,
      approvedBy: profile.uid,
      approvedByEmail: profile.email || '',
      approvedByDevice: deviceId || '',
      winner: { version: recordVersion(winner), updatedAt: recordTime(winner) },
      loser,
    };
    store.auditLog = appendAuditLog(store.auditLog as any, [auditEntry as any]);
    persistOfficeDbStoreSync();
    return res.json({ success: true, applied: decision, record: winner, pending: store.pendingConflicts.length });
  });


  registerJudicialAiRoutes(app);

  app.use((req, res, next) => {
    // لا تطمس الأصل الذي سمحنا به أعلاه: المتصفح يرفض الرد لو رجع له
    // Access-Control-Allow-Origin مكرر أو * مع credentials.
    if (!res.getHeader('Access-Control-Allow-Origin')) {
      res.setHeader('Access-Control-Allow-Origin', '*');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
      res.setHeader(
        'Access-Control-Allow-Headers',
        'Content-Type, Authorization, X-Device-Id, X-LegalAI-Device-Id, X-Device-Token, X-Session-Token, X-Auth-Token, X-Lawyer-Id, X-Chunk-SHA256'
      );
    }
    if (req.method === 'OPTIONS') {
      return res.sendStatus(204);
    }
    next();
  });

  // API Route: Health check & Mesh VPN Discovery Ping
  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok', time: new Date().toISOString() });
  });

  app.get(['/api/p2p/ping', '/api/mesh/ping', '/api/sync/ping'], (req, res) => {
    const netInfo = detectServerNetworkInterfaces();
    const cfg = officeDbStore?.meshConfig || {};

    const token = extractBearerTokenFromReq(req);
    const deviceId = String(
      req.headers['x-legalai-device-id'] || req.headers['x-device-id'] || req.query?.device_id || ''
    ).trim();
    const lawyerId = String(req.headers['x-lawyer-id'] || req.query?.lawyer_id || '').trim();
    if (token || deviceId || lawyerId) {
      const auth = authenticateMeshReq(req, { requireToken: Boolean(token) });
      if (!auth.valid) {
        return res.status(auth.statusCode || 401).json({
          success: false,
          status: auth.accessStatus === 'blocked' ? 'blocked' : 'revoked',
          authorized: false,
          access_status: auth.accessStatus || 'revoked',
          error: auth.error,
          message: auth.message,
          blocked_until: auth.blockedUntil || null,
          block_reason: auth.blockReason || null,
          office_id: 'legalai_master_office',
          office_name: cfg.officeName || 'المكتب القانوني الرئيسي - LegalAI Pro',
          timestamp: new Date().toISOString(),
        });
      }
    }

    res.json({
      status: 'online',
      authorized: true,
      access_status: 'active',
      proto: 'legalai-mesh-v1',
      office_id: 'legalai_master_office',
      office_name: cfg.officeName || 'المكتب القانوني الرئيسي - LegalAI Pro',
      mesh_ip: cfg.meshIp || netInfo.dedicatedMeshIp || netInfo.meshIp || '100.64.0.1',
      port: cfg.port || 5050,
      proxy_port: PORT,
      require_approval: cfg.requireApproval !== false,
      timestamp: new Date().toISOString(),
    });
  });

  // Local/Office synchronization store with persistent disk backup
  const DATA_DIR = (() => {
    const fromEnv = String(process.env.LEGALAI_DATA_DIR || '').trim();
    const target = fromEnv || process.cwd();
    try {
      fs.mkdirSync(target, { recursive: true });
      return target;
    } catch (err) {
      console.warn('[store] data dir not writable, falling back to cwd:', String(err));
      return process.cwd();
    }
  })();
  const DB_STORAGE_PATH = path.join(DATA_DIR, '.office_sync_db.json');
  let officeDbStore: any = null;

  try {
    if (fs.existsSync(DB_STORAGE_PATH)) {
      const saved = fs.readFileSync(DB_STORAGE_PATH, 'utf-8');
      officeDbStore = JSON.parse(saved);
      console.log('✅ Loaded persistent office sync DB from disk:', officeDbStore?.updated_at);
    }
  } catch (err) {
    console.warn('Could not read persistent office sync db:', err);
  }

  const STORE_COLLECTION_KEYS = [
    'cases',
    'clients',
    'sessions',
    'hearings',
    'archive',
    'documents',
    'executions',
    'borrowings',
    'notes',
    'audio_notes',
    'financeTransactions',
    'reviewCases',
  ];

  const TOMBSTONE_TYPE_TO_ANDROID: Record<string, string> = {
    client: 'client',
    case: 'case',
    session: 'session',
    archive: 'archive',
    document: 'document',
    execution: 'legal_action',
    borrow: 'document_loan',
    note: 'notebook_note',
    audio_note: 'audio_note',
    expense: 'field_expense',
    field_expense: 'field_expense',
    finance: 'field_expense',
  };

  const WEB_TRANSFER_ROOT = path.resolve(process.cwd(), '.p2p_file_transfers');
  const WEB_FILE_TRANSFER_CHUNK_BYTES = 4 * 1024 * 1024;
  const WEB_MAX_INLINE_SYNC_FILE_BYTES = 8 * 1024 * 1024;
  const WEB_MAX_TRANSFER_FILE_BYTES = 512 * 1024 * 1024;
  const webDownloadTransfers = new Map<string, any>();

  function safeWebTransferId(value: unknown): string {
    const id = String(value || '').trim();
    return /^[a-f0-9-]{32,36}$/i.test(id) ? id : '';
  }

  function safeConfinedTransferPath(...parts: string[]): string {
    const resolved = path.resolve(WEB_TRANSFER_ROOT, ...parts);
    if (!resolved.startsWith(WEB_TRANSFER_ROOT + path.sep)) {
      throw new Error('INVALID_TRANSFER_PATH');
    }
    return resolved;
  }

  function readWebTransferManifest(id: string) {
    const safeId = safeWebTransferId(id);
    if (!safeId) return null;
    try {
      const target = safeConfinedTransferPath('incoming', safeId, 'manifest.json');
      return JSON.parse(fs.readFileSync(target, 'utf8'));
    } catch {
      return null;
    }
  }

  function writeWebTransferManifest(id: string, manifest: any) {
    const safeId = safeWebTransferId(id);
    if (!safeId) throw new Error('INVALID_TRANSFER_ID');
    const dir = safeConfinedTransferPath('incoming', safeId);
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    const target = safeConfinedTransferPath('incoming', safeId, 'manifest.json');
    const temp = `${target}.tmp`;
    fs.writeFileSync(temp, JSON.stringify(manifest), { mode: 0o600 });
    fs.renameSync(temp, target);
  }

  function withInlineWebFilePayload(record: any) {
    if (!record || typeof record !== 'object') return record;
    const existingPayload = String(record.compressed_base64 || record.compressedBase64 || '');
    if (existingPayload) {
      const match = /^data:([^;,]+);base64,([\s\S]*)$/i.exec(existingPayload);
      const encoded = match ? match[2] : existingPayload;
      const estimatedBytes = Math.floor((encoded.length * 3) / 4);
      if (estimatedBytes <= WEB_MAX_INLINE_SYNC_FILE_BYTES) return record;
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
      const estimatedBytes = Math.floor((dataUrl[2].length * 3) / 4);
      if (estimatedBytes > WEB_MAX_INLINE_SYNC_FILE_BYTES) {
        return {
          ...record,
          mime_type: record.mime_type || dataUrl[1],
          compressed_base64: '',
          _pending_transfer_base64: dataUrl[2],
          file_size_bytes: estimatedBytes,
        };
      }
    }
    return record;
  }

  async function attachOutboundWebFileTransfers(data: any, deviceId: string) {
    for (const [id, entry] of webDownloadTransfers) {
      if (entry.expires_at < Date.now()) webDownloadTransfers.delete(id);
    }
    const collections = ['archive', 'documents', 'audio_notes'];
    for (const collection of collections) {
      const list = Array.isArray(data[collection]) ? data[collection] : [];
      for (let i = 0; i < list.length; i++) {
        const record = list[i];
        if (!record || record.compressed_base64 || record.compressedBase64) continue;
        let candidate = '';
        if (record._pending_transfer_base64) {
          const estimated = Math.floor((String(record._pending_transfer_base64).length * 3) / 4);
          if (!estimated || estimated > WEB_MAX_TRANSFER_FILE_BYTES) continue;
          const bytes = Buffer.from(String(record._pending_transfer_base64), 'base64');
          if (!bytes.length || bytes.length > WEB_MAX_TRANSFER_FILE_BYTES) continue;
          const sha = crypto.createHash('sha256').update(bytes).digest('hex');
          const mime = String(record.mime_type || record.mimeType || '');
          const ext = path.extname(String(record.file_name || record.fileName || '')).replace(/[^.a-zA-Z0-9]/g, '').slice(0, 12) ||
            ({
              'application/pdf': '.pdf',
              'image/jpeg': '.jpg',
              'image/png': '.png',
              'audio/mp4': '.m4a',
              'audio/mpeg': '.mp3',
              'audio/wav': '.wav',
              'audio/ogg': '.ogg',
            }[mime.toLowerCase()] || '.bin');
          const exportDir = safeConfinedTransferPath('exports');
          fs.mkdirSync(exportDir, { recursive: true, mode: 0o700 });
          candidate = safeConfinedTransferPath('exports', `${sha}${ext}`);
          if (!fs.existsSync(candidate)) {
            await fs.promises.writeFile(candidate, bytes, { mode: 0o600 });
          }
        } else {
          const rawCandidate = String(record.file_path || record.filePath || '');
          if (rawCandidate && !/^(https?:|content:|file:|data:|\/data\/)/i.test(rawCandidate)) {
            const resolvedCand = path.resolve(rawCandidate);
            if (resolvedCand.startsWith(WEB_TRANSFER_ROOT + path.sep)) {
              candidate = resolvedCand;
            }
          }
        }
        if (!candidate) continue;
        try {
          const stat = await fs.promises.stat(candidate);
          if (!stat.isFile() || stat.size <= WEB_MAX_INLINE_SYNC_FILE_BYTES || stat.size > WEB_MAX_TRANSFER_FILE_BYTES) continue;
          const hash = crypto.createHash('sha256');
          const chunkHashes: string[] = [];
          let chunk = Buffer.alloc(0);
          for await (const part of fs.createReadStream(candidate)) {
            const bufPart = Buffer.isBuffer(part) ? part : Buffer.from(part);
            hash.update(bufPart);
            chunk = chunk.length ? Buffer.concat([chunk, bufPart]) : bufPart;
            while (chunk.length >= WEB_FILE_TRANSFER_CHUNK_BYTES) {
              const current = chunk.subarray(0, WEB_FILE_TRANSFER_CHUNK_BYTES);
              chunkHashes.push(crypto.createHash('sha256').update(current).digest('hex'));
              chunk = chunk.subarray(WEB_FILE_TRANSFER_CHUNK_BYTES);
            }
          }
          if (chunk.length) chunkHashes.push(crypto.createHash('sha256').update(chunk).digest('hex'));
          const sha = hash.digest('hex');
          const uuid = String(record.uuid || record.id || '');
          const rawHex = crypto.createHash('sha256').update(`${collection}:${uuid}:${sha}`).digest('hex').slice(0, 32);
          const transferId = `${rawHex.slice(0, 8)}-${rawHex.slice(8, 12)}-${rawHex.slice(12, 16)}-${rawHex.slice(16, 20)}-${rawHex.slice(20, 32)}`;
          const mime = record.mime_type || record.mimeType || 'application/octet-stream';
          webDownloadTransfers.set(transferId, {
            file_path: candidate,
            device_id: deviceId,
            size_bytes: stat.size,
            sha256: sha,
            chunk_size: WEB_FILE_TRANSFER_CHUNK_BYTES,
            chunk_count: chunkHashes.length,
            chunk_hashes: chunkHashes,
            expires_at: Date.now() + 24 * 60 * 60 * 1000,
          });
          const { _pending_transfer_base64, ...cleanRecord } = record;
          list[i] = {
            ...cleanRecord,
            file_path: path.basename(candidate),
            compressed_base64: '',
            file_transfer_id: transferId,
            file_sha256: sha,
            file_chunk_size: WEB_FILE_TRANSFER_CHUNK_BYTES,
            file_chunk_count: chunkHashes.length,
            file_size_bytes: stat.size,
            file_name: path.basename(candidate),
            mime_type: mime,
          };
        } catch {
          // Keep record metadata safely.
        }
      }
    }
    return data;
  }

  function resolveIncomingWebFileTransfers(data: any, deviceId: string) {
    if (!data || typeof data !== 'object') return data;
    const copy = { ...data };
    const filePathByRecord = new Map<string, string>();
    for (const collection of ['archive', 'documents', 'audio_notes', 'audioNotes']) {
      if (!Array.isArray(copy[collection])) continue;
      copy[collection] = copy[collection].map((record: any) => {
        const id = safeWebTransferId(record && (record.file_transfer_id || record.fileTransferId));
        if (!id) return record;
        const manifest = readWebTransferManifest(id);
        const uuid = String(record.uuid || record.id || record.record_uuid || '');
        if (!manifest || !manifest.completed || manifest.device_id !== deviceId || manifest.record_uuid !== uuid || !fs.existsSync(manifest.completed_path)) {
          throw { status: 409, error: 'FILE_TRANSFER_NOT_COMMITTED', message: 'لا يمكن اعتماد السجل قبل اكتمال نقل الملف والتحقق منه.' };
        }
        const safeCommittedPath = path.resolve(manifest.completed_path);
        let dataUrl = '';
        try {
          if (manifest.size_bytes <= 16 * 1024 * 1024 && safeCommittedPath.startsWith(WEB_TRANSFER_ROOT + path.sep)) {
            const b64 = fs.readFileSync(safeCommittedPath).toString('base64');
            dataUrl = `data:${manifest.mime_type || 'application/octet-stream'};base64,${b64}`;
          }
        } catch {}
        filePathByRecord.set(uuid, safeCommittedPath);
        return {
          ...record,
          file_path: safeCommittedPath,
          file_url: dataUrl || safeCommittedPath,
          uri_string: '',
          compressed_base64: dataUrl ? dataUrl.split(',')[1] || '' : '',
          file_size_bytes: manifest.size_bytes,
          mime_type: manifest.mime_type,
        };
      });
    }
    if (filePathByRecord.size && Array.isArray(copy.queue)) {
      copy.queue = copy.queue.map((item: any) => {
        const payload = item && (item.payload || item.json_payload || item.jsonPayload);
        let parsed = payload;
        if (typeof parsed === 'string') {
          try { parsed = JSON.parse(parsed); } catch { parsed = null; }
        }
        if (!parsed || typeof parsed !== 'object') return item;
        const recordId = String(parsed.uuid || parsed.id || item.record_uuid || item.recordUuid || '');
        const filePath = filePathByRecord.get(recordId);
        if (!filePath) return item;
        const patchedPayload = { ...parsed, file_path: filePath, file_url: filePath, uri_string: '', compressed_base64: '' };
        return item.payload !== undefined ? { ...item, payload: patchedPayload } : { ...item, json_payload: JSON.stringify(patchedPayload) };
      });
    }
    return copy;
  }

  function extractTypedDeletionsFromPayload(incomingData: any = {}): Array<[string, { id: string; type: string; deletedAt: string; updatedAt: any }]> {
    const entries: Array<[string, { id: string; type: string; deletedAt: string; updatedAt: any }]> = [];
    if (!incomingData || typeof incomingData !== 'object') return entries;
    const now = new Date().toISOString();
    const typeMap: Record<string, string> = {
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
    const pushItem = (item: any, fallbackType?: string) => {
      if (!item) return;
      if (typeof item === 'string') {
        const clean = item.trim();
        if (clean) entries.push([clean, { id: clean, type: fallbackType || 'record', deletedAt: now, updatedAt: now }]);
        return;
      }
      if (typeof item === 'object') {
        const targetId = String(item.uuid || item.record_uuid || item.id || '').trim();
        if (!targetId) return;
        const rawEntity = String(item.entity_name || item.entity || item.table || item.type || fallbackType || 'record').trim().toLowerCase();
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

    const typedArrays: Array<[string, string | undefined]> = [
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
        incomingData[key].forEach((item: any) => pushItem(item, fallbackType));
      }
    }

    const rawMap = incomingData.deletedIds || incomingData.tombstones;
    if (rawMap && typeof rawMap === 'object') {
      if (Array.isArray(rawMap)) {
        rawMap.forEach((item: any) => pushItem(item, 'record'));
      } else {
        Object.entries(rawMap).forEach(([k, v]: [string, any]) => {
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

  function buildTypedDeletedBuckets(store: any, deletedMap: Record<string, string>) {
    const tombstones = store?.tombstones || {};
    const buckets: Record<string, any[]> = {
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
      deleted_uuids: [],
    };
    const scopedDeletedIds: Record<string, string> = {};
    const scopedTombstones: Record<string, any> = {};
    const deletions = Object.entries(deletedMap).flatMap(([id, ts]) => {
      const tomb = tombstones[id];
      const desktopType = tomb && typeof tomb === 'object' ? tomb.type : '';
      const androidType = TOMBSTONE_TYPE_TO_ANDROID[desktopType];
      // Financial records are one-way Android -> office; unknown tombstones
      // must not be treated as broad delete commands on the receiving device.
      if (!androidType || androidType === 'field_expense' || androidType === 'field_expenses') return [];
      const deletedAt = typeof ts === 'string' ? ts : toIsoTimestamp(ts);
      const entry = { id, uuid: id, type: androidType, deleted_at: deletedAt };
      scopedDeletedIds[id] = deletedAt;
      if (tomb && typeof tomb === 'object') scopedTombstones[id] = tomb;
      buckets.deleted_uuids.push(id);
      if (androidType === 'case') buckets.deleted_cases.push(entry);
      else if (androidType === 'session') {
        buckets.deleted_sessions.push(entry);
        buckets.deleted_hearings.push(entry);
      } else if (androidType === 'client') buckets.deleted_clients.push(entry);
      else if (androidType === 'document') buckets.deleted_documents.push(entry);
      else if (androidType === 'archive') buckets.deleted_archive.push(entry);
      else if (androidType === 'audio_note') buckets.deleted_audio_notes.push(entry);
      else if (androidType === 'legal_action') buckets.deleted_legal_actions.push(entry);
      else if (androidType === 'document_loan') buckets.deleted_document_loans.push(entry);
      else if (androidType === 'notebook_note') buckets.deleted_notebook_notes.push(entry);
      return [entry];
    });
    return { ...buckets, deletions, deletedIds: scopedDeletedIds, tombstones: scopedTombstones };
  }

  function extractDeletedIdsMap(store: any, sinceMs = 0): Record<string, string> {
    const out: Record<string, string> = {};
    const recordTs = (id: string, rawTs: unknown) => {
      if (!id || !rawTs) return;
      const ms = toEpochMs(rawTs, 0);
      if (ms <= 0) return;
      const iso = toIsoTimestamp(ms);
      if (sinceMs > 0 && ms <= sinceMs) return;
      const prevMs = out[id] ? toEpochMs(out[id], 0) : 0;
      if (ms >= prevMs) {
        out[id] = iso;
      }
    };

    const rawMap = store?.deletedIds;
    if (rawMap && typeof rawMap === 'object') {
      for (const [id, rawVal] of Object.entries(rawMap)) {
        if (!id || !rawVal) continue;
        const ts =
          typeof rawVal === 'string'
            ? rawVal
            : ((rawVal as any).deletedAt || (rawVal as any).deleted_at || (rawVal as any).updatedAt || (rawVal as any).updated_at);
        recordTs(id, ts);
      }
    }

    const rawTombs = store?.tombstones;
    if (rawTombs && typeof rawTombs === 'object') {
      for (const [id, rawVal] of Object.entries(rawTombs)) {
        if (!id || !rawVal) continue;
        const ts =
          typeof rawVal === 'string'
            ? rawVal
            : ((rawVal as any).deletedAt || (rawVal as any).deleted_at || (rawVal as any).updatedAt || (rawVal as any).updated_at);
        recordTs(id, ts);
      }
    }

    for (const key of STORE_COLLECTION_KEYS) {
      const list = store?.[key];
      if (!Array.isArray(list)) continue;
      for (const rec of list) {
        if (rec && rec.id && (rec.isDeleted === true || rec.is_deleted === true)) {
          recordTs(String(rec.id), rec.deletedAt || rec.deleted_at || rec.updatedAt || rec.updated_at || Date.now());
        }
      }
    }
    return out;
  }

  function applyDeletedIdsToStore(store: any, incomingDeletes: any): { appliedIds: string[]; deletedMap: Record<string, string> } {
    if (!store.deletedIds || typeof store.deletedIds !== 'object') {
      store.deletedIds = {};
    }
    if (!store.tombstones || typeof store.tombstones !== 'object') {
      store.tombstones = {};
    }
    const appliedIds: string[] = [];
    const deletedMap: Record<string, string> = {};
    if (!incomingDeletes || typeof incomingDeletes !== 'object') {
      return { appliedIds, deletedMap };
    }

    const entries: Array<[string, any]> = Array.isArray(incomingDeletes)
      ? incomingDeletes.map((item: any) => (typeof item === 'string' ? [item, new Date().toISOString()] : [item?.id, item]))
      : Object.entries(incomingDeletes);

    const keyToType: Record<string, string> = {
      cases: 'case', clients: 'client', sessions: 'session', hearings: 'session',
      archive: 'archive', documents: 'document', executions: 'execution',
      borrowings: 'borrow', notes: 'note', audio_notes: 'audio_note',
      financeTransactions: 'expense', reviewCases: 'review_case',
    };
    const typeToKeys: Record<string, string[]> = {
      case: ['cases'], client: ['clients'], session: ['sessions', 'hearings'],
      archive: ['archive'], document: ['documents'], execution: ['executions'], legal_action: ['executions'],
      borrow: ['borrowings'], document_loan: ['borrowings'], note: ['notes'], notebook_note: ['notes'],
      audio_note: ['audio_notes'], expense: ['financeTransactions'], finance: ['financeTransactions'],
      field_expense: ['financeTransactions'], field_expenses: ['financeTransactions'],
      review_case: ['reviewCases'],
    };

    for (const [rawId, rawVal] of entries) {
      const id = String(rawId || '').trim();
      if (!id) continue;
      const rawTs =
        typeof rawVal === 'object' && rawVal !== null
          ? (rawVal.deletedAt || rawVal.deleted_at || rawVal.updatedAt || rawVal.updated_at)
          : rawVal;
      let inferredType = typeof rawVal === 'object' && rawVal !== null ? String(rawVal.type || rawVal.entityType || '') : '';
      const delMs = toEpochMs(rawTs, Date.now());
      const delIso = toIsoTimestamp(delMs);

      const normalizedHint = String(inferredType || '').trim().toLowerCase();
      const hintedKeys = typeToKeys[normalizedHint];
      const targetKeys = hintedKeys
        ? STORE_COLLECTION_KEYS.filter((key) => hintedKeys.includes(key))
        : STORE_COLLECTION_KEYS.filter((key) =>
            Array.isArray(store[key]) && store[key].some((rec: any) => rec && String(rec.id) === id && !rec.isDeleted && !rec.is_deleted)
          );
      if (!hintedKeys && targetKeys.length !== 1) continue;
      if (!inferredType || normalizedHint === 'record') inferredType = keyToType[targetKeys[0]] || 'record';

      const existingTomb = store.tombstones[id];
      const existingType = String(existingTomb?.type || '').toLowerCase();
      const sameEntityTomb = !existingType || existingType === 'record' || existingType === inferredType ||
        (['expense', 'finance', 'field_expense', 'field_expenses'].includes(existingType) && ['expense', 'finance', 'field_expense', 'field_expenses'].includes(inferredType));
      const prevRaw = sameEntityTomb ? store.deletedIds[id] : undefined;
      const prevMs = prevRaw
        ? toEpochMs(typeof prevRaw === 'string' ? prevRaw : prevRaw.deletedAt || prevRaw.deleted_at, 0)
        : 0;
      if (delMs >= prevMs) {
        store.deletedIds[id] = delIso;
      }

      // Soft delete in-place (never physically remove records from store)
      for (const key of targetKeys) {
        if (Array.isArray(store[key])) {
          store[key] = store[key].map((rec: any) => {
            if (!rec || String(rec.id) !== id) return rec;
            if (!inferredType || inferredType === 'record') inferredType = keyToType[key] || inferredType;
            const recMs = toEpochMs(rec.updatedAt ?? rec.updated_at, 0);
            if (!rec.isDeleted && !rec.is_deleted && recMs > delMs) {
              return rec;
            }
            const nextMs = Math.max(delMs, recMs);
            const nextIso = toIsoTimestamp(nextMs);
            return {
              ...rec,
              isDeleted: true,
              is_deleted: true,
              deletedAt: delIso,
              updatedAt: nextMs,
              updated_at: nextIso,
            };
          });
        }
      }

      if (delMs >= prevMs) {
        store.tombstones[id] = { id, type: inferredType || store.tombstones[id]?.type || 'record', deletedAt: delIso, updatedAt: delMs };
      }

      if (Array.isArray(store.pendingApprovals)) {
        store.pendingApprovals = store.pendingApprovals.filter(
          (p: any) =>
            !(
              p &&
              p.status === 'pending_review' &&
              p.recordId === id &&
              (!p.entityType || p.entityType === inferredType || p.entityType === normalizedHint) &&
              p.operation !== 'delete' &&
              toEpochMs(p.submittedAt, 0) <= delMs
            )
        );
      }

      appliedIds.push(id);
      deletedMap[id] = delIso;
    }

    return { appliedIds, deletedMap };
  }

  function unpackAndroidQueuePayload(data: any): any {
    if (!data || typeof data !== 'object' || !Array.isArray(data.queue) || data.queue.length === 0) return data;
    const out: Record<string, any> = { ...data };
    const appendItem = (col: string, rec: any) => {
      if (!Array.isArray(out[col])) out[col] = [];
      out[col].push(rec);
    };
    const entityColMap: Record<string, string> = {
      cases: 'cases', case: 'cases',
      sessions: 'sessions', session: 'sessions', hearings: 'sessions', hearing: 'sessions',
      clients: 'clients', client: 'clients',
      documents: 'documents', document: 'documents',
      archive: 'archive',
      legal_actions: 'legal_actions', legal_action: 'legal_actions', execution: 'legal_actions', executions: 'legal_actions',
      document_loans: 'document_loans', document_loan: 'document_loans', borrow: 'document_loans', borrowings: 'document_loans',
      notebook_notes: 'notebook_notes', notebook_note: 'notebook_notes', notes: 'notebook_notes', note: 'notebook_notes',
      audio_notes: 'audio_notes', audio_note: 'audio_notes',
      field_expenses: 'field_expenses', field_expense: 'field_expenses', expense: 'field_expenses',
    };
    for (const qItem of data.queue) {
      if (!qItem || typeof qItem !== 'object') continue;
      const eName = String(qItem.entity_name || qItem.entityName || qItem.entity_type || '').toLowerCase();
      const op = String(qItem.operation || 'upsert').toLowerCase();
      let payload = qItem.payload ?? qItem.json_payload ?? qItem.jsonPayload;
      if (typeof payload === 'string') {
        try { payload = JSON.parse(payload); } catch { payload = null; }
      }
      const col = entityColMap[eName];
      if (!col) continue;
      if (op === 'delete') {
        const delId = String((payload && (payload.id || payload.uuid)) || qItem.record_uuid || qItem.recordUuid || '').trim();
        if (delId) {
          if (!Array.isArray(out.deletions)) out.deletions = [];
          out.deletions.push({ id: delId, type: eName, deleted_at: qItem.created_at || new Date().toISOString() });
        }
      } else if (payload && typeof payload === 'object') {
        appendItem(col, payload);
      }
    }
    return out;
  }

  function ingestWebDirectAudioAndExpenses(store: any, incomingData: any, lawyerName = 'تطبيق الأندرويد', lawyerId = '', deviceId = '') {
    const now = new Date().toISOString();
    const audioRecords: any[] = [];
    const expenseRecords: any[] = [];
    const acceptedIds: string[] = [];
    const deletedMap: Record<string, string> = {};

    const rawAudio = Array.isArray(incomingData?.audio_notes)
      ? incomingData.audio_notes
      : Array.isArray(incomingData?.audioNotes)
      ? incomingData.audioNotes
      : [];
    if (!Array.isArray(store.audio_notes)) store.audio_notes = [];
    for (const raw of rawAudio) {
      const norm = normalizeAudioNoteRecord(
        {
          ...raw,
          device_name: raw?.device_name || lawyerName,
          lawyer_id: raw?.lawyer_id || lawyerId,
          submitted_device_id: raw?.submitted_device_id || deviceId,
          approval_status: 'approved',
        },
        'mobile'
      );
      if (!norm || !norm.id) continue;
      if (!acceptedIds.includes(norm.id)) acceptedIds.push(norm.id);
      if (norm.isDeleted) {
        const resDel = applyDeletedIdsToStore(store, { [norm.id]: { id: norm.id, type: 'audio_note', deletedAt: norm.updated_at || now } });
        Object.assign(deletedMap, resDel.deletedMap);
        continue;
      }
      const existing = store.audio_notes.find((x: any) => x && x.id === norm.id);
      if (existing && toEpochMs(existing.updatedAt ?? existing.updated_at, 0) > toEpochMs(norm.updatedAt ?? norm.updated_at, 0)) continue;
      store.audio_notes = [norm, ...store.audio_notes.filter((x: any) => x && x.id !== norm.id)];
      audioRecords.push(norm);
    }

    const delAudio = Array.isArray(incomingData?.deleted_audio_notes) ? incomingData.deleted_audio_notes : [];
    for (const d of delAudio) {
      const delId = typeof d === 'string' ? d.trim() : String((d && (d.uuid || d.id)) || '').trim();
      if (!delId) continue;
      if (!acceptedIds.includes(delId)) acceptedIds.push(delId);
      const resDel = applyDeletedIdsToStore(store, { [delId]: { id: delId, type: 'audio_note', deletedAt: d?.deleted_at || now } });
      Object.assign(deletedMap, resDel.deletedMap);
    }

    // Field Expenses: always ingested directly into Desktop Finance Treasury (type forced to 'expense')
    const rawExpenses = Array.isArray(incomingData?.field_expenses)
      ? incomingData.field_expenses
      : Array.isArray(incomingData?.fieldExpenses)
      ? incomingData.fieldExpenses
      : [];
    if (!Array.isArray(store.financeTransactions)) store.financeTransactions = [];
    for (const raw of rawExpenses) {
      const norm = normalizeFieldExpenseRecord(
        {
          ...raw,
          device_name: raw?.device_name || lawyerName,
          created_by: raw?.created_by || lawyerName,
          lawyer_id: raw?.lawyer_id || lawyerId,
          device_id: raw?.device_id || deviceId,
          approval_status: 'approved',
        },
        'mobile'
      );
      if (!norm || !norm.id) continue;
      if (!acceptedIds.includes(norm.id)) acceptedIds.push(norm.id);
      if (norm.isDeleted) {
        const resDel = applyDeletedIdsToStore(store, { [norm.id]: { id: norm.id, type: 'expense', deletedAt: norm.updated_at || now } });
        Object.assign(deletedMap, resDel.deletedMap);
        continue;
      }
      const existing = store.financeTransactions.find((x: any) => x && x.id === norm.id);
      if (existing && toEpochMs(existing.updatedAt ?? existing.updated_at, 0) > toEpochMs(norm.updatedAt ?? norm.updated_at, 0)) continue;
      store.financeTransactions = [norm, ...store.financeTransactions.filter((x: any) => x && x.id !== norm.id)];
      expenseRecords.push(norm);
    }

    const delExp = [
      ...(Array.isArray(incomingData?.deleted_field_expenses) ? incomingData.deleted_field_expenses : []),
      ...(Array.isArray(incomingData?.deletedFieldExpenses) ? incomingData.deletedFieldExpenses : []),
    ];
    for (const d of delExp) {
      const delId = typeof d === 'string' ? d.trim() : String((d && (d.uuid || d.id)) || '').trim();
      if (!delId) continue;
      if (!acceptedIds.includes(delId)) acceptedIds.push(delId);
      const resDel = applyDeletedIdsToStore(store, { [delId]: { id: delId, type: 'expense', deletedAt: d?.deleted_at || now } });
      Object.assign(deletedMap, resDel.deletedMap);
    }

    return { acceptedIds, audioRecords, expenseRecords, deletedMap };
  }

  // API Route: Get / Pull Synced Office Data (for Mobile & Desktop)
  app.get(['/api/sync', '/api/p2p/sync', '/sync', '/api/p2p/sync/pull', '/sync/pull'], async (req, res) => {
    const callerAuth = checkSyncCallerAuth(req);
    if (callerAuth && !callerAuth.valid) {
      return res.status(callerAuth.statusCode || 401).json({
        success: false,
        error: callerAuth.error,
        message: callerAuth.message,
        access_status: callerAuth.accessStatus || undefined,
        blocked_until: callerAuth.blockedUntil || undefined,
        block_reason: callerAuth.blockReason || undefined,
      });
    }
    const store = ensureStoreInitialized();
    // خطاف اختبار فقط: بيسمح بقياس مسار التليفون من نفس الجهاز (الطلبات
    // المحلية بتتعامل كجهاز مكتب). مش متفعّل في أي نسخة بتتبعت للمستخدم.
    const isMobileCaller = Boolean(callerAuth) || String(process.env.LEGALAI_FORCE_MOBILE || '') === '1';
    const sinceRaw = req.query?.since || req.query?.sinceTimestamp || req.query?.last_sync_at;
    const sinceTimestamp = toEpochMs(sinceRaw, 0);
    const scanSinceTimestamp = sinceTimestamp > 0 ? Math.max(0, sinceTimestamp - SYNC_CURSOR_OVERLAP_MS) : 0;

    const allDeletedIds = extractDeletedIdsMap(store, 0);
    const deltaDeletedIds = extractDeletedIdsMap(store, scanSinceTimestamp);
    const deletedBuckets = buildTypedDeletedBuckets(store, deltaDeletedIds);

    const tombstoneMatches = (r: any, expectedType: string) => {
      if (!r?.id) return false;
      const tomb = store.tombstones?.[r.id];
      if (!tomb || typeof tomb !== 'object' || !tomb.type || tomb.type === 'record') return Boolean(allDeletedIds[r.id]);
      const actual = String(tomb.type).toLowerCase();
      const aliases: Record<string, string[]> = {
        session: ['session', 'hearing'], hearing: ['session', 'hearing'],
        execution: ['execution', 'legal_action'], legal_action: ['execution', 'legal_action'],
        borrow: ['borrow', 'document_loan'], document_loan: ['borrow', 'document_loan'],
        note: ['note', 'notebook_note'], notebook_note: ['note', 'notebook_note'],
        expense: ['expense', 'finance', 'field_expense', 'field_expenses'],
        finance: ['expense', 'finance', 'field_expense', 'field_expenses'],
        field_expense: ['expense', 'finance', 'field_expense', 'field_expenses'],
        field_expenses: ['expense', 'finance', 'field_expense', 'field_expenses'],
      };
      return (aliases[expectedType] || [expectedType]).includes(actual);
    };
    const isAllowed = (r: any, expectedType: string) => {
      if (!r || r.isDeleted === true || r.is_deleted === true) return false;
      if (r.approval_status === 'pending_review' || r.approval_status === 'rejected') return false;
      const recMs = toEpochMs(r.updatedAt ?? r.updated_at, 0);
      const delTs = tombstoneMatches(r, expectedType) ? allDeletedIds[r.id] : undefined;
      if (delTs && toEpochMs(delTs, 0) >= recMs) return false;
      return true;
    };

    const filterSince = <T extends { updated_at?: string; updatedAt?: number | string }>(items: T[]) =>
      scanSinceTimestamp > 0 ? items.filter((i) => toEpochMs(i.updatedAt ?? i.updated_at, 0) > scanSinceTimestamp) : items;

    const rawCases: any[] = Array.isArray(store.cases) ? store.cases : [];
    const rawClients: any[] = Array.isArray(store.clients) ? store.clients : [];
    const rawSessions: any[] = Array.isArray(store.sessions || store.hearings)
      ? store.sessions || store.hearings
      : [];

    const casesList = filterSince(sortByUpdatedDesc(rawCases.map((c) => normalizeCaseRecord(c)).filter((r) => isAllowed(r, 'case'))));
    const clientsList = filterSince(sortByUpdatedDesc(rawClients.map((c) => normalizeClientRecord(c)).filter((r) => isAllowed(r, 'client'))));
    const sessionsList = filterSince(sortSessionsByDateDesc(rawSessions.map((s) => normalizeSessionRecord(s, casesList)).filter((r) => isAllowed(r, 'session'))));
    const archiveList = filterSince(
      sortByUpdatedDesc((Array.isArray(store.archive) ? store.archive : []).filter((r: any) => isAllowed(r, 'archive')).map((a: any) => normalizeArchiveRecord(a)).filter(Boolean) as any[])
    );
    const documentsList = filterSince(
      sortByUpdatedDesc(
        (Array.isArray(store.documents) ? store.documents : [])
          .filter((d: any) => isAllowed(d, 'document') && d.syncWithMobile !== false)
          .map((d: any) => normalizeDocumentRecord(d))
          .filter(Boolean) as any[]
      )
    );

    const executionsList = filterSince(
      sortByUpdatedDesc((Array.isArray(store.executions) ? store.executions : []).filter((r: any) => isAllowed(r, 'execution')).map((x: any) => normalizeExecutionRecord(x)).filter(Boolean) as any[])
    );
    const borrowingsList = filterSince(
      sortByUpdatedDesc((Array.isArray(store.borrowings) ? store.borrowings : []).filter((r: any) => isAllowed(r, 'borrow')).map((x: any) => normalizeBorrowRecord(x)).filter(Boolean) as any[])
    );
    const notesList = filterSince(
      sortByUpdatedDesc((Array.isArray(store.notes) ? store.notes : []).filter((r: any) => isAllowed(r, 'note')).map((x: any) => normalizeNoteRecord(x)).filter(Boolean) as any[])
    );
    const audioNotesList = filterSince(
      sortByUpdatedDesc((Array.isArray(store.audio_notes) ? store.audio_notes : []).filter((r: any) => isAllowed(r, 'audio_note')).map((x: any) => normalizeAudioNoteRecord(x)).filter(Boolean) as any[])
    );
    // The office UI may fetch Android-originated field expenses from its local
    // office store. Paired mobile callers never receive this collection.
    const fieldExpensesForOffice = isMobileCaller
      ? []
      : filterSince(
          sortByUpdatedDesc(
            (Array.isArray(store.financeTransactions) ? store.financeTransactions : [])
              .filter((r: any) => isAllowed(r, 'expense'))
              .map((x: any) => normalizeFieldExpenseRecord(x))
              .filter((x: any) => x && x.device_type === 'mobile')
          )
        );
    const deletedFieldExpensesForOffice = isMobileCaller
      ? []
      : Object.entries(deltaDeletedIds).flatMap(([id, ts]) => {
          const tomb = store.tombstones?.[id];
          const type = String(tomb?.type || '').toLowerCase();
          if (!['expense', 'field_expense', 'field_expenses'].includes(type)) return [];
          return [{ id, uuid: id, type: 'field_expense', deleted_at: ts }];
        });
    const reviewCasesList = filterSince(
      sortByUpdatedDesc((Array.isArray(store.reviewCases) ? store.reviewCases : []).filter((r: any) => isAllowed(r, 'review_case')).map((r: any) => normalizeReviewCaseRecord(r)).filter(Boolean) as any[])
    );

    // بايتات المستندات مش بتروح مع كل مزامنة: ملف واحد ممسوح بيخلي الرد
    // مئات الميجابايت والتليفون بيفصل. المزامنة بتبقى ميتاداتا (كيلوبايتات)،
    // والجهاز بيطلب الملفات اللي ناقصاه في طلب منفصل (?docs=1) بعدها.
    const wantsDocBytes = String(req.query?.docs || '') === '1';
    const requestedDocIds = String(req.query?.doc_ids || '')
      .split(',')
      .map((v) => v.trim())
      .filter(Boolean);
    const docIdSet = requestedDocIds.length ? new Set(requestedDocIds) : null;
    const stripFileBytes = (record: any) => {
      if (!record || typeof record !== 'object') return record;
      const hasPayload = Boolean(record.compressed_base64 || record.compressedBase64 || record.file_url);
      if (!hasPayload) return record;
      const { compressed_base64, compressedBase64, file_url, ...rest } = record;
      return { ...rest, has_file: true };
    };
    const wire = (entity: string, list: any[]) => {
      const withBytes = ['archive', 'document', 'audio_note'].includes(entity);
      return list.map((r) => {
        if (withBytes && (!wantsDocBytes || (docIdSet && !docIdSet.has(String(r?.id || r?.uuid || ''))))) {
          return toAndroidWire(entity, stripFileBytes(r));
        }
        return toAndroidWire(entity, withBytes ? withInlineWebFilePayload(r) : r);
      });
    };

    const outCases = isMobileCaller ? wire('case', casesList) : casesList;
    const outClients = isMobileCaller ? wire('client', clientsList) : clientsList;
    const outSessions = isMobileCaller ? wire('session', sessionsList) : sessionsList;
    const outArchive = isMobileCaller ? wire('archive', archiveList) : archiveList;
    const outDocs = isMobileCaller ? wire('document', documentsList) : documentsList;
    const outLegalActions = isMobileCaller ? wire('execution', executionsList) : executionsList;
    const outLoans = isMobileCaller ? wire('borrow', borrowingsList) : borrowingsList;
    const outNotes = isMobileCaller ? wire('note', notesList) : notesList;
    const outAudio = wire('audio_note', audioNotesList);

    // مالية المكتب (أتعاب/دخل/حسابات الموكلين) تُرسل للمدير العام فقط.
    const readerProfile = hubActorOf(req).profile;
    // المالية (المقبوض/الدخل/حسابات الموكلين) تتبع صلاحية شاشة «المالية» للحساب،
    // مش اسم الدور حرفياً: أي حساب عنده الشاشة بياخد بياناته، والجهاز المجهول لأ.
    const readerIsGeneralManager = !callerAuth || canAccessModule(readerProfile, 'finance');
    const officeFinanceForReader = readerIsGeneralManager
      ? sortByUpdatedDesc(
          (Array.isArray(store.financeTransactions) ? store.financeTransactions : [])
            .filter((r: any) => isAllowed(r, 'expense'))
            .map((r: any) => r)
            .filter(Boolean) as any[]
        )
      : [];

    const deltaPayload: Record<string, any> = {
      cases: outCases,
      clients: outClients,
      sessions: outSessions,
      hearings: outSessions,
      archive: outArchive,
      documents: outDocs,
      executions: executionsList,
      borrowings: borrowingsList,
      notes: notesList,
      legal_actions: outLegalActions,
      document_loans: outLoans,
      notebook_notes: outNotes,
      audio_notes: outAudio,
      ...(!isMobileCaller
        ? {
            fieldExpenses: wire('field_expense', fieldExpensesForOffice),
            deleted_field_expenses: deletedFieldExpensesForOffice,
          }
        : {}),
      reviewCases: reviewCasesList,
      ...(readerIsGeneralManager ? { financeTransactions: officeFinanceForReader } : {}),
      ...deletedBuckets,
      deletedIds: deletedBuckets.deletedIds,
      tombstones: deletedBuckets.tombstones,
      ...(AUTHORITY_CORE_ENABLED ? { reviews: (store.reviews || []).filter((r: any) => r.status === 'open') } : {}),
      updated_at: store.updated_at || new Date().toISOString(),
    };

    if (isMobileCaller && callerAuth?.device?.deviceId) {
      await attachOutboundWebFileTransfers(deltaPayload, callerAuth.device.deviceId);
    }

    // إجمالي اللي على المكتب من كل نوع (مش الدلتا): الجهاز بيقارنه باللي معاه
    // ولو ناقصه حاجة بيسحب سحبة كاملة في نفس الدورة بدل ما يستنى reconnect.
    const countActive = (rows: any, type: string) =>
      Array.isArray(rows) ? rows.filter((r: any) => isAllowed(r, type)).length : 0;
    const payloadCounts = {
      clients: countActive(store.clients, 'client'),
      cases: countActive(store.cases, 'case'),
      sessions: countActive(store.sessions || store.hearings, 'session'),
      documents: countActive(
        (Array.isArray(store.documents) ? store.documents : []).filter((d: any) => d && d.syncWithMobile !== false),
        'document'
      ),
      notes: countActive(store.notes, 'note'),
      financeTransactions: readerIsGeneralManager ? countActive(store.financeTransactions, 'expense') : 0,
    };

    // المكتب هو السلطة: لا يخرج من الخادم إلا ما يخص فرع الطالب ودوره.
    const visiblePayload = accessControl.filterSnapshot(req, deltaPayload) as Record<string, any>;

    // الحجم كان بيتضاعف أربع مرات: نفس المجموعات كانت بتتبعت مرة في الجذر
    // وثلاث مرات كمان تحت payload/serverData/data، فمكتب فيه مستندات ممسوحة
    // كان بيرجّع مئات الميجابايت والتليفون بيفصل قبل ما يوصل له أي حاجة.
    // الرد بقى نسخة واحدة، ومعاه counts عشان الجهاز يعرف إذا كان ناقصه حاجة.
    return res.json({
      success: true,
      hub: HUB_VERSION_INFO,
      ...visiblePayload,
      counts: payloadCounts,
      server_time: visiblePayload.updated_at,
      last_sync_at: visiblePayload.updated_at,
      serverTimestamp: Date.now(),
    });
  });

  // ===== النواة الواحدة =====
  // LEGALAI_CORE=new: كل كتابة على المكتب بتمر من mergeStore في src/core/authority/merge.ts
  // — مكان واحد يقرر مين بيكسب، وإيه اتجاه السجل، وإيه معنى الحذف، وإيه معنى التكرار.
  // القديم بيفضل متاح لحد ما الاختبار المزدوج (القديم مقابل الجديد على نفس المدخلات) يخلص.
  const AUTHORITY_CORE_ENABLED = String(process.env.LEGALAI_CORE || 'legacy').toLowerCase() === 'new';

  const handleSyncViaAuthorityCore = (req: express.Request, res: express.Response) => {
    try {
      let rawBody = req.body;
      if (typeof rawBody === 'string') {
        try { rawBody = JSON.parse(rawBody); } catch { /* ignore */ }
      }
      if (!rawBody || typeof rawBody !== 'object') {
        return res.status(400).json({ error: 'بيانات غير صالحة' });
      }
      const callerAuth = checkSyncCallerAuth(req, rawBody);
      if (callerAuth && !callerAuth.valid) {
        return res.status(callerAuth.statusCode || 401).json({
          success: false,
          error: callerAuth.error,
          message: callerAuth.message,
          access_status: callerAuth.accessStatus || undefined,
        });
      }
      const isOffice = isLoopbackRequest(req);
      const deviceId = reqDeviceId(req)
        || String(callerAuth?.device?.deviceId || '')
        || String((rawBody as any).deviceId || (rawBody as any).device_id || '')
        || String(req.headers['x-legalai-device-id'] || req.headers['x-device-id'] || '');
      let data = unpackAndroidQueuePayload(rawBody.payload || rawBody.data || rawBody.delta || rawBody);
      const pushed = accessControl.sanitizePush(req, data);
      if (pushed.dropped > 0) console.warn('[core] dropped', pushed.dropped, 'records from an unauthorized push');
      data = stampBranchOnPush(req, pushed.data);

      // سجل بلا معرّف بيترفض هنا باسمه، وبيرجع في الرد — مش بيتخزن ويختفي.
      const rejectedRecords: any[] = [];
      for (const key of ['clients', 'cases', 'sessions', 'hearings', 'documents', 'notes', 'executions', 'borrowings', 'financeTransactions', 'archive', 'reviewCases', 'audio_notes']) {
        if (!Array.isArray((data as any)?.[key])) continue;
        const { accepted, rejected } = partitionRecords(key, (data as any)[key]);
        (data as any)[key] = accepted;
        rejectedRecords.push(...rejected);
      }
      const store = ensureStoreInitialized();
      // الحذف بيوصل في نفس الطلب؛ بيتحول لخريطة id → وقت.
      const deleteMap: Record<string, string> = {};
      for (const key of ['clients', 'cases', 'sessions', 'hearings', 'documents', 'notes', 'executions', 'borrowings', 'financeTransactions', 'archive', 'reviewCases']) {
        const list = (data as any)?.[key];
        if (!Array.isArray(list)) continue;
        for (const row of list) {
          if (row && row.id && (row.isDeleted === true || row.is_deleted === true)) {
            deleteMap[String(row.id)] = String(row.deletedAt || row.deleted_at || row.updated_at || row.updatedAt || new Date().toISOString());
          }
        }
      }
      const incomingDeletedIds = { ...((data as any)?.deletedIds || (data as any)?.tombstones || {}), ...deleteMap };

      // applyVersionGuard بيتنادى للشكل بس (ترقيم، وحقول created_by/updated_by/history):
      // conflict resolution بتاعه مبيشتغلش هنا (officeLocal دايمًا) لأن قرار
      // التعارض بقى في النواة — المراجعة عند المدير العام، مش حسم بالنسخة.
      const shapedGuard = applyVersionGuard(
        store && typeof store === 'object' ? store : {},
        data,
        deviceId,
        hubActorOf(req).profile?.uid || '',
        { officeLocal: true },
      );
      data = shapedGuard.data;
      // نفس المُطبِّنات اللي المسار القديم بيستخدمها، عشان السجل يطلع بنفس الشكل
      // بالحرف من المسارين — الفرق المسموح بينهم هو القرار بس، مش اسم حقل.
      const sourceHint: 'mobile' | 'desktop' | undefined =
        String(req.headers['x-client-type'] || '').toLowerCase().includes('mobile') ? 'mobile' : isOffice ? 'desktop' : 'mobile';
      // is_deleted علم مخزَّن على كل صف في المسار القديم؛ بيثبت هنا بنفس الشكل
      // عشان الصفوف تطلع متطابقة من المسارين (الحذف نفسه قرار النواة).
      const shapedList = (list: any, fn: (row: any) => any) =>
        Array.isArray(list)
          ? list.map(fn).filter(Boolean).map((row: any) => ({ ...row, is_deleted: Boolean(row?.isDeleted ?? row?.is_deleted ?? false) }))
          : list;
      data = {
        ...data,
        clients: shapedList((data as any).clients, (r) => normalizeClientRecord(r, sourceHint)),
        cases: shapedList((data as any).cases, (r) => normalizeCaseRecord(r, sourceHint)),
        sessions: shapedList((data as any).sessions, (r) => normalizeSessionRecord(r, (data as any).cases || [], sourceHint)),
        hearings: shapedList((data as any).hearings, (r) => normalizeSessionRecord(r, (data as any).cases || [], sourceHint)),
        archive: shapedList((data as any).archive, (r) => normalizeArchiveRecord(r, sourceHint)),
        documents: shapedList((data as any).documents, (r) => normalizeDocumentRecord(r, sourceHint)),
        executions: shapedList((data as any).executions, (r) => normalizeExecutionRecord(r, sourceHint)),
        borrowings: shapedList((data as any).borrowings, (r) => normalizeBorrowRecord(r, sourceHint)),
        notes: shapedList((data as any).notes, (r) => normalizeNoteRecord(r, sourceHint)),
        audio_notes: shapedList((data as any).audio_notes, (r) => normalizeAudioNoteRecord(r, sourceHint)),
        reviewCases: shapedList((data as any).reviewCases, (r) => normalizeReviewCaseRecord(r, sourceHint)),
      };
      // والسجلات اللي في المخزن نفسها بتتطبع بنفس الشكل قبل الدمج، وإلا الصف
      // القديم يفضل بشكله القديم والجديد بشكله الجديد في نفس الجدول.
      // جهاز مش المكتب: كل تعديل بيوصل كطلب اعتماد، زي ما هو متبع في 1.2.14.
      // ولو جهازين عدّلوا نفس السجل، الطلبين مايتعرضوش كاعتمادين — بيبقوا
      // مراجعة واحدة فيها النسختين، والمدير العام يعتمد واحدة أو يرفض الاتنين.
      if (!isOffice) {
        const at = new Date().toISOString();
        const collectionAlias: Record<string, string> = {
          clients: 'client', cases: 'case', sessions: 'session', hearings: 'session', documents: 'document',
          notes: 'note', executions: 'execution', borrowings: 'borrow', financeTransactions: 'expense',
          archive: 'archive', reviewCases: 'review_case', audio_notes: 'audio_note',
        };
        if (!Array.isArray(store.pendingApprovals)) store.pendingApprovals = [];
        const reviews: any[] = Array.isArray(store.reviews) ? store.reviews : [];
        const queued: string[] = [];
        const appliedNow: string[] = [];
        const underReview: any[] = [];
        for (const [collection, entityType] of Object.entries(collectionAlias)) {
          const rows = (data as any)?.[collection];
          if (!Array.isArray(rows)) continue;
          for (const row of rows) {
            if (!row || typeof row.id !== 'string') continue;
            if (row.isDeleted === true || row.is_deleted === true) continue; // الحذف بيوصله الـdeletedIds
            // المصروف الميداني هو الاستثناء الوحيد: بيتطبق على خزنة المكتب فورًا
            // (باتجاه مصروف مهما كان اللي جاي)، مش بيستنى اعتماد.
            if (collection === 'financeTransactions' && String(row.scope || '') === 'field') {
              const normalised = normalizeFieldExpenseRecord(
                {
                  ...row,
                  device_name: row?.device_name || callerAuth?.device?.lawyerName || callerAuth?.device?.deviceName || 'محامٍ ميداني',
                  created_by: row?.created_by || callerAuth?.device?.lawyerName || callerAuth?.device?.deviceName || 'محامٍ ميداني',
                  lawyer_id: row?.lawyer_id || callerAuth?.lawyerId || hubActorOf(req).profile?.uid || '',
                  device_id: row?.device_id || deviceId,
                },
                'mobile',
              );
              if (!normalised) continue;
              // السجل الميداني بيتطبع بالمُطبِّن بتاعه بس (زي المسار القديم):
              // ختم النسخ/التاريخ بتاع الوارد المكتبي بيضيف حقول مش موجودة
              // عند المكتب وبيكرّر سطر التاريخ.
              const { store: applied } = authorityMergeStore(
                store, { financeTransactions: [normalised] }, { deviceId, isOffice: false, at });
              officeDbStore = applied;
              store.financeTransactions = applied.financeTransactions;
              store.reviews = applied.reviews || store.reviews;
              store.editBases = applied.editBases || store.editBases;
              appliedNow.push(row.id);
              continue;
            }
            const existing = store.pendingApprovals.find((p: any) =>
              p && p.status === 'pending_review' && p.recordId === row.id && p.entityType === entityType);
            if (existing && String(existing.deviceId || '') && String(existing.deviceId) !== deviceId) {
              let review = reviews.find((r: any) => r && r.status === 'open' && r.id === row.id && r.collection === collection);
              const currentRow = (Array.isArray(store[collection]) ? store[collection] : []).find((r: any) => r.id === row.id) || null;
              if (!review) {
                review = {
                  collection, id: row.id, baseVersion: Number(currentRow?.version) || 1, baseRow: currentRow,
                  candidates: [{ deviceId: String(existing.deviceId), row: existing.record }],
                  status: 'open', openedAt: at,
                };
                reviews.push(review);
              }
              if (!review.candidates.some((c: any) => c.deviceId === deviceId)) review.candidates.push({ deviceId, row });
              existing.status = 'in_review';
              underReview.push({ collection, id: row.id, deviceId });
            } else if (!existing) {
              store.pendingApprovals.push({
                id: `appr_${collection}_${row.id}_${Date.now()}`,
                entityType, operation: 'upsert', recordId: row.id, record: row,
                deviceId, lawyerId: callerAuth?.lawyerId || '', lawyerName: callerAuth?.device?.lawyerName || '',
                status: 'pending_review', submittedAt: at, summary: '',
              });
              queued.push(row.id);
            }
          }
        }
        store.reviews = reviews;
        officeDbStore = store;
        persistOfficeDbStoreSync();
        return res.json({
          success: true, core: 'authority', queued: queued.length, applied: appliedNow.length, underReview,
          rejected: rejectedRecords.length, rejectedReasons: rejectedRecords.slice(0, 10),
          reviews: reviews.filter((r: any) => r.status === 'open'),
          server_time: officeDbStore.updated_at || at,
          message: underReview.length > 0 ? 'في تعديلين على نفس السجل مستنيين قرار المدير العام' : 'تم استلام التعديلات وهي مستنية اعتماد المكتب',
        });
      }
      const shapedCases = shapedList(store.cases, (r) => normalizeCaseRecord(r, 'desktop'));
      const shapedStore = {
        ...store,
        clients: shapedList(store.clients, (r) => normalizeClientRecord(r, 'desktop')),
        cases: shapedCases,
        sessions: shapedList(store.sessions, (r) => normalizeSessionRecord(r, shapedCases || [], 'desktop')),
        archive: shapedList(store.archive, (r) => normalizeArchiveRecord(r, 'desktop')),
        documents: shapedList(store.documents, (r) => normalizeDocumentRecord(r, 'desktop')),
        executions: shapedList(store.executions, (r) => normalizeExecutionRecord(r, 'desktop')),
        borrowings: shapedList(store.borrowings, (r) => normalizeBorrowRecord(r, 'desktop')),
        notes: shapedList(store.notes, (r) => normalizeNoteRecord(r, 'desktop')),
        audio_notes: shapedList(store.audio_notes, (r) => normalizeAudioNoteRecord(r, 'desktop')),
        reviewCases: shapedList(store.reviewCases, (r) => normalizeReviewCaseRecord(r, 'desktop')),
        financeTransactions: Array.isArray(store.financeTransactions)
          ? store.financeTransactions.map((row: any) => ({
              ...row,
              isDeleted: Boolean(row?.isDeleted ?? row?.is_deleted ?? false),
              is_deleted: Boolean(row?.isDeleted ?? row?.is_deleted ?? false),
            }))
          : store.financeTransactions,
      };
      // المالية بتتطبع بنفس حقول المسار القديم (is_deleted/device_type)، عشان
      // الشاشة تقرا نفس الشكل من المسارين.
      data = {
        ...data,
        financeTransactions: Array.isArray((data as any).financeTransactions)
          ? (data as any).financeTransactions.map((row: any) => ({
              ...row,
              isDeleted: Boolean(row?.isDeleted ?? row?.is_deleted ?? false),
              is_deleted: Boolean(row?.isDeleted ?? row?.is_deleted ?? false),
              device_type: row?.device_type ?? (row?.scope === 'field' ? 'mobile' : sourceHint || 'desktop'),
            }))
          : (data as any).financeTransactions,
      };
      const { store: nextStore, report } = authorityMergeStore(
        shapedStore,
        { ...data, deletedIds: incomingDeletedIds },
        { deviceId, isOffice, at: new Date().toISOString() },
      );
      // الجهاز مابيغيّرش حسابات المكتب ولا أجهزته؛ ده قرار المكتب لوحده.
      if (!isOffice) {
        nextStore.users = store.users;
        nextStore.lawyerDevices = store.lawyerDevices;
        nextStore.meshConfig = store.meshConfig;
      }
      // hearings مرآة للجلسات في المسار القديم والواجهة لسه بتقراها؛ بتتطبع هنا
      // لحد ما العميل يتنضّف منها في نواة جديدة.
      // الجلسات بتتطبع تاني بعد الدمج، لأن رقم القضية بيتحسب من القضايا المدمجة
      // (والقضية الجديدة بتبقى موجودة في الدمج مش في الطلب).
      nextStore.sessions = Array.isArray(nextStore.sessions)
        ? nextStore.sessions.map((row: any) => normalizeSessionRecord(row, nextStore.cases || [], 'desktop'))
        : nextStore.sessions;
      nextStore.hearings = Array.isArray(nextStore.sessions)
        ? nextStore.sessions.map((row: any) => normalizeSessionRecord(row, nextStore.cases || [], 'desktop'))
        : [];
      officeDbStore = nextStore;
      persistOfficeDbStoreSync();
      return res.json({
        success: true,
        core: 'authority',
        rejected: rejectedRecords.length,
        rejectedReasons: rejectedRecords.slice(0, 10),
        applied: report.applied.length,
        unchanged: report.unchanged,
        conflicts: report.conflicts.length,
        underReview: report.underReview,
        reviews: (nextStore.reviews || []).filter((r: any) => r.status === 'open'),
        server_time: officeDbStore.updated_at || new Date().toISOString(),
        message: report.underReview.length > 0 ? 'في تعديلات مستنية قرار المدير العام' : 'تم استقبال البيانات',
      });
    } catch (err) {
      console.warn('[core] sync failed:', String(err));
      return res.status(500).json({ success: false, error: 'تعذر حفظ البيانات' });
    }
  };

  // قرار المدير العام على تعديلين متعارضين: يعتمد واحد، أو يرفض الاتنين.
  app.get(['/api/sync/reviews'], (req, res) => {
    if (!AUTHORITY_CORE_ENABLED) return res.status(404).json({ error: 'not enabled' });
    try {
      const store = ensureStoreInitialized();
      const open = (store.reviews || []).filter((r: any) => r.status === 'open');
      return res.json({ success: true, reviews: open });
    } catch (err) {
      return res.status(500).json({ success: false, error: String(err) });
    }
  });

  app.post(['/api/sync/reviews/decide'], (req, res) => {
    if (!AUTHORITY_CORE_ENABLED) return res.status(404).json({ error: 'not enabled' });
    try {
      const body = req.body || {};
      const collection = String(body.collection || '');
      const id = String(body.id || '');
      if (!collection || !id) return res.status(400).json({ success: false, error: 'ناقص' });
      const store = ensureStoreInitialized();
      const decision = body.rejectBoth === true || body.reject === true
        ? { rejectBoth: true as const }
        : { approveDeviceId: String(body.approveDeviceId || body.approve || '') };
      const { store: nextStore, item } = authorityDecideReview(store, collection as any, id, decision);
      if (!item) return res.status(404).json({ success: false, error: 'مفيش مراجعة مفتوحة للسجل ده' });
      officeDbStore = nextStore;
      persistOfficeDbStoreSync();
      return res.json({ success: true, review: item, status: item.status, decidedDeviceId: item.decidedDeviceId || null });
    } catch (err) {
      return res.status(500).json({ success: false, error: String(err) });
    }
  });

  // API Route: Save / Push Office Data to Server (normalizes & merges Android + Desktop payloads cleanly)
  app.post(['/api/sync', '/api/p2p/sync', '/sync', '/api/p2p/sync/push', '/sync/push'], (req, res) => {
    // جهاز مربوط = نسخة من المكتب. تعديلاته بتوصل كطلبات يعتمدها المكتب،
    // ومش بتتكتب فوق سجله. الطلبات الجاية من نفس الجهاز (loopback) هي المكتب
    // نفسه، فبتتطبق مباشرة.
    if (AUTHORITY_CORE_ENABLED) {
      return handleSyncViaAuthorityCore(req, res);
    }
    if (!isLoopbackRequest(req)) {
      return handleDeviceProposalPush(req, res);
    }
    try {
      let rawBody = req.body;
      if (typeof rawBody === 'string') {
        try {
          rawBody = JSON.parse(rawBody);
        } catch {
          // ignore
        }
      }
      if (!rawBody || typeof rawBody !== 'object') {
        return res.status(400).json({ error: 'بيانات غير صالحة' });
      }

      const callerAuth = checkSyncCallerAuth(req, rawBody);
      if (callerAuth && !callerAuth.valid) {
        return res.status(callerAuth.statusCode || 401).json({
          success: false,
          error: callerAuth.error,
          message: callerAuth.message,
          access_status: callerAuth.accessStatus || undefined,
          blocked_until: callerAuth.blockedUntil || undefined,
          block_reason: callerAuth.blockReason || undefined,
        });
      }

      let data = unpackAndroidQueuePayload(rawBody.payload || rawBody.data || rawBody.delta || rawBody);

      // سلطة جهاز المكتب: لا يُخزَّن أي سجل لا يملكه صاحبه (الفرع/الدور).
      const pushed = accessControl.sanitizePush(req, data);
      if (pushed.dropped > 0) {
        console.warn('[access] dropped', pushed.dropped, 'records from an unauthorized push');
      }
      data = pushed.data;
      data = stampBranchOnPush(req, data);

      // دمج النسخ: النسخة الأحدث تفوز، والتعارض ينتظر قرار المدير العام.
      const versioned = applyVersionGuard(
        officeDbStore && typeof officeDbStore === 'object' ? officeDbStore : {},
        data,
        reqDeviceId(req),
        hubActorOf(req).profile?.uid || '',
        // النداء الجاي من نفس الجهاز (loopback) هو المكتب بيبعت سجله لنفسه،
        // مش جهاز خارجي — فمايتحولش لتعارض مع نفسه.
        { officeLocal: isLoopbackRequest(req) }
      );
      data = versioned.data;
      const store = ensureStoreInitialized();
      // الحذف الوارد بيتسجل كـtombstone قبل الدمج: السجل اللي لسه حي في المخزن
      // كان بيتجاهل الحذف ويرجع في أول سحب، فيفضل فرق بين المصروفات والرصيد.
      const incomingDeleteMap: Record<string, any> = {};
      const deleteTypeByKey: Record<string, string> = {
        clients: 'client', cases: 'case', sessions: 'session', hearings: 'session',
        documents: 'document', notes: 'note', executions: 'execution',
        borrowings: 'borrow', financeTransactions: 'expense', archive: 'archive',
        reviewCases: 'review_case',
      };
      for (const [key, entityType] of Object.entries(deleteTypeByKey)) {
        const list = (data as any)?.[key];
        if (!Array.isArray(list)) continue;
        for (const row of list) {
          if (row && row.id && (row.isDeleted === true || row.is_deleted === true)) {
            incomingDeleteMap[String(row.id)] = {
              id: String(row.id),
              type: entityType,
              deletedAt: row.deletedAt || row.deleted_at || row.updated_at || row.updatedAt || new Date().toISOString(),
            };
          }
        }
      }
      if (Object.keys(incomingDeleteMap).length > 0) {
        applyDeletedIdsToStore(store, incomingDeleteMap);
      }
      if (callerAuth?.device?.deviceId) {
        data = resolveIncomingWebFileTransfers(data, callerAuth.device.deviceId);
      }

      const mergedDeletedIds: Record<string, string> = extractDeletedIdsMap(store, 0);
      const mergedTombstones: Record<string, any> = { ...(store.tombstones || {}) };
      const deleteTypeAliases: Record<string, string[]> = {
        session: ['session', 'hearing'], execution: ['execution', 'legal_action'],
        borrow: ['borrow', 'document_loan'], note: ['note', 'notebook_note'],
        expense: ['expense', 'finance', 'field_expense', 'field_expenses'],
        finance: ['expense', 'finance', 'field_expense', 'field_expenses'],
        field_expense: ['expense', 'finance', 'field_expense', 'field_expenses'],
        review_case: ['review_case', 'record'],
      };
      const tombstoneAffectsEntity = (id: string, entityType: string) => {
        const tombType = String(mergedTombstones[id]?.type || '').toLowerCase();
        return !tombType || tombType === 'record' || (deleteTypeAliases[entityType] || [entityType]).includes(tombType);
      };
      const extractedDeletes = extractTypedDeletionsFromPayload(data);
      for (const [delId, val] of extractedDeletes) {
        if (!delId) continue;
        let deleteType = String(val?.type || 'record').toLowerCase();
        if (!deleteType || deleteType === 'record') {
          const collectionTypes: Record<string, string> = {
            cases: 'case', clients: 'client', sessions: 'session', hearings: 'session',
            archive: 'archive', documents: 'document', executions: 'execution',
            borrowings: 'borrow', notes: 'note', audio_notes: 'audio_note',
            financeTransactions: 'expense', reviewCases: 'review_case',
          };
          const matches = new Set(
            STORE_COLLECTION_KEYS.filter((key) =>
              Array.isArray(store[key]) && store[key].some((item: any) => item && String(item.id) === delId)
            ).map((key) => collectionTypes[key]).filter(Boolean)
          );
          if (matches.size !== 1) continue;
          deleteType = Array.from(matches)[0];
        }
        const isFinancialDelete = ['expense', 'finance', 'field_expense', 'field_expenses'].includes(deleteType);
        if (isFinancialDelete && !(callerAuth?.valid && callerAuth.device?.deviceId)) continue;
        const delMs = toEpochMs(val?.updatedAt ?? val?.deletedAt, Date.now());
        const prevMs = tombstoneAffectsEntity(delId, deleteType) && mergedDeletedIds[delId] ? toEpochMs(mergedDeletedIds[delId], 0) : 0;
        if (delMs >= prevMs) {
          const iso = toIsoTimestamp(delMs);
          mergedDeletedIds[delId] = iso;
          mergedTombstones[delId] = { id: delId, type: val?.type || mergedTombstones[delId]?.type || 'record', deletedAt: iso, updatedAt: delMs };
        }
      }

      const sourceHint: 'mobile' | 'desktop' | undefined =
        callerAuth || req.headers['x-device-id'] || data.office_id || rawBody.office_id ? 'mobile' : undefined;
      const lawyerName = callerAuth?.device?.lawyerName || callerAuth?.device?.deviceName || (sourceHint === 'mobile' ? 'تطبيق الأندرويد' : 'كمبيوتر المكتب الرئيسي');
      const lawyerId = callerAuth?.lawyerId || callerAuth?.device?.lawyerId || '';
      const deviceId = callerAuth?.device?.deviceId || '';

      const firstList = (...lists: any[]) => lists.find((l) => Array.isArray(l) && l.length > 0) || [];

      const existingClients = Array.isArray(store.clients) ? store.clients : [];
      const existingCases = Array.isArray(store.cases) ? store.cases : [];
      const existingSessions = Array.isArray(store.sessions || store.hearings)
        ? store.sessions || store.hearings
        : [];
      const existingArchive = Array.isArray(store.archive) ? store.archive : [];
      const existingDocuments = Array.isArray(store.documents) ? store.documents : [];
      const existingAudioNotes = Array.isArray(store.audio_notes) ? store.audio_notes : [];

      const incomingClients = firstList(data.clients, data.client_list);
      const incomingCases = firstList(data.cases, data.case_list, data.casesList);
      const incomingSessions = firstList(data.sessions, data.hearings, data.session_list, data.hearing_list);
      const incomingArchive = firstList(data.archive, data.archive_list);
      const incomingDocuments = firstList(data.documents, data.document_list);
      const incomingExecutions = firstList(data.legal_actions, data.legalActions, data.executions);
      const incomingBorrowings = firstList(data.document_loans, data.documentLoans, data.borrowings);
      const incomingNotesRaw = firstList(data.notebook_notes, data.notebookNotes, data.notes);
      const incomingNotes = incomingNotesRaw.filter(
        (n: any) => !(n && (n.attach_to_desktop_notebook === false || n.attachToDesktopNotebook === false))
      );
      const incomingAudioNotes = firstList(data.audio_notes, data.audioNotes);
      // الأتعاب والدخل (مالية المكتب) للمدير العام فقط: تُقبل من جهاز مدير عام
      // موثّق، أو من جهاز المكتب المحلي (بدون توكن). أي دور آخر لا يرفعها ولا يستلمها.
      const callerProfileForFinance = hubActorOf(req).profile;
      const financeCallerIsGeneralManager =
        !callerAuth || canAccessModule(callerProfileForFinance, 'finance');
      // Only a paired/authenticated Android device may submit field expenses.
      const incomingFieldExpenses = callerAuth?.valid && callerAuth.device?.deviceId
        ? firstList(data.field_expenses, data.fieldExpenses).map((e: any) =>
            normalizeFieldExpenseRecord(
              {
                ...e,
                device_name: e?.device_name || lawyerName,
                created_by: e?.created_by || lawyerName,
                lawyer_id: e?.lawyer_id || lawyerId,
                device_id: e?.device_id || deviceId,
              },
              'mobile'
            )
          ).filter(Boolean)
        : [];
      const incomingOfficeFinance = financeCallerIsGeneralManager
        ? firstList(data.financeTransactions, data.finance_transactions, data.office_finance).filter(
            (row: any) => row && typeof row === 'object' && row.id
          )
        : [];
      const incomingFinance = [...incomingFieldExpenses, ...incomingOfficeFinance];
      const incomingReviewCases = Array.isArray(data.reviewCases) ? data.reviewCases : [];

      const batchTypePairs: Array<[any[], string]> = [
        [incomingClients, 'client'],
        [incomingCases, 'case'],
        [incomingSessions, 'session'],
        [incomingArchive, 'archive'],
        [incomingDocuments, 'document'],
        [incomingExecutions, 'execution'],
        [incomingBorrowings, 'borrow'],
        [incomingNotes, 'note'],
        [incomingAudioNotes, 'audio_note'],
        [incomingFinance, 'expense'],
        [incomingReviewCases, 'record'],
      ];
      for (const [batch, entityType] of batchTypePairs) {
        for (const item of batch) {
          if (item && item.id && (item.isDeleted === true || item.is_deleted === true)) {
            const delId = String(item.id);
            const delMs = toEpochMs(item.deletedAt ?? item.deleted_at ?? item.updatedAt ?? item.updated_at, Date.now());
            const prevMs = tombstoneAffectsEntity(delId, entityType) && mergedDeletedIds[delId] ? toEpochMs(mergedDeletedIds[delId], 0) : 0;
            if (delMs >= prevMs) {
              const iso = toIsoTimestamp(delMs);
              mergedDeletedIds[delId] = iso;
              mergedTombstones[delId] = { id: delId, type: entityType, deletedAt: iso, updatedAt: delMs };
            }
          }
        }
      }

      const activeOnly = (arr: any[]) => arr.filter((x) => x && x.id && x.isDeleted !== true && x.is_deleted !== true);

      const clientsMerge = mergeSortedLists(
        activeOnly(existingClients).map((c: any) => normalizeClientRecord(c)),
        activeOnly(incomingClients),
        (raw) => normalizeClientRecord(raw, sourceHint),
        sortByUpdatedDesc
      );

      const casesMerge = mergeSortedLists(
        activeOnly(existingCases).map((c: any) => normalizeCaseRecord(c)),
        activeOnly(incomingCases),
        (raw) => normalizeCaseRecord(raw, sourceHint),
        sortByUpdatedDesc
      );

      const sessionsMerge = mergeSortedLists(
        activeOnly(existingSessions).map((s: any) => normalizeSessionRecord(s, casesMerge.merged)),
        activeOnly(incomingSessions),
        (raw) => normalizeSessionRecord(raw, casesMerge.merged, sourceHint),
        sortSessionsByDateDesc
      );

      const archiveMerge = mergeSortedLists(
        activeOnly(existingArchive).map((a: any) => normalizeArchiveRecord(a)).filter(Boolean) as any[],
        activeOnly(incomingArchive),
        (raw) => normalizeArchiveRecord(raw, sourceHint),
        sortByUpdatedDesc
      );

      const documentsMerge = mergeSortedLists(
        activeOnly(existingDocuments).map((d: any) => normalizeDocumentRecord(d)).filter(Boolean) as any[],
        activeOnly(incomingDocuments).filter((d: any) => d && d.syncWithMobile !== false),
        (raw) => normalizeDocumentRecord(raw, sourceHint),
        sortByUpdatedDesc
      );

      const executionsMerge = mergeSortedLists(
        activeOnly(Array.isArray(store.executions) ? store.executions : []).map((x: any) => normalizeExecutionRecord(x)).filter(Boolean) as any[],
        activeOnly(incomingExecutions),
        (raw) => normalizeExecutionRecord(raw, sourceHint),
        sortByUpdatedDesc
      );
      const borrowingsMerge = mergeSortedLists(
        activeOnly(Array.isArray(store.borrowings) ? store.borrowings : []).map((x: any) => normalizeBorrowRecord(x)).filter(Boolean) as any[],
        activeOnly(incomingBorrowings),
        (raw) => normalizeBorrowRecord(raw, sourceHint),
        sortByUpdatedDesc
      );
      const notesMerge = mergeSortedLists(
        activeOnly(Array.isArray(store.notes) ? store.notes : []).map((x: any) => normalizeNoteRecord(x)).filter(Boolean) as any[],
        activeOnly(incomingNotes),
        (raw) => normalizeNoteRecord(raw, sourceHint),
        sortByUpdatedDesc
      );
      const audioNotesMerge = mergeSortedLists(
        activeOnly(existingAudioNotes).map((x: any) => normalizeAudioNoteRecord(x)).filter(Boolean) as any[],
        activeOnly(incomingAudioNotes),
        (raw) => normalizeAudioNoteRecord(raw, sourceHint),
        sortByUpdatedDesc
      );
      // اتجاه الحركة المالية (قبض/صرف) هو اللي بيحدد المقبوضات والمصروفات،
      // فمينفعش يضيع في أي مسار. المسار القديم كان بيعتبر أي سجل جاي من
      // التليفون «مصروف ميداني» ويحط نوعه مصروف، فسندات القبض اللي بتترفع من
      // التليفون كانت بتتخزن مصروف. النوع الصريح بقى هو المرجع، والسجل المكتبي
      // الموجود على المكتب هو صاحب الكلمة الأخيرة في اتجاهه.
      const storedFinanceById = new Map<string, any>(
        (Array.isArray(store.financeTransactions) ? store.financeTransactions : [])
          .filter((row: any) => row && row.id)
          .map((row: any) => [String(row.id), row])
      );
      const financeMerge = mergeSortedLists(
        activeOnly(Array.isArray(store.financeTransactions) ? store.financeTransactions : []),
        activeOnly(incomingFinance),
        (raw) => {
          if (!raw || !raw.id) return null;
          const explicitType = String(raw?.type || raw?.transaction_type || '').toLowerCase();
          const storedRow = storedFinanceById.get(String(raw.id));
          const storedType = String(storedRow?.type || '').toLowerCase();
          // اتجاه السجل المكتبي مايتغيرش من أي جهاز، ولا حتى لو الجهاز باعت
          // السجل على إنه «مصروف ميداني»: ده كان الباب اللي التليفون دخل منه
          // وقلب سندات القبض في المكتب. الميداني يتسجل كسجل جديد بمعرّفه،
          // وأي سجل موجود على المكتب بيفضل باتجاهه ومجال عمله.
          const keepStoredDirection = storedType === 'income' || storedType === 'expense';
          let normalized: any;
          if (sourceHint === 'mobile' || raw.type === 'expense') {
            normalized = normalizeFieldExpenseRecord(raw, sourceHint);
          } else {
            const updMs = toEpochMs(raw.updatedAt ?? raw.updated_at, Date.now());
            normalized = {
              ...raw,
              id: String(raw.id),
              device_type: raw.device_type || 'desktop',
              isDeleted: Boolean(raw.isDeleted ?? raw.is_deleted ?? false),
              updatedAt: updMs,
              updated_at: toIsoTimestamp(updMs),
            };
          }
          if (!normalized) return null;
          if (keepStoredDirection) {
            return { ...normalized, type: storedType, scope: storedRow?.scope || normalized.scope };
          }
          if (explicitType === 'income' || explicitType === 'expense') return { ...normalized, type: explicitType };
          return normalized;
        },
        sortByUpdatedDesc
      );
      const reviewCasesMerge = mergeSortedLists(
        activeOnly(Array.isArray(store.reviewCases) ? store.reviewCases : []).map((r: any) => normalizeReviewCaseRecord(r)).filter(Boolean) as any[],
        activeOnly(incomingReviewCases),
        (raw) => normalizeReviewCaseRecord(raw, sourceHint),
        sortByUpdatedDesc
      );

      const reconcileSoftDeletedCollection = <T extends { id: string; updated_at?: string; updatedAt?: number | string; isDeleted?: boolean }>(
        mergedActive: T[],
        previousRaw: any[],
        incomingRaw: any[],
        entityType: string
      ): T[] => {
        const resultMap = new Map<string, any>();
        for (const item of mergedActive) {
          if (!item || !item.id) continue;
          const delTime = tombstoneAffectsEntity(item.id, entityType) && mergedDeletedIds[item.id] ? toEpochMs(mergedDeletedIds[item.id], 0) : 0;
          const itemTime = toEpochMs(item.updatedAt ?? item.updated_at, 0);
          if (delTime > 0 && itemTime <= delTime) {
            const delIso = toIsoTimestamp(delTime);
            resultMap.set(item.id, {
              ...item,
              isDeleted: true,
              is_deleted: true,
              deletedAt: delIso,
              updatedAt: delTime,
              updated_at: delIso,
            });
          } else {
            if (delTime > 0 && itemTime > delTime) {
              if (tombstoneAffectsEntity(item.id, entityType)) {
                delete mergedDeletedIds[item.id];
                delete mergedTombstones[item.id];
              }
            }
            resultMap.set(item.id, { ...item, isDeleted: false, is_deleted: false });
          }
        }

        for (const source of [...previousRaw, ...incomingRaw]) {
          if (!source || !source.id) continue;
          const sid = String(source.id);
          if (resultMap.has(sid)) {
            // السجل موجود وحي في المخزن، والنسخة الواردة بتقول إنه محذوف:
            // الحذف بيتطبق لو وقت الحذف أحدث من آخر تحديث للسجل. من غير ده
            // كان الحذف بيضيع والسجل بيرجع في أول سحب — وده اللي كان بيسيب
            // فرق بين المصروفات والرصيد.
            if (source.isDeleted === true || source.is_deleted === true) {
              const srcTime = toEpochMs(source.updatedAt ?? source.updated_at ?? source.deletedAt, 0);
              const current = resultMap.get(sid);
              const currentTime = toEpochMs(current?.updatedAt ?? current?.updated_at, 0);
              if (srcTime >= currentTime) {
                const finalMs = Math.max(srcTime, Date.now());
                const finalIso = toIsoTimestamp(finalMs);
                mergedDeletedIds[sid] = finalIso;
                mergedTombstones[sid] = { id: sid, type: entityType, deletedAt: finalIso, updatedAt: finalMs };
                resultMap.set(sid, {
                  ...current,
                  ...source,
                  id: sid,
                  isDeleted: true,
                  is_deleted: true,
                  deletedAt: finalIso,
                  updatedAt: finalMs,
                  updated_at: finalIso,
                });
              }
            }
            continue;
          }
          const delTime = tombstoneAffectsEntity(sid, entityType) && mergedDeletedIds[sid] ? toEpochMs(mergedDeletedIds[sid], 0) : 0;
          if (delTime > 0 || source.isDeleted === true || source.is_deleted === true) {
            const srcTime = toEpochMs(source.updatedAt ?? source.updated_at, 0);
            const finalMs = Math.max(delTime, srcTime, Date.now());
            const finalIso = toIsoTimestamp(finalMs);
            if (!mergedDeletedIds[sid] || finalMs > toEpochMs(mergedDeletedIds[sid], 0)) {
              mergedDeletedIds[sid] = finalIso;
              mergedTombstones[sid] = { id: sid, type: entityType, deletedAt: finalIso, updatedAt: finalMs };
            }
            resultMap.set(sid, {
              ...source,
              id: sid,
              isDeleted: true,
              is_deleted: true,
              deletedAt: finalIso,
              updatedAt: finalMs,
              updated_at: finalIso,
            });
          }
        }

        return Array.from(resultMap.values());
      };

      const storedClients = reconcileSoftDeletedCollection(clientsMerge.merged, existingClients, incomingClients, 'client');
      const storedCases = reconcileSoftDeletedCollection(casesMerge.merged, existingCases, incomingCases, 'case');
      const storedSessions = reconcileSoftDeletedCollection(sessionsMerge.merged, existingSessions, incomingSessions, 'session');
      const storedArchive = reconcileSoftDeletedCollection(archiveMerge.merged, existingArchive, incomingArchive, 'archive');
      const storedDocuments = reconcileSoftDeletedCollection(documentsMerge.merged, existingDocuments, incomingDocuments, 'document');
      const storedAudioNotes = reconcileSoftDeletedCollection(audioNotesMerge.merged, existingAudioNotes, incomingAudioNotes, 'audio_note');

      officeDbStore = {
        ...store,
        cases: storedCases,
        sessions: storedSessions,
        hearings: storedSessions,
        clients: storedClients,
        archive: storedArchive,
        documents: storedDocuments,
        audio_notes: storedAudioNotes,
        executions: reconcileSoftDeletedCollection(executionsMerge.merged, store.executions || [], incomingExecutions, 'execution'),
        borrowings: reconcileSoftDeletedCollection(borrowingsMerge.merged, store.borrowings || [], incomingBorrowings, 'borrow'),
        notes: reconcileSoftDeletedCollection(notesMerge.merged, store.notes || [], incomingNotes, 'note'),
        financeTransactions: reconcileSoftDeletedCollection(financeMerge.merged, store.financeTransactions || [], incomingFinance, 'expense'),
        reviewCases: reconcileSoftDeletedCollection(reviewCasesMerge.merged, store.reviewCases || [], incomingReviewCases, 'review_case'),
        deletedIds: mergedDeletedIds,
        tombstones: mergedTombstones,
        auditLog: appendAuditLog((store as any).auditLog, versioned.superseded),
        pendingConflicts: appendConflicts((store as any).pendingConflicts, versioned.conflicts),
        updated_at: new Date().toISOString(),
      };

      try {
        fs.writeFileSync(DB_STORAGE_PATH, JSON.stringify(officeDbStore, null, 2), 'utf-8');
      } catch (err) {
        console.error('Failed to write office sync DB to disk:', err);
      }

      const recordsReceived =
        clientsMerge.addedCount +
        clientsMerge.updatedCount +
        casesMerge.addedCount +
        casesMerge.updatedCount +
        sessionsMerge.addedCount +
        sessionsMerge.updatedCount +
        archiveMerge.addedCount +
        archiveMerge.updatedCount +
        documentsMerge.addedCount +
        documentsMerge.updatedCount +
        executionsMerge.addedCount +
        executionsMerge.updatedCount +
        borrowingsMerge.addedCount +
        borrowingsMerge.updatedCount +
        notesMerge.addedCount +
        notesMerge.updatedCount +
        audioNotesMerge.addedCount +
        audioNotesMerge.updatedCount +
        financeMerge.addedCount +
        financeMerge.updatedCount;

      const acceptedIds = Array.from(
        new Set([
          ...incomingClients.map((x: any) => x?.id).filter(Boolean),
          ...incomingCases.map((x: any) => x?.id).filter(Boolean),
          ...incomingSessions.map((x: any) => x?.id).filter(Boolean),
          ...incomingArchive.map((x: any) => x?.id).filter(Boolean),
          ...incomingDocuments.map((x: any) => x?.id).filter(Boolean),
          ...incomingExecutions.map((x: any) => x?.id).filter(Boolean),
          ...incomingBorrowings.map((x: any) => x?.id).filter(Boolean),
          ...incomingNotesRaw.map((x: any) => x?.id).filter(Boolean),
          ...incomingAudioNotes.map((x: any) => x?.id).filter(Boolean),
          ...incomingFinance.map((x: any) => x?.id).filter(Boolean),
          ...Object.keys(mergedDeletedIds),
        ])
      );

      const onlyNonDeleted = (arr: any[]) => arr.filter((x) => !x.isDeleted && !x.is_deleted);

      return res.json({
        success: true,
        message: 'تم استقبال ودمج وفرز البيانات بنجاح',
        recordsReceived,
        acceptedIds,
        casesMerged: casesMerge.addedCount + casesMerge.updatedCount,
        clientsMerged: clientsMerge.addedCount + clientsMerge.updatedCount,
        sessionsMerged: sessionsMerge.addedCount + sessionsMerge.updatedCount,
        documentsMerged: documentsMerge.addedCount + documentsMerge.updatedCount,
        audioNotesMerged: audioNotesMerge.addedCount + audioNotesMerge.updatedCount,
        cases: onlyNonDeleted(storedCases),
        sessions: onlyNonDeleted(storedSessions),
        hearings: onlyNonDeleted(storedSessions),
        clients: onlyNonDeleted(storedClients),
        archive: onlyNonDeleted(storedArchive),
        documents: onlyNonDeleted(storedDocuments),
        audio_notes: onlyNonDeleted(storedAudioNotes),
        deletedIds: mergedDeletedIds,
        updated_at: officeDbStore.updated_at,
        serverTimestamp: Date.now(),
      });
    } catch (e: any) {
      return res.status(e?.status || 500).json({ success: false, error: e?.error || e?.message || 'SERVER_SYNC_ERROR', message: e?.message });
    }
  });

  // API Route: Network Info (for direct Wi-Fi linking between Android & PC)
  app.get('/api/network-info', (req, res) => {
    try {
      const interfaces = os.networkInterfaces();
      const addresses: string[] = [];

      for (const name of Object.keys(interfaces)) {
        for (const iface of interfaces[name] || []) {
          if (iface.family === 'IPv4' && !iface.internal) {
            addresses.push(iface.address);
          }
        }
      }

      return res.json({
        localIps: addresses,
        primaryIp: addresses[0] || 'localhost',
        port: PORT,
      });
    } catch {
      return res.json({ localIps: [], primaryIp: 'localhost', port: PORT });
    }
  });

  // API Route: Client IP detection
  app.get('/api/client-ip', (req, res) => {
    const forwarded = req.headers['x-forwarded-for'];
    const ip = typeof forwarded === 'string' 
      ? forwarded.split(',')[0].trim() 
      : (req.socket.remoteAddress || '127.0.0.1');
    res.json({ ip });
  });

  // ============================================================================
  // Government & Judicial Portals Embedded Reverse Proxy Engine
  // - Uses native http/https with HTTP/1.1 + permissive gov TLS + zlib
  // - Maintains per-session server Cookie Jar across redirects & AJAX calls
  // - Rewrites HTML, CSS, forms, links, fetch/XHR so portals run embedded
  // - Guards against SSRF (blocks loopback/private/link-local targets)
  // ============================================================================
  interface GovStoredCookie {
    name: string;
    value: string;
    domain: string;
    path: string;
    hostOnly: boolean;
    secure: boolean;
    expiresAt?: number;
  }

  const govCookieJars = new Map<string, { lastUsed: number; cookies: GovStoredCookie[] }>();
  const GOV_CHROME_UA =
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36';

  const isPrivateOrReservedIp = (ipRaw: string): boolean => {
    let ip = ipRaw.trim().toLowerCase();
    if (ip.startsWith('::ffff:')) ip = ip.slice(7);
    if (net.isIPv4(ip)) {
      const parts = ip.split('.').map(Number);
      if (parts.length !== 4 || parts.some((n) => Number.isNaN(n))) return true;
      const [a, b] = parts;
      if (a === 0 || a === 10 || a === 127) return true;
      if (a === 169 && b === 254) return true;
      if (a === 172 && b >= 16 && b <= 31) return true;
      if (a === 192 && b === 168) return true;
      if (a === 100 && b >= 64 && b <= 127) return true;
      if (a >= 224) return true;
      return false;
    }
    if (net.isIPv6(ip)) {
      if (ip === '::' || ip === '::1') return true;
      if (ip.startsWith('fc') || ip.startsWith('fd') || ip.startsWith('fe80') || ip.startsWith('ff')) return true;
      return false;
    }
    return true;
  };

  const validateGovTargetUrl = (rawUrl: string): URL | null => {
    try {
      const u = new URL(rawUrl);
      if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
      if (u.port && !['80', '443', '8080', '8443'].includes(u.port)) return null;
      const host = u.hostname.toLowerCase().replace(/^\[|\]$/g, '');
      if (
        !host ||
        host === 'localhost' ||
        host.endsWith('.localhost') ||
        host.endsWith('.local') ||
        host.endsWith('.internal')
      ) {
        return null;
      }
      if (net.isIP(host) && isPrivateOrReservedIp(host)) return null;
      return u;
    } catch {
      return null;
    }
  };

  const safeGovDnsLookup: typeof dns.lookup = ((hostname: string, options: any, callback: any) => {
    const cb = typeof options === 'function' ? options : callback;
    const opts = typeof options === 'function' ? {} : options;
    dns.lookup(hostname, opts, (err: NodeJS.ErrnoException | null, address: any, family: number) => {
      if (err) return cb(err, address, family);
      const list = Array.isArray(address) ? address.map((a) => a.address) : [String(address)];
      if (list.some((ip) => isPrivateOrReservedIp(ip))) {
        return cb(new Error('BLOCKED_PRIVATE_IP'), address, family);
      }
      return cb(null, address, family);
    });
  }) as any;

  const parseCookieHeaderMap = (header?: string): Record<string, string> => {
    const out: Record<string, string> = {};
    if (!header) return out;
    for (const part of header.split(';')) {
      const idx = part.indexOf('=');
      if (idx > 0) {
        const k = part.slice(0, idx).trim();
        const v = part.slice(idx + 1).trim();
        if (k) out[k] = v;
      }
    }
    return out;
  };

  const getOrCreateGovSid = (req: express.Request, res: express.Response): string => {
    const cookies = parseCookieHeaderMap(req.headers.cookie);
    let sid = cookies['legalai_gov_sid'];
    if (!sid || !/^[a-zA-Z0-9_-]{12,64}$/.test(sid)) {
      sid = crypto.randomBytes(18).toString('hex');
      const isHttpsOrLocal =
        req.secure ||
        req.headers['x-forwarded-proto'] === 'https' ||
        req.hostname === 'localhost' ||
        req.hostname === '127.0.0.1';
      res.setHeader(
        'Set-Cookie',
        isHttpsOrLocal
          ? `legalai_gov_sid=${sid}; Path=/; HttpOnly; SameSite=None; Secure; Partitioned`
          : `legalai_gov_sid=${sid}; Path=/; HttpOnly; SameSite=Lax`
      );
    }
    if (!govCookieJars.has(sid)) {
      if (govCookieJars.size > 200) {
        let oldestKey: string | null = null;
        let oldestTs = Infinity;
        for (const [k, v] of govCookieJars.entries()) {
          if (v.lastUsed < oldestTs) {
            oldestTs = v.lastUsed;
            oldestKey = k;
          }
        }
        if (oldestKey) govCookieJars.delete(oldestKey);
      }
      govCookieJars.set(sid, { lastUsed: Date.now(), cookies: [] });
    }
    const jar = govCookieJars.get(sid)!;
    jar.lastUsed = Date.now();
    return sid;
  };

  const storeGovSetCookies = (sid: string, targetUrl: URL, setCookieList?: string[]) => {
    if (!setCookieList || setCookieList.length === 0) return;
    const jar = govCookieJars.get(sid);
    if (!jar) return;
    const reqHost = targetUrl.hostname.toLowerCase();

    for (const raw of setCookieList) {
      const segments = raw.split(';').map((s) => s.trim());
      const nameVal = segments.shift();
      if (!nameVal) continue;
      const eqIdx = nameVal.indexOf('=');
      if (eqIdx <= 0) continue;
      const name = nameVal.slice(0, eqIdx).trim();
      const value = nameVal.slice(eqIdx + 1).trim();

      let domain = reqHost;
      let hostOnly = true;
      let cookiePath = '/';
      let secure = false;
      let expiresAt: number | undefined;

      for (const attr of segments) {
        const aIdx = attr.indexOf('=');
        const aKey = (aIdx >= 0 ? attr.slice(0, aIdx) : attr).trim().toLowerCase();
        const aVal = aIdx >= 0 ? attr.slice(aIdx + 1).trim() : '';
        if (aKey === 'domain' && aVal) {
          const cleanDom = aVal.replace(/^\./, '').toLowerCase();
          if (reqHost === cleanDom || reqHost.endsWith(`.${cleanDom}`)) {
            domain = cleanDom;
            hostOnly = false;
          }
        } else if (aKey === 'path' && aVal.startsWith('/')) {
          cookiePath = aVal;
        } else if (aKey === 'secure') {
          secure = true;
        } else if (aKey === 'max-age') {
          const secs = Number(aVal);
          if (!Number.isNaN(secs)) expiresAt = Date.now() + secs * 1000;
        } else if (aKey === 'expires' && !expiresAt) {
          const parsedDate = Date.parse(aVal);
          if (!Number.isNaN(parsedDate)) expiresAt = parsedDate;
        }
      }

      jar.cookies = jar.cookies.filter(
        (c) => !(c.name === name && c.domain === domain && c.path === cookiePath)
      );
      if (expiresAt !== undefined && expiresAt <= Date.now()) continue;
      jar.cookies.push({ name, value, domain, path: cookiePath, hostOnly, secure, expiresAt });
    }
  };

  const buildGovCookieHeader = (sid: string, targetUrl: URL): string => {
    const jar = govCookieJars.get(sid);
    if (!jar) return '';
    const now = Date.now();
    jar.cookies = jar.cookies.filter((c) => !c.expiresAt || c.expiresAt > now);
    const host = targetUrl.hostname.toLowerCase();
    const reqPath = targetUrl.pathname || '/';
    const isHttps = targetUrl.protocol === 'https:';

    const matched = jar.cookies.filter((c) => {
      if (c.secure && !isHttps) return false;
      const domainMatch = c.hostOnly
        ? host === c.domain
        : host === c.domain || host.endsWith(`.${c.domain}`);
      if (!domainMatch) return false;
      return reqPath.startsWith(c.path);
    });
    return matched.map((c) => `${c.name}=${c.value}`).join('; ');
  };

  const decompressResponseBody = (buf: Buffer, contentEncoding?: string): Buffer => {
    const enc = (contentEncoding || '').toLowerCase();
    try {
      if (enc.includes('gzip')) return zlib.gunzipSync(buf);
      if (enc.includes('deflate')) return zlib.inflateSync(buf);
      if (enc.includes('br')) return zlib.brotliDecompressSync(buf);
    } catch {
      return buf;
    }
    return buf;
  };

  const singleGovHttpRequest = (
    targetUrl: URL,
    method: string,
    headers: Record<string, string>,
    bodyBuffer?: Buffer
  ): Promise<{ statusCode: number; headers: http.IncomingHttpHeaders; body: Buffer }> => {
    return new Promise((resolve, reject) => {
      const isHttps = targetUrl.protocol === 'https:';
      const transport = isHttps ? https : http;
      const reqOpts: https.RequestOptions = {
        method,
        headers,
        timeout: 8500,
        maxHeaderSize: 131072,
        lookup: safeGovDnsLookup,
        ...(isHttps
          ? {
              rejectUnauthorized: false,
              ALPNProtocols: ['http/1.1'],
              secureOptions: crypto.constants.SSL_OP_LEGACY_SERVER_CONNECT,
            }
          : {}),
      };

      const remoteReq = transport.request(targetUrl, reqOpts, (remoteRes) => {
        const chunks: Buffer[] = [];
        remoteRes.on('data', (chunk: Buffer) => chunks.push(chunk));
        remoteRes.on('end', () => {
          const raw = Buffer.concat(chunks);
          const decoded = decompressResponseBody(raw, remoteRes.headers['content-encoding']);
          resolve({
            statusCode: remoteRes.statusCode || 200,
            headers: remoteRes.headers,
            body: decoded,
          });
        });
        remoteRes.on('error', reject);
      });

      remoteReq.on('timeout', () => {
        const timeoutErr: any = new Error('ETIMEDOUT');
        timeoutErr.code = 'ETIMEDOUT';
        remoteReq.destroy(timeoutErr);
      });
      remoteReq.on('error', reject);

      if (bodyBuffer && bodyBuffer.length > 0 && method !== 'GET' && method !== 'HEAD') {
        remoteReq.write(bodyBuffer);
      }
      remoteReq.end();
    });
  };

  const toProxiedUrl = (rawRef: string, baseUrl: string): string => {
    const trimmed = rawRef.trim();
    if (
      !trimmed ||
      trimmed.startsWith('#') ||
      trimmed.startsWith('javascript:') ||
      trimmed.startsWith('mailto:') ||
      trimmed.startsWith('tel:') ||
      trimmed.startsWith('data:') ||
      trimmed.startsWith('blob:') ||
      trimmed.startsWith('/api/gov-proxy')
    ) {
      return rawRef;
    }
    try {
      const resolved = new URL(trimmed, baseUrl);
      if (resolved.protocol !== 'http:' && resolved.protocol !== 'https:') return rawRef;
      return `/api/gov-proxy?url=${encodeURIComponent(resolved.href)}`;
    } catch {
      return rawRef;
    }
  };

  const rewriteCssUrls = (cssText: string, baseUrl: string): string => {
    return cssText.replace(/url\(\s*(['"]?)([^'")]+)\1\s*\)/gi, (_m, quote, urlVal) => {
      const rewritten = toProxiedUrl(urlVal, baseUrl);
      const q = quote || '"';
      return `url(${q}${rewritten}${q})`;
    });
  };

  const rewriteHtmlForProxy = (html: string, finalUrl: string): string => {
    const baseHref = new URL('.', finalUrl).href;

    // Strip meta CSP / X-Frame-Options & existing base tags
    let out = html
      .replace(/<meta[^>]+http-equiv\s*=\s*["']?(?:content-security-policy|x-frame-options)["']?[^>]*>/gi, '')
      .replace(/<base\b[^>]*>/gi, '')
      .replace(/\s+integrity\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '');

    // Rewrite meta refresh redirects
    out = out.replace(
      /(<meta[^>]+http-equiv\s*=\s*["']?refresh["']?[^>]+content\s*=\s*["'][^"']*;\s*url=)([^"'\s>]+)([^"']*["'][^>]*>)/gi,
      (_m, pre, target, post) => `${pre}${toProxiedUrl(target, finalUrl)}${post}`
    );

    // Keep link/form navigation inside the embedded frame
    out = out.replace(
      /(<(?:a|form|area)\b[^>]*\btarget\s*=\s*)(?:"(?:_top|_parent|_blank)"|'(?:_top|_parent|_blank)'|(?:_top|_parent|_blank))/gi,
      '$1"_self"'
    );

    // Rewrite src / href / action / poster / data-src attributes
    out = out.replace(
      /(\b(?:href|src|action|poster|data-src)\s*=\s*)(?:"([^"]*)"|'([^']*)')/gi,
      (match, prefix, dqVal, sqVal) => {
        const val = dqVal !== undefined ? dqVal : sqVal;
        const q = dqVal !== undefined ? '"' : "'";
        if (!val) return match;
        return `${prefix}${q}${toProxiedUrl(val, finalUrl)}${q}`;
      }
    );

    // Rewrite srcset attributes
    out = out.replace(
      /(\bsrcset\s*=\s*)(?:"([^"]*)"|'([^']*)')/gi,
      (_match, prefix, dqVal, sqVal) => {
        const val = dqVal !== undefined ? dqVal : sqVal;
        const q = dqVal !== undefined ? '"' : "'";
        const rewritten = val
          .split(',')
          .map((entry: string) => {
            const parts = entry.trim().split(/\s+/);
            if (!parts[0]) return entry;
            parts[0] = toProxiedUrl(parts[0], finalUrl);
            return parts.join(' ');
          })
          .join(', ');
        return `${prefix}${q}${rewritten}${q}`;
      }
    );

    // Client-side interceptor script for dynamic fetch/XHR/forms/links & parent URL sync
    const shimScript = `<base href="${baseHref.replace(/"/g, '&quot;')}"><script>(function(){
  try {
    var TARGET_URL = ${JSON.stringify(finalUrl)};
    var PROXY_PATH = '/api/gov-proxy';
    window.__GOV_TARGET_URL__ = TARGET_URL;
    function toProxy(raw) {
      try {
        if (!raw || typeof raw !== 'string') return raw;
        var s = raw.trim();
        if (!s || s.charAt(0) === '#' || s.indexOf('javascript:') === 0 || s.indexOf('mailto:') === 0 || s.indexOf('tel:') === 0 || s.indexOf('data:') === 0 || s.indexOf('blob:') === 0) return raw;
        if (s.indexOf(PROXY_PATH) === 0 || s.indexOf(location.origin + PROXY_PATH) === 0) return raw;
        var abs = new URL(s, TARGET_URL).href;
        if (abs.indexOf('http://') === 0 || abs.indexOf('https://') === 0) {
          return location.origin + PROXY_PATH + '?url=' + encodeURIComponent(abs);
        }
        return raw;
      } catch(e) { return raw; }
    }
    var origFetch = window.fetch;
    if (origFetch) {
      window.fetch = function(input, init) {
        if (typeof input === 'string') {
          input = toProxy(input);
        } else if (input && typeof input === 'object' && input.url) {
          var nextUrl = toProxy(input.url);
          if (nextUrl !== input.url) {
            try { input = new Request(nextUrl, input); } catch(e) {}
          }
        }
        return origFetch.call(this, input, init);
      };
    }
    var origXhrOpen = XMLHttpRequest.prototype.open;
    XMLHttpRequest.prototype.open = function(method, url) {
      var args = Array.prototype.slice.call(arguments);
      if (typeof url === 'string') args[1] = toProxy(url);
      return origXhrOpen.apply(this, args);
    };
    window.open = function(url) {
      if (url && typeof url === 'string') {
        location.assign(toProxy(url));
      }
      return window;
    };
    var origPush = history.pushState;
    history.pushState = function(st, title, url) {
      try {
        if (url) {
          var resolved = new URL(String(url), TARGET_URL).href;
          TARGET_URL = resolved;
          window.parent.postMessage({ type: 'gov-proxy-navigate', url: TARGET_URL, title: document.title }, '*');
          return origPush.call(this, st, title, PROXY_PATH + '?url=' + encodeURIComponent(resolved));
        }
        return origPush.apply(this, arguments);
      } catch(e) {}
    };
    var origReplace = history.replaceState;
    history.replaceState = function(st, title, url) {
      try {
        if (url) {
          var resolved = new URL(String(url), TARGET_URL).href;
          TARGET_URL = resolved;
          window.parent.postMessage({ type: 'gov-proxy-navigate', url: TARGET_URL, title: document.title }, '*');
          return origReplace.call(this, st, title, PROXY_PATH + '?url=' + encodeURIComponent(resolved));
        }
        return origReplace.apply(this, arguments);
      } catch(e) {}
    };
    document.addEventListener('click', function(ev) {
      var el = ev.target && ev.target.closest ? ev.target.closest('a[href]') : null;
      if (!el) return;
      var href = el.getAttribute('href') || '';
      if (!href || href.charAt(0) === '#' || href.indexOf('javascript:') === 0 || href.indexOf('mailto:') === 0 || href.indexOf('tel:') === 0) return;
      if (href.indexOf(PROXY_PATH) === -1) {
        el.setAttribute('href', toProxy(href));
      }
      el.setAttribute('target', '_self');
    }, true);
    document.addEventListener('submit', function(ev) {
      var form = ev.target;
      if (!form || form.tagName !== 'FORM') return;
      var act = form.getAttribute('action') || '';
      if (act.indexOf(PROXY_PATH) === -1) {
        form.setAttribute('action', toProxy(act || TARGET_URL));
      }
      form.setAttribute('target', '_self');
    }, true);
    function notifyParent() {
      try {
        window.parent.postMessage({ type: 'gov-proxy-navigate', url: TARGET_URL, title: document.title || TARGET_URL }, '*');
      } catch(e) {}
    }
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', notifyParent);
    } else {
      notifyParent();
    }
    window.addEventListener('load', notifyParent);
  } catch(e) {}
})();</script>`;

    if (/<head\b[^>]*>/i.test(out)) {
      out = out.replace(/<head\b([^>]*)>/i, `<head$1>${shimScript}`);
    } else {
      out = shimScript + out;
    }

    return out;
  };

  app.all('/api/gov-proxy', express.raw({ type: '*/*', limit: '25mb' }), async (req, res) => {
    const rawTargetUrl = String(req.query.url || '').trim();
    const initialParsed = validateGovTargetUrl(rawTargetUrl);
    if (!initialParsed) {
      return res.status(400).send('رابط غير صالح أو غير مسموح به أمنياً');
    }

    const sid = getOrCreateGovSid(req, res);

    try {
      let currentUrl = initialParsed;
      let method = (req.method || 'GET').toUpperCase();
      let bodyBuf: Buffer | undefined = Buffer.isBuffer(req.body)
        ? req.body
        : req.body && typeof req.body === 'string'
        ? Buffer.from(req.body, 'utf-8')
        : undefined;

      // Determine safe Referer to send upstream
      let upstreamReferer = `${currentUrl.origin}/`;
      if (req.headers.referer) {
        try {
          const refParsed = new URL(String(req.headers.referer));
          const innerRef = refParsed.searchParams.get('url');
          if (innerRef && validateGovTargetUrl(innerRef)) {
            upstreamReferer = innerRef;
          }
        } catch {}
      }

      let remoteResult: { statusCode: number; headers: http.IncomingHttpHeaders; body: Buffer } | null = null;
      const maxRedirects = 6;

      for (let hop = 0; hop <= maxRedirects; hop++) {
        const forwardHeaders: Record<string, string> = {
          'User-Agent': GOV_CHROME_UA,
          'Accept': String(
            req.headers.accept ||
              'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,image/apng,*/*;q=0.8'
          ),
          'Accept-Language': 'ar,en-US;q=0.9,en;q=0.8',
          'Accept-Encoding': 'gzip, deflate, br',
          'Referer': upstreamReferer,
          'Connection': 'close',
        };

        if (method !== 'GET' && method !== 'HEAD') {
          forwardHeaders['Origin'] = currentUrl.origin;
          if (req.headers['content-type']) {
            forwardHeaders['Content-Type'] = String(req.headers['content-type']);
          }
          if (bodyBuf) {
            forwardHeaders['Content-Length'] = String(bodyBuf.length);
          }
        } else {
          forwardHeaders['Upgrade-Insecure-Requests'] = '1';
        }

        const cookieHeader = buildGovCookieHeader(sid, currentUrl);
        if (cookieHeader) {
          forwardHeaders['Cookie'] = cookieHeader;
        }

        const resp = await singleGovHttpRequest(currentUrl, method, forwardHeaders, bodyBuf);

        // Capture Set-Cookie at every redirect hop
        const rawSetCookies = resp.headers['set-cookie'];
        if (rawSetCookies) {
          const arr = Array.isArray(rawSetCookies) ? rawSetCookies : [String(rawSetCookies)];
          storeGovSetCookies(sid, currentUrl, arr);
        }

        const isRedirect =
          [301, 302, 303, 307, 308].includes(resp.statusCode) &&
          typeof resp.headers.location === 'string' &&
          resp.headers.location.length > 0;

        if (isRedirect && hop < maxRedirects) {
          const nextCandidate = new URL(resp.headers.location!, currentUrl.href).href;
          const validatedNext = validateGovTargetUrl(nextCandidate);
          if (!validatedNext) break;
          upstreamReferer = currentUrl.href;
          currentUrl = validatedNext;
          if ([301, 302, 303].includes(resp.statusCode)) {
            method = 'GET';
            bodyBuf = undefined;
          }
          continue;
        }

        remoteResult = resp;
        break;
      }

      if (!remoteResult) {
        throw new Error('EMPTY_PROXY_RESPONSE');
      }

      // Copy safe headers while stripping frame-blocking and hop-by-hop headers
      const blockedHeaders = new Set([
        'x-frame-options',
        'content-security-policy',
        'content-security-policy-report-only',
        'cross-origin-embedder-policy',
        'cross-origin-opener-policy',
        'cross-origin-resource-policy',
        'strict-transport-security',
        'content-encoding',
        'content-length',
        'transfer-encoding',
        'set-cookie',
        'connection',
        'keep-alive',
      ]);

      for (const [k, v] of Object.entries(remoteResult.headers)) {
        const lower = k.toLowerCase();
        if (blockedHeaders.has(lower) || v === undefined) continue;
        if (lower === 'refresh' && typeof v === 'string') {
          res.setHeader(
            'Refresh',
            v.replace(/(url=)(.+)$/i, (_m, p, target) => `${p}${toProxiedUrl(target, currentUrl.href)}`)
          );
          continue;
        }
        try {
          res.setHeader(k, v as any);
        } catch {}
      }

      if (!res.getHeader('Access-Control-Allow-Origin')) {
        res.setHeader('Access-Control-Allow-Origin', '*');
      }
      res.setHeader('X-Gov-Final-Url', currentUrl.href);

      const contentType = String(remoteResult.headers['content-type'] || '').toLowerCase();

      if (contentType.includes('text/html') || (!contentType && remoteResult.body.slice(0, 256).toString('utf8').toLowerCase().includes('<html'))) {
        let charset = 'utf-8';
        const csMatch = contentType.match(/charset=([^;\s"']+)/i);
        if (csMatch) charset = csMatch[1].trim().toLowerCase();

        let htmlText: string;
        try {
          htmlText = new TextDecoder(charset).decode(remoteResult.body);
        } catch {
          htmlText = remoteResult.body.toString('utf-8');
        }

        const rewrittenHtml = rewriteHtmlForProxy(htmlText, currentUrl.href);
        res.setHeader('Content-Type', 'text/html; charset=utf-8');
        res.setHeader('Cache-Control', 'no-store');
        return res.status(remoteResult.statusCode).send(rewrittenHtml);
      }

      if (contentType.includes('text/css')) {
        const cssText = remoteResult.body.toString('utf-8');
        const rewrittenCss = rewriteCssUrls(cssText, currentUrl.href);
        res.setHeader('Content-Type', 'text/css; charset=utf-8');
        return res.status(remoteResult.statusCode).send(rewrittenCss);
      }

      return res.status(remoteResult.statusCode).send(remoteResult.body);
    } catch (err: any) {
      const errCode = err?.code || err?.message || 'NETWORK_ERROR';
      const safeTargetUrl = initialParsed.href
        .replace(/&/g, '&amp;')
        .replace(/"/g, '&quot;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;');
      const isTimeout = errCode === 'ETIMEDOUT' || errCode === 'ECONNABORTED';

      return res.status(200).send(`<!DOCTYPE html>
<html dir="rtl" lang="ar">
<head>
  <meta charset="utf-8">
  <title>بوابة الخدمات القضائية والحكومية الرسمية</title>
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body {
      font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Cairo', Tahoma, sans-serif;
      background: radial-gradient(circle at 50% 20%, #0f172a 0%, #020617 100%);
      color: #f1f5f9;
      min-height: 100vh;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      padding: 24px;
      direction: rtl;
    }
    .card {
      background: rgba(30, 41, 59, 0.78);
      backdrop-filter: blur(16px);
      border: 1px solid rgba(255, 255, 255, 0.12);
      border-radius: 20px;
      padding: 28px 24px;
      max-width: 650px;
      width: 100%;
      text-align: center;
      box-shadow: 0 25px 50px -12px rgba(0, 0, 0, 0.5);
    }
    .badge {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      padding: 6px 14px;
      background: rgba(245, 158, 11, 0.15);
      border: 1px solid rgba(245, 158, 11, 0.3);
      color: #cbd5e1;
      font-size: 12px;
      font-weight: 700;
      border-radius: 9999px;
      margin-bottom: 14px;
    }
    h1 { font-size: 19px; font-weight: 900; color: #ffffff; margin-bottom: 10px; }
    p { font-size: 13px; color: #cbd5e1; line-height: 1.7; margin-bottom: 18px; }
    .actions { display: flex; flex-wrap: wrap; gap: 10px; justify-content: center; }
    .main-btn {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 8px;
      background: linear-gradient(135deg, #1e293b 0%, #0f172a 100%);
      color: #020617;
      font-weight: 800;
      font-size: 13px;
      padding: 13px 22px;
      border-radius: 14px;
      text-decoration: none;
      box-shadow: 0 10px 20px -5px rgba(245, 158, 11, 0.35);
      transition: transform 0.15s ease;
      flex: 1 1 240px;
    }
    .main-btn:hover { transform: translateY(-1px); }
    .retry-btn {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 6px;
      background: rgba(255, 255, 255, 0.08);
      border: 1px solid rgba(255, 255, 255, 0.15);
      color: #f8fafc;
      font-weight: 700;
      font-size: 13px;
      padding: 13px 18px;
      border-radius: 14px;
      text-decoration: none;
      cursor: pointer;
    }
    .retry-btn:hover { background: rgba(255, 255, 255, 0.14); }
    .section-label {
      margin-top: 22px;
      padding-top: 18px;
      border-top: 1px solid rgba(255, 255, 255, 0.08);
      font-size: 12px;
      font-weight: 700;
      color: #38bdf8;
      margin-bottom: 10px;
    }
    .quick-links {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(145px, 1fr));
      gap: 8px;
    }
    .quick-btn {
      padding: 10px 10px;
      border-radius: 12px;
      background: rgba(16, 185, 129, 0.1);
      border: 1px solid rgba(16, 185, 129, 0.25);
      color: #ecfdf5;
      text-decoration: none;
      font-size: 11px;
      font-weight: 700;
      display: block;
    }
    .quick-btn:hover { background: rgba(16, 185, 129, 0.22); }
    .footer-tip { margin-top: 16px; font-size: 11px; color: #94a3b8; line-height: 1.6; }
  </style>
</head>
<body>
  <div class="card">
    <div class="badge">⚖️ بوابة العبور المباشر من جهازك</div>
    <h1>${isTimeout ? 'هذه البوابة محصورة جغرافياً على الشبكات المصرية' : 'تعذر الوصول عبر الوسيط السحابي'}</h1>
    <p>
      ${
        isTimeout
          ? 'خادم البوابة المطلوبة يحجب الاتصال الآتي من الخوادم السحابية الأجنبية ويسمح بالاتصال مباشرة من عنوان IP محلي داخل مصر. افتحها مباشرة عبر متصفح جهازك أدناه أو من تطبيق سطح المكتب (EXE).'
          : `تعذر جلب الصفحة عبر الوسيط (${String(errCode).replace(/</g, '&lt;')}). يمكنك فتحها مباشرة من متصفحك بالضغط على الزر أدناه.`
      }
    </p>
    <div class="actions">
      <a href="${safeTargetUrl}" target="_blank" rel="noopener noreferrer" class="main-btn">
        <span>🔗 فتح البوابة مباشرة من جهازك الآن</span>
      </a>
      <a href="/api/gov-proxy?url=${encodeURIComponent(initialParsed.href)}" class="retry-btn">
        <span>↻ إعادة المحاولة</span>
      </a>
    </div>
    <div class="section-label">بوابات قضائية وحكومية متاحة مدمجة هنا فوراً:</div>
    <div class="quick-links">
      <a href="/api/gov-proxy?url=${encodeURIComponent('https://moj.gov.eg')}" class="quick-btn">📜 وزارة العدل</a>
      <a href="/api/gov-proxy?url=${encodeURIComponent('https://digital.gov.eg')}" class="quick-btn">🏢 مصر الرقمية</a>
      <a href="/api/gov-proxy?url=${encodeURIComponent('https://cc.gov.eg')}" class="quick-btn">⚖️ محكمة النقض</a>
      <a href="/api/gov-proxy?url=${encodeURIComponent('https://elec.eecourts.gov.eg')}" class="quick-btn">🏛️ المحاكم الاقتصادية</a>
      <a href="/api/gov-proxy?url=${encodeURIComponent('https://egyls.com')}" class="quick-btn">👥 نقابة المحامين</a>
    </div>
    <div class="footer-tip">
      💡 في تطبيق سطح المكتب (EXE) أو عند التشغيل المحلي من جهازك داخل مصر، تُفتح النيابة العامة ومجلس الدولة مباشرة داخل الإطار المدمج دون قيود جغرافية.
    </div>
  </div>
</body>
</html>`);
    }
  });

  // API Route: Direct local folder launcher
  app.post('/api/open-folder', (req, res) => {
    const { folderPath } = req.body;
    if (!folderPath || typeof folderPath !== 'string') {
      return res.status(400).json({ error: 'مسار غير محدد' });
    }

    try {
      const isWin = process.platform === 'win32';
      const isMac = process.platform === 'darwin';
      const cmd = isWin 
        ? `explorer "${folderPath.replace(/\//g, '\\')}"` 
        : (isMac ? `open "${folderPath}"` : `xdg-open "${folderPath}"`);

      exec(cmd, (err) => {
        if (err) {
          return res.json({ success: false, error: err.message });
        }
        return res.json({ success: true });
      });
    } catch (err: any) {
      return res.json({ success: false, error: err.message });
    }
  });

  // Helper: Sanitize folder / file names
  const sanitizeName = (val: string) => {
    return (val || '')
      .trim()
      .replace(/[<>:"/\\|?*\x00-\x1F]/g, '_')
      .replace(/\s+/g, ' ')
      .trim();
  };

  const buildCumulativeOpponentSummary = (
    opponentName: string,
    opponentRole: string,
    clientName: string,
    clientRole: string,
    oppDirPath: string,
    currentCase?: { no?: string; sub?: string; court?: string },
    extraCases: Array<{ no?: string; sub?: string; court?: string }> = []
  ) => {
    const caseMap = new Map<string, { no: string; sub: string; court: string }>();
    try {
      if (fs.existsSync(oppDirPath)) {
        const entries = fs.readdirSync(oppDirPath, { withFileTypes: true });
        for (const ent of entries) {
          if (ent.isDirectory() && ent.name.startsWith('دعوى_')) {
            const inferredNo = ent.name.replace(/^دعوى_/, '').trim();
            if (inferredNo && !caseMap.has(inferredNo)) {
              let sub = '';
              let court = '';
              try {
                const cardPath = path.join(oppDirPath, ent.name, 'بطاقة_القضية.txt');
                if (fs.existsSync(cardPath)) {
                  const txt = fs.readFileSync(cardPath, 'utf-8');
                  const mCourt = txt.match(/المحكمة:\s*(.+)/);
                  const mSub = txt.match(/موضوع الدعوى:\s*(.+)/);
                  if (mCourt) court = mCourt[1].trim();
                  if (mSub) sub = mSub[1].trim();
                }
              } catch {}
              caseMap.set(inferredNo, { no: inferredNo, sub, court });
            }
          }
        }
      }
    } catch {}

    for (const c of extraCases || []) {
      const noKey = sanitizeName(c?.no || '');
      if (noKey) {
        caseMap.set(noKey, { no: c.no || noKey, sub: c.sub || '', court: c.court || '' });
      }
    }
    if (currentCase?.no) {
      const curKey = sanitizeName(currentCase.no);
      if (curKey) {
        caseMap.set(curKey, {
          no: currentCase.no,
          sub: currentCase.sub || '',
          court: currentCase.court || '',
        });
      }
    }

    const casesLines = Array.from(caseMap.values())
      .map(
        (c, idx) =>
          `  (${idx + 1}) رقم القضية: ${c.no || 'غير مسجل'} | المحكمة: ${c.court || 'غير محددة'} | الموضوع: ${c.sub || 'غير محدد'}`
      )
      .join('\n');

    return `======================================================
ملف الخصم: ${opponentName || 'غير محدد'}${opponentRole ? ` (${opponentRole})` : ''}
داخل ملف الموكل: ${clientName}${clientRole ? ` (${clientRole})` : ''}
إجمالي القضايا المسجلة ضد هذا الخصم: ${caseMap.size}
======================================================
قائمة القضايا المرتبطة بهذا الخصم:
${casesLines || '  - لا توجد قضايا مفهرسة بعد'}
======================================================
تاريخ التحديث والتنظيم: ${new Date().toLocaleString('ar-EG')}
المسار المحلي على الجهاز: ${oppDirPath}
======================================================`;
  };

  // API Route: Automatically create and organize opponent folder & file inside client folder
  app.post('/api/ensure-client-case-folder', (req, res) => {
    try {
      const {
        clientsBasePath = 'C:\\المكتب القانوني\\الموكلين',
        clientName,
        clients = [],
        opponentName,
        opponents = [],
        clientRole = '',
        opponentRole = '',
        caseNo,
        caseSub,
        caseCourt,
        allCasesForClientOpp = [],
      } = req.body;

      const clientEntries =
        Array.isArray(clients) && clients.length > 0
          ? clients.filter((c: any) => c && String(c.name || '').trim())
          : clientName
          ? [{ name: clientName, role: clientRole }]
          : [];

      if (clientEntries.length === 0) {
        return res.status(400).json({ error: 'اسم الموكل مطلوب' });
      }

      const oppEntries =
        Array.isArray(opponents) && opponents.length > 0
          ? opponents.filter((o: any) => o && String(o.name || '').trim())
          : [{ name: opponentName || 'خصم_غير_محدد', role: opponentRole }];

      const primaryClient = clientEntries[0];
      const primaryOpp = oppEntries[0];
      const safeClient = sanitizeName(primaryClient.name) || 'موكل_بدون_اسم';
      const safeOpp = sanitizeName(primaryOpp.name) || 'خصم_غير_محدد';
      const safeCaseNo = sanitizeName(caseNo) || 'رقم_دعوى_غير_مسجل';

      // Windows folder paths
      const clientFolder = `${clientsBasePath}\\${safeClient}`;
      const opponentFolder = `${clientFolder}\\${safeOpp}`;
      const caseFolder = `${opponentFolder}\\دعوى_${safeCaseNo}`;
      const opponentFilePath = `${opponentFolder}\\ملف_الخصم_${safeOpp}.txt`;
      const caseFilePath = `${caseFolder}\\بطاقة_القضية.txt`;

      const subFolders = [
        '1 - مستندات وأدلة الدعوى',
        '2 - محاضر الجلسات والأحكام',
        '3 - مذكرات الدفاع وطلبات المحكمة',
      ];

      const allClientsText = clientEntries
        .map((c: any) => (c.role ? `${c.name} (${c.role})` : c.name))
        .join('، ');
      const allOppsText = oppEntries
        .map((o: any) => (o.role ? `${o.name} (${o.role})` : o.name))
        .join('، ');

      const writeCaseTree = (baseRoot: string, cItem: any, oItem: any) => {
        const sCli = sanitizeName(cItem.name) || 'موكل_بدون_اسم';
        const sOpp = sanitizeName(oItem.name) || 'خصم_غير_محدد';
        const oppPath = path.join(baseRoot, sCli, sOpp);
        const cPath = path.join(oppPath, `دعوى_${safeCaseNo}`);
        fs.mkdirSync(cPath, { recursive: true });
        subFolders.forEach((sub) => {
          fs.mkdirSync(path.join(cPath, sub), { recursive: true });
        });

        const caseContent = `======================================================
رقم القضية: ${caseNo || 'غير مسجل'}
الموكلون: ${allClientsText}
الخصوم: ${allOppsText}
المحكمة: ${caseCourt || 'غير محددة'}
موضوع الدعوى: ${caseSub || 'غير محدد'}
تاريخ الإنشاء والتنظيم: ${new Date().toLocaleString('ar-EG')}
المسار: ${cPath}
======================================================`;

        fs.writeFileSync(path.join(cPath, 'بطاقة_القضية.txt'), caseContent, 'utf-8');
        const oppSummary = buildCumulativeOpponentSummary(
          oItem.name,
          oItem.role || opponentRole,
          cItem.name,
          cItem.role || clientRole,
          oppPath,
          { no: caseNo || safeCaseNo, sub: caseSub, court: caseCourt },
          allCasesForClientOpp
        );
        fs.writeFileSync(path.join(oppPath, `ملف_الخصم_${sOpp}.txt`), oppSummary, 'utf-8');
      };

      for (const cItem of clientEntries) {
        for (const oItem of oppEntries) {
          try {
            writeCaseTree(path.join(process.cwd(), 'workspace_storage', 'الموكلين'), cItem, oItem);
          } catch (fsErr) {
            console.warn('Local fs notice:', fsErr);
          }
          if (process.platform === 'win32') {
            try {
              writeCaseTree(clientsBasePath, cItem, oItem);
            } catch {
              // ignore if drive not mapped
            }
          }
        }
      }

      return res.json({
        success: true,
        clientFolder,
        opponentFolder,
        caseFolder,
        opponentFilePath,
        caseFilePath,
        message: `تم إنشاء وترتيب ملف الخصم (${safeOpp}) داخل ملف الموكل بنجاح`,
      });
    } catch (err: any) {
      return res.status(500).json({ error: err.message });
    }
  });

  // API Route: Batch organize all cases for a client into opponent folders
  app.post('/api/organize-client-cases', (req, res) => {
    try {
      const { clientsBasePath = 'C:\\المكتب القانوني\\الموكلين', clientName, cases = [] } = req.body;
      if (!clientName) {
        return res.status(400).json({ error: 'اسم الموكل مطلوب' });
      }

      const safeClient = sanitizeName(clientName);
      const createdOpponents: string[] = [];
      const casesByOpp = new Map<string, any[]>();

      cases.forEach((cs: any) => {
        const oppList = Array.isArray(cs.opponents) && cs.opponents.length > 0
          ? cs.opponents
          : [{ name: cs.opp || 'خصم_غير_محدد', role: cs.opponentRole || '' }];
        oppList.forEach((o: any) => {
          const oppName = String(o?.name || 'خصم_غير_محدد').trim();
          const sOpp = sanitizeName(oppName) || 'خصم_غير_محدد';
          if (!casesByOpp.has(sOpp)) casesByOpp.set(sOpp, []);
          casesByOpp.get(sOpp)!.push({ ...cs, _oppName: oppName, _oppRole: o?.role || cs.opponentRole || '' });
        });
      });

      const subFolders = ['1 - مستندات وأدلة الدعوى', '2 - محاضر الجلسات والأحكام', '3 - مذكرات الدفاع وطلبات المحكمة'];

      casesByOpp.forEach((oppCases, safeOpp) => {
        const oppDisplayName = oppCases[0]?._oppName || safeOpp;
        const oppRole = oppCases[0]?._oppRole || '';
        const localOpp = path.join(process.cwd(), 'workspace_storage', 'الموكلين', safeClient, safeOpp);

        oppCases.forEach((cs: any) => {
          const safeCaseNo = sanitizeName(cs.no) || 'رقم_دعوى_غير_مسجل';
          const writeTarget = (baseRoot: string) => {
            const oppDir = path.join(baseRoot, safeClient, safeOpp);
            const caseDir = path.join(oppDir, `دعوى_${safeCaseNo}`);
            fs.mkdirSync(caseDir, { recursive: true });
            subFolders.forEach((sub) => fs.mkdirSync(path.join(caseDir, sub), { recursive: true }));

            const card = `======================================================
رقم الدعوى: ${cs.no || 'غير مسجل'}
الموكل: ${clientName}
الخصم: ${oppDisplayName}${oppRole ? ` (${oppRole})` : ''}
المحكمة: ${cs.court || 'غير محددة'}
الموضوع: ${cs.sub || 'غير محدد'}
تاريخ التنظيم التلقائي: ${new Date().toLocaleString('ar-EG')}
======================================================`;
            fs.writeFileSync(path.join(caseDir, 'بطاقة_القضية.txt'), card, 'utf-8');
          };

          try {
            writeTarget(path.join(process.cwd(), 'workspace_storage', 'الموكلين'));
          } catch {}
          if (process.platform === 'win32') {
            try {
              writeTarget(clientsBasePath);
            } catch {}
          }
        });

        try {
          const oppSummary = buildCumulativeOpponentSummary(
            oppDisplayName,
            oppRole,
            clientName,
            '',
            localOpp,
            undefined,
            oppCases.map((c: any) => ({ no: c.no, sub: c.sub, court: c.court }))
          );
          fs.writeFileSync(path.join(localOpp, `ملف_الخصم_${safeOpp}.txt`), oppSummary, 'utf-8');
          if (process.platform === 'win32') {
            const winOpp = path.join(clientsBasePath, safeClient, safeOpp);
            const winSummary = buildCumulativeOpponentSummary(
              oppDisplayName,
              oppRole,
              clientName,
              '',
              winOpp,
              undefined,
              oppCases.map((c: any) => ({ no: c.no, sub: c.sub, court: c.court }))
            );
            fs.writeFileSync(path.join(winOpp, `ملف_الخصم_${safeOpp}.txt`), winSummary, 'utf-8');
          }
        } catch {}

        if (!createdOpponents.includes(safeOpp)) {
          createdOpponents.push(safeOpp);
        }
      });

      const clientFolder = `${clientsBasePath}\\${safeClient}`;
      return res.json({
        success: true,
        clientFolder,
        createdOpponents,
        totalFolders: createdOpponents.length,
        message: `تم ترتيب ${cases.length} قضايا وإنشاء ${createdOpponents.length} ملفات خصوم داخل ملف الموكل`,
      });
    } catch (err: any) {
      return res.status(500).json({ error: err.message });
    }
  });

  // ==============================================================================
  // MULTI-TENANT OFFICE AUTHENTICATION & DEVICE MANAGEMENT ENDPOINTS
  // ==============================================================================

  const getSupabaseAdmin = () => {
    const url = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
    const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (url && serviceKey && !url.includes('mock')) {
      return createClient(url, serviceKey, {
        auth: { autoRefreshToken: false, persistSession: false },
      });
    }
    return null;
  };

  // Local persistent store fallback for offices and devices when running locally without Supabase cloud setup
  const LEGACY_OFFICE_STORE_PATH = path.join(process.cwd(), '.local_offices_store.json');
  const OFFICE_STORE_DIR = process.env.LEGALAI_DATA_DIR
    || path.join(process.env.APPDATA || path.join(os.homedir(), '.local', 'share'), 'LegalAIPro_MasterStorage');
  const LOCAL_OFFICE_STORE_PATH = path.join(OFFICE_STORE_DIR, 'local_offices_store.json');

  // Password hashing: scrypt with a per-password random salt (never store reversible encodings).
  const hashPassword = (password: string): string => {
    const salt = crypto.randomBytes(16);
    const N = 16384, r = 8, p = 1;
    const derived = crypto.scryptSync(password, salt, 64, { N, r, p });
    return `scrypt$${N}$${r}$${p}$${salt.toString('base64')}$${derived.toString('base64')}`;
  };
  // Kept for the upcoming local-login endpoint; also upgrades legacy base64 records.
  const verifyPassword = (password: string, stored: string): boolean => {
    try {
      const parts = String(stored || '').split('$');
      if (parts[0] !== 'scrypt' || parts.length !== 6) return false;
      const [, N, r, p, saltB64, hashB64] = parts;
      const expected = Buffer.from(hashB64, 'base64');
      const actual = crypto.scryptSync(password, Buffer.from(saltB64, 'base64'), expected.length, {
        N: Number(N), r: Number(r), p: Number(p),
      });
      return expected.length === actual.length && crypto.timingSafeEqual(expected, actual);
    } catch { return false; }
  };
  void verifyPassword;

  // Admin-only routes must be called from the office PC itself (loopback), never from the LAN.
  const requireLocalAdmin = (req: express.Request, res: express.Response, next: express.NextFunction) => {
    const addr = String(req.socket.remoteAddress || '');
    if (['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(addr)) return next();
    return res.status(403).json({ error: 'هذه العملية متاحة من جهاز المكتب فقط.' });
  };

  // Simple per-IP throttle for unauthenticated lookups (username enumeration / brute force).
  const lookupThrottle = new Map<string, { startedAt: number; count: number }>();
  const throttleLookup = (req: express.Request, res: express.Response, next: express.NextFunction) => {
    const key = String(req.socket.remoteAddress || 'unknown');
    const now = Date.now();
    const entry = lookupThrottle.get(key);
    if (entry && now - entry.startedAt < 60_000) {
      if (entry.count >= 10) return res.status(429).json({ error: 'محاولات كثيرة. حاول بعد دقيقة.' });
      entry.count += 1;
    } else {
      lookupThrottle.set(key, { startedAt: now, count: 1 });
    }
    return next();
  };
  const getLocalOfficeStore = () => {
    try {
      for (const candidate of [LOCAL_OFFICE_STORE_PATH, LEGACY_OFFICE_STORE_PATH]) {
        if (fs.existsSync(candidate)) {
          return JSON.parse(fs.readFileSync(candidate, 'utf-8'));
        }
      }
    } catch {}
    return { offices: {}, profiles: {}, devices: {} };
  };

  const saveLocalOfficeStore = (store: any) => {
    try {
      fs.mkdirSync(OFFICE_STORE_DIR, { recursive: true });
      const tmp = `${LOCAL_OFFICE_STORE_PATH}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(store, null, 2), { encoding: 'utf-8', mode: 0o600 });
      fs.renameSync(tmp, LOCAL_OFFICE_STORE_PATH);
    } catch (err) {
      console.warn('[OfficeStore] save failed:', (err as Error).message);
    }
  };

  // API Route: Resolve Username to Auth Identity (No password required, safe for client)
  app.post('/api/office/resolve-username', throttleLookup, async (req, res) => {
    try {
      const { username } = req.body;
      if (!username || typeof username !== 'string') {
        return res.status(400).json({ error: 'اسم المستخدم مطلوب' });
      }

      const cleanUsername = username.trim().toLowerCase();
      const supabaseAdmin = getSupabaseAdmin();

      if (supabaseAdmin) {
        const { data: profile, error } = await supabaseAdmin
          .from('profiles')
          .select('id, office_id, username, offices(id, name, status)')
          .eq('username', cleanUsername)
          .maybeSingle();

        if (error || !profile) {
          return res.status(404).json({ error: 'اسم المستخدم غير مسجل بالنظام' });
        }

        const office = (profile as any).offices;
        if (office && office.status !== 'active') {
          return res.status(403).json({ error: 'حساب هذا المكتب معلق أو غير نشط' });
        }

        const internalEmail = `office_${cleanUsername}@office.legalai.internal`;
        return res.json({
          success: true,
          authEmail: internalEmail,
          officeId: profile.office_id,
          officeName: office?.name || 'مكتب المحاماة',
          userId: profile.id,
        });
      }

      // Local fallback mode
      const localStore = getLocalOfficeStore();
      const office = localStore.offices[cleanUsername];
      if (!office) {
        return res.status(404).json({ error: 'اسم المستخدم غير مسجل بالنظام' });
      }

      if (office.status !== 'active') {
        return res.status(403).json({ error: 'حساب هذا المكتب معلق أو غير نشط' });
      }

      return res.json({
        success: true,
        authEmail: `office_${cleanUsername}@office.legalai.internal`,
        officeId: office.id,
        officeName: office.name,
        userId: office.userId || `user_${cleanUsername}`,
      });
    } catch (err: any) {
      return res.status(500).json({ error: err.message });
    }
  });

  // API Route: Create Office Account (Admin PC Only)
  app.post('/api/office/create', requireLocalAdmin, async (req, res) => {
    try {
      const { officeName, username, password, recoveryEmail, recoveryPhone } = req.body;
      if (!officeName || !username || !password) {
        return res.status(400).json({ error: 'يرجى تعبئة كافة الحقول الإلزامية (اسم المكتب، اسم المستخدم، وكلمة المرور)' });
      }

      if (password.length < 8) {
        return res.status(400).json({ error: 'كلمة المرور يجب أن لا تقل عن 8 أحرف وأرقام' });
      }

      const cleanUsername = username.trim().toLowerCase();
      const supabaseAdmin = getSupabaseAdmin();

      if (supabaseAdmin) {
        // Check collision
        const { data: existing } = await supabaseAdmin
          .from('offices')
          .select('id')
          .eq('username', cleanUsername)
          .maybeSingle();

        if (existing) {
          return res.status(409).json({ error: 'اسم المستخدم مسجل بالفعل لمكتب آخر. يرجى اختيار اسم مستخدم مختلف.' });
        }

        const internalEmail = `office_${cleanUsername}@office.legalai.internal`;
        const { data: authUser, error: authError } = await supabaseAdmin.auth.admin.createUser({
          email: internalEmail,
          password,
          email_confirm: true,
          user_metadata: { username: cleanUsername, office_name: officeName },
        });

        if (authError || !authUser.user) {
          return res.status(500).json({ error: authError?.message || 'فشل إنشاء حساب المصادقة' });
        }

        const { data: office, error: officeError } = await supabaseAdmin
          .from('offices')
          .insert({
            name: officeName,
            username: cleanUsername,
            recovery_email: recoveryEmail || null,
            recovery_phone: recoveryPhone || null,
            status: 'active',
          })
          .select()
          .single();

        if (officeError || !office) {
          await supabaseAdmin.auth.admin.deleteUser(authUser.user.id);
          return res.status(500).json({ error: 'فشل حفظ بيانات المكتب' });
        }

        await supabaseAdmin.from('profiles').insert({
          id: authUser.user.id,
          office_id: office.id,
          username: cleanUsername,
          full_name: officeName,
          role: 'owner',
        });

        return res.status(201).json({
          success: true,
          message: 'تم إنشاء حساب المكتب بنجاح',
          officeId: office.id,
          username: cleanUsername,
          officeName: office.name,
        });
      }

      // Local fallback mode
      const localStore = getLocalOfficeStore();
      if (localStore.offices[cleanUsername]) {
        return res.status(409).json({ error: 'اسم المستخدم مسجل بالفعل لمكتب آخر' });
      }

      const officeId = 'off_' + crypto.randomUUID();
      const userId = 'usr_' + crypto.randomUUID();
      localStore.offices[cleanUsername] = {
        id: officeId,
        name: officeName,
        username: cleanUsername,
        passwordHash: hashPassword(password),
        recoveryEmail: recoveryEmail || null,
        recoveryPhone: recoveryPhone || null,
        status: 'active',
        userId,
        createdAt: new Date().toISOString(),
      };
      saveLocalOfficeStore(localStore);

      return res.status(201).json({
        success: true,
        message: 'تم إنشاء حساب المكتب بنجاح في النظام المحلي',
        officeId,
        username: cleanUsername,
        officeName,
      });
    } catch (err: any) {
      return res.status(500).json({ error: err.message });
    }
  });

  // API Route: Register / Ping Device (with Revocation Check)
  app.post('/api/office/register-device', async (req, res) => {
    try {
      const { officeId, deviceId, deviceName, platform, appVersion } = req.body;
      if (!officeId || !deviceId) {
        return res.status(400).json({ error: 'officeId و deviceId مطلوبان' });
      }

      const supabaseAdmin = getSupabaseAdmin();
      if (supabaseAdmin) {
        // Check if device is revoked
        const { data: existingDevice } = await supabaseAdmin
          .from('devices')
          .select('id, revoked, revoked_reason')
          .eq('office_id', officeId)
          .eq('device_id', deviceId)
          .maybeSingle();

        if (existingDevice && existingDevice.revoked) {
          return res.status(403).json({
            revoked: true,
            error: 'تم إلغاء ترخيص هذا الجهاز من قبل مدير المكتب',
            reason: existingDevice.revoked_reason,
          });
        }

        // Upsert device
        await supabaseAdmin.from('devices').upsert(
          {
            office_id: officeId,
            device_id: deviceId,
            device_name: deviceName || 'جهاز غير معروف',
            platform: platform || 'android',
            app_version: appVersion || '1.0.0',
            last_seen: new Date().toISOString(),
          },
          { onConflict: 'office_id,device_id' }
        );

        return res.json({ success: true, revoked: false });
      }

      // Local store fallback
      const localStore = getLocalOfficeStore();
      localStore.devices = localStore.devices || {};
      const devKey = `${officeId}_${deviceId}`;
      if (localStore.devices[devKey]?.revoked) {
        return res.status(403).json({
          revoked: true,
          error: 'تم إلغاء ترخيص هذا الجهاز من قبل مدير المكتب',
        });
      }

      localStore.devices[devKey] = {
        officeId,
        deviceId,
        deviceName: deviceName || 'هاتف محامٍ',
        platform: platform || 'android',
        appVersion: appVersion || '1.0.0',
        lastSeen: new Date().toISOString(),
        revoked: false,
      };
      saveLocalOfficeStore(localStore);

      return res.json({ success: true, revoked: false });
    } catch (err: any) {
      return res.status(500).json({ error: err.message });
    }
  });

  // API Route: List Devices for Office
  app.get('/api/office/devices', requireLocalAdmin, async (req, res) => {
    try {
      const officeId = req.query.officeId as string;
      if (!officeId) return res.status(400).json({ error: 'officeId مطلوب' });

      const supabaseAdmin = getSupabaseAdmin();
      if (supabaseAdmin) {
        const { data: devices, error } = await supabaseAdmin
          .from('devices')
          .select('*')
          .eq('office_id', officeId)
          .order('last_seen', { ascending: false });

        if (error) throw error;
        return res.json({ devices: devices || [] });
      }

      const localStore = getLocalOfficeStore();
      const devices = Object.values(localStore.devices || {})
        .filter((d: any) => d.officeId === officeId);

      return res.json({ devices });
    } catch (err: any) {
      return res.status(500).json({ error: err.message });
    }
  });

  // API Route: Revoke Device
  app.post('/api/office/revoke-device', requireLocalAdmin, async (req, res) => {
    try {
      const { officeId, deviceId, reason } = req.body;
      if (!officeId || !deviceId) {
        return res.status(400).json({ error: 'officeId و deviceId مطلوبان' });
      }

      const supabaseAdmin = getSupabaseAdmin();
      if (supabaseAdmin) {
        await supabaseAdmin
          .from('devices')
          .update({
            revoked: true,
            revoked_at: new Date().toISOString(),
            revoked_reason: reason || 'تم إلغاء الترخيص بواسطة مدير المكتب',
          })
          .eq('office_id', officeId)
          .eq('device_id', deviceId);

        return res.json({ success: true, message: 'تم إلغاء ترخيص الجهاز بنجاح' });
      }

      const localStore = getLocalOfficeStore();
      const devKey = `${officeId}_${deviceId}`;
      if (localStore.devices?.[devKey]) {
        localStore.devices[devKey].revoked = true;
        localStore.devices[devKey].revoked_at = new Date().toISOString();
        saveLocalOfficeStore(localStore);
      }
      return res.json({ success: true, message: 'تم إلغاء ترخيص الجهاز بنجاح' });
    } catch (err: any) {
      return res.status(500).json({ error: err.message });
    }
  });

  // ---------- تفريغ المكتب: مسح حقيقي للسجل، بنسخة محفوظة قبل المسح ----------
  // الزر القديم كان بيفرّغ الشاشة والنسخ المحلية بس، والمخزن على القرص كان
  // بيفضل زي ما هو، فأول سحب من المكتب كان بيرجّع كل حاجة ويقول «تمت المزامنة».
  const OFFICE_RESET_SNAPSHOT_DIR = path.join(path.dirname(DATA_DIR), 'LegalAIPro-reset-snapshots');
  app.post('/api/office/reset-all', (req, res) => {
    const { profile } = hubActorOf(req);
    if (profile?.role !== 'general_manager') {
      return res.status(403).json({ success: false, error: 'FORBIDDEN' });
    }
    const body = (req.body || {}) as any;
    if (String(body.confirm || '') !== 'RESET_ALL_OFFICE_DATA') {
      return res.status(400).json({ success: false, error: 'CONFIRM_REQUIRED' });
    }
    const store = ensureStoreInitialized();
    const failed: string[] = [];

    // 1) نسخة كاملة قبل أي مسح — مفيش مسح من غير نسخة.
    const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    const snapshotPath = path.join(OFFICE_RESET_SNAPSHOT_DIR, `office-store-before-reset-${stamp}.json`);
    let snapshotBytes = 0;
    try {
      fs.mkdirSync(OFFICE_RESET_SNAPSHOT_DIR, { recursive: true });
      fs.writeFileSync(snapshotPath, JSON.stringify(store, null, 2), 'utf-8');
      snapshotBytes = fs.statSync(snapshotPath).size;
      if (snapshotBytes < 10) failed.push('snapshot');
    } catch (err) {
      return res.status(500).json({ success: false, error: 'SNAPSHOT_FAILED', detail: String(err) });
    }
    if (failed.includes('snapshot')) {
      return res.status(500).json({ success: false, error: 'SNAPSHOT_EMPTY', snapshotPath });
    }

    // 2) مسح كل مجموعة، مع عدّ اللي اتشال فعلاً.
    const cleared: Record<string, number> = {};
    for (const key of STORE_COLLECTION_KEYS) {
      const list = Array.isArray((store as any)[key]) ? (store as any)[key] : [];
      cleared[key] = list.length;
      (store as any)[key] = [];
      if (!Array.isArray((store as any)[key]) || (store as any)[key].length !== 0) failed.push(key);
    }
    for (const key of ['clientAgreedFees', 'clientSettlements']) {
      const map = (store as any)[key];
      cleared[key] = map && typeof map === 'object' ? Object.keys(map).length : 0;
      (store as any)[key] = {};
      const after = (store as any)[key];
      if (!after || typeof after !== 'object' || Object.keys(after).length !== 0) failed.push(key);
    }

    // 3) دفتر المزامنة: التعارضات وآثار الحذف وأرقام النسخ المتوقعة.
    // من غير المسح ده، أي سجل قديم كان بيتقارن بكتاب قديم ويرجع للمكتب.
    const conflictsBefore = Array.isArray((store as any).pendingConflicts) ? (store as any).pendingConflicts.length : 0;
    (store as any).pendingConflicts = [];
    const tombstonesBefore = (store as any).tombstones && typeof (store as any).tombstones === 'object'
      ? Object.keys((store as any).tombstones).length
      : 0;
    (store as any).tombstones = {};
    const deletedIdsBefore = Array.isArray((store as any).deletedIds) ? (store as any).deletedIds.length : 0;
    (store as any).deletedIds = [];
    cleared.pendingConflicts = conflictsBefore;
    cleared.tombstones = tombstonesBefore;
    cleared.deletedIds = deletedIdsBefore;
    (store as any).auditLog = [];
    (store as any).resetAt = new Date().toISOString();

    // 4) الحفظ، والتأكد إن الملف على القرص فعلاً فاضي.
    persistOfficeDbStoreSync();
    let persistedEmpty = false;
    try {
      const onDisk = JSON.parse(fs.readFileSync(DB_STORAGE_PATH, 'utf-8'));
      persistedEmpty = STORE_COLLECTION_KEYS.every(
        (k) => !Array.isArray(onDisk[k]) || onDisk[k].length === 0
      );
      if (!persistedEmpty) failed.push('store-file');
    } catch {
      failed.push('store-file');
    }

    const kept = {
      devices: Array.isArray((store as any).lawyerDevices) ? (store as any).lawyerDevices.length : 0,
      users: Array.isArray((store as any).users) ? (store as any).users.length : 0,
    };
    const total = Object.values(cleared).reduce((sum, n) => sum + Number(n || 0), 0);
    console.log('[reset] office store cleared', JSON.stringify(cleared), 'snapshot', snapshotPath, 'failed', failed);
    return res.json({
      success: failed.length === 0,
      cleared,
      total,
      snapshotPath,
      snapshotBytes,
      persistedEmpty,
      kept,
      failed,
    });
  });

  // ============================================================================
  // MESH VPN HUB-AND-SPOKE ROUTES (Config, Probe, Lawyer Tokens, Approvals, Backups)
  // ============================================================================
  const BACKUPS_DIR = path.join(process.cwd(), '.office_sync_backups');
  if (!fs.existsSync(BACKUPS_DIR)) {
    try { fs.mkdirSync(BACKUPS_DIR, { recursive: true }); } catch {}
  }

  /**
   * تنظيف لمرة واحدة لتعارضات «المكتب مع نفسه».
   *
   * النسخة القديمة كانت بترفع تعارض لكل سجل مكتبي من غير رقم إصدار أول ما
   * الشاشة تحمّل من قاعدة بيانات المكتب وتبعت السجل للـhub — من غير أي جهاز
   * مربوط. دي مش تعارضات حقيقية، فالنسختين متطابقتين في المحتوى.
   *
   * بنسقط بس اللي محتواه متطابق فعلاً. أي تعارض فيه اختلاف حقيقي في المحتوى
   * بيفضل مكانه للمراجعة — مش بنختار طرف في صمت.
   */
  function dropOfficeSelfConflicts(store: any) {
    const list = Array.isArray(store?.pendingConflicts) ? store.pendingConflicts : [];
    const VOLATILE = new Set([
      'updatedAt',
      'updated_at',
      'updatedBy',
      'updated_by',
      'updated_by_uid',
      'updated_by_device',
      'created_at',
      'created_by_uid',
      'created_by_device',
      'version',
      'syncVersion',
      'lastSyncedAt',
      'history',
    ]);
    const sameBody = (a: any, b: any) => {
      if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false;
      const keys = new Set(
        [...Object.keys(a), ...Object.keys(b)].filter((k) => !VOLATILE.has(k))
      );
      for (const key of keys) {
        if (JSON.stringify(a[key]) !== JSON.stringify(b[key])) return false;
      }
      return true;
    };
    // النسخة اللي في المخزن بتكون متطبَّعة (بيتضاف لها حقول افتراضية)، والنسخة
    // اللي جاية من قاعدة المكتب خام. فبنطبّع الاتنين قبل المقارنة، وإلا كل
    // تعارض «مكتب مع نفسه» كان هيبان مختلف ويفضل في القائمة.
    const normalizerFor = (collection: string) => {
      switch (collection) {
        case 'clients':
          return (raw: any) => normalizeClientRecord(raw);
        case 'cases':
          return (raw: any) => normalizeCaseRecord(raw);
        case 'sessions':
        case 'hearings':
          return (raw: any) => normalizeSessionRecord(raw, []);
        case 'documents':
          return (raw: any) => normalizeDocumentRecord(raw);
        default:
          return null;
      }
    };
    const kept: any[] = [];
    let dropped = 0;
    let keptReal = 0;
    for (const conflict of list) {
      if (!conflict || !conflict.existing || !conflict.incoming) {
        kept.push(conflict);
        keptReal += 1;
        continue;
      }
      if (sameBody(conflict.existing, conflict.incoming)) {
        dropped += 1;
        continue;
      }
      const normalize = normalizerFor(String(conflict.collection || ''));
      if (normalize) {
        try {
          const a = normalize(conflict.existing);
          const b = normalize(conflict.incoming);
          if (a && b && sameBody(a, b)) {
            dropped += 1;
            continue;
          }
        } catch {
          /* لو التطبيع فشل، بنحتفظ بالتعارض */
        }
      }
      kept.push(conflict);
      keptReal += 1;
    }
    store.pendingConflicts = kept;
    return { at: new Date().toISOString(), dropped, kept: keptReal };
  }

  function ensureStoreInitialized() {
    if (!officeDbStore || typeof officeDbStore !== 'object') {
      officeDbStore = {};
    }
    const netInfo = detectServerNetworkInterfaces();
    if (!officeDbStore.meshConfig) {
      officeDbStore.meshConfig = {
        meshIp: netInfo.dedicatedMeshIp || '100.64.0.1',
        port: 5050,
        bindMode: 'all',
        requireApproval: true,
        allowNewPairing: true,
        autoBackupHours: 6,
        lastAutoBackupAt: null,
        officeName: 'المكتب القانوني الرئيسي - LegalAI Pro',
      };
    } else if (typeof officeDbStore.meshConfig.allowNewPairing !== 'boolean') {
      officeDbStore.meshConfig.allowNewPairing = true;
    }
    if (!Array.isArray(officeDbStore.lawyerDevices)) {
      officeDbStore.lawyerDevices = [];
    }
    // صف جهاز مربوط من غير حساب: الربط القديم كان بيكتب صف الجهاز بلا uid،
    // فيفضل التوكن صالح والجهاز «مربوط» في نظر الهاتف، لكن /whoami بيرجع
    // غير مربوط والمزامنة تمر كأن الجهاز مجهول. بنربط الصفوف دي بحساب
    // المدير العام مرة واحدة (من غير ما نرجّع جهازاً ملغى أو محظوراً).
    try {
      if (Array.isArray(officeDbStore.users) && officeDbStore.users.length > 0) {
        const owner =
          officeDbStore.users.find((u: any) => u && u.role === 'general_manager' && !u.disabled) ||
          officeDbStore.users.find((u: any) => u && !u.disabled);
        if (owner) {
          officeDbStore.lawyerDevices = officeDbStore.lawyerDevices.map((d: any) => {
            if (!d || typeof d !== 'object') return d;
            if (d.revokedAt || d.status === 'revoked' || d.status === 'blocked') return d;
            const linked = officeDbStore.users.some(
              (u: any) => u && (u.uid === d.uid || (Array.isArray(u.deviceIds) && u.deviceIds.includes(d.deviceId)))
            );
            if (linked) return d;
            return {
              ...d,
              uid: owner.uid,
              lawyerId: owner.uid,
              role: d.role || owner.role,
              branchId: d.branchId || owner.branchId || 'main',
              isActive: true,
              status: 'active',
              linkedAt: d.linkedAt || new Date().toISOString(),
            };
          });
        }
      }
    } catch (err) {
      console.warn('[store] device account link migration skipped:', String(err));
    }
    if (!Array.isArray(officeDbStore.pendingApprovals)) {
      officeDbStore.pendingApprovals = [];
    }
    if (!Array.isArray(officeDbStore.auditLog)) {
      officeDbStore.auditLog = [];
    }
    if (!Array.isArray(officeDbStore.audio_notes)) {
      officeDbStore.audio_notes = [];
    }
    if (!officeDbStore.tombstones || typeof officeDbStore.tombstones !== 'object') {
      officeDbStore.tombstones = {};
    }
    if (!(officeDbStore as any).branchMigrationV1 && !branchMigrationRunning) {
      branchMigrationRunning = true;
      try {
        const report = stampUntaggedBranches(officeDbStore, 'main');
        if (report.total > 0) {
          persistOfficeDbStoreSync();
          console.log('[branch-migration] stamped', report.total, 'records -> main', JSON.stringify(report.counts));
        }
      } catch (err) {
        console.warn('[branch-migration] failed:', String(err));
      } finally {
        branchMigrationRunning = false;
      }
    }
    if (!(officeDbStore as any).purgeTestRecordsV1) {
      try {
        const report = purgeApprovedTestRecords(officeDbStore);
        (officeDbStore as any).purgeTestRecordsV1 = new Date().toISOString();
        persistOfficeDbStoreSync();
        const total = Object.values(report).reduce((sum, n) => sum + Number(n || 0), 0);
        console.log('[cleanup] approved test records removed:', JSON.stringify(report), 'total', total);
      } catch (err) {
        console.warn('[cleanup] purge failed:', String(err));
      }
    }
    try {
      const stamped = stampMissingVersions(officeDbStore);
      if (stamped > 0) {
        persistOfficeDbStoreSync();
        console.log('[versions] stamped', stamped, 'office records with a version number');
      }
    } catch (err) {
      console.warn('[versions] stamping failed:', String(err));
    }
    if (!(officeDbStore as any).officeSelfConflictCleanupV1) {
      try {
        const report = dropOfficeSelfConflicts(officeDbStore);
        (officeDbStore as any).officeSelfConflictCleanupV1 = report.at;
        (officeDbStore as any).officeSelfConflictCleanupReport = report;
        persistOfficeDbStoreSync();
        console.log('[conflicts] office-vs-itself cleanup:', JSON.stringify(report));
      } catch (err) {
        console.warn('[conflicts] cleanup failed:', String(err));
      }
    }
    return officeDbStore;
  }

  /**
   * كل سجل مكتبي لازم يكون له رقم نسخة. من غيره المقارنة بتقع على وقت
   * التحديث، وأي نسخة أحدث من جهاز بتغلب المكتب في صمت — وده اللي حصل.
   * التختيم مرة واحدة عند التحميل، والأجهزة اللي بتبعت نسخة من غير رقم
   * بتتحفظ للمراجعة بدل ما تتطبق.
   */
  const VERSIONED_COLLECTIONS = [
    'clients',
    'cases',
    'sessions',
    'hearings',
    'documents',
    'notes',
    'executions',
    'borrowings',
    'archive',
    'financeTransactions',
    'reviewCases',
  ];
  function stampMissingVersions(target: any): number {
    if (!target || typeof target !== 'object') return 0;
    let stamped = 0;
    for (const key of VERSIONED_COLLECTIONS) {
      const list = target[key];
      if (!Array.isArray(list)) continue;
      target[key] = list.map((row: any) => {
        if (!row || typeof row !== 'object') return row;
        if (Number(row.version) > 0) return row;
        stamped += 1;
        return { ...row, version: 1 };
      });
    }
    return stamped;
  }

  function appendAuditEntry(entityType: string, action: string, recordId: string, source = 'web') {
    const store = ensureStoreInitialized();
    const entry = {
      at: new Date().toISOString(),
      entityType,
      action,
      recordId: String(recordId || ''),
      source,
    };
    store.auditLog = [entry, ...(Array.isArray(store.auditLog) ? store.auditLog : [])].slice(0, 200);
    return entry;
  }

  function persistOfficeDbStoreSync() {
    try {
      persistOfficeDbStoreSyncInner();
    } catch (err) {
      console.warn('[store] persist failed:', String(err));
    }
  }

  function persistOfficeDbStoreSyncInner() {
    if (!officeDbStore) return;
    officeDbStore.updated_at = new Date().toISOString();
    // كتابة على ملف مؤقت وبعدين استبدال: لو العملية اتقطعت في النص، المخزن
    // القديم بيفضل سليم بدل ما يبقى نص ملف — مفيش حالة نصف مكتوبة.
    const tmpPath = `${DB_STORAGE_PATH}.tmp-${process.pid}`;
    fs.writeFileSync(tmpPath, JSON.stringify(officeDbStore, null, 2), 'utf-8');
    fs.renameSync(tmpPath, DB_STORAGE_PATH);
  }

  function extractBearerTokenFromReq(req: express.Request): string {
    const authHeader = req.headers['authorization'];
    if (typeof authHeader === 'string' && authHeader.toLowerCase().startsWith('bearer ')) {
      return authHeader.slice(7).trim();
    }
    const headerToken = req.headers['x-auth-token'] || req.headers['x-session-token'];
    if (typeof headerToken === 'string') return headerToken.trim();
    const queryToken = req.query?.auth_token || req.query?.session_token;
    if (typeof queryToken === 'string') return queryToken.trim();
    const body = req.body || {};
    return String(body.auth_token || body.authToken || body.session_token || '').trim();
  }

  function normalizeWebMeshDeviceRecord(d: any) {
    if (!d || typeof d !== 'object') return { normalized: d, changed: false };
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
    if (d.status !== computedStatus) changed = true;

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

  function listNormalizedWebDevices() {
    const store = ensureStoreInitialized();
    let anyChanged = false;
    const next = (store.lawyerDevices || []).map((d: any) => {
      const { normalized, changed } = normalizeWebMeshDeviceRecord(d);
      if (changed) anyChanged = true;
      return normalized;
    });
    if (anyChanged) {
      store.lawyerDevices = next;
      persistOfficeDbStoreSync();
    }
    return next;
  }

  function authenticateMeshReq(req: express.Request, options: { requireToken?: boolean; body?: any } = {}) {
    const requireToken = options.requireToken !== false;
    const body = options.body || req.body || {};
    const devices = listNormalizedWebDevices();
    const token = extractBearerTokenFromReq(req);
    const lawyerId = String(req.headers['x-lawyer-id'] || req.query?.lawyer_id || body?.lawyer_id || body?.lawyerId || '').trim();
    const deviceId = String(
      req.headers['x-legalai-device-id'] ||
        req.headers['x-device-id'] ||
        req.query?.device_id ||
        req.query?.deviceId ||
        body?.device_id ||
        body?.deviceId ||
        ''
    ).trim();

    if (deviceId) {
      const byDevice = devices.find((d: any) => d && d.deviceId === deviceId);
      if (byDevice) {
        if (byDevice.status === 'revoked' || byDevice.isActive === false) {
          return {
            valid: false,
            statusCode: 401,
            error: 'DEVICE_REVOKED',
            accessStatus: 'revoked',
            device: byDevice,
            message: 'تم إيقاف صلاحية هذا الجهاز من الإدارة. لا يمكنه الاتصال أو المزامنة.',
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

    if (!token) {
      if (!requireToken && deviceId) {
        const byDevice = devices.find((d: any) => d && d.deviceId === deviceId);
        if (!byDevice) {
          return {
            valid: false,
            statusCode: 401,
            error: 'DEVICE_UNAUTHORIZED',
            accessStatus: 'unauthorized',
            message: 'هذا الجهاز غير مصرح له بالوصول إلى المكتب.',
          };
        }
        if (lawyerId && byDevice.lawyerId && byDevice.lawyerId !== lawyerId) {
          return {
            valid: false,
            statusCode: 401,
            error: 'INVALID_OR_REVOKED_TOKEN',
            accessStatus: 'unauthorized',
            message: 'بيانات المحامي لا تطابق الجهاز المصرح له.',
          };
        }
        return { valid: true, device: byDevice, lawyerId: byDevice.lawyerId || lawyerId };
      }
      return {
        valid: false,
        statusCode: 401,
        error: 'MISSING_AUTH_TOKEN',
        accessStatus: 'unauthorized',
        message: 'رمز التحقق (Bearer Token) مطلوب للوصول إلى نقطة المزامنة.',
      };
    }

    const revokedMatch = devices.find(
      (d: any) =>
        d &&
        (d.isActive === false || d.status === 'revoked') &&
        d.revokedToken === token &&
        (!deviceId || d.deviceId === deviceId)
    );
    if (revokedMatch) {
      return {
        valid: false,
        statusCode: 401,
        error: 'DEVICE_REVOKED',
        accessStatus: 'revoked',
        device: revokedMatch,
        message: 'تم إيقاف صلاحية هذا الجهاز من الإدارة. لا يمكنه الاتصال أو المزامنة.',
      };
    }

    const match = devices.find((d: any) => {
      if (!d || d.isActive === false || d.status === 'revoked') return false;
      const expected = d.authToken || d.sessionToken;
      if (!expected || expected !== token) return false;
      if (deviceId && d.deviceId && d.deviceId !== deviceId) return false;
      if (lawyerId && d.lawyerId && d.lawyerId !== lawyerId) return false;
      return true;
    });

    if (!match) {
      return {
        valid: false,
        statusCode: 401,
        error: 'INVALID_OR_REVOKED_TOKEN',
        accessStatus: 'revoked',
        message: 'رمز التحقق غير صالح أو تم إيقافه من لوحة المكتب.',
      };
    }

    // التوكن صالح لكن الجهاز مش مربوط بحساب مستخدم: لا مزامنة باسم مجهول.
    const linkedAccount = (() => {
      try {
        const users = hubUsersStore();
        return users.some(
          (u: any) =>
            u &&
            !u.disabled &&
            (u.uid === match.uid || (Array.isArray(u.deviceIds) && u.deviceIds.includes(match.deviceId)))
        );
      } catch {
        return false;
      }
    })();
    if (!linkedAccount) {
      return {
        valid: false,
        statusCode: 403,
        error: 'DEVICE_NOT_LINKED',
        accessStatus: 'unlinked',
        device: match,
        message:
          'الجهاز مربوط بالمكتب لكنه مش مربوط بحساب مستخدم. اربطه من جديد من شاشة «المستخدمون والصلاحيات» على جهاز المكتب، وبعدها المزامنة هتشتغل.',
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

    return { valid: true, device: match, lawyerId: match.lawyerId || lawyerId };
  }

  // أي سجل جديد بيدخل المكتب من جهاز: لو جاي بدون فرع، نختّمه بفرع صاحبه
  // حتى ما يختفيش عن مستخدمي الفرع عند السحب (السجلات غير المختومة للمدير فقط).
  const BRANCH_STAMP_KEYS = [
    'clients', 'cases', 'sessions', 'hearings', 'executions', 'legalActions', 'legal_actions',
    'borrowings', 'documentLoans', 'document_loans', 'notes', 'notebookNotes', 'notebook_notes',
    'audioNotes', 'audio_notes', 'documents', 'archive', 'reviewCases', 'review_cases',
    'financeTransactions', 'fieldExpenses', 'field_expenses',
  ];
  function stampBranchOnPush(req: express.Request, data: any): any {
    if (!data || typeof data !== 'object') return data;
    const profile = (req as any).legalaiActor?.profile || null;
    const branch = String(profile?.branchId || 'main');
    for (const key of BRANCH_STAMP_KEYS) {
      const rows = data[key];
      if (!Array.isArray(rows)) continue;
      data[key] = rows.map((row: any) =>
        row && typeof row === 'object' && !row.branchId ? { ...row, branchId: branch } : row
      );
    }
    return data;
  }

  function checkSyncCallerAuth(req: express.Request, parsedBody?: any) {
    // جهاز المكتب نفسه (loopback أو عنوانه الذاتي) هو السلطة المحلية: يزامن
    // بدون توكن جهاز، مثل ما كان قبل enforce. أي جهاز آخر لازم توكن صالح.
    if (isLoopbackRequest(req) || isOwnMachineAddress(req)) return null;
    const body = parsedBody || req.body || {};
    const token = extractBearerTokenFromReq(req);
    const deviceId = String(
      req.headers['x-legalai-device-id'] ||
        req.headers['x-device-id'] ||
        req.query?.device_id ||
        req.query?.deviceId ||
        body?.device_id ||
        body?.deviceId ||
        ''
    ).trim();
    const lawyerId = String(req.headers['x-lawyer-id'] || req.query?.lawyer_id || body?.lawyer_id || '').trim();
    const officeId = String(req.query?.office_id || body?.office_id || '').trim();
    const deviceType = String(req.query?.device_type || body?.device_type || '').trim();
    const isP2pRoute = String(req.path || '').startsWith('/api/p2p/');

    if (!token && !deviceId && !lawyerId && !officeId && deviceType !== 'mobile' && !isP2pRoute) {
      // جهاز المكتب نفسه: المتصفح المحلي أو عنوان الجهاز ذاته — سلطة محلية كما كان.
      if (isLoopbackRequest(req) || isOwnMachineAddress(req)) return null;
      // أي جهاز آخر على الشبكة بلا هوية: يُرفض في وضع enforce. لا مزامنة مجهولة.
      if (accessMode === 'enforce') {
        return {
          valid: false,
          statusCode: 401,
          error: 'DEVICE_NOT_PAIRED',
          message: 'هذا الجهاز غير مربوط بجهاز المكتب. اربطه من الإعدادات ← الربط والمزامنة.',
        } as any;
      }
      return null;
    }

    return authenticateMeshReq(req, { requireToken: Boolean(token) || (!deviceId && isP2pRoute), body });
  }

  function pruneWebBackups(maxKeep = 2, protectFileNames: string[] = []) {
    if (!fs.existsSync(BACKUPS_DIR)) return 0;
    const protectedSet = new Set(protectFileNames.map((n) => path.basename(String(n))));
    const files = fs.readdirSync(BACKUPS_DIR).filter((f) => f.endsWith('.json'));
    const parsedEntries = files
      .map((fileName) => {
        try {
          const fullPath = path.join(BACKUPS_DIR, fileName);
          const stat = fs.statSync(fullPath);
          if (!stat.isFile()) return null;
          const parsed = JSON.parse(fs.readFileSync(fullPath, 'utf-8'));
          if (!parsed || !parsed.data) return null;
          const parsedMs = parsed.createdAt ? new Date(parsed.createdAt).getTime() : NaN;
          return {
            fileName,
            fullPath,
            ts: Number.isFinite(parsedMs) ? parsedMs : stat.mtimeMs,
            mtimeMs: stat.mtimeMs,
          };
        } catch {
          return null;
        }
      })
      .filter(Boolean) as Array<{ fileName: string; fullPath: string; ts: number; mtimeMs: number }>;

    parsedEntries.sort((a, b) => (b.ts - a.ts) || (b.mtimeMs - a.mtimeMs));
    let kept = 0;
    let deletedCount = 0;
    for (const entry of parsedEntries) {
      if (protectedSet.has(entry.fileName) || kept < maxKeep) {
        kept += 1;
      } else {
        try {
          fs.unlinkSync(entry.fullPath);
          deletedCount += 1;
        } catch {}
      }
    }
    return deletedCount;
  }

  function createWebLocalBackup(label = 'manual', options?: { skipPrune?: boolean }) {
    const store = ensureStoreInitialized();
    if (!fs.existsSync(BACKUPS_DIR)) {
      fs.mkdirSync(BACKUPS_DIR, { recursive: true });
    }
    const safeLabel = String(label || 'manual').replace(/[^a-zA-Z0-9_-]/g, '_');
    const now = new Date();
    const fileName = `backup_${now.toISOString().replace(/[:.]/g, '-')}_${safeLabel}.json`;
    const filePath = path.join(BACKUPS_DIR, fileName);
    const snapshot = {
      version: 'legalai-mesh-backup-v1',
      backupType: 'full',
      label: safeLabel,
      createdAt: now.toISOString(),
      data: store,
    };
    const serialized = JSON.stringify(snapshot, null, 2);
    const tempPath = `${filePath}.tmp-${Date.now()}`;
    fs.writeFileSync(tempPath, serialized, 'utf-8');
    fs.renameSync(tempPath, filePath);
    const prunedCount = options?.skipPrune ? 0 : pruneWebBackups(2, [fileName]);
    if (safeLabel === 'auto' && store.meshConfig) {
      store.meshConfig.lastAutoBackupAt = now.toISOString();
      persistOfficeDbStoreSync();
    }
    return {
      success: true,
      backupType: 'full',
      fileName,
      filePath,
      prunedCount,
      label: safeLabel,
      createdAt: now.toISOString(),
      sizeBytes: Buffer.byteLength(serialized, 'utf-8'),
      counts: {
        cases: Array.isArray(store.cases) ? store.cases.filter((x: any) => !x?.isDeleted && !x?.is_deleted).length : 0,
        clients: Array.isArray(store.clients) ? store.clients.filter((x: any) => !x?.isDeleted && !x?.is_deleted).length : 0,
        sessions: Array.isArray(store.sessions) ? store.sessions.filter((x: any) => !x?.isDeleted && !x?.is_deleted).length : 0,
        pendingApprovals: Array.isArray(store.pendingApprovals)
          ? store.pendingApprovals.filter((p: any) => p.status === 'pending_review').length
          : 0,
      },
    };
  }

  function buildWebP2pStatus() {
    const store = ensureStoreInitialized();
    const netInfo = detectServerNetworkInterfaces();
    const devices = listNormalizedWebDevices();
    const activeDevices = devices.filter((d: any) => d.isActive !== false && d.status !== 'revoked');
    const pendingCount = Array.isArray(store.pendingApprovals)
      ? store.pendingApprovals.filter((p: any) => p.status === 'pending_review').length
      : 0;
    return {
      isActive: true,
      port: store.meshConfig.port || 5050,
      webProxyPort: PORT,
      localIp: netInfo.localIp || '127.0.0.1',
      meshIp: store.meshConfig.meshIp || netInfo.dedicatedMeshIp || netInfo.localIp || '127.0.0.1',
      hasDedicatedMesh: Boolean(netInfo.hasDedicatedMesh),
      deviceId: store.meshConfig.hubDeviceId || 'web_hub',
      publicKeyBase64: '',
      curve: 'prime256v1',
      allowNewPairing: store.meshConfig.allowNewPairing !== false,
      activeConnectionsCount: activeDevices.filter((d: any) => d.isOnline).length,
      trustedDevicesCount: activeDevices.length,
      pendingApprovalsCount: pendingCount,
    };
  }

  app.get('/api/p2p/status', (_req, res) => {
    try {
      return res.json(buildWebP2pStatus());
    } catch (err: any) {
      return res.status(500).json({ error: err.message });
    }
  });

  app.post('/api/mesh/listener/start', (_req, res) => {
    try {
      const store = ensureStoreInitialized();
      appendAuditEntry('listener', 'start', String(store.meshConfig.port || 5050), 'web');
      persistOfficeDbStoreSync();
      return res.json({
        success: true,
        status: buildWebP2pStatus(),
        serverStatus: { isRunning: true, host: '0.0.0.0', port: store.meshConfig.port || 5050, webProxyPort: PORT },
      });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err.message });
    }
  });

  app.post('/api/mesh/listener/restart', (_req, res) => {
    try {
      const store = ensureStoreInitialized();
      appendAuditEntry('listener', 'restart', String(store.meshConfig.port || 5050), 'web');
      persistOfficeDbStoreSync();
      return res.json({
        success: true,
        status: buildWebP2pStatus(),
        serverStatus: { isRunning: true, host: '0.0.0.0', port: store.meshConfig.port || 5050, webProxyPort: PORT },
      });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err.message });
    }
  });

  app.post('/api/mesh/pairing-policy', (req, res) => {
    try {
      const store = ensureStoreInitialized();
      const allowed = Boolean(req.body?.allowNewPairing);
      store.meshConfig.allowNewPairing = allowed;
      appendAuditEntry('pairing_policy', allowed ? 'enable' : 'disable', 'meshConfig', 'web');
      persistOfficeDbStoreSync();
      return res.json({ success: true, allowNewPairing: allowed, status: buildWebP2pStatus() });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err.message });
    }
  });

  app.post('/api/mesh/keys/regenerate', (_req, res) => {
    try {
      const store = ensureStoreInitialized();
      const newHubId = `web_hub_${crypto.randomBytes(4).toString('hex')}`;
      store.meshConfig.hubDeviceId = newHubId;
      store.lawyerDevices = [];
      appendAuditEntry('security_keys', 'regenerate', newHubId, 'web');
      persistOfficeDbStoreSync();
      return res.json({
        success: true,
        deviceId: newHubId,
        publicKeyBase64: '',
        regeneratedAt: new Date().toISOString(),
      });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err.message });
    }
  });

  app.get('/api/mesh/audit-log', (req, res) => {
    try {
      const store = ensureStoreInitialized();
      const parsedLimit = Number(req.query?.limit);
      const safeLimit = Number.isFinite(parsedLimit) && parsedLimit > 0 ? Math.min(parsedLimit, 200) : 60;
      return res.json({
        success: true,
        entries: (Array.isArray(store.auditLog) ? store.auditLog : []).slice(0, safeLimit),
      });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err.message });
    }
  });

  app.get('/api/p2p/network-info', (_req, res) => {
    try {
      const info = detectServerNetworkInterfaces();
      return res.json({
        success: true,
        ...info,
        addresses: [
          ...info.allMeshInterfaces.map((i) => ({ name: i.name, address: i.ip, isVpn: true, isWifi: false })),
          ...info.allLanInterfaces.map((i) => ({ name: i.name, address: i.ip, isVpn: false, isWifi: true })),
        ],
        primaryIp: info.dedicatedMeshIp || info.localIp,
      });
    } catch (err: any) {
      return res.status(500).json({ error: err.message });
    }
  });

  app.get('/api/mesh/config', (_req, res) => {
    const store = ensureStoreInitialized();
    return res.json({
      success: true,
      config: store.meshConfig,
      interfaces: detectServerNetworkInterfaces(),
      serverStatus: { isRunning: true, host: '0.0.0.0', port: store.meshConfig.port || 5050, webProxyPort: PORT },
    });
  });

  app.post('/api/mesh/config', (req, res) => {
    const store = ensureStoreInitialized();
    const prev = store.meshConfig;
    const body = req.body || {};
    const parsedPort = body.port !== undefined ? Number(body.port) : prev.port;
    const safePort = Number.isInteger(parsedPort) && parsedPort >= 1024 && parsedPort <= 65535 ? parsedPort : prev.port;
    store.meshConfig = {
      ...prev,
      meshIp: typeof body.meshIp === 'string' && body.meshIp.trim() ? body.meshIp.trim() : prev.meshIp,
      port: safePort,
      bindMode: body.bindMode === 'mesh_only' ? 'mesh_only' : 'all',
      requireApproval: typeof body.requireApproval === 'boolean' ? body.requireApproval : prev.requireApproval,
      allowNewPairing: typeof body.allowNewPairing === 'boolean' ? body.allowNewPairing : prev.allowNewPairing !== false,
      autoBackupHours: body.autoBackupHours !== undefined && Number.isFinite(Number(body.autoBackupHours))
        ? Math.max(0, Number(body.autoBackupHours))
        : prev.autoBackupHours,
      officeName: typeof body.officeName === 'string' && body.officeName.trim() ? body.officeName.trim() : prev.officeName,
    };
    appendAuditEntry('mesh_config', 'update', `${store.meshConfig.meshIp}:${store.meshConfig.port}`, 'web');
    persistOfficeDbStoreSync();
    return res.json({
      success: true,
      config: store.meshConfig,
      interfaces: detectServerNetworkInterfaces(),
      serverStatus: { isRunning: true, host: '0.0.0.0', port: store.meshConfig.port, webProxyPort: PORT },
    });
  });

  app.post('/api/mesh/test', async (req, res) => {
    const store = ensureStoreInitialized();
    const body = req.body || {};
    const targetIp = String(body.meshIp || body.ip || store.meshConfig.meshIp || '127.0.0.1').trim();
    const targetPort = Number(body.port) > 0 ? Number(body.port) : (store.meshConfig.port || 5050);
    // فحص الاتصال يخرج من المكتب نحو العنوان المطلوب: لا نسمح إلا بشبكة خاصة
    // (Tailscale 100.64/10، LAN، loopback) حتى لا يتحول المسار إلى مسبار داخلي مفتوح.
    const isPrivateMeshTarget = (host: string) => {
      const ip = host.replace(/^\[|\]$/g, '');
      if (ip === 'localhost') return true;
      if (/^127\./.test(ip) || /^10\./.test(ip) || /^192\.168\./.test(ip) || /^169\.254\./.test(ip)) return true;
      if (/^172\.(1[6-9]|2\d|3[01])\./.test(ip)) return true;
      if (/^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(ip)) return true;
      return false;
    };
    if (!isPrivateMeshTarget(targetIp)) {
      return res.status(400).json({
        success: false,
        error: 'TARGET_NOT_ALLOWED',
        message: 'اختبار الاتصال مسموح لعناوين الشبكة الخاصة فقط (Tailscale أو الشبكة المحلية).',
      });
    }
    const probeUrl = `http://${targetIp}:${targetPort}/api/mesh/ping`;
    const started = Date.now();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3500);
    try {
      const r = await fetch(probeUrl, { signal: controller.signal });
      clearTimeout(timer);
      const latencyMs = Date.now() - started;
      const remoteStatus = await r.json().catch(() => null);
      return res.json({
        success: r.ok,
        reachable: r.ok,
        statusCode: r.status,
        latencyMs,
        url: probeUrl,
        remoteStatus,
      });
    } catch (err: any) {
      clearTimeout(timer);
      // In web preview where desktop Electron isn't running on port 5050, probe local Express health if localhost/loopback or self-check
      if (targetIp === '127.0.0.1' || targetIp === 'localhost' || body.fallbackLocalProxy) {
        try {
          const s2 = Date.now();
          const localRes = await fetch(`http://127.0.0.1:${PORT}/api/mesh/ping`);
          const data = await localRes.json().catch(() => null);
          return res.json({
            success: localRes.ok,
            reachable: localRes.ok,
            statusCode: localRes.status,
            latencyMs: Date.now() - s2,
            url: `http://127.0.0.1:${PORT}/api/mesh/ping`,
            remoteStatus: data,
          });
        } catch {}
      }
      return res.json({
        success: false,
        reachable: false,
        latencyMs: Date.now() - started,
        url: probeUrl,
        error: err?.message || 'تعذر الوصول إلى العنوان المطلوب — تأكد من تشغيل تطبيق سطح المكتب وخدمة WireGuard/Tailscale',
      });
    }
  });

  app.get('/api/mesh/devices', (_req, res) => {
    const devices = listNormalizedWebDevices();
    // سجل الأجهزة اللي بتبعت نبضة للمكتب (اسم الجهاز، النظام، آخر ظهور) كان
    // بيتكتب في المخزن المحلي وما كانش بيتقرأ هنا خالص، فالعداد كان بيفضل صفر
    // حتى والتليفون مربوط وشغال. بنضمه لقائمة الأجهزة المربوطة.
    try {
      const localStore: any = getLocalOfficeStore();
      const heartbeatDevices = localStore && localStore.devices && typeof localStore.devices === 'object'
        ? Object.values(localStore.devices)
        : [];
      for (const raw of heartbeatDevices as any[]) {
        const deviceId = String(raw?.deviceId || '').trim();
        if (!deviceId) continue;
        if (devices.some((d: any) => String(d.deviceId || '') === deviceId)) continue;
        devices.push({
          deviceId,
          deviceName: String(raw?.deviceName || 'هاتف محامٍ'),
          lawyerName: '',
          platform: String(raw?.platform || 'android'),
          appVersion: String(raw?.appVersion || ''),
          isActive: !raw?.revoked,
          status: raw?.revoked ? 'revoked' : 'active',
          lastSyncAt: raw?.lastSeen || null,
          source: 'device-heartbeat',
        } as any);
      }
    } catch {
      /* لو قراءة سجل النبضات فشلت: نرجّع الأجهزة المربوطة زي ما هي */
    }
    return res.json({ success: true, devices });
  });

  app.post('/api/mesh/devices', async (req, res) => {
    try {
      const store = ensureStoreInitialized();
      const body = req.body || {};
      const lawyerName = String(body.lawyerName || body.lawyer_name || 'محامٍ معتمد').trim();
      const lawyerId = String(body.lawyerId || body.lawyer_id || `lawyer_${crypto.randomBytes(4).toString('hex')}`).trim();
      const deviceName = String(body.deviceName || body.device_name || `هاتف ${lawyerName}`).trim();
      const meshIp = String(body.meshIp || body.mesh_ip || '').trim();
      const deviceId = String(body.deviceId || body.device_id || `mob_${crypto.randomBytes(6).toString('hex')}`).trim();
      const authToken = crypto.randomBytes(24).toString('hex');
      const now = new Date().toISOString();

      const device = {
        deviceId,
        lawyerId,
        lawyerName,
        deviceName,
        meshIp,
        ipAddress: meshIp || undefined,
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

      store.lawyerDevices = [device, ...store.lawyerDevices.filter((d: any) => d.deviceId !== deviceId)];
      appendAuditEntry('lawyer_device', 'issue', deviceId, 'web');
      persistOfficeDbStoreSync();

      const payload = {
        proto: 'legalai-mesh-v1',
        office_name: store.meshConfig.officeName,
        office_id: 'legalai_master_office',
        mesh_ip: body.serverMeshIp || store.meshConfig.meshIp,
        port: store.meshConfig.port || 5050,
        lawyer_id: device.lawyerId,
        lawyer_name: device.lawyerName,
        device_id: device.deviceId,
        auth_token: device.authToken,
        issued_at: now,
      };

      const qrDataUrl = await QRCode.toDataURL(JSON.stringify(payload), {
        errorCorrectionLevel: 'M',
        margin: 2,
        scale: 8,
        color: { dark: '#0f172a', light: '#ffffff' },
      });

      return res.json({ success: true, device, qrDataUrl, payload });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err.message });
    }
  });

  app.post('/api/mesh/devices/:deviceId/qr', async (req, res) => {
    try {
      const store = ensureStoreInitialized();
      const { deviceId } = req.params;
      const device = store.lawyerDevices.find((d: any) => d.deviceId === deviceId);
      if (!device) {
        return res.status(404).json({ success: false, error: 'DEVICE_NOT_FOUND' });
      }
      const token = device.authToken || device.sessionToken;
      if (!token || device.isActive === false || device.status === 'revoked') {
        return res.status(400).json({ success: false, error: 'DEVICE_REVOKED', message: 'الجهاز معطل؛ أعد تفعيله لتوليد رمز QR.' });
      }
      const body = req.body || {};
      const payload = {
        proto: 'legalai-mesh-v1',
        office_name: store.meshConfig.officeName,
        office_id: 'legalai_master_office',
        mesh_ip: body.meshIp || body.serverMeshIp || store.meshConfig.meshIp,
        port: Number(body.port) || store.meshConfig.port || 5050,
        lawyer_id: device.lawyerId,
        lawyer_name: device.lawyerName,
        device_id: device.deviceId,
        auth_token: token,
        issued_at: new Date().toISOString(),
      };
      const qrDataUrl = await QRCode.toDataURL(JSON.stringify(payload), {
        errorCorrectionLevel: 'M',
        margin: 2,
        scale: 8,
        color: { dark: '#0f172a', light: '#ffffff' },
      });
      return res.json({ success: true, device, qrDataUrl, payload });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err.message });
    }
  });

  app.delete('/api/mesh/devices/:deviceId', (req, res) => {
    const store = ensureStoreInitialized();
    const { deviceId } = req.params;
    const idx = store.lawyerDevices.findIndex((d: any) => d.deviceId === deviceId);
    if (idx < 0) return res.status(404).json({ success: false, error: 'DEVICE_NOT_FOUND' });
    const current = store.lawyerDevices[idx];

    if (req.query?.permanent === 'true' || req.query?.permanent === '1') {
      const isRevoked =
        current.status === 'revoked' ||
        current.isActive === false ||
        (!current.authToken && !current.sessionToken);
      if (!isRevoked) {
        return res.status(400).json({
          success: false,
          error: 'DEVICE_NOT_REVOKED',
          message: 'يجب إيقاف صلاحية الجهاز أولاً قبل حذفه من لائحة المحامين.',
        });
      }
      store.lawyerDevices = store.lawyerDevices.filter((d: any) => d.deviceId !== deviceId);
      appendAuditEntry('lawyer_device', 'delete_permanent', deviceId, 'web');
      persistOfficeDbStoreSync();
      return res.json({ success: true, deviceId, deleted: true });
    }

    const preservedToken = current.authToken || current.sessionToken || current.revokedToken || null;
    store.lawyerDevices[idx] = {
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
    appendAuditEntry('lawyer_device', 'revoke', deviceId, 'web');
    persistOfficeDbStoreSync();
    return res.json({ success: true, deviceId, device: store.lawyerDevices[idx] });
  });

  app.delete('/api/mesh/devices/:deviceId/permanent', (req, res) => {
    const store = ensureStoreInitialized();
    const { deviceId } = req.params;
    const idx = store.lawyerDevices.findIndex((d: any) => d.deviceId === deviceId);
    if (idx < 0) return res.status(404).json({ success: false, error: 'DEVICE_NOT_FOUND' });
    const current = store.lawyerDevices[idx];
    const isRevoked =
      current.status === 'revoked' ||
      current.isActive === false ||
      (!current.authToken && !current.sessionToken);
    if (!isRevoked) {
      return res.status(400).json({
        success: false,
        error: 'DEVICE_NOT_REVOKED',
        message: 'يجب إيقاف صلاحية الجهاز أولاً قبل حذفه من لائحة المحامين.',
      });
    }
    store.lawyerDevices = store.lawyerDevices.filter((d: any) => d.deviceId !== deviceId);
    appendAuditEntry('lawyer_device', 'delete_permanent', deviceId, 'web');
    persistOfficeDbStoreSync();
    return res.json({ success: true, deviceId, deleted: true });
  });

  app.post('/api/mesh/devices/:deviceId/activate', (req, res) => {
    const store = ensureStoreInitialized();
    const { deviceId } = req.params;
    const idx = store.lawyerDevices.findIndex((d: any) => d.deviceId === deviceId);
    if (idx < 0) return res.status(404).json({ success: false, error: 'DEVICE_NOT_FOUND' });
    const current = store.lawyerDevices[idx];
    const restoredToken = current.authToken || current.sessionToken || current.revokedToken || crypto.randomBytes(24).toString('hex');
    store.lawyerDevices[idx] = {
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
    appendAuditEntry('lawyer_device', 'activate', deviceId, 'web');
    persistOfficeDbStoreSync();
    return res.json({ success: true, deviceId, device: store.lawyerDevices[idx] });
  });

  app.post('/api/mesh/devices/:deviceId/block', (req, res) => {
    const store = ensureStoreInitialized();
    const { deviceId } = req.params;
    const idx = store.lawyerDevices.findIndex((d: any) => d.deviceId === deviceId);
    if (idx < 0) return res.status(404).json({ success: false, error: 'DEVICE_NOT_FOUND' });
    const current = store.lawyerDevices[idx];
    if (current.isActive === false || current.status === 'revoked') {
      return res.status(400).json({ success: false, error: 'DEVICE_ALREADY_REVOKED' });
    }
    const parsedMinutes = Number(req.body?.durationMinutes);
    const safeMinutes = Number.isFinite(parsedMinutes) && parsedMinutes > 0 ? Math.min(parsedMinutes, 43200) : 60;
    const nowMs = Date.now();
    const blockedAt = new Date(nowMs).toISOString();
    const blockedUntil = new Date(nowMs + safeMinutes * 60 * 1000).toISOString();
    const cleanReason = typeof req.body?.reason === 'string' && req.body.reason.trim() ? req.body.reason.trim() : null;

    store.lawyerDevices[idx] = {
      ...current,
      status: 'blocked',
      isOnline: false,
      blockedAt,
      blockedUntil,
      blockReason: cleanReason,
      wipePending: true,
    };
    appendAuditEntry('lawyer_device', 'block', deviceId, 'web');
    persistOfficeDbStoreSync();
    return res.json({ success: true, deviceId, blockedUntil, device: store.lawyerDevices[idx] });
  });

  app.post('/api/mesh/devices/:deviceId/unblock', (req, res) => {
    const store = ensureStoreInitialized();
    const { deviceId } = req.params;
    const idx = store.lawyerDevices.findIndex((d: any) => d.deviceId === deviceId);
    if (idx < 0) return res.status(404).json({ success: false, error: 'DEVICE_NOT_FOUND' });
    const current = store.lawyerDevices[idx];
    const isRevoked = current.isActive === false || (!current.authToken && !current.sessionToken);
    store.lawyerDevices[idx] = {
      ...current,
      status: isRevoked ? 'revoked' : 'active',
      blockedAt: null,
      blockedUntil: null,
      blockReason: null,
      wipePending: false,
    };
    appendAuditEntry('lawyer_device', 'unblock', deviceId, 'web');
    persistOfficeDbStoreSync();
    return res.json({ success: true, deviceId, device: store.lawyerDevices[idx] });
  });

  // Remote wipe command endpoint for blocked mobile devices (AES-256-GCM authenticated by paired device token)
  app.get('/api/mesh/wipe-command', (req, res) => {
    try {
      const token = extractBearerTokenFromReq(req);
      const deviceId = String(req.headers['x-legalai-device-id'] || req.headers['x-device-id'] || req.query?.device_id || '').trim();
      if (!token || !deviceId) {
        return res.status(401).json({ success: false, error: 'DEVICE_AUTH_REQUIRED' });
      }
      const devices = listNormalizedWebDevices();
      const device = devices.find((d: any) => d && d.deviceId === deviceId);
      if (!device || (device.authToken || device.sessionToken) !== token || device.isActive === false || device.status === 'revoked') {
        return res.status(401).json({ success: false, error: 'INVALID_DEVICE_CREDENTIALS' });
      }
      const blockedUntil = device.blockedUntil ? Date.parse(device.blockedUntil) : 0;
      if (device.status !== 'blocked' || (!device.wipePending && (!Number.isFinite(blockedUntil) || blockedUntil <= Date.now()))) {
        return res.status(204).end();
      }
      const wipeKey = crypto.createHash('sha256').update(`legalai-wipe-v1:${token}`, 'utf8').digest();
      const iv = crypto.randomBytes(12);
      const cipher = crypto.createCipheriv('aes-256-gcm', wipeKey, iv);
      const plaintext = JSON.stringify({
        command: 'wipe_app_data',
        target_device_id: deviceId,
        nonce: crypto.randomBytes(24).toString('hex'),
        issued_at: new Date().toISOString(),
      });
      let encrypted = cipher.update(plaintext, 'utf8');
      encrypted = Buffer.concat([encrypted, cipher.final()]);
      const authTag = cipher.getAuthTag();
      const combinedCiphertext = Buffer.concat([encrypted, authTag]);
      return res.json({
        success: true,
        encrypted_payload: {
          iv: iv.toString('base64'),
          ciphertext: combinedCiphertext.toString('base64'),
          rawCiphertext: encrypted.toString('base64'),
          tag: authTag.toString('base64'),
          algo: 'AES-256-GCM',
        },
      });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: 'WIPE_COMMAND_ERROR', message: err.message });
    }
  });

  // Chunked Binary File Transfer Routes (matches Electron p2pServer.cjs & Android companion protocol)
  app.post('/api/mesh/files/start', (req, res) => {
    try {
      const auth = authenticateMeshReq(req);
      if (!auth.valid) {
        return res.status(auth.statusCode || 401).json({ success: false, error: auth.error, message: auth.message });
      }
      const body = req.body || {};
      const id = safeWebTransferId(body.transfer_id || body.transferId);
      const size = Number(body.size_bytes ?? body.sizeBytes);
      const chunkSize = Number(body.chunk_size ?? body.chunkSize);
      const chunkCount = Number(body.chunk_count ?? body.chunkCount);
      const sha256 = String(body.sha256 || '').toLowerCase();
      const recordUuid = String(body.record_uuid || body.recordUuid || '');
      if (
        !id ||
        !recordUuid ||
        !Number.isSafeInteger(size) ||
        size <= 0 ||
        size > WEB_MAX_TRANSFER_FILE_BYTES ||
        chunkSize !== WEB_FILE_TRANSFER_CHUNK_BYTES ||
        !Number.isInteger(chunkCount) ||
        chunkCount !== Math.ceil(size / chunkSize) ||
        !/^[a-f0-9]{64}$/.test(sha256)
      ) {
        return res.status(400).json({ success: false, error: 'INVALID_FILE_TRANSFER_METADATA' });
      }
      const current = readWebTransferManifest(id);
      if (current && current.completed && !fs.existsSync(current.completed_path)) {
        return res.status(410).json({ success: false, error: 'COMPLETED_TRANSFER_FILE_MISSING' });
      }
      if (current && (current.device_id !== auth.device.deviceId || current.sha256 !== sha256 || current.size_bytes !== size || current.record_uuid !== recordUuid)) {
        return res.status(409).json({ success: false, error: 'TRANSFER_ID_CONFLICT' });
      }
      const safeName =
        path.basename(String(body.file_name || body.fileName || 'attachment.bin')).replace(/[^\p{L}\p{N}._ -]/gu, '_').slice(0, 180) ||
        'attachment.bin';
      const manifest = current || {
        transfer_id: id,
        direction: 'upload',
        device_id: auth.device.deviceId,
        record_uuid: recordUuid,
        file_name: safeName,
        mime_type: String(body.mime_type || body.mimeType || 'application/octet-stream'),
        size_bytes: size,
        sha256,
        chunk_size: chunkSize,
        chunk_count: chunkCount,
        received_chunks: {},
        completed: false,
        created_at: new Date().toISOString(),
      };
      writeWebTransferManifest(id, manifest);
      return res.json({
        success: true,
        transfer_id: id,
        completed: Boolean(manifest.completed),
        received_chunks: Object.keys(manifest.received_chunks || {}).map(Number),
      });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: 'FILE_TRANSFER_START_FAILED', message: err.message });
    }
  });

  app.get('/api/mesh/files/:transferId/status', (req, res) => {
    try {
      const auth = authenticateMeshReq(req);
      if (!auth.valid) {
        return res.status(auth.statusCode || 401).json({ success: false, error: auth.error, message: auth.message });
      }
      const id = safeWebTransferId(req.params.transferId);
      const manifest = readWebTransferManifest(id);
      if (!manifest || manifest.device_id !== auth.device.deviceId) {
        return res.status(404).json({ success: false, error: 'TRANSFER_NOT_FOUND' });
      }
      return res.json({
        success: true,
        transfer_id: id,
        completed: Boolean(manifest.completed),
        received_chunks: Object.keys(manifest.received_chunks || {}).map(Number),
        chunk_count: manifest.chunk_count,
      });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: 'FILE_TRANSFER_STATUS_FAILED', message: err.message });
    }
  });

  app.put('/api/mesh/files/:transferId/:index', express.raw({ type: 'application/octet-stream', limit: '4mb' }), (req, res) => {
    try {
      const auth = authenticateMeshReq(req);
      if (!auth.valid) {
        return res.status(auth.statusCode || 401).json({ success: false, error: auth.error, message: auth.message });
      }
      const id = safeWebTransferId(req.params.transferId);
      const index = Number(req.params.index);
      const manifest = readWebTransferManifest(id);
      if (!manifest || manifest.device_id !== auth.device.deviceId || manifest.completed) {
        return res.status(404).json({ success: false, error: 'TRANSFER_NOT_AVAILABLE' });
      }
      if (!Number.isInteger(index) || index < 0 || index >= manifest.chunk_count || !Buffer.isBuffer(req.body)) {
        return res.status(400).json({ success: false, error: 'INVALID_CHUNK' });
      }
      const expectedSize = index === manifest.chunk_count - 1 ? manifest.size_bytes - index * manifest.chunk_size : manifest.chunk_size;
      const digest = crypto.createHash('sha256').update(req.body).digest('hex');
      const requestedDigest = String(req.headers['x-chunk-sha256'] || '').toLowerCase();
      if (req.body.length !== expectedSize || !/^[a-f0-9]{64}$/.test(requestedDigest) || digest !== requestedDigest) {
        return res.status(400).json({ success: false, error: 'CHUNK_CHECKSUM_OR_SIZE_MISMATCH' });
      }
      const target = safeConfinedTransferPath('incoming', id, `${index}.part`);
      const temp = `${target}.tmp`;
      fs.writeFileSync(temp, req.body, { mode: 0o600 });
      fs.renameSync(temp, target);
      manifest.received_chunks = { ...(manifest.received_chunks || {}), [index]: { size: req.body.length, sha256: digest } };
      writeWebTransferManifest(id, manifest);
      return res.json({ success: true, index, sha256: digest });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: 'FILE_CHUNK_FAILED', message: err.message });
    }
  });

  app.post('/api/mesh/files/:transferId/complete', async (req, res) => {
    try {
      const auth = authenticateMeshReq(req);
      if (!auth.valid) {
        return res.status(auth.statusCode || 401).json({ success: false, error: auth.error, message: auth.message });
      }
      const id = safeWebTransferId(req.params.transferId);
      const manifest = readWebTransferManifest(id);
      if (!manifest || manifest.device_id !== auth.device.deviceId) {
        return res.status(404).json({ success: false, error: 'TRANSFER_NOT_FOUND' });
      }
      if (manifest.completed && fs.existsSync(manifest.completed_path)) {
        return res.json({ success: true, completed: true, file_size_bytes: manifest.size_bytes });
      }
      if (Object.keys(manifest.received_chunks || {}).length !== manifest.chunk_count) {
        return res.status(409).json({ success: false, error: 'CHUNKS_MISSING' });
      }
      const outputDir = safeConfinedTransferPath('committed');
      fs.mkdirSync(outputDir, { recursive: true, mode: 0o700 });
      const extension =
        path.extname(manifest.file_name).replace(/[^.a-zA-Z0-9]/g, '').slice(0, 12) ||
        ({
          'application/pdf': '.pdf',
          'image/jpeg': '.jpg',
          'image/png': '.png',
          'image/webp': '.webp',
          'audio/mp4': '.m4a',
          'audio/mpeg': '.mp3',
          'audio/wav': '.wav',
          'audio/ogg': '.ogg',
        }[String(manifest.mime_type).toLowerCase()] || '.bin');
      const output = safeConfinedTransferPath('committed', `${id}${extension}`);
      const temp = `${output}.tmp`;
      const handle = await fs.promises.open(temp, 'w', 0o600);
      const digest = crypto.createHash('sha256');
      let total = 0;
      try {
        for (let i = 0; i < manifest.chunk_count; i++) {
          const chunkPath = safeConfinedTransferPath('incoming', id, `${i}.part`);
          const bytes = await fs.promises.readFile(chunkPath);
          const expected = manifest.received_chunks[String(i)];
          if (!expected || bytes.length !== expected.size || crypto.createHash('sha256').update(bytes).digest('hex') !== expected.sha256) {
            throw new Error('A saved chunk failed verification.');
          }
          digest.update(bytes);
          total += bytes.length;
          await handle.writeFile(bytes);
        }
        await handle.sync();
      } finally {
        await handle.close();
      }
      if (total !== manifest.size_bytes || digest.digest('hex') !== manifest.sha256) {
        await fs.promises.rm(temp, { force: true });
        return res.status(400).json({ success: false, error: 'FILE_CHECKSUM_OR_SIZE_MISMATCH' });
      }
      await fs.promises.rm(output, { force: true });
      await fs.promises.rename(temp, output);
      manifest.completed = true;
      manifest.completed_path = output;
      manifest.completed_at = new Date().toISOString();
      writeWebTransferManifest(id, manifest);
      for (let i = 0; i < manifest.chunk_count; i++) {
        await fs.promises.rm(safeConfinedTransferPath('incoming', id, `${i}.part`), { force: true });
      }
      return res.json({ success: true, completed: true, file_size_bytes: total });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: 'FILE_TRANSFER_COMPLETE_FAILED', message: err.message });
    }
  });

  app.get('/api/mesh/files/:transferId/:index', async (req, res) => {
    try {
      const auth = authenticateMeshReq(req);
      if (!auth.valid) {
        return res.status(auth.statusCode || 401).json({ success: false, error: auth.error, message: auth.message });
      }
      const id = safeWebTransferId(req.params.transferId);
      const entry = webDownloadTransfers.get(id);
      const index = Number(req.params.index);
      if (!entry || entry.device_id !== auth.device.deviceId || entry.expires_at < Date.now() || !Number.isInteger(index) || index < 0 || index >= entry.chunk_count) {
        return res.status(404).json({ success: false, error: 'DOWNLOAD_TRANSFER_NOT_FOUND' });
      }
      const resolvedSrc = path.resolve(String(entry.file_path || ''));
      if (!resolvedSrc.startsWith(WEB_TRANSFER_ROOT + path.sep)) {
        return res.status(403).json({ success: false, error: 'FILE_ACCESS_DENIED' });
      }
      const start = index * entry.chunk_size;
      const end = Math.min(entry.size_bytes, start + entry.chunk_size) - 1;
      const bytes = Buffer.alloc(end - start + 1);
      const file = await fs.promises.open(resolvedSrc, 'r');
      try {
        const read = await file.read(bytes, 0, bytes.length, start);
        if (read.bytesRead !== bytes.length || crypto.createHash('sha256').update(bytes).digest('hex') !== entry.chunk_hashes[index]) {
          return res.status(409).json({ success: false, error: 'SOURCE_FILE_CHANGED_DURING_TRANSFER' });
        }
      } finally {
        await file.close();
      }
      res.setHeader('Content-Type', 'application/octet-stream');
      res.setHeader('Content-Length', String(end - start + 1));
      res.setHeader('X-Chunk-SHA256', entry.chunk_hashes[index]);
      return res.end(bytes);
    } catch (err: any) {
      if (!res.headersSent) {
        return res.status(500).json({ success: false, error: 'FILE_CHUNK_DOWNLOAD_FAILED', message: err.message });
      }
      return res.destroy(err);
    }
  });

  app.get('/api/notifications/feed', (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const auth = authenticateMeshReq(req);
    const actor: any = (req as any).legalaiActor;
    if (!auth.valid || !actor?.profile || !isActiveProfile(actor.profile) || actor.source !== 'device' || actor.deviceId !== auth.device?.deviceId) {
      return res.status(auth.statusCode || 401).json({ success: false, error: auth.error || 'UNAUTHENTICATED' });
    }
    const now = new Date();
    return res.json({ success: true, version: 1, checkedAt: now.toISOString(), items: makeNoticeFeed(ensureStoreInitialized(), actor.profile, now) });
  });

  app.get('/api/mesh/approvals', (req, res) => {
    const store = ensureStoreInitialized();
    const statusFilter = String(req.query?.status || 'pending_review');
    const allApprovals = (Array.isArray(store.pendingApprovals) ? store.pendingApprovals : []).filter(Boolean);
    const items = statusFilter === 'all'
      ? allApprovals
      : allApprovals.filter((i: any) => i.status === statusFilter);

    // السجل الكامل اللي جوه الطلب ممكن يكون شجرة علاقات (قضية → موكل → قضايا…)،
    // ولو اتبعت زي ما هو بيتحوّل لـJSON بعمق كبير جدًا (أو دائري) فيكسر الجهاز
    // المستقبِل. فبنبعت مرجع مسطّح + معاينة خفيفة من الحقول البسيطة بس.
    const previewOf = (record: any) => {
      if (!record || typeof record !== 'object') return null;
      const preview: Record<string, any> = {};
      let count = 0;
      for (const [key, value] of Object.entries(record)) {
        if (count >= 12) break;
        if (value === null || ['string', 'number', 'boolean'].includes(typeof value)) {
          preview[key] = typeof value === 'string' ? value.slice(0, 200) : value;
          count += 1;
        }
      }
      return preview;
    };
    const wireItemSafe = (i: any) => {
      try {
        return wireItem(i);
      } catch {
        // سجل مش قابل للتحويل: بنبعت مرجع أدنى بدل ما نفشّل القائمة كلها.
        return {
          id: String(i?.id || ''),
          entityType: i?.entityType || 'record',
          recordId: String(i?.recordId || ''),
          summary: String(i?.summary || ''),
          status: i?.status || 'pending_review',
          recordPreview: null,
          unreadable: true,
        };
      }
    };
    const wireItem = (i: any) => ({
      id: String(i?.id || ''),
      entityType: i?.entityType || 'record',
      operation: i?.operation || 'upsert',
      recordId: String(i?.recordId || ''),
      summary: String(i?.summary || ''),
      lawyerId: String(i?.lawyerId || ''),
      lawyerName: String(i?.lawyerName || ''),
      deviceId: String(i?.deviceId || ''),
      status: i?.status || 'pending_review',
      submittedAt: i?.submittedAt || null,
      reviewedAt: i?.reviewedAt || null,
      rejectionReason: i?.rejectionReason || null,
      recordPreview: previewOf(i?.record),
    });
    return res.json({ success: true, items: items.map(wireItemSafe), flattened: true });
  });

  app.post('/api/mesh/approvals/:id/approve', (req, res) => {
    const store = ensureStoreInitialized();
    const idx = store.pendingApprovals.findIndex((i: any) => i.id === req.params.id);
    if (idx < 0) return res.status(404).json({ success: false, error: 'APPROVAL_NOT_FOUND' });

    const item = store.pendingApprovals[idx];
    if (AUTHORITY_CORE_ENABLED) {
      // الاعتماد بيمر من نفس النواة: اتجاه السجل وحذفه وقراره بيتطبقوا وقت
      // الاعتماد، مش بس وقت الاستلام.
      const at = new Date().toISOString();
      const collectionByType: Record<string, string> = {
        client: 'clients', case: 'cases', session: 'sessions', document: 'documents', note: 'notes',
        execution: 'executions', borrow: 'borrowings', expense: 'financeTransactions', finance: 'financeTransactions',
        archive: 'archive', review_case: 'reviewCases', audio_note: 'audio_notes',
      };
      const collection = collectionByType[String(item.entityType || '')] || '';
      if (item.operation === 'delete') {
        const { store: afterDelete } = authorityMergeStore(store, { deletedIds: { [item.recordId]: item.entityType } }, { deviceId: 'pc_local', isOffice: true, at });
        officeDbStore = afterDelete;
      } else if (collection && item.record) {
        const { store: afterApprove } = authorityMergeStore(store, { [collection]: [item.record] }, { deviceId: 'pc_local', isOffice: true, at });
        officeDbStore = afterApprove;
      }
      const targetIdx = officeDbStore.pendingApprovals.findIndex((i: any) => i.id === req.params.id);
      if (targetIdx >= 0) officeDbStore.pendingApprovals[targetIdx] = { ...officeDbStore.pendingApprovals[targetIdx], status: 'approved', reviewedAt: at };
      appendAuditEntry(item.entityType, 'approve_upsert', item.recordId, 'web');
      persistOfficeDbStoreSync();
      return res.json({ success: true, item: officeDbStore.pendingApprovals[targetIdx] });
    }
    const itemRecMs = toEpochMs(item.record?.updatedAt ?? item.record?.updated_at ?? item.record?.deletedAt, 0);
    const nowMs = Math.max(Date.now(), itemRecMs);
    const now = new Date(nowMs).toISOString();

    if (item.operation === 'delete') {
      applyDeletedIdsToStore(store, { [item.recordId]: { id: item.recordId, type: item.entityType, deletedAt: now, updatedAt: nowMs } });
      const refreshedIdx = store.pendingApprovals.findIndex((i: any) => i.id === req.params.id);
      const targetIdx = refreshedIdx >= 0 ? refreshedIdx : idx;
      store.pendingApprovals[targetIdx] = { ...item, status: 'approved', reviewedAt: now };
      appendAuditEntry(item.entityType, 'approve_delete', item.recordId, 'web');
      persistOfficeDbStoreSync();
      return res.json({
        success: true,
        item: store.pendingApprovals[targetIdx],
        deletedId: item.recordId,
        deletedEntityType: item.entityType,
        deletedAt: now,
      });
    }

    if (store.deletedIds && store.deletedIds[item.recordId]) {
      delete store.deletedIds[item.recordId];
    }
    if (store.tombstones && store.tombstones[item.recordId]) {
      delete store.tombstones[item.recordId];
    }

    const approvedMs = Date.now();
    const approvedRecord = {
      ...(item.record || {}),
      isDeleted: false,
      is_deleted: false,
      approval_status: 'approved',
      reviewed_at: now,
      updatedAt: approvedMs,
      updated_at: now,
    };

    const upsertById = (arrName: string, rec: any) => {
      const current = Array.isArray(store[arrName]) ? store[arrName] : [];
      store[arrName] = [rec, ...current.filter((x: any) => x && x.id !== rec.id)];
    };

    if (item.entityType === 'client') upsertById('clients', approvedRecord);
    else if (item.entityType === 'case') upsertById('cases', approvedRecord);
    else if (item.entityType === 'session') {
      upsertById('sessions', approvedRecord);
      upsertById('hearings', approvedRecord);
    } else if (item.entityType === 'archive') upsertById('archive', approvedRecord);
    else if (item.entityType === 'document') upsertById('documents', approvedRecord);
    else if (item.entityType === 'execution') upsertById('executions', approvedRecord);
    else if (item.entityType === 'borrow') upsertById('borrowings', approvedRecord);
    else if (item.entityType === 'note') upsertById('notes', approvedRecord);
    else if (item.entityType === 'audio_note') upsertById('audio_notes', approvedRecord);
    else if (item.entityType === 'field_expense' || item.entityType === 'expense') {
      upsertById('financeTransactions', normalizeFieldExpenseRecord(approvedRecord, 'mobile') || approvedRecord);
    }

    store.pendingApprovals[idx] = {
      ...item,
      status: 'approved',
      reviewedAt: now,
      fingerprint: item.fingerprint || recordFingerprint(item.entityType, approvedRecord),
      record: approvedRecord,
    };
    appendAuditEntry(item.entityType, 'approve_upsert', item.recordId, 'web');
    persistOfficeDbStoreSync();
    return res.json({ success: true, item: store.pendingApprovals[idx], savedRecord: approvedRecord });
  });

  app.post('/api/mesh/approvals/:id/reject', (req, res) => {
    const store = ensureStoreInitialized();
    const idx = store.pendingApprovals.findIndex((i: any) => i.id === req.params.id);
    if (idx < 0) return res.status(404).json({ success: false, error: 'APPROVAL_NOT_FOUND' });
    const nowMs = Date.now();
    const now = new Date(nowMs).toISOString();
    const reason = String(req.body?.reason || 'تم الرفض من مدير المكتب');
    const item = store.pendingApprovals[idx];

    if (item.operation === 'delete' && item.recordId) {
      if (store.deletedIds && store.deletedIds[item.recordId]) {
        delete store.deletedIds[item.recordId];
      }
      if (store.tombstones && store.tombstones[item.recordId]) {
        delete store.tombstones[item.recordId];
      }
      const collections = ['clients', 'cases', 'sessions', 'hearings', 'archive', 'documents', 'executions', 'borrowings', 'notes', 'audio_notes', 'financeTransactions'];
      for (const col of collections) {
        if (!Array.isArray(store[col])) continue;
        store[col] = store[col].map((rec: any) =>
          rec && rec.id === item.recordId
            ? { ...rec, isDeleted: false, is_deleted: false, updatedAt: nowMs, updated_at: now }
            : rec
        );
      }
    }

    store.pendingApprovals[idx] = {
      ...item,
      status: 'rejected',
      reviewedAt: now,
      rejectionReason: reason,
    };
    appendAuditEntry(item.entityType, 'reject', item.recordId, 'web');
    persistOfficeDbStoreSync();
    return res.json({ success: true, item: store.pendingApprovals[idx] });
  });

  app.get('/api/mesh/backups', (_req, res) => {
    try {
      if (!fs.existsSync(BACKUPS_DIR)) return res.json({ success: true, backups: [] });
      const files = fs.readdirSync(BACKUPS_DIR).filter((f) => f.endsWith('.json'));
      const backups = files
        .map((fileName) => {
          try {
            const fullPath = path.join(BACKUPS_DIR, fileName);
            const stat = fs.statSync(fullPath);
            const parsed = JSON.parse(fs.readFileSync(fullPath, 'utf-8'));
            const d = parsed.data || {};
            return {
              id: fileName,
              fileName,
              filePath: fullPath,
              label: parsed.label || 'manual',
              createdAt: parsed.createdAt || stat.mtime.toISOString(),
              sizeBytes: stat.size,
              counts: {
                cases: Array.isArray(d.cases) ? d.cases.filter((x: any) => !x?.isDeleted && !x?.is_deleted).length : 0,
                clients: Array.isArray(d.clients) ? d.clients.filter((x: any) => !x?.isDeleted && !x?.is_deleted).length : 0,
                sessions: Array.isArray(d.sessions) ? d.sessions.filter((x: any) => !x?.isDeleted && !x?.is_deleted).length : 0,
                pendingApprovals: Array.isArray(d.pendingApprovals)
                  ? d.pendingApprovals.filter((p: any) => p.status === 'pending_review').length
                  : 0,
              },
            };
          } catch {
            return null;
          }
        })
        .filter(Boolean)
        .sort((a: any, b: any) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
      return res.json({ success: true, backups });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err.message });
    }
  });

  app.post('/api/mesh/backups', (req, res) => {
    try {
      const label = String(req.body?.label || 'manual');
      const created = createWebLocalBackup(label);
      appendAuditEntry('backup', 'create', created?.fileName || label, 'web');
      persistOfficeDbStoreSync();
      return res.json(created);
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err.message });
    }
  });

  app.post('/api/mesh/backups/:id/restore', (req, res) => {
    try {
      const cleanName = path.basename(String(req.params.id || ''));
      const targetPath = path.join(BACKUPS_DIR, cleanName);
      if (!fs.existsSync(targetPath)) return res.status(404).json({ success: false, error: 'BACKUP_FILE_NOT_FOUND' });
      const parsed = JSON.parse(fs.readFileSync(targetPath, 'utf-8'));
      if (!parsed || !parsed.data) return res.status(400).json({ success: false, error: 'INVALID_BACKUP_FORMAT' });
      createWebLocalBackup('pre_restore', { skipPrune: true });
      officeDbStore = parsed.data;
      appendAuditEntry('backup', 'restore', cleanName, 'web');
      persistOfficeDbStoreSync();
      pruneWebBackups(2);
      return res.json({ success: true, restoredFrom: cleanName });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err.message });
    }
  });

  app.delete('/api/mesh/backups/:id', (req, res) => {
    try {
      const cleanName = path.basename(String(req.params.id || ''));
      if (!cleanName || !cleanName.endsWith('.json')) {
        return res.status(400).json({ success: false, error: 'INVALID_BACKUP_NAME' });
      }
      const resolvedDir = path.resolve(BACKUPS_DIR);
      const targetPath = path.resolve(resolvedDir, cleanName);
      if (!targetPath.startsWith(resolvedDir + path.sep)) {
        return res.status(400).json({ success: false, error: 'INVALID_BACKUP_PATH' });
      }
      if (!fs.existsSync(targetPath)) {
        return res.status(404).json({ success: false, error: 'BACKUP_FILE_NOT_FOUND' });
      }
      fs.unlinkSync(targetPath);
      appendAuditEntry('backup', 'delete', cleanName, 'web');
      persistOfficeDbStoreSync();
      return res.json({ success: true, deletedFileName: cleanName });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err.message });
    }
  });

  app.delete('/api/mesh/backups', (_req, res) => {
    try {
      if (!fs.existsSync(BACKUPS_DIR)) {
        return res.json({ success: true, deletedCount: 0 });
      }
      const files = fs.readdirSync(BACKUPS_DIR).filter((f) => f.endsWith('.json'));
      let deletedCount = 0;
      for (const fileName of files) {
        const targetPath = path.join(BACKUPS_DIR, fileName);
        if (fs.existsSync(targetPath)) {
          fs.unlinkSync(targetPath);
          deletedCount += 1;
        }
      }
      appendAuditEntry('backup', 'delete_all', String(deletedCount), 'web');
      persistOfficeDbStoreSync();
      return res.json({ success: true, deletedCount });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err.message });
    }
  });

  /**
   * كل تعديل جاي من جهاز مربوط بيتحوّل طلب للمكتب، والمكتب هو اللي يعتمده.
   * دي القاعدة الوحيدة: الجهاز نسخة، والمكتب هو الأصل.
   */
  const handleDeviceProposalPush = (req: express.Request, res: express.Response) => {
    if (AUTHORITY_CORE_ENABLED) {
      return handleSyncViaAuthorityCore(req, res);
    }
    try {
      const auth = authenticateMeshReq(req);
      if (!auth.valid) {
        return res.status(auth.statusCode || 401).json({
          success: false,
          error: auth.error,
          message: auth.message,
          access_status: auth.accessStatus || undefined,
          blocked_until: auth.blockedUntil || undefined,
          block_reason: auth.blockReason || undefined,
        });
      }
      const store = ensureStoreInitialized();
      const rawBody = req.body || {};
      let data = unpackAndroidQueuePayload(rawBody.payload || rawBody.data || rawBody.delta || rawBody);
      data = resolveIncomingWebFileTransfers(data, auth.device.deviceId);
      const now = new Date().toISOString();
      const lawyerName = auth.device.lawyerName || auth.device.deviceName || 'محامٍ ميداني';
      const lawyerId = auth.lawyerId || auth.device.lawyerId;
      const tombstonesMap = extractDeletedIdsMap(store, 0);

      // المالية الجاية من جهاز — مصروفات ميدانية أو سندات — طلبات للمكتب، مش
      // كتابة مباشرة في خزينته. المكتب هو اللي يعتمدها فتدخل المالية.
      const rawDeviceFinance = [
        ...(Array.isArray(data.field_expenses) ? data.field_expenses : []),
        ...(Array.isArray(data.fieldExpenses) ? data.fieldExpenses : []),
        ...(Array.isArray(data.financeTransactions) ? data.financeTransactions : []),
        ...(Array.isArray(data.finance_transactions) ? data.finance_transactions : []),
      ];
      // المصروف الميداني (scope=field) فلوس خرجت من الخزنة فعلاً: بيدخل مالية
      // المكتب فوراً كيخصم من الإجمالي، مش طلب مستني موافقة. أي مالية تانية من
      // جهاز تفضل طلب اعتماد.
      const isFieldScoped = (row: any) => String(row?.scope || '') === 'field';
      const directFieldExpenses = rawDeviceFinance.filter(isFieldScoped);
      const proposalFinance = rawDeviceFinance.filter((row) => !isFieldScoped(row));
      if (!Array.isArray(store.financeTransactions)) store.financeTransactions = [];
      for (const raw of directFieldExpenses) {
        const norm = normalizeFieldExpenseRecord(
          {
            ...raw,
            device_name: (raw as any)?.device_name || lawyerName,
            created_by: (raw as any)?.created_by || lawyerName,
            lawyer_id: (raw as any)?.lawyer_id || lawyerId,
            device_id: (raw as any)?.device_id || auth.device.deviceId,
            approval_status: 'approved',
          },
          'mobile'
        );
        if (!norm || !norm.id) continue;
        if (norm.isDeleted) {
          applyDeletedIdsToStore(store, {
            [norm.id]: { id: norm.id, type: 'expense', deletedAt: norm.updated_at || now },
          });
          continue;
        }
        const existingField = store.financeTransactions.find((x: any) => x && x.id === norm.id);
        if (existingField) {
          const existingMs = toEpochMs(existingField.updatedAt ?? existingField.updated_at, 0);
          const incomingMs = toEpochMs(norm.updatedAt ?? norm.updated_at, 0);
          if (existingMs >= incomingMs) continue; // نفس المصروف اتبعت تاني — مايتكررش
        }
        store.financeTransactions = [norm, ...store.financeTransactions.filter((x: any) => x && x.id !== norm.id)];
      }
      // الملاحظات الصوتية بتدخل مباشرة (مش مالية)؛ المصروفات بتتشال من هنا.
      const directIngest = ingestWebDirectAudioAndExpenses(
        store,
        { ...data, field_expenses: [], fieldExpenses: [], financeTransactions: [], finance_transactions: [] },
        lawyerName,
        lawyerId,
        auth.device.deviceId
      );

      // Strip audio_notes & field_expenses from approval workflow
      const cleanData: any = {
        ...data,
        audio_notes: undefined,
        audioNotes: undefined,
        deleted_audio_notes: undefined,
        field_expenses: undefined,
        fieldExpenses: undefined,
        deleted_field_expenses: undefined,
        deletedFieldExpenses: undefined,
        financeTransactions: undefined,
        finance_transactions: undefined,
      };
      const firstList = (...lists: any[]) => lists.find((l) => Array.isArray(l) && l.length > 0) || [];

      if (store.meshConfig.requireApproval !== false) {
        const queuedItems: any[] = [];
        const acceptedIds: string[] = [...directIngest.acceptedIds];
        const deduplicatedIds: string[] = [];

        const entityToStoreKey: Record<string, string> = {
          client: 'clients',
          case: 'cases',
          session: 'sessions',
          document: 'documents',
          archive: 'archive',
          execution: 'executions',
          borrow: 'borrowings',
          note: 'notes',
          expense: 'financeTransactions',
          field_expense: 'financeTransactions',
        };

        const enqueue = (entityType: string, rec: any) => {
          if (!rec || !rec.id) return;
          const recId = String(rec.id);
          if (!acceptedIds.includes(recId)) acceptedIds.push(recId);

          const incomingMs = toEpochMs(rec.updatedAt ?? rec.updated_at, Date.now());
          const incomingFp = recordFingerprint(entityType, rec);

          if (tombstonesMap[recId] && toEpochMs(tombstonesMap[recId], 0) >= incomingMs) {
            deduplicatedIds.push(recId);
            return;
          }

          const storeKey = entityToStoreKey[entityType];
          const liveArr = storeKey && Array.isArray(store[storeKey]) ? store[storeKey] : [];
          const existingLive = liveArr.find((x: any) => x && !x.isDeleted && !x.is_deleted && String(x.id) === recId);
          if (existingLive && existingLive.approval_status !== 'pending_review' && existingLive.approval_status !== 'rejected') {
            const existingMs = toEpochMs(existingLive.updatedAt ?? existingLive.updated_at, 0);
            const existingFp = recordFingerprint(entityType, existingLive);
            if (existingFp === incomingFp || existingMs >= incomingMs) {
              deduplicatedIds.push(recId);
              return;
            }
          }

          const priorDone = store.pendingApprovals.find(
            (item: any) =>
              item &&
              item.entityType === entityType &&
              item.recordId === recId &&
              (item.operation || 'upsert') === 'upsert' &&
              (item.status === 'approved' || item.status === 'rejected')
          );
          if (priorDone) {
            const priorMs = Math.max(
              toEpochMs(priorDone.record?.updatedAt ?? priorDone.record?.updated_at, 0),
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

          const existingPending = store.pendingApprovals.find(
            // نفس الجهاز بيعيد إرسال نفس السجل → نفس الطلب (idempotent).
            // جهاز تاني عدّل نفس السجل → طلب مستقل، لأن المكتب هو اللي يختار
            // ومش من حق جهاز يمسح طلب جهاز تاني بمجرد إنه بعت.
            (x: any) =>
              x.status === 'pending_review' &&
              x.entityType === entityType &&
              x.recordId === recId &&
              (x.operation || 'upsert') === 'upsert' &&
              String(x.deviceId || '') === String(auth.device.deviceId || '')
          );

          const entry = {
            id: existingPending ? existingPending.id : `apr_${crypto.randomUUID()}`,
            entityType,
            operation: 'upsert',
            recordId: recId,
            fingerprint: incomingFp,
            summary: rec.name || (rec.no ? `قضية ${rec.no}` : '') || rec.title || rec.doc || rec.date || recId,
            record: {
              ...rec,
              isDeleted: false,
              updatedAt: incomingMs,
              approval_status: 'pending_review',
              submitted_by_lawyer_id: lawyerId,
              submitted_by_lawyer_name: lawyerName,
              submitted_device_id: auth.device.deviceId,
            },
            lawyerId,
            lawyerName,
            deviceId: auth.device.deviceId,
            status: 'pending_review',
            submittedAt: now,
            reviewedAt: null,
          };
          store.pendingApprovals = [
            entry,
            ...store.pendingApprovals.filter(
              (x: any) =>
                !(
                  x.status === 'pending_review' &&
                  x.entityType === entityType &&
                  x.recordId === recId &&
                  (x.operation || 'upsert') === 'upsert' &&
                  String(x.deviceId || '') === String(auth.device.deviceId || '')
                )
            ),
          ];
          queuedItems.push(entry);
        };

        // كل سند مالي جاي من جهاز بيتحوّل طلب اعتماد، والاتجاه مقفول على مصروف
        // للمصروفات الميدانية (normalizeFieldExpenseRecord بيفرضه).
        for (const rawFinance of proposalFinance) {
          const normFinance = normalizeFieldExpenseRecord(
            {
              ...rawFinance,
              device_name: (rawFinance as any)?.device_name || lawyerName,
              created_by: (rawFinance as any)?.created_by || lawyerName,
              lawyer_id: (rawFinance as any)?.lawyer_id || lawyerId,
              device_id: (rawFinance as any)?.device_id || auth.device.deviceId,
              approval_status: 'pending_review',
            },
            'mobile'
          );
          if (normFinance && normFinance.id) enqueue('expense', normFinance);
        }

        const softDelById = new Map<string, any>();
        const routePushList = (items: any[], handler: (r: any) => void) => {
          for (const r of items) {
            if (!r) continue;
            if (r.isDeleted === true || r.is_deleted === true) {
              if (r.id || r.uuid) softDelById.set(String(r.id || r.uuid), r);
            } else {
              handler(r);
            }
          }
        };

        routePushList(firstList(cleanData.clients, cleanData.client_list), (r) =>
          enqueue('client', normalizeClientRecord({ ...r, device_name: r.device_name || lawyerName }, 'mobile'))
        );
        routePushList(firstList(cleanData.cases, cleanData.case_list, cleanData.casesList), (r) =>
          enqueue('case', normalizeCaseRecord({ ...r, device_name: r.device_name || lawyerName }, 'mobile'))
        );
        routePushList(firstList(cleanData.sessions, cleanData.hearings, cleanData.session_list, cleanData.hearing_list), (r) =>
          enqueue('session', normalizeSessionRecord({ ...r, device_name: r.device_name || lawyerName }, store.cases || [], 'mobile'))
        );
        routePushList(firstList(cleanData.documents, cleanData.document_list), (r) =>
          enqueue('document', normalizeDocumentRecord({ ...r, device_name: r.device_name || lawyerName }, 'mobile'))
        );
        routePushList(firstList(cleanData.archive, cleanData.archive_list), (r) =>
          enqueue('archive', normalizeArchiveRecord({ ...r, device_name: r.device_name || lawyerName }, 'mobile'))
        );
        routePushList(firstList(cleanData.legal_actions, cleanData.legalActions, cleanData.executions), (r) =>
          enqueue('execution', normalizeExecutionRecord({ ...r, device_name: r.device_name || lawyerName }, 'mobile'))
        );
        routePushList(firstList(cleanData.document_loans, cleanData.documentLoans, cleanData.borrowings), (r) =>
          enqueue('borrow', normalizeBorrowRecord({ ...r, device_name: r.device_name || lawyerName }, 'mobile'))
        );
        routePushList(firstList(cleanData.notebook_notes, cleanData.notebookNotes, cleanData.notes), (r) => {
          if (r.attach_to_desktop_notebook === false || r.attachToDesktopNotebook === false) {
            if (r.id && !acceptedIds.includes(String(r.id))) acceptedIds.push(String(r.id));
            return;
          }
          enqueue('note', normalizeNoteRecord({ ...r, device_name: r.device_name || lawyerName }, 'mobile'));
        });

        const extractedDeletes = extractTypedDeletionsFromPayload(cleanData);
        for (const [k, v] of extractedDeletes) {
          if (k && !softDelById.has(String(k))) {
            softDelById.set(String(k), v);
          }
        }

        if (softDelById.size > 0) {
          const delEntries = Array.from(softDelById.entries());
          for (const [rawId, rawVal] of delEntries) {
            const delId = String(rawId || '').trim();
            if (!delId) continue;
            if (!acceptedIds.includes(delId)) acceptedIds.push(delId);

            const rawTs = typeof rawVal === 'object' && rawVal !== null ? (rawVal.deletedAt || rawVal.deleted_at || rawVal.updatedAt || rawVal.updated_at) : rawVal;
            const delMs = toEpochMs(rawTs, Date.now());
            const delIso = toIsoTimestamp(delMs);
            const hintType = typeof rawVal === 'object' && rawVal !== null ? rawVal.type || rawVal.entityType : undefined;

            if (tombstonesMap[delId] && toEpochMs(tombstonesMap[delId], 0) >= delMs) {
              deduplicatedIds.push(delId);
              continue;
            }

            let foundType: string | null = null;
            let foundRec: any = null;
            for (const [et, key] of Object.entries(entityToStoreKey)) {
              const arr = Array.isArray(store[key]) ? store[key] : [];
              const match = arr.find((x: any) => x && !x.isDeleted && !x.is_deleted && String(x.id) === delId);
              if (match) {
                foundType = et;
                foundRec = match;
                break;
              }
            }

            if (!foundRec) {
              store.pendingApprovals = store.pendingApprovals.filter(
                (x: any) => !(x && x.status === 'pending_review' && x.recordId === delId)
              );
              applyDeletedIdsToStore(store, { [delId]: { id: delId, type: hintType || 'record', deletedAt: delIso, updatedAt: delMs } });
              deduplicatedIds.push(delId);
              continue;
            }

            const priorDel = store.pendingApprovals.find(
              (x: any) => x && x.recordId === delId && x.operation === 'delete' && (x.status === 'approved' || x.status === 'rejected') && toEpochMs(x.reviewedAt || x.submittedAt, 0) >= delMs
            );
            if (priorDel) {
              deduplicatedIds.push(delId);
              continue;
            }

            const existingDelPending = store.pendingApprovals.find(
              (x: any) => x.status === 'pending_review' && x.recordId === delId && x.operation === 'delete'
            );
            const delEntry = {
              id: existingDelPending ? existingDelPending.id : `apr_${crypto.randomUUID()}`,
              entityType: foundType!,
              operation: 'delete',
              recordId: delId,
              fingerprint: `DELETE:${delId}`,
              summary: `حذف: ${foundRec.name || (foundRec.no ? `قضية ${foundRec.no}` : '') || foundRec.title || foundRec.doc || foundRec.date || delId}`,
              record: {
                ...foundRec,
                isDeleted: true,
                is_deleted: true,
                deletedAt: delIso,
                updatedAt: delMs,
                updated_at: delIso,
                submitted_by_lawyer_id: lawyerId,
                submitted_by_lawyer_name: lawyerName,
                submitted_device_id: auth.device.deviceId,
              },
              lawyerId,
              lawyerName,
              deviceId: auth.device.deviceId,
              status: 'pending_review',
              submittedAt: now,
              reviewedAt: null,
            };
            store.pendingApprovals = [
              delEntry,
              ...store.pendingApprovals.filter((x: any) => !(x.status === 'pending_review' && x.recordId === delId && x.operation === 'delete')),
            ];
            queuedItems.push(delEntry);
          }
        }

        auth.device.lastSyncAt = now;
        auth.device.isOnline = true;
        persistOfficeDbStoreSync();
        return res.json({
          success: true,
          approval_mode: 'pending_review',
          queuedCount: queuedItems.length,
          acceptedIds: Array.from(new Set(acceptedIds)),
          deduplicatedCount: deduplicatedIds.length,
          recordsReceived: queuedItems.length + directIngest.audioRecords.length + directIngest.expenseRecords.length,
          audioNotesMerged: directIngest.audioRecords.length,
          fieldExpensesMerged: directIngest.expenseRecords.length,
          timestamp: now,
        });
      }

      // Direct merge when requireApproval === false (soft delete in place, no physical purging)
      const directSoftDeletes: Record<string, any> = {};
      for (const [k, v] of extractTypedDeletionsFromPayload(cleanData)) {
        if (k) directSoftDeletes[k] = v;
      }
      const splitIncoming = (list: any[]) => {
        const active: any[] = [];
        for (const item of list) {
          if (!item || (!item.id && !item.uuid)) continue;
          const sid = String(item.id || item.uuid);
          if (item.isDeleted === true || item.is_deleted === true) {
            directSoftDeletes[sid] = item.deletedAt || item.deleted_at || item.updatedAt || item.updated_at || now;
          } else {
            active.push(item);
          }
        }
        return active;
      };
      const directClientsIn = splitIncoming(firstList(cleanData.clients, cleanData.client_list));
      const directCasesIn = splitIncoming(firstList(cleanData.cases, cleanData.case_list, cleanData.casesList));
      const directSessionsIn = splitIncoming(firstList(cleanData.sessions, cleanData.hearings, cleanData.session_list, cleanData.hearing_list));
      const directArchiveIn = splitIncoming(firstList(cleanData.archive, cleanData.archive_list));
      const directDocsIn = splitIncoming(firstList(cleanData.documents, cleanData.document_list));
      const directExecutionsIn = splitIncoming(firstList(cleanData.legal_actions, cleanData.legalActions, cleanData.executions));
      const directBorrowingsIn = splitIncoming(firstList(cleanData.document_loans, cleanData.documentLoans, cleanData.borrowings));
      const directNotesRaw = firstList(cleanData.notebook_notes, cleanData.notebookNotes, cleanData.notes);
      const directNotesIn = splitIncoming(
        directNotesRaw.filter((n: any) => !(n && (n.attach_to_desktop_notebook === false || n.attachToDesktopNotebook === false)))
      );

      applyDeletedIdsToStore(store, directSoftDeletes);
      const activeDeleted = extractDeletedIdsMap(store, 0);

      const mergePreservingSoftDeleted = <T extends { id: string; updated_at?: string; updatedAt?: number | string; isDeleted?: boolean }>(
        prevList: any[],
        incomingActive: any[],
        normalizer: (r: any) => T | null,
        sorter: (l: T[]) => T[]
      ) => {
        const prevSoftDeleted = prevList.filter((x) => x && (x.isDeleted === true || x.is_deleted === true));
        const prevActive = prevList.filter((x) => x && x.isDeleted !== true && x.is_deleted !== true);
        const mergedActive = mergeSortedLists(prevActive, incomingActive, normalizer, sorter).merged;
        const outMap = new Map<string, any>();
        for (const item of mergedActive) {
          const delTs = activeDeleted[item.id];
          const delMs = delTs ? toEpochMs(delTs, 0) : 0;
          const itemMs = toEpochMs(item.updatedAt ?? item.updated_at, 0);
          if (delMs > 0 && itemMs <= delMs) {
            const delIso = toIsoTimestamp(delMs);
            outMap.set(item.id, { ...item, isDeleted: true, is_deleted: true, deletedAt: delIso, updatedAt: delMs, updated_at: delIso });
          } else {
            if (delMs > 0 && itemMs > delMs && store.deletedIds) {
              delete store.deletedIds[item.id];
            }
            outMap.set(item.id, { ...item, isDeleted: false, is_deleted: false });
          }
        }
        for (const sd of prevSoftDeleted) {
          if (!sd || !sd.id || outMap.has(sd.id)) continue;
          outMap.set(sd.id, sd);
        }
        return Array.from(outMap.values());
      };

      const mergedClients = mergePreservingSoftDeleted(store.clients || [], directClientsIn, (r) => normalizeClientRecord({ ...r, device_name: r.device_name || lawyerName }, 'mobile'), sortByUpdatedDesc);
      const mergedCases = mergePreservingSoftDeleted(store.cases || [], directCasesIn, (r) => normalizeCaseRecord({ ...r, device_name: r.device_name || lawyerName }, 'mobile'), sortByUpdatedDesc);
      const mergedSessions = mergePreservingSoftDeleted(store.sessions || [], directSessionsIn, (r) => normalizeSessionRecord({ ...r, device_name: r.device_name || lawyerName }, mergedCases, 'mobile'), sortSessionsByDateDesc);
      const mergedArchive = mergePreservingSoftDeleted(store.archive || [], directArchiveIn, (r) => normalizeArchiveRecord({ ...r, device_name: r.device_name || lawyerName }, 'mobile'), sortByUpdatedDesc);
      const mergedDocs = mergePreservingSoftDeleted(store.documents || [], directDocsIn, (r) => normalizeDocumentRecord({ ...r, device_name: r.device_name || lawyerName }, 'mobile'), sortByUpdatedDesc);
      const mergedExecs = mergePreservingSoftDeleted(store.executions || [], directExecutionsIn, (r) => normalizeExecutionRecord({ ...r, device_name: r.device_name || lawyerName }, 'mobile'), sortByUpdatedDesc);
      const mergedLoans = mergePreservingSoftDeleted(store.borrowings || [], directBorrowingsIn, (r) => normalizeBorrowRecord({ ...r, device_name: r.device_name || lawyerName }, 'mobile'), sortByUpdatedDesc);
      const mergedNotes = mergePreservingSoftDeleted(store.notes || [], directNotesIn, (r) => normalizeNoteRecord({ ...r, device_name: r.device_name || lawyerName }, 'mobile'), sortByUpdatedDesc);

      store.clients = mergedClients;
      store.cases = mergedCases;
      store.sessions = mergedSessions;
      store.hearings = mergedSessions;
      store.archive = mergedArchive;
      store.documents = mergedDocs;
      store.executions = mergedExecs;
      store.borrowings = mergedLoans;
      store.notes = mergedNotes;
      auth.device.lastSyncAt = now;
      auth.device.isOnline = true;
      persistOfficeDbStoreSync();
      return res.json({
        success: true,
        approval_mode: 'direct_merged',
        recordsReceived:
          directClientsIn.length +
          directCasesIn.length +
          directSessionsIn.length +
          directArchiveIn.length +
          directDocsIn.length +
          directExecutionsIn.length +
          directBorrowingsIn.length +
          directNotesIn.length +
          directIngest.audioRecords.length +
          directIngest.expenseRecords.length,
        audioNotesMerged: directIngest.audioRecords.length,
        fieldExpensesMerged: directIngest.expenseRecords.length,
        acceptedIds: Array.from(
          new Set([
            ...directIngest.acceptedIds,
            ...directClientsIn.map((x: any) => x?.id).filter(Boolean),
            ...directCasesIn.map((x: any) => x?.id).filter(Boolean),
            ...directSessionsIn.map((x: any) => x?.id).filter(Boolean),
            ...directArchiveIn.map((x: any) => x?.id).filter(Boolean),
            ...directDocsIn.map((x: any) => x?.id).filter(Boolean),
            ...directExecutionsIn.map((x: any) => x?.id).filter(Boolean),
            ...directBorrowingsIn.map((x: any) => x?.id).filter(Boolean),
            ...directNotesRaw.map((x: any) => x?.id).filter(Boolean),
            ...Object.keys(directSoftDeletes),
          ])
        ),
        timestamp: now,
      });
    } catch (err: any) {
      return res.status(err?.status || 500).json({
        success: false,
        error: err?.error || 'PUSH_ERROR',
        message: err?.message || 'حدث خطأ أثناء استقبال بيانات المزامنة.',
      });
    }
  };

  app.post(['/api/mesh/sync/push', '/api/mesh/sync/propose'], handleDeviceProposalPush);

  app.get('/api/mesh/sync/pull', async (req, res) => {
    const auth = authenticateMeshReq(req);
    if (!auth.valid) {
      return res.status(auth.statusCode || 401).json({
        success: false,
        error: auth.error,
        message: auth.message,
        access_status: auth.accessStatus || undefined,
        blocked_until: auth.blockedUntil || undefined,
        block_reason: auth.blockReason || undefined,
      });
    }
    const store = ensureStoreInitialized();
    const sinceTimestamp = toEpochMs(req.query?.since || req.query?.sinceTimestamp || req.query?.last_sync_at, 0);
    const scanSinceTimestamp = sinceTimestamp > 0 ? Math.max(0, sinceTimestamp - SYNC_CURSOR_OVERLAP_MS) : 0;
    const allDeletedIds = extractDeletedIdsMap(store, 0);
    const deletedIds = extractDeletedIdsMap(store, scanSinceTimestamp);
    const deletedBuckets = buildTypedDeletedBuckets(store, deletedIds);

    const isApproved = (r: any, expectedType: string) => {
      if (!r || r.isDeleted === true || r.is_deleted === true) return false;
      if (r.approval_status === 'pending_review' || r.approval_status === 'rejected') return false;
      const recMs = toEpochMs(r.updatedAt ?? r.updated_at, 0);
      const tomb = r?.id ? store.tombstones?.[r.id] : undefined;
      const actualType = String(tomb?.type || '').toLowerCase();
      const aliases: Record<string, string[]> = {
        session: ['session', 'hearing'], execution: ['execution', 'legal_action'],
        borrow: ['borrow', 'document_loan'], note: ['note', 'notebook_note'],
      };
      const delTs = !actualType || actualType === 'record' || (aliases[expectedType] || [expectedType]).includes(actualType)
        ? (r.id ? allDeletedIds[r.id] : undefined)
        : undefined;
      if (delTs && toEpochMs(delTs, 0) >= recMs) return false;
      return true;
    };
    const filterSince = (arr: any[]) => (scanSinceTimestamp > 0 ? arr.filter((i) => toEpochMs(i.updatedAt ?? i.updated_at, 0) > scanSinceTimestamp) : arr);

    const casesNorm = filterSince((Array.isArray(store.cases) ? store.cases : []).filter((r: any) => isApproved(r, 'case')).map((c: any) => normalizeCaseRecord(c)));
    const clientsNorm = filterSince((Array.isArray(store.clients) ? store.clients : []).filter((r: any) => isApproved(r, 'client')).map((c: any) => normalizeClientRecord(c)));
    const sessionsNorm = filterSince(
      (Array.isArray(store.sessions || store.hearings) ? (store.sessions || store.hearings) : [])
        .filter((r: any) => isApproved(r, 'session'))
        .map((s: any) => normalizeSessionRecord(s, casesNorm))
    );
    const archiveNorm = filterSince(
      (Array.isArray(store.archive) ? store.archive : []).filter((r: any) => isApproved(r, 'archive')).map((a: any) => normalizeArchiveRecord(a)).filter(Boolean)
    );
    const docsNorm = filterSince(
      (Array.isArray(store.documents) ? store.documents : [])
        .filter((d: any) => isApproved(d, 'document') && d.syncWithMobile !== false)
        .map((d: any) => normalizeDocumentRecord(d))
        .filter(Boolean)
    );
    const execNorm = filterSince(
      (Array.isArray(store.executions) ? store.executions : []).filter((r: any) => isApproved(r, 'execution')).map((x: any) => normalizeExecutionRecord(x)).filter(Boolean)
    );
    const loansNorm = filterSince(
      (Array.isArray(store.borrowings) ? store.borrowings : []).filter((r: any) => isApproved(r, 'borrow')).map((x: any) => normalizeBorrowRecord(x)).filter(Boolean)
    );
    const notesNorm = filterSince(
      (Array.isArray(store.notes) ? store.notes : []).filter((r: any) => isApproved(r, 'note')).map((x: any) => normalizeNoteRecord(x)).filter(Boolean)
    );
    const audioNorm = filterSince(
      (Array.isArray(store.audio_notes) ? store.audio_notes : []).filter((r: any) => isApproved(r, 'audio_note')).map((x: any) => normalizeAudioNoteRecord(x)).filter(Boolean)
    );

    const wire = (entity: string, list: any[]) =>
      list.map((r) =>
        toAndroidWire(entity, ['archive', 'document', 'audio_note'].includes(entity) ? withInlineWebFilePayload(r) : r)
      );

    const cases = wire('case', casesNorm);
    const clients = wire('client', clientsNorm);
    const sessions = wire('session', sessionsNorm);
    const archive = wire('archive', archiveNorm);
    const documents = wire('document', docsNorm);
    const legal_actions = wire('execution', execNorm);
    const document_loans = wire('borrow', loansNorm);
    const notebook_notes = wire('note', notesNorm);
    const audio_notes = wire('audio_note', audioNorm);
    const nowIso = new Date().toISOString();

    const deltaData: Record<string, any> = {
      cases,
      clients,
      sessions,
      hearings: sessions,
      archive,
      documents,
      legal_actions,
      document_loans,
      notebook_notes,
      audio_notes,
      ...deletedBuckets,
      deletedIds: deletedBuckets.deletedIds,
      tombstones: deletedBuckets.tombstones,
      serverTimestamp: Date.now(),
      serverTimeIso: nowIso,
      server_time: nowIso,
      last_sync_at: nowIso,
    };

    await attachOutboundWebFileTransfers(deltaData, auth.device.deviceId);

    auth.device.lastSyncAt = nowIso;
    auth.device.isOnline = true;
    persistOfficeDbStoreSync();

    return res.json({
      success: true,
      encrypted: false,
      recordsSent:
        cases.length +
        clients.length +
        sessions.length +
        archive.length +
        documents.length +
        legal_actions.length +
        document_loans.length +
        notebook_notes.length +
        audio_notes.length,
      ...deltaData,
      data: deltaData,
      timestamp: nowIso,
    });
  });

  // Compatibility Pairing Endpoint mapped directly to Lawyer Device Tokens
  app.post(['/api/p2p/pair', '/pair'], (req, res) => {
    try {
      const store = ensureStoreInitialized();
      if (store.meshConfig?.allowNewPairing === false) {
        return res.status(403).json({
          success: false,
          error: 'PAIRING_DISABLED',
          message: 'تم تعطيل إقران هواتف جديدة من إعدادات المكتب.',
        });
      }
      let body: any = req.body || {};
      if (typeof body === 'string') {
        try { body = JSON.parse(body); } catch {}
      }
      const mobileDeviceId = String(body.mobile_device_id || body.device_id || `mob_${crypto.randomBytes(6).toString('hex')}`).trim();
      const mobileDeviceName = String(body.mobile_device_name || body.device_name || 'هاتف المحامي (Mesh VPN)').trim();
      const lawyerName = String(body.lawyer_name || body.user_name || 'محامي المكتب').trim();
      const lawyerId = String(body.lawyer_id || `lawyer_${crypto.randomBytes(4).toString('hex')}`).trim();
      const authToken = crypto.randomBytes(24).toString('hex');
      const nowIso = new Date().toISOString();

      const pairedRecord = {
        deviceId: mobileDeviceId,
        deviceName: mobileDeviceName,
        lawyerId,
        lawyerName,
        authToken,
        sessionToken: authToken,
        isActive: true,
        isOnline: true,
        pairedAt: nowIso,
        lastSyncAt: nowIso,
      };
      store.lawyerDevices = [pairedRecord, ...store.lawyerDevices.filter((d: any) => d.deviceId !== mobileDeviceId)];
      appendAuditEntry('lawyer_device', 'pair', mobileDeviceId, 'mobile');
      persistOfficeDbStoreSync();

      return res.json({
        success: true,
        message: 'تم اعتماد المحطة على شبكة المكتب بنجاح',
        lawyer_id: lawyerId,
        auth_token: authToken,
        session_token: authToken,
        office_id: 'legalai_master_office',
        office_name: store.meshConfig.officeName,
        paired_device: pairedRecord,
      });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err.message });
    }
  });

  app.get('/api/p2p/devices', (_req, res) => {
    const store = ensureStoreInitialized();
    return res.json({ success: true, devices: store.lawyerDevices });
  });

  // Vite middleware setup
  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    // The packaged desktop app runs the hub with a different working directory,
    // so the built UI folder is passed explicitly instead of assuming cwd/dist.
    const distPath = String(process.env.LEGALAI_WEB_DIR || '').trim() || path.join(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  const httpServer = http.createServer(app);

  // بلا عنوان: يستمع على IPv6 و IPv4 معاً. على ويندوز يُحل localhost إلى ::1
  // أولاً، فربط 0.0.0.0 وحده قد يجعل المتصفح يفشل في الوصول أحياناً.
  const onListening = () => {
    console.log(`Server running on http://0.0.0.0:${PORT} (Mesh VPN API)`);
    try {
      const report = ensureBranchMigration();
      if (report && report.total > 0) {
        console.log('[branch-migration] report:', JSON.stringify(report));
      }
    } catch (err) {
      console.warn('[branch-migration] startup failed:', err);
    }
  };

  httpServer.on('error', (err: any) => {
    if (err && err.code === 'EAFNOSUPPORT') {
      httpServer.listen(PORT, '0.0.0.0', onListening);
      return;
    }
    console.error('[server] listen failed:', err);
  });

  httpServer.listen(PORT, onListening);
}

startServer();
