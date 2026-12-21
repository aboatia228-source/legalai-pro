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
} from './src/utils/syncNormalizer';
import { entityAliasesOf } from './src/utils/syncEntityAliases';
import {
  createAccessController,
  createStoreRoleDirectory,
  type AccessMode,
} from './src/server/accessControl';
import {
  applyVersionGuard,
  appendAuditLog,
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
import { scanClientRoot, scanClientDir, buildDriftReport } from './server/folderTree';
import { mergeStore as authorityMergeStore, decideReview as authorityDecideReview } from './src/core/authority/merge';
import { partitionRecords } from './src/core/authority/validate';
import { isActiveProfile, roleDefaultModules } from './src/auth/roles';
import { canReadOfficeFinance } from './src/lib/financeVisibility';
import { makeNoticeFeed } from './src/server/noticeFeed';

dotenv.config();

// Re-read a short window on delta pulls so equal-millisecond updates are not
// skipped by strict cursor comparisons. Receivers merge by stable record ID.
const SYNC_CURSOR_OVERLAP_MS = 2_000;

/** مجموعات المزامنة اللي وقت تعديلها بيتحفظ زي ما الجهاز بعته. */
/** مجلد القضايا اللي لها أكتر من خصم — اسمه من كلام محمد بالحرف. */
const SHARED_CASES_FOLDER = 'قضايا الخصوم المشتركة';

const STAMP_COLLECTIONS = [
  'clients', 'cases', 'sessions', 'hearings', 'documents', 'archive',
  'executions', 'borrowings', 'notes', 'audio_notes', 'reviewCases', 'financeTransactions',
];

/**
 * وقت السجل بتاع صاحبه، مش وقت وصول الدفعة.
 *
 * المكتب كان بيختم كل صف بيوصله بوقت الوصول، فسحبة التغييرات (اللي بتقرا آخر
 * نافذة زمنية) كانت بترجّع كل السجلات كل دورة — 414 ألف حرف و9 ثواني كل
 * مزامنة على التليفون بدل دلتا صغيرة. القاعدة هنا: لو الجهاز بعت وقت تعديل
 * صالح، المكتب يحفظه زي ما هو. وقت في المستقبل بفارق كبير (ساعة جهاز غلط)
 * بيترفض ونسيب وقت المكتب، عشان صف واحد بساعة غلط ما يعلّقش الدلتا للأبد.
 */
function preserveRecordStamps(shaped: any, raw: any): any {
  if (!shaped || typeof shaped !== 'object' || !raw || typeof raw !== 'object') return shaped;
  const FUTURE_TOLERANCE_MS = 24 * 60 * 60 * 1000;
  const stampOf = (row: any): { ms: number; iso: string } | null => {
    if (!row || typeof row !== 'object') return null;
    const ms = toEpochMs(row.updatedAt ?? row.updated_at ?? row.updatedAtMs, 0);
    if (!Number.isFinite(ms) || ms <= 0) return null;
    if (ms > Date.now() + FUTURE_TOLERANCE_MS) return null;
    return { ms, iso: new Date(ms).toISOString() };
  };
  const out: any = { ...shaped };
  for (const key of STAMP_COLLECTIONS) {
    const rows = shaped[key];
    const rawRows = raw[key];
    if (!Array.isArray(rows) || !Array.isArray(rawRows)) continue;
    const byId = new Map<string, any>();
    for (const r of rawRows) {
      const id = String(r?.id || r?.uuid || '').trim();
      if (id) byId.set(id, r);
    }
    out[key] = rows.map((row: any) => {
      const src = byId.get(String(row?.id || '').trim());
      const stamp = stampOf(src);
      if (!stamp) return row;
      const createdMs = toEpochMs(src?.created_at ?? src?.createdAt, 0);
      const created =
        Number.isFinite(createdMs) && createdMs > 0 && createdMs <= Date.now() + FUTURE_TOLERANCE_MS
          ? new Date(createdMs).toISOString()
          : row.created_at;
      return { ...row, updatedAt: stamp.ms, updated_at: stamp.iso, created_at: created };
    });
  }
  return out;
}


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
    meshIp: dedicatedMeshIp || (isUsableHubIPv4(localIp) ? localIp : ''),
    dedicatedMeshIp,
    hasDedicatedMesh: Boolean(dedicatedMeshIp),
    allMeshInterfaces,
    allLanInterfaces,
  };
}

async function startServer() {
  const app = express();
  const PORT = Number(process.env.PORT) || 3000;
  // مجلد البيانات أول حاجة: مسار المنافذ والمخزن والنسخ كلهم بيتبنوا عليه.
  // (كان معرّف تحت أول استخدام بيه، فكان بيرمي ReferenceError في أول تشغيل
  // على جهاز جديد وملف المنافذ ما بيتكتبش.)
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
  // اسم المكتب من إعداد صاحبه على الجهاز. البناء نفسه ما بيحملش اسم مكتب.
  const OFFICE_NAME_FROM_SETUP = String(process.env.LEGALAI_OFFICE_NAME || '').trim();
  // مصدر واحد للمنفذ: ملف الإعداد ports.json في مجلد البيانات. لو مش موجود
  // (زي جهاز المستخدم النهاردة) بنكتبه بالقيمة الفعلية اللي الهب اشتغل عليها،
  // عشان شاشة الإعدادات تعرض رقم حقيقي مش رقم مخترع في مكان تاني.
  try {
    const portsFile = path.join(DATA_DIR, 'ports.json');
    let cfg: any = {};
    try {
      if (fs.existsSync(portsFile)) cfg = JSON.parse(fs.readFileSync(portsFile, 'utf-8')) || {};
    } catch {
      cfg = {};
    }
    if (Number(cfg.hub) !== PORT) {
      cfg.hub = PORT;
      if (!Number(cfg.ui)) cfg.ui = PORT + 1;
      fs.writeFileSync(portsFile, JSON.stringify(cfg, null, 2));
      console.log('[hub] ports.json written', JSON.stringify({ hub: cfg.hub, ui: cfg.ui }));
    }
  } catch (err) {
    console.warn('[hub] could not persist ports.json:', String(err));
  }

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

  // مسار واحد للمقارنة: resolve، وبعدين realpath لو المسار موجود، وبعدين توحيد
  // حالة الأحرف على ويندوز (NTFS مش حساس لحالة الأحرف، فالمقارنة النصية لازم
  // تبقى زيها).
  function normalizeForCompare(value: string): string {
    let out = '';
    try { out = path.resolve(String(value || '')); } catch { return ''; }
    try { out = fs.realpathSync(out); } catch { /* لسه مش موجود */ }
    return process.platform === 'win32' ? out.toLowerCase() : out;
  }

  // المسار لازم يكون جوّه الجذر: path.relative مش مقارنة بادئة نصية، عشان
  // «مستندات-قديمة» ما تتحسبش جوّه «مستندات».
  function isPathInsideRealRoot(target: string, root: string): boolean {
    const t = normalizeForCompare(target);
    const r = normalizeForCompare(root);
    if (!t || !r) return false;
    const rel = path.relative(r, t);
    if (!rel) return true;
    if (path.isAbsolute(rel)) return false;
    return rel !== '..' && !rel.startsWith(`..${path.sep}`);
  }

  // المسار المسجّل مش أي مسار موجود على القرص: لازم يطابق صف قضية أو صف موكل
  // في مخزن المكتب نفسه.
  function registeredFolderRow(rows: any[], readers: ((row: any) => any)[], dirRaw: string): any | null {
    const target = normalizeForCompare(dirRaw);
    if (!target) return null;
    for (const row of (Array.isArray(rows) ? rows : [])) {
      for (const read of readers) {
        const raw = String(read(row) || '').trim();
        if (!raw) continue;
        if (normalizeForCompare(raw) === target) return row;
      }
    }
    return null;
  }

  function registeredCaseFolder(dirRaw: string): { folder: string; row: any } | null {
    try {
      const store = ensureStoreInitialized();
      const row = registeredFolderRow(
        store.cases as any[],
        [(r) => r?.dir, (r) => r?.folderPath, (r) => r?.folder_path],
        dirRaw
      );
      const folder = row ? String(row.dir || row.folderPath || row.folder_path || '').trim() : '';
      return row && folder ? { folder: path.resolve(folder), row } : null;
    } catch { return null; }
  }

  function registeredClientFolder(dirRaw: string): { folder: string; row: any } | null {
    try {
      const store = ensureStoreInitialized();
      const row = registeredFolderRow(
        store.clients as any[],
        [(r) => r?.folder_path, (r) => r?.folderPath, (r) => r?.dir],
        dirRaw
      );
      const folder = row ? String(row.folder_path || row.folderPath || row.dir || '').trim() : '';
      return row && row && folder ? { folder: path.resolve(folder), row } : null;
    } catch { return null; }
  }

  // مجلد المستندات العامة: الجذر الوحيد اللي بيتفتح للحفظ من غير قضية أو موكل.
  // مش جذر البيت ولا مجلد البيانات، عشان ما تتفتحش الكتابة في أي مسار عشوائي.
  function generalDocumentsRoot(): string {
    const configured = String(process.env.LEGALAI_GENERAL_DOCS_DIR || '').trim();
    const root = configured ? path.resolve(configured) : path.join(os.homedir(), '.legalai-pro', 'documents', 'General');
    fs.mkdirSync(root, { recursive: true });
    return root;
  }

  // الجذور المعتمدة: مجلدات القضايا والموكلين المسجّلة + مجلد المستندات العامة.
  function documentSaveAllowedRoots(): string[] {
    const roots = new Set<string>();
    const push = (value: any) => {
      const raw = String(value || '').trim();
      if (!raw) return;
      const normalized = normalizeForCompare(raw);
      if (normalized) roots.add(normalized);
    };
    try {
      const store = ensureStoreInitialized();
      for (const row of (Array.isArray(store.cases) ? store.cases : [])) { push(row?.dir); push(row?.folderPath); push(row?.folder_path); }
      for (const row of (Array.isArray(store.clients) ? store.clients : [])) { push(row?.folder_path); push(row?.folderPath); push(row?.dir); }
    } catch { /* المخزن لسه بيقوم */ }
    try { push(generalDocumentsRoot()); } catch { /* مجلد المستندات العامة مش قابل للإنشاء */ }
    return Array.from(roots);
  }

  // أقرب مجلد موجود فعلاً على المسار، بعد realpath: ده اللي بيمنع اللينك الرمزي
  // اللي بيشاور برّه الجذور قبل ما mkdir يتنفذ ويصنع مجلد برّه.
  function nearestExistingRealPath(target: string): string {
    let current = '';
    try { current = path.resolve(String(target || '')); } catch { return ''; }
    for (let i = 0; i < 64; i += 1) {
      try { return fs.realpathSync(current); } catch { /* لسه مش موجود */ }
      const parent = path.dirname(current);
      if (!parent || parent === current) return '';
      current = parent;
    }
    return '';
  }

  function isPathInsideRoots(target: string, roots: string[]): boolean {
    const raw = String(target || '');
    if (!raw) return false;
    // الصعود بـ«..» مرفوض قبل أي resolve، لأن resolve بيشيله وبيخفي المحاولة.
    if (raw.split(/[\\/]+/).includes('..')) return false;
    const resolved = normalizeForCompare(raw);
    if (!resolved) return false;
    return roots.some((root) => Boolean(root) && (resolved === root || resolved.startsWith(root + path.sep)));
  }

  // حفظ مستند الماسح في مجلد القضية على جهاز المكتب.
  //
  // نفس شجرة التصنيفات اللي بيستخدمها غلاف إلكترون (documents:save-file)، لكن
  // على السيرفر: الغلاف الجديد (Tauri) ما بيعرضش الـIPC ده، وكان زرار الحفظ
  // بيقف ساكت. القرار هنا مقصود: الكتابة على قرص المكتب من المكتب أو المدير
  // العام بس، وأي حد تاني بياخد رفض بالاسم.
  const DOCUMENT_CATEGORY_FOLDERS: Record<string, string> = {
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

  app.post('/api/documents/save-file', async (req, res) => {
    try {
      // الهوية أولًا: المسار ده مسجّل قبل attachActor (سطر 492)، فبنحل الهوية
      // بنفسه بدل ما نقرا req.legalaiActor اللي لسه مش موجود.
      const saveActor: any = await accessControl.resolveActor(req);
      const saveIsOfficeUi = String(saveActor?.source || '') === 'office';
      const saveIsActiveFullAccess = String(saveActor?.source || '') === 'device'
        && isActiveProfile(saveActor?.profile)
        && isFullAccessRole(saveActor?.profile?.role);
      if (!saveIsOfficeUi && !saveIsActiveFullAccess) {
        return res.status(403).json({
          success: false,
          error: 'DOCUMENT_SAVE_OFFICE_ONLY',
          message: 'حفظ المستند في مجلد القضية بيتم من واجهة المكتب الموثقة أو من حساب كامل الصلاحية موثّق.',
        });
      }
      const body = (req.body || {}) as any;
      const caseDirRaw = String(body.caseDir || '').trim();
      const clientDirRaw = String(body.clientDir || '').trim();
      if (caseDirRaw && clientDirRaw) {
        return res.status(400).json({ success: false, error: 'DOCUMENT_TARGET_AMBIGUOUS', message: 'المستند بيتحفظ في مجلد قضية أو مجلد موكل، مش الاتنين مع بعض.' });
      }
      // «..» مرفوضة قبل أي resolve، لأن resolve بيشيلها وبيخفي المحاولة.
      for (const raw of [caseDirRaw, clientDirRaw]) {
        if (raw && raw.split(/[\\/]+/).includes('..')) {
          return res.status(403).json({ success: false, error: 'DOCUMENT_PATH_NOT_ALLOWED', message: 'مسار المستند فيه «..» ومرفوض.' });
        }
      }
      const category = String(body.categoryId || 'general');
      const categoryFolder = DOCUMENT_CATEGORY_FOLDERS[category] || DOCUMENT_CATEGORY_FOLDERS.general;

      // القضية/الموكل لازم يكونوا مسجلين في المخزن. مجلد موجود على القرص مش دليل
      // إنه مجلد قضية، وكان أي مسار تحت البيت بيتقبل قبل كده.
      const caseMatch = caseDirRaw ? registeredCaseFolder(caseDirRaw) : null;
      if (caseDirRaw && !caseMatch) {
        return res.status(403).json({ success: false, error: 'DOCUMENT_PATH_NOT_REGISTERED', message: 'مجلد القضية مش مسجل في مخزن المكتب. سجّل القضية الأول، أو احفظ في مجلد المستندات العامة.' });
      }
      const clientMatch = clientDirRaw ? registeredClientFolder(clientDirRaw) : null;
      if (clientDirRaw && !clientMatch) {
        return res.status(403).json({ success: false, error: 'DOCUMENT_PATH_NOT_REGISTERED', message: 'مجلد الموكل مش مسجل في مخزن المكتب. سجّل الموكل الأول، أو احفظ في مجلد المستندات العامة.' });
      }

      let docsDir = '';
      let targetRoot = '';
      let targetKind: 'case' | 'client' | 'general' = 'general';
      try {
        if (caseMatch) { targetKind = 'case'; targetRoot = caseMatch.folder; docsDir = path.join(caseMatch.folder, categoryFolder); }
        else if (clientMatch) { targetKind = 'client'; targetRoot = clientMatch.folder; docsDir = path.join(clientMatch.folder, 'مستندات خاصة بالموكل'); }
        else { targetKind = 'general'; targetRoot = generalDocumentsRoot(); docsDir = targetRoot; }
      } catch (err: any) {
        return res.status(500).json({ success: false, error: 'DOCUMENT_GENERAL_ROOT_FAILED', message: `مجلد المستندات العامة ما اتعملش: ${String(err?.message || err)}` });
      }
      if (!path.isAbsolute(docsDir)) {
        return res.status(400).json({ success: false, error: 'DOCUMENT_PATH_NOT_ABSOLUTE', message: 'مسار مجلد المستند لازم يكون مسار كامل على جهاز المكتب.' });
      }
      if (!isPathInsideRealRoot(docsDir, targetRoot)) {
        return res.status(403).json({ success: false, error: 'DOCUMENT_PATH_NOT_ALLOWED', message: 'مجلد المستند لازم يكون جوّه مجلد القضية أو الموكل أو مجلد المستندات العامة.' });
      }
      // الفحص قبل mkdir: أقرب مجلد موجود على المسار لازم يكون هو نفسه جوّه الجذر
      // بعد realpath، وإلا كان mkdir هيصنع مجلد برّه من خلال لينك رمزي.
      const nearestReal = normalizeForCompare(nearestExistingRealPath(docsDir));
      const rootReal = normalizeForCompare(nearestExistingRealPath(targetRoot));
      if (!nearestReal || !rootReal || !isPathInsideRealRoot(nearestReal, rootReal)) {
        return res.status(403).json({ success: false, error: 'DOCUMENT_PATH_SYMLINK_ESCAPE', message: 'مسار المستند بيعدّي على لينك رمزي بيشاور برّه الجذر المسموح.' });
      }
      fs.mkdirSync(docsDir, { recursive: true });
      // الفحص التاني بعد mkdir: اللينك الرمزي مابيبانش قبل ما المجلد يتعمل.
      if (!isPathInsideRealRoot(docsDir, targetRoot)) {
        return res.status(403).json({ success: false, error: 'DOCUMENT_PATH_SYMLINK_ESCAPE', message: 'مجلد المستند بيشاور على مكان تاني برّه الجذر المسموح.' });
      }
      // فحص أخير: المجلد النهائي لازم يقع جوّه جذر واحد معتمد على الأقل
      // (مجلدات القضايا والموكلين المسجّلة + مجلد المستندات العامة).
      if (!documentSaveAllowedRoots().some((root) => isPathInsideRealRoot(docsDir, root))) {
        return res.status(403).json({ success: false, error: 'DOCUMENT_PATH_NOT_ALLOWED', message: 'مجلد المستند برّه الجذور المعتمدة للحفظ.' });
      }
      const rawName = path.basename(String(body.fileName || `doc_${Date.now()}.pdf`));
      const stableId = String(body.id || `doc_${Date.now()}`).replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 48);
      const safeName = `${stableId}_${rawName.replace(/[<>:"/\\|?*]/g, '_').slice(0, 120)}`;
      const filePath = path.join(docsDir, safeName);
      // ملف موجود بنفس الاسم كلينك رمزي: مرفوض قبل أي كتابة.
      try {
        if (fs.lstatSync(filePath).isSymbolicLink()) {
          return res.status(403).json({ success: false, error: 'DOCUMENT_PATH_SYMLINK_ESCAPE', message: 'ملف المستند نفسه لينك رمزي ومرفوض.' });
        }
      } catch { /* مش موجود، وده الطبيعي */ }
      let fileSize = Number(body.sizeBytes || 0);
      const base64 = String(body.contentBase64 || '');
      if (base64) {
        const clean = base64.replace(/^data:[^;]+;base64,/, '');
        const bytes = Buffer.from(clean, 'base64');
        fileSize = bytes.byteLength;
        const same = fs.existsSync(filePath) && fs.statSync(filePath).size === bytes.byteLength && Buffer.compare(fs.readFileSync(filePath), bytes) === 0;
        if (!same) {
          const tempPath = `${filePath}.${process.pid}.tmp`;
          fs.writeFileSync(tempPath, bytes, { mode: 0o600 });
          fs.renameSync(tempPath, filePath);
        }
      } else if (!fs.existsSync(filePath)) {
        return res.status(400).json({ success: false, error: 'DOCUMENT_BYTES_MISSING', message: 'مفيش بايتات للمستند تحفظ.' });
      }
      // تسجيل بيانات الملف ومساره في مخزن المكتب، مش على القرص بس.
      const realFilePath = normalizeForCompare(filePath);
      let documentId = '';
      try {
        if (!officeDbStore) officeDbStore = {} as any;
        if (!Array.isArray(officeDbStore.documents)) officeDbStore.documents = [];
        const existingDoc = officeDbStore.documents.find((d: any) => normalizeForCompare(String(d?.file_path || '')) === realFilePath);
        const stat = fs.statSync(filePath);
        const sha256 = crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
        const doc = {
          id: existingDoc?.id || `doc_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
          title: safeName.replace(/\.[^.]+$/, ''),
          file_name: safeName,
          file_path: filePath,
          file_url: '',
          size_bytes: stat.size,
          file_size_bytes: stat.size,
          client_name: String(clientMatch?.row?.name || clientMatch?.row?.displayName || ''),
          opponent_name: String(caseMatch?.row?.opponentName || ''),
          case_no: String(caseMatch?.row?.caseNumber || caseMatch?.row?.case_no || ''),
          doc_type: 'مستند محفوظ من واجهة المكتب',
          document_category: category,
          document_target: targetKind,
          source: 'save_file',
          saved_by_uid: String(saveActor?.uid || ''),
          saved_by_role: String(saveActor?.profile?.role || (saveIsOfficeUi ? 'office' : '')),
          saved_by_source: String(saveActor?.source || ''),
          sha256,
          created_at: existingDoc?.created_at || new Date().toISOString(),
          updated_at: new Date().toISOString(),
        };
        if (existingDoc) Object.assign(existingDoc, doc);
        else officeDbStore.documents.push(doc);
        officeDbStore.updated_at = new Date().toISOString();
        documentId = doc.id;
        const persisted = persistOfficeDbStoreSync();
        if (!persisted) {
          return res.status(500).json({ success: false, error: 'DOCUMENT_RECORD_FAILED', message: 'الملف اتكتب على القرص بس سجله ما اتحفظش في المخزن.', filePath, documentId });
        }
      } catch (err: any) {
        return res.status(500).json({ success: false, error: 'DOCUMENT_RECORD_FAILED', message: `الملف اتكتب على القرص بس سجله ما اتحفظش: ${String(err?.message || err)}`, filePath, documentId });
      }
      return res.json({ success: true, filePath, fileName: safeName, fileSize, folder: docsDir, target: targetKind, documentId, recorded: true });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: 'DOCUMENT_SAVE_FAILED', message: String(err?.message || err) });
    }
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

  // سر واجهة المكتب المحلية: بيتولد مرة، بيتخزن في مجلد البيانات، وبيتقرا من تطبيق المكتب.
  let officeUiSecretCache: string | null | undefined;
  const officeUiSecret = (): string | null => {
    // مفعّل دايمًا: هوية المكتب محتاجة سر محلي أو كوكي جلسة محلي.
    if (officeUiSecretCache !== undefined) return officeUiSecretCache;
    try {
      const fs = require('fs');
      const path = require('path');
      const file = path.join(process.env.LEGALAI_DATA_DIR || process.cwd(), '.office_ui_secret');
      let value = '';
      try { value = String(fs.readFileSync(file, 'utf8')).trim(); } catch { /* أول مرة */ }
      if (!/^[a-f0-9]{48}$/.test(value)) {
        value = require('crypto').randomBytes(24).toString('hex');
        fs.writeFileSync(file, value, { mode: 0o600 });
      }
      officeUiSecretCache = value;
      return value;
    } catch {
      officeUiSecretCache = null;
      console.warn('[office] office UI secret unavailable: the data directory is not writable, so no request can prove it is the office UI. Office authority is NOT granted to local requests without it.');
      return null;
    }
  };

  /**
   * «الطلب ده جهاز المكتب»: محلي (loopback أو عنوان الجهاز نفسه) ومن غير توكن
   * جهاز، ولو فيه سر واجهة مكتب لازم يطابقه (هيدر أو كوكي الجلسة). مكان واحد
   * للقاعدة، بيستخدمه attachActor وبوابة /api/mesh مع بعض.
   */
  function isOfficeUiRequest(req: express.Request): boolean {
    // معرّف جهاز مربوط وفعّال = جهاز، مش المكتب. مش «أي معرّف جهاز»: واجهة
    // المكتب نفسها بتبعت x-legalai-device-id من هويتها المخزنة، ولو رفضنا أي
    // معرّف كنا هنشيل سلطة المكتب عن المكتب.
    const claimedDeviceId = reqDeviceId(req);
    if (claimedDeviceId) {
      try {
        const store = ensureStoreInitialized();
        const paired = (Array.isArray(store.lawyerDevices) ? store.lawyerDevices : []).some(
          (d: any) => d && String(d.deviceId || '') === String(claimedDeviceId) &&
            d.isActive !== false && String(d.status || '') !== 'revoked'
        );
        if (paired) return false;
      } catch {
        /* المخزن لسه بيقوم */
      }
    }
    const local = !extractBearerTokenFromReq(req) && (isLoopbackRequest(req) || isOwnMachineAddress(req));
    if (!local) return false;
    const secret = officeUiSecret();
    // السر إلزامي: لو اتولد واتخزن، فغيابه معناه إن الطلب مش من واجهة المكتب.
    // الحالة الوحيدة اللي السر فيها مش موجود هي إن مجلد البيانات مش قابل للكتابة،
    // وساعتها منمنحش سلطة المكتب بالشك — بنرفض، والتشغيل بيسجّل تنبيه واضح.
    if (!secret) return false;
    if (String(req.headers['x-legalai-office-ui'] || '') === secret) return true;
    const cookie = String(req.headers.cookie || '');
    const match = /(?:^|;\s*)legalai_office_ui=([a-f0-9]{48})/.exec(cookie);
    return Boolean(match && match[1] === secret);
  }

  const accessControl = createAccessController({
    directory: createStoreRoleDirectory(() => officeDbStore),
    mode: accessMode,
    // جهاز المكتب بيتكلم باسم نفسه: loopback أو عنوانه الذاتي، ومن غير توكن جهاز.
    // أي طلب معاه توكن جهاز بيبقى جهاز حتى لو جاي من نفس الجهاز (اختبار/ربط محلي).
    // سر محلي اختياري (LEGALAI_OFFICE_UI_SECRET=1): هوية المكتب تحتاج هيدر
    // x-legalai-office-ui مطابق للسر، فمفيش برنامج تاني على الجهاز ياخد سلطة المكتب.
    // مقفول افتراضيًا لحد ما المستخدم يقرر.
    isOfficeRequest: isOfficeUiRequest,
    // Device ids are public identifiers. Resolve a device actor only after its
    // bearer/session token has been validated against the active hub record.
    verifyDeviceRequest: (req, deviceId) => {
      const token = extractBearerTokenFromReq(req);
      if (!token) return false;
      const auth = authenticateMeshReq(req, { requireToken: true });
      if (!auth?.valid || !auth.device || String(auth.device.deviceId || '') !== deviceId) return false;
      // الهوية شرط في استثناء المكتب: توكن بلا رقم قناة مسموح لدور «office» بس،
      // ولازم يكون لصاحبه حساب مكتبي فعلي بدور office وغير موقوف. صف بيقول عن
      // نفسه office من غير حساب = مفيش هوية، فالطلب مرفوض.
      const channelNumber = Number(parseDeviceToken(token)?.c || 0);
      if (!channelNumber) {
        const officeUid = String(auth.device?.uid || '').trim();
        const officeUsers: any[] = Array.isArray((officeDbStore as any)?.users) ? (officeDbStore as any).users : [];
        const owner = officeUid ? officeUsers.find((u: any) => u && String(u.uid || '') === officeUid) : null;
        const ownerRole = String(owner?.role || '').trim();
        if (ownerRole !== 'office' || owner?.disabled === true || owner?.isActive === false) {
          console.log('[access] channel-less device token without an office identity', { deviceId });
          return false;
        }
      }
      return !tokenChannelRefusal(req, auth.device, token);
    },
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
    // الاعتمادات: المدير العام ومدير الفرع (الموديل: المدير أو المكتب يعتمد).
    const approvalPath = String(req.originalUrl || req.url || req.path || '');
    if (/\/api\/mesh\/approvals\b/.test(approvalPath) || /^\/mesh\/approvals\b/.test(approvalPath)) {
      if (isFullAccessRole(profile.role)) return next();
      return res.status(403).json({
        success: false,
        error: 'APPROVAL_REQUIRES_MANAGER',
        message: 'الاعتماد للمكتب الرئيسي أو المدير العام فقط.',
      });
    }
    // عمليات الإدارة (المفاتيح، النسخ الاحتياطية، السجل، المستمع، كتابة
    // الإعدادات) للمدير العام فقط. مدير الفرع له مسار الربط وحده أدناه.
    if (isFullAccessRole(profile.role)) return next();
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
    // قائمة الأجهزة: الجهاز المربوط بيشوف صفّه هو بس (عشان الشاشة على التليفون
    // تعرف إنها مربوطة)، والمدير العام بيشوف المكتب كله. القراءة بس؛ أي تعديل
    // عليها لسه للمدير العام.
    if (key === 'GET /devices') return next();
    return requireMeshAdmin(req, res, next);
  });

  // إمكانات هذا البناء: الواجهة تتحقق منها قبل أن تعرض أزرار الدخول، فلا يظهر
  // زر لمسار غير موجود في نسخة المكتب القديمة.
  const HUB_API_VERSION = 2;
  // هوية الحساب اسم مستخدم، مش بريد: lawyer1
  const USERNAME_PATTERN = /^[a-z0-9._-]{3,32}$/;
  const HUB_CAPABILITIES = [
    'whoami',
    'claim-owner',
    'bind-local-owner',
    'pairing-token',
    'pair-device',
    'device-revoke',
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
      if (!hubActorOf(req).profile) {
        return res.status(401).json({ success: false, error: 'UNAUTHENTICATED', message: 'مساعد الذكاء بيتطلب هوية موثقة: اربط الجهاز أو افتح من واجهة المكتب.' });
      }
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
        hint: 'موديل الذكاء المدمج لسه بينزّل أو بيجهز أو وقف — الحالة ظاهرة في شريط الذكاء المحلي فوق.',
      });
    }
  });

  app.get('/api/ai/status', async (req, res) => {
    // الحالة بتكشف إعدادات الذكاء وبتفتح اتصال بالمزوّد، فبتتطلب هوية موثقة.
    if (!hubActorOf(req).profile) {
      return res.status(401).json({ success: false, error: 'UNAUTHENTICATED', message: 'حالة الذكاء متاحة للجهاز الموثق أو واجهة المكتب.' });
    }
    const config = currentAiConfig();
    const health = await checkAiHealth(config);
    return res.json({ success: true, config: aiConfigSummary(config), health, runtime: readAiRuntimeState() });
  });

  // زرار «حاول تاني» في شريط الذكاء: بيسيب طلب في مجلد البيانات، ومحرك النسخة
  // بيشوفه ويحاول فورًا بدل ما يستنى المهلة. مفيش IPC، الملف هو القناة.
  app.post('/api/ai/retry', async (req, res) => {
    try {
      if (!hubActorOf(req).profile) {
        return res.status(401).json({ success: false, error: 'UNAUTHENTICATED', message: 'إعادة تشغيل الذكاء متاحة للجهاز الموثق أو واجهة المكتب.' });
      }
      const dir = String(process.env.LEGALAI_DATA_DIR || process.cwd());
      fs.writeFileSync(path.join(dir, 'ai-retry-request'), new Date().toISOString(), 'utf-8');
      return res.json({ success: true });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err?.message || 'RETRY_REQUEST_FAILED' });
    }
  });

  app.post('/api/ai/config', (req, res) => {
    // غياب الهوية مش صلاحية كاملة: requireFullAccess بيرفض الغياب والدور الناقص.
    const configProfile = requireFullAccess(req, res, 'إعدادات الذكاء للمدير العام أو المكتب الرئيسي فقط.');
    if (!configProfile) return;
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
  const HUB_ROLES = ['office', 'general_manager', 'assistant_lawyer'];
  // المكتب والرئيس: نفس الصلاحيات بالكامل. الفرق مين الحساب، مش إيه المسموح.
  const isFullAccessRole = (role: any) => ['office', 'general_manager'].includes(String(role || ''));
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
      username: String(row.username || ''),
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

  /**
   * بوابة الصلاحية الكاملة: بترجع البروفايل لو الدور مسموح، أو null بعد ما ترد
   * 403 بنفس شكل الرفض اللي كان مكتوب في كل مسار على حدة. الرسالة اختيارية،
   * والمسارات اللي ما كانتش بتبعت رسالة بتفضل من غيرها.
   */
  function requireFullAccess(req: express.Request, res: express.Response, message?: string): any | null {
    const { profile } = hubActorOf(req);
    if (isFullAccessRole(profile?.role)) return profile;
    if (message) res.status(403).json({ success: false, error: 'FORBIDDEN', message });
    else res.status(403).json({ success: false, error: 'FORBIDDEN' });
    return null;
  }

  /**
   * رد الخطأ الموحّد للمسارات: نفس الحالة (500) ونفس الشكل اللي كان مكتوب
   * في كل مسار على حدة، وبنفس قراءة err.message — مش بنبلع رسالة ولا بنغيّرها.
   */
  /**
   * الجهاز بيتحذف نهائي بس بعد ما تتوقف صلاحيته. النسختين اللي كانوا في
   * المسارين كانوا متطابقين حرف بحرف قبل التوحيد.
   */
  /**
   * كود QR للربط بنفس الإعدادات اللي كانت مكتوبة في كل مسار. المسار اللي بيوري
   * الكود على شاشة المكتب بيرسمه أكبر (margin 3 / scale 14)، والباقي 2 / 8 —
   * الفرق محفوظ زي ما هو مش متوحّد.
   */
  async function buildDeviceQr(payload: any, opts: { margin?: number; scale?: number } = {}): Promise<string> {
    return QRCode.toDataURL(JSON.stringify(payload), {
      errorCorrectionLevel: 'M',
      margin: opts.margin ?? 2,
      scale: opts.scale ?? 8,
      color: { dark: '#0f172a', light: '#ffffff' },
    });
  }

  /**
   * طمبستون الحذف: ترتيب واحد في كل المسارات —
   * deletedAt → deleted_at → updatedAt → updated_at. الترتيب ده هو اللي
   * التطبيق بيكتبه (camelCase)، والمسار اللي كان بيقرا updated_at بس كان
   * بيحط وقت المزامنة بدل وقت السجل نفسه.
   */
  function deletionStamp(row: any): any {
    if (row == null) return undefined;
    if (typeof row === 'string') return row;
    return row.deletedAt || row.deleted_at || row.updatedAt || row.updated_at;
  }

  function isRevokedDevice(device: any): boolean {
    return device.status === 'revoked' ||
      device.isActive === false ||
      (!device.authToken && !device.sessionToken);
  }

  function sendServerError(res: express.Response, err: any): void {
    res.status(500).json({ success: false, error: err.message });
  }

  function hubActorOf(req: express.Request): { profile: any; deviceId: string } {
    const actor: any = (req as any).legalaiActor || {};
    return { profile: actor.profile || null, deviceId: actor.deviceId || '' };
  }

  function isMainOfficeActor(req: express.Request): boolean {
    return (req as any).legalaiActor?.source === 'office';
  }

  function isFieldFinanceRow(row: any): boolean {
    return row?.scope === 'field' ||
      (!row?.scope && row?.device_type === 'mobile' && row?.type !== 'income');
  }

  function visibleSyncReviews(req: express.Request, rows: any[]): any[] {
    const mainOffice = isMainOfficeActor(req);
    return rows.filter(row => row?.status === 'open' && (mainOffice || row.collection !== 'financeTransactions' ||
      !(isFieldFinanceRow(row.baseRow) || row.candidates?.some((c: any) => isFieldFinanceRow(c?.row)))));
  }

  // الدور ومعرّف المستخدم لا يُستنتجان من device id وحده؛ هذا المعرّف
  // ظاهر في الطلبات والسجلات. لا نرجع بيانات الجهاز إلا بعد أن يثبت
  // accessControl.attachActor ملكية توكنه ويربطه بالحساب.
  function callerRoleOf(req: express.Request): string {
    return String(hubActorOf(req).profile?.role || '');
  }

  function callerUidOf(req: express.Request): string {
    return String(hubActorOf(req).profile?.uid || hubActorOf(req).profile?.userId || '');
  }

  // ── قناتين فرز على المكتب ────────────────────────────────────────────────
  // قناة المحامي المساعد وقناة المدير العام. كل جهاز بيبعت على قناة دوره،
  // والمكتب بيلاقي كل حاجة متفرزة. المكتب نفسه مالوش قناة. القناة بتتحدد من الدور اللي
  // المكتب نفسه مسجّله للجهاز وقت الربط (سجل الجهاز/التوكن)، مش من اللي الجهاز
  // بيقوله في الطلب: جهاز متسجّل مساعد ما ينفعش يبعت على قناة المدير.
  // المكتب الرئيسي مالوش قناة: هو الهب اللي بيستقبل، مش جهاز بيبعت.
  const SYNC_CHANNEL_BY_ROLE: Record<string, string> = {
    assistant_lawyer: 'assistant',
    general_manager: 'general_manager',
  };
  const SYNC_CHANNEL_NAMES: Record<string, string> = {
    assistant: 'المحامي',
    general_manager: 'الرئيس',
  };

  function syncChannelOfRole(role: string): string {
    return SYNC_CHANNEL_BY_ROLE[String(role || '').trim()] || '';
  }

  // القناة المعلنة في الطلب: من المسار (/api/sync/channel/:channel)، أو الهيدر،
  // أو الحقل في الجسم. كلها اختيارية — الغياب معناه «قناة دوري».
  function declaredSyncChannel(req: express.Request, body: any): string {
    const fromPath = String((req.params && (req.params as any).channel) || '');
    const fromHeader = String(req.headers['x-legalai-channel'] || '');
    const fromBody = String((body && (body.channel || body.sync_channel || body.syncChannel)) || '');
    return String(fromPath || fromHeader || fromBody || '').trim().toLowerCase();
  }

  // المكتب المحلي هو السلطة، فمش بيتقيّد بقناة. أي جهاز تاني بيترفض لو بعت على
  // قناة غير قناته — والرفض بيحصل قبل أي كتابة، مش بعدها.
  function channelRefusal(
    req: express.Request,
    body: any,
    role: string
  ): { error: string; message: string; expected: string; declared: string; expectedChannel: number; expectedChannelName: string } | null {
    // واجهة المكتب الموثقة هي اللي مالهاش قناة، مش أي اتصال محلي: الاتصال المحلي
    // اللي معاه توكن جهاز بيتحاسب على قناته زي أي جهاز على الشبكة.
    if (isOfficeUiRequest(req)) return null;
    const expected = syncChannelOfRole(role) || 'assistant';
    const declared = declaredSyncChannel(req, body);
    if (!declared || declared === expected) return null;
    return {
      error: 'CHANNEL_MISMATCH',
      message: `الجهاز ده قناته «${SYNC_CHANNEL_NAMES[expected] || expected}»، والطلب جاي على قناة «${SYNC_CHANNEL_NAMES[declared] || declared}». الطلب ما اتنفذش.`,
      expected,
      declared,
      // الرقم الصح زي ما المكتب شايفه في التوكن: التطبيق بيصحح بيه ويعيد الإرسال.
      expectedChannel: channelNumberForRole(role),
      expectedChannelName: expected,
    };
  }

  function reqDeviceId(req: express.Request): string {
    return String(
      req.headers['x-legalai-device-id'] || req.headers['x-device-id'] || (req.body && (req.body.deviceId || req.body.device_id)) || ''
    ).trim();
  }

  // لينك محلي بيصدره تطبيق المكتب (زرار «افتح في المتصفح»): بيحط كوكي جلسة
  // عشان المتصفح على نفس الجهاز ياخد هوية المكتب من غير ما أي برنامج تاني ياخدها.
  app.get('/office-ui', (req, res) => {
    try {
      const secret = officeUiSecret();
      const token = String(req.query.t || '');
      if (!secret || token !== secret) {
        res.status(403).type('text/html; charset=utf-8').send('<h1>اللينك ده مش صالح</h1><p>افتح البرنامج على جهاز المكتب واضغط «افتح في المتصفح».</p>');
        return;
      }
      res.cookie('legalai_office_ui', secret, { httpOnly: true, sameSite: 'strict', maxAge: 1000 * 60 * 60 * 24 * 180, path: '/' });
      res.redirect('/');
    } catch {
      res.status(500).end();
    }
  });

  app.get('/api/access/whoami', (req, res) => {
    // Never blank, never cached: the first-run screen depends on this answer.
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    res.setHeader('Pragma', 'no-cache');
    try {
      const deviceId = reqDeviceId(req);
      const revoked = Boolean(deviceId) && hubDeviceRevoked(deviceId);
      // الحساب اتحذف من المكتب: الجهاز مطلوب منه يمسح كل حاجة، مش يقف على «مش مربوط» بس.
      const deleted = Boolean(deviceId) && Boolean(hubDeviceRecord(deviceId)?.wipeRequired);
      const described = accessControl.describeActor(req);
      return res.json({
        success: true,
        mode: accessControl.mode,
        claimed: hubUsersStore().length > 0,
        ...described,
        revoked,
        deleted,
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
  // نسخة المكتب: الإلكترون بيعرفها من النسخة المثبتة وبيبعتها في البيئة،
  // والوضع المطوّر بيقراها من package.json. 'unknown' معناها إن مفيش نسخة
  // اتبعتت خالص — والتليفون مش ممكن يعرف هو بيكلم أنهي بناء.
  const APP_VERSION = (() => {
    const fromEnv = String(process.env.LEGALAI_APP_VERSION || '').trim();
    if (fromEnv) return fromEnv;
    try {
      const pkg = JSON.parse(fs.readFileSync(path.join(process.cwd(), 'package.json'), 'utf8'));
      const fromPkg = String(pkg && pkg.version ? pkg.version : '').trim();
      if (fromPkg) return fromPkg;
    } catch (err: any) {
      if (String(err && err.code ? err.code : '') !== 'ENOENT') {
        console.warn('[hub] could not read the version from package.json:', String(err && err.message ? err.message : err));
      }
    }
    return 'unknown';
  })();
  // بيانات نسخة قديمة (قبل عزل المجلد في 2026-12-14): البرنامج مش بيقراها،
  // وبيعلن وجودها بدل ما يبان كأن الريانستول رجّع بيانات قديمة.
  // عدّاد تغيّر المخزن: شاشة المكتب بتسأل عنه كل ثواني وتعرض الجديد.
  // أوضح وأرخص من مقارنة وقت التعديل، وبيزيد مع كل حفظ ناجح.
  let STORE_REVISION = 1;
  const HUB_VERSION_INFO = {
    version: APP_VERSION,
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
      // حقائق الاتصال اللي الربط بيستخدمها فعلًا — منفصلة عن منفذ خدمة Mesh.
      connection: {
        hubPort: PORT,
        hubUrl: hubPublicUrl(),
        meshPort: Number(ensureStoreInitialized().meshConfig?.port) || 5050,
        meshIp: String(ensureStoreInitialized().meshConfig?.meshIp || ''),
        bindMode: String(ensureStoreInitialized().meshConfig?.bindMode || 'all'),
        qrCarries: 'hubUrl',
        // الواجهات اللي السيرفر بيسمع عليها فعلاً — اللوحة بتعرضها من هنا،
        // مش من قيمة مخزنة. كل عنوان متاح للربط دلوقتي، بالاسم والنوع.
        interfaces: (() => {
          try {
            const info = detectServerNetworkInterfaces();
            return {
              lan: (info as any)?.lanInterfaces || (info as any)?.allLanInterfaces || [],
              mesh: (info as any)?.meshInterfaces || (info as any)?.allMeshInterfaces || [],
            };
          } catch {
            return { lan: [], mesh: [] };
          }
        })(),
        listening: String(ensureStoreInitialized().meshConfig?.bindMode || 'all') === 'vpn' ? 'vpn' : 'all',
      },
      // حالة الحفظ على القرص: لو فشل، الواجهة بتقولها للمستخدم بالمسار والسبب.
      storeRevision: STORE_REVISION,
      store: {
        path: DB_STORAGE_PATH,
        // مصدر المخزن الحالي: ملف سليم، نسخة احتياطية قديمة، جديد، أو فشل.
        // الشاشة لازم تقول «فتح من نسخة احتياطية» لو دي الحالة، مش تسكت.
        source: storeLoadSource,
        recoveredFromBackup: storeLoadSource === 'recovered',
        okAt: lastPersistOkAt,
        error: lastPersistError,
        clients: Array.isArray(ensureStoreInitialized().clients) ? ensureStoreInitialized().clients.length : 0,
        cases: Array.isArray(ensureStoreInitialized().cases) ? ensureStoreInitialized().cases.length : 0,
      },
      mode: accessControl.mode,
      claimed: hubUsersStore().length > 0,
      capabilities: HUB_CAPABILITIES,
      time: new Date().toISOString(),
    });
  });

  app.get('/api/access/users', (req, res) => {
    const { profile } = hubActorOf(req);
    if (!profile) return res.status(401).json({ success: false, error: 'UNAUTHENTICATED' });
    const users = hubUsersStore().map(publicUser).filter(Boolean);
    if (isFullAccessRole(profile?.role)) return res.json({ success: true, users, mode: accessControl.mode });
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
    const profile = requireFullAccess(req, res, 'إدارة المستخدمين للمدير العام فقط');
    if (!profile) return;
    const body = (req.body || {}) as any;
    const users = hubUsersStore();
    const uid = String(body.uid || '').trim();
    const email = String(body.email || '').trim().toLowerCase();
    const username = String(body.username || '').trim().toLowerCase();
    if (username && !USERNAME_PATTERN.test(username)) {
      return res.status(400).json({
        success: false,
        error: 'BAD_USERNAME',
        message: 'اسم المستخدم لازم يكون من 3 إلى 32 حرفًا: حروف إنجليزية أو أرقام أو . _ - بدون مسافات.',
      });
    }
    const target = uid
      ? users.find((u: any) => u.uid === uid)
      : username
      ? users.find((u: any) => String(u.username || '').toLowerCase() === username)
      : email
      ? users.find((u: any) => String(u.email || '').toLowerCase() === email)
      : null;
    // اسم المستخدم هو هوية الحساب: ما يتكررش على المكتب.
    if (!target && username) {
      const clash = users.find((u: any) => {
        const existing = String(u.username || '').toLowerCase();
        const legacy = String(u.email || '').toLowerCase();
        return existing === username || (!existing && legacy === username);
      });
      if (clash) {
        return res.status(409).json({
          success: false,
          error: 'USERNAME_TAKEN',
          message: `اسم المستخدم «${username}» مستخدم بالفعل. اختر اسمًا تاني.`,
        });
      }
    }

    if (target) {
      // اسم مستخدم موجود: ده حساب تاني، مش تحديث. التحديث بييجي بالـuid.
      if (!uid && username && String(target.username || '').toLowerCase() === username) {
        return res.status(409).json({
          success: false,
          error: 'USERNAME_TAKEN',
          message: `اسم المستخدم «${username}» مستخدم بالفعل. اختر اسمًا تاني.`,
        });
      }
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
      if (username) target.username = username;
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
    // حساب جديد لازم يكون له هوية: اسم مستخدم (أو بريد لحساب قديم).
    if (!username && !email) {
      return res.status(400).json({
        success: false,
        error: 'USERNAME_REQUIRED',
        message: 'اكتب اسم مستخدم للحساب (مثال: lawyer1).',
      });
    }
    const created = {
      uid: `user_${crypto.randomBytes(4).toString('hex')}`,
      username,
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
    const profile = requireFullAccess(req, res, 'تعديل الصلاحيات للمدير العام فقط');
    if (!profile) return;
    const uid = String(req.params.uid || '').trim();
    const users = hubUsersStore();
    const target = users.find((u: any) => u.uid === uid);
    if (!target) return res.status(404).json({ success: false, error: 'USER_NOT_FOUND', message: 'الحساب غير موجود.' });
    if (isFullAccessRole(target.role)) {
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
    const profile = requireFullAccess(req, res, 'حذف الحسابات للمدير العام فقط');
    if (!profile) return;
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
    // مفيش قاعدة «آخر مدير عام»: المكتب هو السلطة ومش محتاج حساب مدير عام عشان يشتغل.
    // اللي بيتوقف على الحذف هو أجهزة صاحب الحساب، وده المقصود.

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
          // الحساب نفسه اتشال: الجهاز لازم يمسح كل حاجة، مش يقف بس
          wipeRequired: true,
          wipeReason: 'ACCOUNT_DELETED',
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

  app.get('/api/access/branches', (req, res) => {
    if (!hubActorOf(req).profile) {
      return res.status(401).json({ success: false, error: 'UNAUTHENTICATED', message: 'قائمة الفروع متاحة للجهاز الموثق أو واجهة المكتب.' });
    }
    const store = ensureStoreInitialized();
    if (!Array.isArray(store.branches)) store.branches = [{ id: 'main', name: 'الفرع الرئيسي' }];
    res.json({ success: true, branches: store.branches });
  });

  app.post('/api/access/branches', (req, res) => {
    if (!requireFullAccess(req, res)) return;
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

  // ── رموز ربط صادرة من جهاز المدير العام وهو مش متصل بالمكتب ────────────────
  // المدير العام بيصدر رمز ربط لأي جهاز زي شاشة المكتب بالظبط. الجهاز بيولّد
  // الكود والتوكن بنفسه (وهو أوفلاين)، والمكتب بيستقبلهم أول ما يتصل ويضيفهم
  // كأنهم صادرين من الشاشة الرئيسية — على طول، من غير مراجعة، لأنهم من المدير
  // العام. الاستقبال حتمي وidempotent: نفس الكود يوصل مرتين = صف واحد ومستخدم
  // واحد، والجهاز لما يربط بنفس الكود تاني بيترفض بـPAIRING_USED.
  const PAIRING_CODE_MIN_DIGITS = 4;

  function deterministicPairToken(code: string, issuerUid: string): string {
    return crypto.createHash('sha256').update(`legalai-pair|${code}|${issuerUid}`).digest('hex').slice(0, 48);
  }

  function reconcileIssuedPairingCodes(codes: any[], issuer: { uid: string; deviceId: string }) {
    const store = ensureStoreInitialized();
    const list = hubPairingTokens();
    const users = hubUsersStore();
    const accepted: any[] = [];
    const duplicates: string[] = [];
    const rejected: { code: string; error: string }[] = [];
    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();
    for (const raw of Array.isArray(codes) ? codes : []) {
      if (!raw || typeof raw !== 'object') continue;
      const code = String((raw as any).code || '').trim().toUpperCase();
      if (code.replace(/[^A-Z0-9]/g, '').length < PAIRING_CODE_MIN_DIGITS) {
        rejected.push({ code, error: 'BAD_CODE' });
        continue;
      }
      const token = String((raw as any).token || '').trim() || deterministicPairToken(code, issuer.uid);
      const existing = list.find(
        (t: any) => t && (String(t.code || '').toUpperCase() === code || String(t.token || '') === token)
      );
      if (existing) {
        duplicates.push(code);
        continue;
      }
      const role = String((raw as any).role || '').trim();
      if (!HUB_ROLES.includes(role)) {
        rejected.push({ code, error: 'BAD_ROLE' });
        continue;
      }
      const expiresMs = Date.parse(String((raw as any).expiresAt || '')) || nowMs + PAIRING_TTL_MS;
      if (expiresMs <= nowMs) {
        rejected.push({ code, error: 'EXPIRED' });
        continue;
      }
      const username = String((raw as any).username || '').trim().toLowerCase();
      const email = String((raw as any).email || '').trim().toLowerCase();
      const displayName = String((raw as any).displayName || (raw as any).name || '').trim() || 'مستخدم';
      const branchId = String((raw as any).branchId || '').trim() || 'main';
      // الحساب: نفس الـuid اللي الجهاز ولّده، وإلا مشتق من الكود — حتمي في
      // الحالتين، فالتكرار ما بيعملش حساب تاني.
      const uid =
        String((raw as any).uid || '').trim() ||
        `user_${crypto.createHash('sha256').update(`pair|${code}|${username}`).digest('hex').slice(0, 8)}`;
      let user = users.find(
        (u: any) =>
          String(u.uid || '') === uid || (username && String(u.username || '').toLowerCase() === username)
      );
      if (!user) {
        user = {
          uid,
          username,
          email,
          displayName,
          role,
          branchId,
          disabled: false,
          deviceIds: [],
          createdAt: nowIso,
          updatedAt: nowIso,
          createdVia: 'pairing',
          createdBy: issuer.uid,
        };
        users.push(user);
      }
      const tokenCompact = /^[0-9a-f]+$/i.test(token) && token.length % 2 === 0
        ? Buffer.from(token, 'hex').toString('base64url')
        : Buffer.from(token, 'utf8').toString('base64url');
      list.unshift({
        token,
        code,
        role,
        branchId,
        displayName,
        username,
        email,
        uid: user.uid,
        hubUrl: hubPublicUrl(),
        createdAt: nowIso,
        createdBy: issuer.uid,
        expiresAt: new Date(expiresMs).toISOString(),
        usedAt: null,
        deviceId: null,
        tokenCompact,
        source: 'general_manager_device',
        issuedByUid: issuer.uid,
        issuedByDeviceId: issuer.deviceId,
        offline: true,
      });
      accepted.push({ code, role, branchId, uid: user.uid, expiresAt: new Date(expiresMs).toISOString() });
    }
    if (accepted.length) {
      store.pairingTokens = list.slice(0, 60);
      persistOfficeDbStoreSync();
      for (const a of accepted) {
        appendAuditEntry('pairing_code', 'ingest_from_general_manager_device', a.code, issuer.deviceId);
      }
    }
    return { accepted, duplicates, rejected };
  }

  /** هوية ثابتة للمكتب: بتتولد مرة وتفضل، وبيها التليفون يعرف إن الكود من مكتبه. */
  function officeIdentityId(): string {
    const store = ensureStoreInitialized();
    if ((store as any).officeId) return String((store as any).officeId);
    // قبل اختراع هوية جديدة: لو فيه ملف مخزن على القرص، الهوية موجودة فيه —
    // بنقراها ونستخدمها. هوية جديدة معناها إن التليفون شايف مكتب تاني.
    const fromDisk = readOfficeIdFromDisk();
    if (fromDisk) {
      (store as any).officeId = fromDisk;
      console.warn('[store] adopted the office identity from disk:', fromDisk);
      persistOfficeDbStoreSync();
      return fromDisk;
    }
    if (fs.existsSync(DB_STORAGE_PATH) || fs.existsSync(`${DB_STORAGE_PATH}.bak`)) {
      console.error('[store] REFUSED to mint a new office identity: a store file exists but carries no officeId');
      return '';
    }
    (store as any).officeId = `office_${crypto.randomBytes(6).toString('hex')}`;
    persistOfficeDbStoreSync();
    return String((store as any).officeId);
  }

  /** هوية المكتب من الملف على القرص أو من نسخته الاحتياطية. */
  function readOfficeIdFromDisk(): string {
    for (const file of [DB_STORAGE_PATH, `${DB_STORAGE_PATH}.bak`]) {
      try {
        if (!fs.existsSync(file)) continue;
        const parsed = JSON.parse(fs.readFileSync(file, 'utf-8'));
        const id = String(parsed?.officeId || '').trim();
        if (id) return id;
      } catch {
        /* الملف تالف: بنجرب اللي بعده */
      }
    }
    return '';
  }

  /** عنوان المكتب على الشبكة المحلية (أول عنوان غير داخلي وغير Tailscale). */
  function lanPairingAddress(portOverride?: number): string {
    const port = portOverride || PORT;
    for (const iface of Object.values(os.networkInterfaces())) {
      for (const info of iface || []) {
        if (!info || info.family !== 'IPv4' || info.internal) continue;
        if (isTailscaleIp(info.address)) continue;
        return `${info.address}:${port}`;
      }
    }
    return '';
  }

  function isTailscaleIp(address: string): boolean {
    const parts = String(address || '').split('.').map((n) => Number(n));
    if (parts.length !== 4 || parts.some((n) => !Number.isFinite(n))) return false;
    // نطاق Tailscale (CGNAT) 100.64.0.0/10
    return parts[0] === 100 && parts[1] >= 64 && parts[1] <= 127;
  }

  /** عنوان Tailscale للجهاز، لو الشبكة الخاصة شغالة. */
  function tailscaleAddress(portOverride?: number): string {
    const port = portOverride || PORT;
    for (const [name, iface] of Object.entries(os.networkInterfaces())) {
      for (const info of iface || []) {
        if (!info || info.family !== 'IPv4' || info.internal) continue;
        if (/tailscale/i.test(name) || isTailscaleIp(info.address)) return `${info.address}:${port}`;
      }
    }
    return '';
  }

  /** Every address a phone could use to reach this hub, best first, never 169.254. */
  function hubUrlCandidates(portOverride?: number): string[] {
    const store = ensureStoreInitialized();
    const netInfo = detectServerNetworkInterfaces();
    // منفذ واحد للربط: المنفذ اللي المكتب بيسمع عليه فعلًا. مش إعداد تاني في المخزن.
    const port = portOverride || PORT;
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

  function hubPublicUrl(portOverride?: number): string {
    const candidates = hubUrlCandidates(portOverride);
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
    let gm = users.find((u: any) => isFullAccessRole(u.role));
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
      if (!profile || !isFullAccessRole(profile.role)) {
        return res.status(403).json({ success: false, error: 'FORBIDDEN', message: 'ربط الأجهزة بالحسابات من المكتب الرئيسي أو المدير العام.' });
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

  // إصلاح صريح لهوية المكتب: من جهاز المكتب نفسه بس، وبس لو المخزن فعلاً مفيهوش
  // هوية. مفيش اختراع تلقائي في أي مسار تاني — ده الطريق المعلن الوحيد.
  // حالة هوية المكتب: قراءة بس — عشان الشاشة تعرف من أول تحميل إن الهوية
  // ناقصة وتوري طريق الإصلاح، بدل ما تنتظر محاولة فاشلة.
  app.get('/api/office/identity', (req, res) => {
    if (!isLoopbackRequest(req)) {
      return res.status(403).json({ success: false, error: 'OFFICE_ONLY' });
    }
    const current = String((ensureStoreInitialized() as any).officeId || '');
    const onDisk = current || readOfficeIdFromDisk();
    return res.json({
      success: true,
      officeId: onDisk,
      missing: !onDisk,
      storeLoadSource,
      storePath: DB_STORAGE_PATH,
    });
  });

  app.post('/api/office/identity', (req, res) => {
    if (!isLoopbackRequest(req)) {
      return res.status(403).json({
        success: false,
        error: 'OFFICE_ONLY',
        message: 'تثبيت هوية المكتب من جهاز المكتب نفسه بس.',
      });
    }
    if (storeLoadSource === 'failed') {
      return res.status(409).json({
        success: false,
        error: 'STORE_NOT_LOADED',
        message: 'المخزن اللي على القرص ما اتحمّلش — رجّع نسخة أول، وبعدها نثبّت الهوية.',
      });
    }
    const store = ensureStoreInitialized();
    if ((store as any).officeId) {
      return res.json({ success: true, officeId: String((store as any).officeId), created: false });
    }
    const minted = `office_${crypto.randomBytes(6).toString('hex')}`;
    (store as any).officeId = minted;
    const persisted = persistOfficeDbStoreSync();
    console.warn('[store] office identity minted by explicit office request:', minted, 'persisted:', persisted);
    return res.json({ success: true, officeId: minted, created: true, persisted });
  });

  app.post('/api/access/pairing-token', async (req, res) => {
    try {
      const { profile } = hubActorOf(req);
      // ترتيب السلطة: رموز الربط للمكتب الرئيسي أو جهاز المدير العام بس.
      // مدير الفرع والمحامي المساعد مالهمش رموز ربط خالص.
      const isPairingIssuer = Boolean(profile && isFullAccessRole(profile.role));
      // الاستثناء هو هوية واجهة المكتب، مش أي اتصال محلي.
      if (!isPairingIssuer && !isOfficeUiRequest(req)) {
        return res.status(403).json({
          success: false,
          error: 'PAIRING_REQUIRES_GENERAL_MANAGER',
          message: 'إصدار رموز الربط للمدير العام أو المكتب الرئيسي فقط.',
        });
      }
      // أثناء تعطيل الربط مفيش أكواد جديدة: صدور كود بيوعد بربط مش مسموح.
      // الأكواد اللي اتولدت قبل التعطيل ما بتتلغيش، وصلاحيتها زي ما هي.
      if (ensureStoreInitialized().meshConfig?.allowNewPairing === false) {
        return res.status(403).json({
          success: false,
          error: 'PAIRING_DISABLED',
          message: 'إصدار رموز ربط جديدة متوقف من إعدادات المكتب. الأكواد القديمة لسه صالحة.',
        });
      }
      const body = (req.body || {}) as any;
      const store = ensureStoreInitialized();
      const users = hubUsersStore();
      const wantedUid = String(body.uid || '').trim();
      const wantedEmail = String(body.email || '').trim().toLowerCase();
      const wantedUsername = String(body.username || '').trim().toLowerCase();
      const account = wantedUid
        ? users.find((u: any) => u.uid === wantedUid)
        : wantedUsername
        ? users.find((u: any) => String(u.username || '').toLowerCase() === wantedUsername)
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
      const list = hubPairingTokens();
      // المنفذ الحقيقي اللي الطلب وصل عليه — مش ثابت مكتوب. لو المكتب اشتغل
      // على منفذ تاني (3000 مشغول)، الـQR لازم يحمل الرقم اللي بيسمع عليه فعلًا.
      const boundPort = Number(req.socket.localPort) || PORT;
      const hubUrl = String(body.hubUrl || '').trim() || hubPublicUrl(boundPort);
      const entry = {
        token: crypto.randomBytes(24).toString('hex'),
        code: makePairCode(list),
        role,
        branchId: String((account && account.branchId) || body.branchId || 'main'),
        displayName: String((account && account.displayName) || body.displayName || '').trim(),
        username: String((account && account.username) || wantedUsername || '').trim().toLowerCase(),
        email: String((account && account.email) || wantedEmail || '').trim().toLowerCase(),
        uid: (account && account.uid) || '',
        hubUrl,
        createdAt: new Date().toISOString(),
        createdBy: String(profile?.uid || ''),
        expiresAt: new Date(Date.now() + PAIRING_TTL_MS).toISOString(),
        usedAt: null,
        deviceId: null,
        tokenCompact: '',
      };
      // بنحتفظ بالمنتهي كمان (بحد 20): لو المستخدم مسح رمز قديم، الرسالة لازم
      // تقول «انتهت صلاحيته» مش «الرمز غير صحيح» — الاتنين مشكلة واحدة عنده.
      store.pairingTokens = [
        entry,
        ...list.filter((t: any) => t && !t.usedAt),
      ].slice(0, 20);
      persistOfficeDbStoreSync();

      // The QR carries the same facts with a compact token (base64url of the same
      // 24 random bytes): fewer modules means it still scans after WhatsApp or a
      // camera shrinks the picture.
      const candidates = [hubUrl, ...hubUrlCandidates(boundPort).filter((url) => url !== hubUrl)];
      const compactToken = Buffer.from(entry.token, 'hex').toString('base64url');
      entry.tokenCompact = compactToken;
      // هوية المكتب شرط للكود: من غيرها التليفون مش هيعرف إن الكود من مكتبه.
      const officeIdForQr = officeIdentityId();
      if (!officeIdForQr) {
        return res.status(409).json({
          success: false,
          error: 'OFFICE_IDENTITY_MISSING',
          message: 'هوية المكتب مش موجودة في المخزن اللي على القرص، والبرنامج مش هيخترع هوية جديدة وفيه بيانات. راجع hub.log.',
        });
      }
      const payload = {
        proto: 'legalai-pair-v1',
        // كل حاجة الجهاز محتاجها للربط، من غير كتابة حرف.
        hub: hubUrl,
        lan: lanPairingAddress(boundPort),
        tailscale: tailscaleAddress(boundPort),
        officeId: officeIdForQr,
        ...(candidates.length > 1 ? { hubCandidates: candidates } : {}),
        token: compactToken,
        code: entry.code,
        role: entry.role,
        branchId: entry.branchId,
        // اسم صاحب المكتب مش في الـQR: الجهاز بياخده من رد الربط نفسه
        // (profile.displayName)، والـQR بيفضل ASCII خالص عشان أي قارئ يفكه.
        expiresAt: entry.expiresAt,
      };
      const qrDataUrl = await buildDeviceQr(payload, { margin: 3, scale: 14 });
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
      return sendServerError(res, err);
    }
  });

  app.get('/api/access/pairing-tokens', (req, res) => {
    const { profile } = hubActorOf(req);
    // أكواد الربط سلطة إصدار: واجهة المكتب الموثقة أو حساب كامل الصلاحية.
    // اللوب-باك لوحده مبقاش دليل — أي عملية محلية كانت بتقرا الأكواد الحية.
    const canPair = Boolean(profile && isFullAccessRole(profile.role)) || isOfficeUiRequest(req);
    if (!canPair) {
      return res.status(403).json({ success: false, error: 'PAIRING_REQUIRES_GENERAL_MANAGER', message: 'رموز الربط للمدير العام أو المكتب الرئيسي فقط.' });
    }
    const active = hubPairingTokens()
      .filter((t: any) => t && !t.usedAt && Date.parse(t.expiresAt) > Date.now())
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
    const canPair = Boolean(profile && isFullAccessRole(profile.role));
    if (!canPair) {
      return res.status(403).json({ success: false, error: 'FORBIDDEN', message: 'رموز الربط للمدير العام أو المكتب الرئيسي.' });
    }
    const store = ensureStoreInitialized();
    const code = String(req.params.code || '').toUpperCase();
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
      // مفتاح الربط بيقفل المسارين مع بعض: مفيش اقتران جديد ولو الجهاز معاه كود
      // صالح. الفحص قبل أي استهلاك للكود وقبل إنشاء الجهاز وقبل إصدار التوكن،
      // والأكواد الصادرة قبل التعطيل ما بتتلغيش وبتفضل بصلاحيتها.
      if (ensureStoreInitialized().meshConfig?.allowNewPairing === false) {
        return res.status(403).json({
          success: false,
          error: 'PAIRING_DISABLED',
          message: 'إقران أجهزة جديدة متوقف من إعدادات المكتب. الأكواد الصادرة قبل التعطيل لسه صالحة وبتشتغل لما الربط يرجع.',
        });
      }
      const token = String(body.token || '').trim();
      const code = String(body.code || '').trim().toUpperCase();
      if (!token && !code) {
        return res.status(400).json({ success: false, error: 'PAIRING_REQUIRED', message: 'امسح رمز الربط من جهاز المكتب أو اكتب الكود.' });
      }
      // رمز مش على شكله أصلاً (حروف زيادة، رموز، طول غلط): بيتقال بالنص إنه
      // مش صالح، بدل ما يدور في القائمة ويطلع «مش موجود» كأنه رمز حقيقي ضاع.
      if (!token && code && !/^[A-Z0-9]{3}-[A-Z0-9]{3}$/.test(code) && !/^P[0-9A-F]{6}$/.test(code)) {
        return res.status(400).json({ success: false, error: 'BAD_CODE', message: 'شكل رمز الربط غير صحيح. الرمز ستة حروف وأرقام بالشكل ABC-123.' });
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
      // المكتب أولاً: رمز صادر من جهاز المدير العام ما بيعيدش تفعيل جهاز فصله
      // المكتب. إعادة التفعيل محتاجة رمز صادر من المكتب نفسه.
      if (wasRevoked && String(entry.source || '') === 'general_manager_device') {
        return res.status(403).json({
          success: false,
          error: 'PAIRING_REVOKED_BY_OFFICE',
          message: 'الجهاز ده فصله المكتب الرئيسي. إعادة ربطه برمز من المكتب نفسه، مش من جهاز.',
        });
      }

      const users = hubUsersStore();
      const email = String(entry.email || '').trim().toLowerCase();
      const entryUid = String(entry.uid || '').trim();
      const entryUsername = String(entry.username || '').trim().toLowerCase();
      let user = entryUid
        ? users.find((u: any) => u.uid === entryUid)
        : entryUsername
        ? users.find((u: any) => String(u.username || '').toLowerCase() === entryUsername)
        : email
        ? users.find((u: any) => String(u.email || '').toLowerCase() === email)
        : users.find((u: any) => Array.isArray(u.deviceIds) && u.deviceIds.includes(deviceId));
      const nowIso = new Date().toISOString();
      let reenabled = false;
      if (!user) {
        user = {
          uid: `user_${crypto.randomBytes(4).toString('hex')}`,
          username: entryUsername,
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
        // حساب موجود: الربط يضيف الجهاز ولا يغيّر الدور أو الفرع.
        // الحالة الوحيدة اللي بتتغير: حساب موقوف. رمز الربط الجديد إذن صريح من
        // المكتب، فالربط بيفعّله تاني وبيقول إنه كان موقوف (وإلا الجهاز يفضل
        // «موقوف» للأبد بعد ما المكتب يديه رمز جديد).
        if (user.disabled) {
          user.disabled = false;
          user.updatedAt = nowIso;
          reenabled = true;
        }
        if (!user.displayName && entry.displayName) user.displayName = entry.displayName;
        if (!user.email && email) user.email = email;
        const ids = Array.isArray(user.deviceIds) ? user.deviceIds.filter((id: string) => id !== deviceId) : [];
        ids.push(deviceId);
        user.deviceIds = ids;
        user.updatedAt = nowIso;
      }

      // توكن المزامنة لهذا الجهاز: هو ما يجعل الإلغاء ممكناً.
      const store = ensureStoreInitialized();
      // التوكن بيحمل الدور والفرع ورقم القناة — المصدر الوحيد للتلاتة.
      const authToken = mintDeviceToken({
        deviceId,
        uid: String(user.uid || ''),
        role: String(user.role || ''),
        branchId: String(user.branchId || 'main'),
      });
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
      appendAuditEntry('device_pairing', reenabled ? 'pair_and_reenable' : wasRevoked ? 'repair_after_revoke' : 'pair', deviceId, 'qr');

      return res.json({
        success: true,
        deviceToken: authToken,
        hubUrl: entry.hubUrl || hubPublicUrl(),
        profile: publicUser(user),
      });
    } catch (err: any) {
      return sendServerError(res, err);
    }
  });

  // إلغاء ربط جهاز: يفكّ الارتباط بالحساب ويوقف توكنه.
  app.delete('/api/access/devices/:deviceId', (req, res) => {
    const { profile } = hubActorOf(req);
    const canPair = Boolean(profile && isFullAccessRole(profile.role));
    // الجهاز نفسه يقدر يفصل ربطه (المستخدم بيضغط «فصل الربط» على التليفون)،
    // مش بس المدير العام ومدير الفرع.
    const isSelfUnpair =
      Boolean(profile) && reqDeviceId(req) === String(req.params.deviceId || '').trim();
    if (!canPair && !isSelfUnpair) {
      return res.status(403).json({ success: false, error: 'FORBIDDEN', message: 'إلغاء ربط الأجهزة للمدير العام أو المكتب الرئيسي.' });
    }
    const store = ensureStoreInitialized();
    const deviceId = String(req.params.deviceId || '').trim();
    if (!deviceId) return res.status(400).json({ success: false, error: 'DEVICE_ID_REQUIRED' });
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
  // ---------- قائمة التعارضات: المدير العام هو من يحسم ----------
  app.get('/api/access/conflicts', (req, res) => {
    if (!requireFullAccess(req, res)) return;
    const store = ensureStoreInitialized();
    const conflicts = Array.isArray(store.pendingConflicts) ? store.pendingConflicts : [];
    return res.json({ success: true, conflicts });
  });

  app.post('/api/access/conflicts/resolve', (req, res) => {
    const profile = requireFullAccess(req, res);
    if (!profile) return;
    const { deviceId } = hubActorOf(req);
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
          office_id: officeIdentityId(),
          office_name: cfg.officeName || OFFICE_NAME_FROM_SETUP,
          timestamp: new Date().toISOString(),
        });
      }
    }

    res.json({
      status: 'online',
      authorized: true,
      access_status: 'active',
      proto: 'legalai-mesh-v1',
      office_id: officeIdentityId(),
      office_name: cfg.officeName || OFFICE_NAME_FROM_SETUP,
      mesh_ip: cfg.meshIp || netInfo.dedicatedMeshIp || netInfo.meshIp || '',
      port: cfg.port || 5050,
      proxy_port: PORT,
      require_approval: cfg.requireApproval !== false,
      timestamp: new Date().toISOString(),
    });
  });

  // Local/Office synchronization store with persistent disk backup
  const DB_STORAGE_PATH = path.join(DATA_DIR, '.office_sync_db.json');
  let officeDbStore: any = null;

  // قفل المخزن على قرص المكتب: المفتاح بييجي من الغلاف (ويندوز بيحتفظ بيه
  // مربوط بحساب المستخدم)، والمخزن نفسه AES-256-GCM. مفيش كلمة سر على فتح
  // البرنامج — البرنامج بيفتح عادي، والملف مش مقروء لو حد نسخ المجلد.
  const STORE_SEAL_KEY_HEX = String(process.env.LEGALAI_STORE_KEY || '').trim();
  const STORE_SEAL_KEY = /^[a-fA-F0-9]{64}$/.test(STORE_SEAL_KEY_HEX)
    ? Buffer.from(STORE_SEAL_KEY_HEX, 'hex')
    : null;
  // الغلاف بيقول إن القفل إلزامي: لو المفتاح مش وصل، البرنامج ما يفتحش مخزن مكشوف.
  const STORE_SEAL_REQUIRED = String(process.env.LEGALAI_REQUIRE_SEALED_STORE || '') === '1';
  if (STORE_SEAL_REQUIRED && !STORE_SEAL_KEY) {
    throw new Error('الغلاف ما بعتش مفتاح قفل المخزن — مش بنفتح مخزن مكشوف.');
  }
  const isSealedStoreText = (raw: string) => raw.trimStart().startsWith('{"sealed"');
  function sealStorePayload(plain: string): string {
    if (!STORE_SEAL_KEY) return plain;
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', STORE_SEAL_KEY, iv);
    const data = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
    return JSON.stringify({
      sealed: 'v1',
      iv: iv.toString('base64'),
      tag: cipher.getAuthTag().toString('base64'),
      data: data.toString('base64'),
    });
  }
  function openStoreText(raw: string): string {
    if (!isSealedStoreText(raw)) {
      if (STORE_SEAL_REQUIRED) throw new Error('المخزن اللي على القرص مش مقفول.');
      return raw;
    }
    if (!STORE_SEAL_KEY) throw new Error('المخزن مقفول ومفتاحه مش موجود على الجهاز.');
    let box: any;
    try {
      box = JSON.parse(raw);
    } catch {
      throw new Error('المخزن المقفول تالف: مش قادر أقرا محتواه.');
    }
    const decipher = crypto.createDecipheriv('aes-256-gcm', STORE_SEAL_KEY, Buffer.from(String(box.iv), 'base64'));
    decipher.setAuthTag(Buffer.from(String(box.tag), 'base64'));
    return Buffer.concat([
      decipher.update(Buffer.from(String(box.data), 'base64')),
      decipher.final(),
    ]).toString('utf8');
  }

  // قفل المخزن اللي كان مكشوف: لو الملف موجود مش مقفول والمفتاح إلزامي،
  // بنقفله في مكانه بالترتيب ده بالظبط — قفل، قراءة تانية من نفس القارئ،
  // وبعد ما التأكد ينجح بنشيل الملف المكشوف. لو أي خطوة فشلت، الملف الأصلي
  // بيفضل زي ما هو والبرنامج بيرفض يقوم — مش بنسيب مخزن نصه مقفول.
  if (STORE_SEAL_KEY && STORE_SEAL_REQUIRED && fs.existsSync(DB_STORAGE_PATH)) {
    try {
      const raw = fs.readFileSync(DB_STORAGE_PATH, 'utf-8');
      if (!isSealedStoreText(raw)) {
        const plain = raw;
        JSON.parse(plain);
        const tmp = `${DB_STORAGE_PATH}.seal-${process.pid}`;
        fs.writeFileSync(tmp, sealStorePayload(plain), { mode: 0o600 });
        const back = openStoreText(fs.readFileSync(tmp, 'utf-8'));
        if (back !== plain) {
          fs.rmSync(tmp, { force: true });
          throw new Error('المخزن المقفول ما رجعش زي الأصل — الملف المكشوف زي ما هو.');
        }
        // التأكد نجح: الاستبدال الذرّي بيشيل الملف المكشوف في نفس اللحظة.
        fs.renameSync(tmp, DB_STORAGE_PATH);
        console.log('[store] sealed the plain store in place (verified before replacing)');
      }
    } catch (err) {
      throw new Error(`قفل المخزن فشل: ${String((err as Error)?.message || err)} — البرنامج مش هيفتح على مخزن نصه مقفول.`);
    }
  }

  // التحميل: الملف الأساسي، وبعده النسخة الاحتياطية .bak. الملف التالف بيتحفظ
  // باسمه جانبًا بدل ما يتمسح — عطل واحد في الملف مش معناه ضياع المكتب.
  // مصدر المخزن اللي في الذاكرة: ملف سليم، نسخة احتياطية، جديد، أو فشل تحميل.
  // أي كتابة على القرص لازم تعرف الإجابة دي — مخزن ما اتحمّلش مايتكتبش فوق مخزن موجود.
  let storeLoadSource: 'loaded' | 'recovered' | 'fresh' | 'failed' = 'fresh';
  // قياس قراءة المخزن: مسار واحد ثابت، مش بحث في مجلدات. بنسجّل الحجم والزمن.
  const storeLoadStartedAt = Date.now();
  try {
    if (fs.existsSync(DB_STORAGE_PATH)) {
      const saved = openStoreText(fs.readFileSync(DB_STORAGE_PATH, 'utf-8'));
      officeDbStore = JSON.parse(saved);
      storeLoadSource = 'loaded';
      console.log('✅ Loaded persistent office sync DB from disk:', officeDbStore?.updated_at);
    }
  } catch (err) {
    console.warn('[store] main db unreadable:', String(err));
    try {
      const bakPath = `${DB_STORAGE_PATH}.bak`;
      if (fs.existsSync(bakPath)) {
        officeDbStore = JSON.parse(openStoreText(fs.readFileSync(bakPath, 'utf-8')));
        storeLoadSource = 'recovered';
        console.warn('[store] recovered from .bak backup');
      }
    } catch (bakErr) {
      console.warn('[store] backup unreadable too:', String(bakErr));
    }
    try {
      const quarantine = `${DB_STORAGE_PATH}.corrupt-${Date.now()}`;
      fs.renameSync(DB_STORAGE_PATH, quarantine);
      console.warn('[store] corrupt db kept aside at', quarantine);
    } catch {
      /* مش قادرين ننقل الملف: بنكمّل، والتحذير اتكتب فوق */
    }
    // ملف موجود واتنين ما اتحمّلوش: الحالة دي بتقفل الكتابة خالص، عشان مخزن
    // فاضي في الذاكرة ما يكتبش فوق ملف فيه شغل المحامي.
    if (storeLoadSource !== 'recovered') storeLoadSource = 'failed';
  }

  /** عدد السجلات في مخزن (أي مجموعة). */
  const countStoreRows = (store: any): number => {
    if (!store || typeof store !== 'object') return 0;
    let total = 0;
    for (const key of ['clients', 'cases', 'sessions', 'documents', 'notes', 'financeTransactions', 'executions', 'borrowings', 'archive', 'audio_notes', 'reviewCases']) {
      if (Array.isArray(store[key])) total += store[key].length;
    }
    return total;
  };
  const storeRowsAtBoot = countStoreRows(officeDbStore);
  // سطر واحد عند كل تشغيل: المسار، مصدر المخزن، هوية المكتب، والعدد من كل نوع.
  // ده اللي بيخلي «البيانات رجعت فاضية» حالة معروفة من اللوج بدل تخمين.
  try {
    const countOf = (key: string) => (Array.isArray((officeDbStore as any)?.[key]) ? (officeDbStore as any)[key].length : 0);
    console.log(
      '[store] boot',
      JSON.stringify({
        path: DB_STORAGE_PATH,
        source: storeLoadSource,
        sizeBytes: (() => { try { return fs.statSync(DB_STORAGE_PATH).size; } catch { return -1; } })(),
        loadMs: Date.now() - storeLoadStartedAt,
        // هوية المكتب: ممكن تكون في officeId أو في meshConfig.officeId (بتتولد أول ربط).
        // بنطبع الفعّالة، وبنقول صريح لو لسه مفيش هوية.
        officeId: String((officeDbStore as any)?.officeId || (officeDbStore as any)?.meshConfig?.officeId || ''),
        officeIdSource: (officeDbStore as any)?.officeId ? 'store' : ((officeDbStore as any)?.meshConfig?.officeId ? 'meshConfig' : 'none'),
        clients: countOf('clients'),
        cases: countOf('cases'),
        sessions: countOf('sessions'),
        documents: countOf('documents'),
        notes: countOf('notes'),
        finance: countOf('financeTransactions'),
        rows: storeRowsAtBoot,
      })
    );
  } catch {
    /* اللوج مايكسرش التشغيل */
  }

  // طابور الاعتماد اتشال من البرنامج. أي سجل قديم متطبع `pending_review` من
  // إصدار سابق بيتحوّل «معتمد» مرة واحدة عند الإقلاع، وإلا كان بيفضل مخفي
  // للأبد لأن السحب بيرمي الحالة دي (server.ts:2883). اللي المكتب حسمه
  // (`approved` / `rejected`) ما بيتلمسش.
  if (officeDbStore && typeof officeDbStore === 'object') {
    let released = 0;
    for (const key of ['clients', 'cases', 'sessions', 'hearings', 'documents', 'notes', 'financeTransactions', 'executions', 'borrowings', 'archive', 'audio_notes', 'reviewCases']) {
      const list = (officeDbStore as any)[key];
      if (!Array.isArray(list)) continue;
      for (const row of list) {
        if (row && row.approval_status === 'pending_review') {
          row.approval_status = 'approved';
          released += 1;
        }
      }
    }
    if (Array.isArray((officeDbStore as any).pendingApprovals) && (officeDbStore as any).pendingApprovals.length) {
      const open = (officeDbStore as any).pendingApprovals.filter((i: any) => i && i.status === 'pending_review').length;
      (officeDbStore as any).pendingApprovals = [];
      if (open > 0) console.log('[store] released pending approvals:', open);
    }
    if (released > 0) console.log('[store] released pending records:', released);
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

  // ── المستندات: من يقدر يشوف مستند معين؟ ────────────────────────────
  // نفس قاعدة الصف: المكتب والمدير العام بيشوفوا كل حاجة، مدير الفرع فرعه،
  // والمحامي المساعد مستنده هو أو مستند قضية مسندة له. البايتات بتتحمي بنفس
  // القاعدة، مش بملكية التحويل بس.
  function deviceMaySeeDocument(profile: any, deviceRow: any, docRow: any): boolean {
    if (!docRow) return false;
    const role = String(profile?.role || deviceRow?.role || '');
    if (isFullAccessRole(role)) return true;
    const docBranch = String(docRow.branchId || 'main');
    const myBranch = String(profile?.branchId || deviceRow?.branchId || 'main');
    if (role === 'assistant_lawyer') {
      if (docBranch !== myBranch) return false;
      const uid = String(profile?.uid || deviceRow?.uid || '');
      const owner = String(docRow.created_by_uid || docRow.uploaded_by_uid || docRow.ownerUid || '');
      if (uid && owner && owner === uid) return true;
      const caseId = String(docRow.caseId || docRow.case_id || '');
      if (caseId) {
        const store = ensureStoreInitialized();
        const theCase = (Array.isArray(store.cases) ? store.cases : []).find((c: any) => String(c?.id || '') === caseId);
        const assigned = String(theCase?.assigned_to || theCase?.lawyerId || theCase?.lawyer_id || '');
        if (assigned && assigned === uid) return true;
      }
      return false;
    }
    return false;
  }

  function documentRowFor(store: any, collection: string, recordId: string): any {
    const list = Array.isArray(store?.[collection]) ? store[collection] : [];
    return list.find((r: any) => String(r?.id || '') === String(recordId || '')) || null;
  }

  // فهرس التحويلات بيتحفظ على القرص: بعد إعادة تشغيل البرنامج المكتب لسه
  // بيملك بايتات الملفات الكبيرة، مش بيضيعها مع الذاكرة.
  const TRANSFER_INDEX_PATH = path.join(DATA_DIR, 'web_transfers.json');
  function persistTransferIndex(): void {
    try {
      const rows = Array.from(webDownloadTransfers.entries()).map(([id, entry]) => [id, entry]);
      const tmp = `${TRANSFER_INDEX_PATH}.tmp-${process.pid}`;
      fs.writeFileSync(tmp, JSON.stringify(rows), 'utf-8');
      fs.renameSync(tmp, TRANSFER_INDEX_PATH);
    } catch { /* الفهرس إضافة، مش شرط للتحميل */ }
  }
  function loadTransferIndex(): void {
    try {
      if (!fs.existsSync(TRANSFER_INDEX_PATH)) return;
      const rows = JSON.parse(fs.readFileSync(TRANSFER_INDEX_PATH, 'utf-8'));
      if (!Array.isArray(rows)) return;
      for (const pair of rows) {
        if (!Array.isArray(pair) || pair.length !== 2) continue;
        const [id, entry] = pair;
        if (!entry || typeof entry !== 'object') continue;
        if (entry.file_path && !fs.existsSync(String(entry.file_path))) continue;
        webDownloadTransfers.set(String(id), entry);
      }
    } catch { /* فهرس تالف: بنبدأ فاضي */ }
  }
  function dropTransferBytes(transferId: string): void {
    const entry = webDownloadTransfers.get(transferId);
    webDownloadTransfers.delete(transferId);
    if (entry?.file_path) {
      try { fs.rmSync(String(entry.file_path), { force: true }); } catch { /* best effort */ }
    }
    persistTransferIndex();
  }
  // بعد أي حذف/دمج: أي تحويل مستنده اتشال أو اتحذف، بايتاته بتتشال معاه.
  function sweepDocumentTransfers(): void {
    const store = ensureStoreInitialized();
    let changed = false;
    for (const [id, entry] of Array.from(webDownloadTransfers.entries())) {
      const doc = documentRowFor(store, String(entry.collection || 'documents'), String(entry.record_id || ''));
      const gone = !doc || doc.isDeleted === true || doc.is_deleted === true;
      if (!gone) continue;
      webDownloadTransfers.delete(id);
      try { fs.rmSync(String(entry.file_path || ''), { force: true }); } catch { /* best effort */ }
      changed = true;
    }
    if (changed) persistTransferIndex();
  }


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
            collection,
            record_id: String(uuid || ''),
            branchId: String(record.branchId || ''),
            owner_uid: String(record.created_by_uid || record.uploaded_by_uid || ''),
            size_bytes: stat.size,
            sha256: sha,
            chunk_size: WEB_FILE_TRANSFER_CHUNK_BYTES,
            chunk_count: chunkHashes.length,
            chunk_hashes: chunkHashes,
            expires_at: Date.now() + 24 * 60 * 60 * 1000,
          });
          persistTransferIndex();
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
            deletedAt: deletionStamp(item) || now,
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
      let desktopType = tomb && typeof tomb === 'object' ? String(tomb.type || '') : '';
      // طمبستون قديم بلا نوع (أو نوعه 'record'): بنعرف نوعه من مكانه في المخزن،
      // وإلا الحذف بيتشال قبل ما يوصل الجهاز — والتليفون يفضل معاه السجل.
      if (!desktopType || desktopType === 'record') {
        const where = ([
          ['clients', 'client'], ['cases', 'case'], ['sessions', 'session'], ['hearings', 'session'],
          ['documents', 'document'], ['notes', 'note'], ['archive', 'archive'],
          ['executions', 'execution'], ['borrowings', 'borrow'],
        ] as Array<[string, string]>).find(
          ([collection]) => Array.isArray(store?.[collection]) && store[collection].some((r: any) => String(r?.id) === String(id))
        );
        if (where) desktopType = where[1];
      }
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
            : deletionStamp(rawVal);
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
            : deletionStamp(rawVal);
        recordTs(id, ts);
      }
    }

    for (const key of STORE_COLLECTION_KEYS) {
      const list = store?.[key];
      if (!Array.isArray(list)) continue;
      for (const rec of list) {
        if (rec && rec.id && (rec.isDeleted === true || rec.is_deleted === true)) {
          recordTs(String(rec.id), deletionStamp(rec) || Date.now());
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
          ? deletionStamp(rawVal)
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
      // سجل المكتب ما شافهوش خالص، والحذف جاي بنوعه الصريح (من دفتر الحذف
      // المطبوع): بنسجّل الطمبستون على طول — قرار صاحب المكتب (20 ديسمبر).
      // الحذف اللي مش حامل نوعه ما بيسجّلش طمبستون لسجل مش موجود، عشان جهاز
      // ما يقدرش يزوّر حذف على سجل مش بتاعه.
      const typedHint = inferredType && String(inferredType).toLowerCase() !== 'record';
      if (!hintedKeys && targetKeys.length !== 1 && !typedHint) continue;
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


  // API Route: Get / Pull Synced Office Data (for Mobile & Desktop)
  app.get('/api/sync', async (req, res) => {
    const callerAuth = checkSyncCallerAuth(req);
    // مفيش توكن خالص: لازم تكون واجهة المكتب نفسها (سر محلي/كوكي)، وإلا رفض مسمّى.
    // قبل كده أي طالب من غير هوية كان بيقرا كل سجلات المكتب.
    if (!callerAuth) {
      const actor = (req as any).legalaiActor;
      if (!actor || actor.source !== 'office') {
        return res.status(401).json({
          success: false,
          error: 'SYNC_AUTH_REQUIRED',
          message: 'المزامنة محتاجة توكن جهاز مربوط أو واجهة المكتب. مفيش قراءة من غير هوية.',
        });
      }
    }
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
    // المخزن اللي على القرص ما اتحمّلش: مفيش خدمة «مكتب فاضي» كأنه الحقيقة.
    // قبل كده كنا بنبني مخزن فاضي في الذاكرة ونخدمه للأجهزة، فأي جهاز يسحب في
    // الحالة دي يشوف مكتب فاضي — وده أخطر من إن السحب يفشل.
    if (storeLoadSource === 'failed') {
      return res.status(503).json({
        success: false,
        error: 'STORE_NOT_LOADED',
        message: 'مخزن المكتب على القرص ما اتحمّلش، فمفيش قراءة ولا كتابة. المسار: ' + DB_STORAGE_PATH,
        storePath: DB_STORAGE_PATH,
      });
    }
    const store = ensureStoreInitialized();
    // سطر لكل قراءة: مين طلب، وبإيه، ورجع له كام صف. ده اللي بيبان في hub.log
    // عشان «الشاشة فاضية والمخزن فيه ١٤١ صف» تبقى حالة معروفة مش تخمين.
    try {
      const actor = (req as any).legalaiActor;
      console.log(
        '[sync] read',
        JSON.stringify({
          source: actor?.source || 'none',
          deviceId: actor?.deviceId || String(req.headers['x-legalai-device-id'] || ''),
          role: actor?.profile?.role || '',
          clients: Array.isArray((store as any)?.clients) ? (store as any).clients.length : 0,
          cases: Array.isArray((store as any)?.cases) ? (store as any).cases.length : 0,
        })
      );
    } catch {
      /* اللوج مايكسرش القراءة */
    }
    // جهاز مربوط = عنده توكن. مفيش خطاف بيخلّي طلب محلي يبان كجهاز: ده كان
    // باب اختبار سايب على المسار الحقيقي.
    const isMobileCaller = Boolean(callerAuth);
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
      return entityAliasesOf(expectedType).includes(actual);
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
    // المستندات: ملكية المستند بتتحسب على السيرفر قبل الإرسال.
    const documentReaderProfile: any = (req as any).legalaiActor?.profile || null;
    const documentReaderDevice: any = (req as any).legalaiActor?.device || null;
    const documentReaderSeesAll = !documentReaderProfile || isFullAccessRole(documentReaderProfile.role);
    const documentsList = filterSince(
      sortByUpdatedDesc(
        (Array.isArray(store.documents) ? store.documents : [])
          .filter((d: any) => isAllowed(d, 'document') && d.syncWithMobile !== false)
          .filter((d: any) => documentReaderSeesAll || deviceMaySeeDocument(documentReaderProfile, documentReaderDevice, d))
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
    // المصروف الميداني مش مالية مكتب: صاحبه بياخده حتى لو المالية مقفولة عليه.
    const fieldExpenseReaderUid = isMobileCaller && !isFullAccessRole(callerRoleOf(req)) ? callerUidOf(req) : '';
    const fieldExpensesForOffice = filterSince(
      sortByUpdatedDesc(
        (Array.isArray(store.financeTransactions) ? store.financeTransactions : [])
          .filter((r: any) => isAllowed(r, 'expense') ||
            (fieldExpenseReaderUid && isFieldFinanceRow(r) &&
              String(r.created_by_uid || r.created_by || '') === fieldExpenseReaderUid))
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

    // قضايا قيد الاطلاع بتتوزّع بالاسم: المحامي بياخد القضايا المخصصة له بس،
    // والفلترة هنا على السيرفر — يعني ملفات زميله مش بتوصل جهازه أصلاً، مش
    // إنها بتوصل وتتخفي في الشاشة. المدير العام ومدير الفرع بيشوفوا الكل
    // (مدير الفرع جوه نطاق فرعه زي باقي السجلات).
    const reviewCaseReaderRole = String((hubActorOf(req).profile as any)?.role || callerRoleOf(req) || '');
    const reviewCaseReaderUid = callerUidOf(req);
    const reviewCaseSeesAll = isFullAccessRole(reviewCaseReaderRole) || isLoopbackRequest(req);
    const reviewCasesForReader = reviewCaseSeesAll
      ? reviewCasesList
      : reviewCasesList.filter((row: any) => {
          const assigned = Array.isArray(row?.assigned_to) ? row.assigned_to : [];
          return assigned.some((a: any) => String((a && (a.uid || a.id)) || a || '') === reviewCaseReaderUid);
        });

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
    // مدير الفرع: مالية فرعه بس. فلوس الفروع بتتجمّع في مالية المكتب، لكن
    // اللي بيروح له هو صفوف فرعه هو — مش صفوف المكتب الرئيسي ولا فروع تانية.
    const readerSeesFinance = !callerAuth || canReadOfficeFinance(readerProfile);
    const financeRowsForReader = readerSeesFinance
      ? (Array.isArray(store.financeTransactions) ? store.financeTransactions : [])
        .filter((row: any) => isMainOfficeActor(req) || !isFieldFinanceRow(row))
      : [];
    const officeFinanceForReader = sortByUpdatedDesc(financeRowsForReader.filter((r: any) => isAllowed(r, 'expense')));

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
      ...(fieldExpensesForOffice.length > 0 || !isMobileCaller
        ? {
            fieldExpenses: wire('field_expense', fieldExpensesForOffice),
            deleted_field_expenses: deletedFieldExpensesForOffice,
          }
        : { fieldExpenses: [], deleted_field_expenses: deletedFieldExpensesForOffice }),
      reviewCases: reviewCasesForReader,
      ...(readerSeesFinance ? { financeTransactions: officeFinanceForReader } : {}),
      ...deletedBuckets,
      deletedIds: deletedBuckets.deletedIds,
      tombstones: deletedBuckets.tombstones,
      updated_at: store.updated_at || new Date().toISOString(),
    };

    // السحب مقيّد بالفرع على السيرفر نفسه: مدير الفرع والمساعد بياخدوا سجلات
    // فرعهم بس. المدير العام والمكتب بياخدوا كل حاجة. (قبل كده الفلترة كانت في
    // الواجهة بس، فسجلات الفروع التانية كانت بتوصل الجهاز مخفية.)
    // سلطة المكتب من هوية المكتب، مش من إن الاتصال محلي.
    const officeReader = isLoopbackRequest(req) && !callerAuth;
    const readerRole = String(readerProfile?.role || (officeReader ? 'office' : ''));
    const readerBranch = String(callerAuth?.device?.branchId || readerProfile?.branchId || 'main');
    if (!officeReader && !isFullAccessRole(readerRole)) {
      const scopedKeys = ['cases', 'clients', 'sessions', 'hearings', 'archive', 'documents', 'executions', 'borrowings', 'notes', 'legal_actions', 'document_loans', 'notebook_notes', 'audio_notes', 'fieldExpenses', 'financeTransactions'];
      // مدير الفرع بيشوف كل موكلين وقضايا المكتب — مش فرعه بس. الفلترة بالفرع
      // باقية على الجلسات والمستندات والمالية والمصاريف زي ما هي.
      const keysToScope = scopedKeys.filter((key) => key !== 'cases' && key !== 'clients');
      for (const key of keysToScope) {
        const list = deltaPayload[key];
        if (!Array.isArray(list)) continue;
        deltaPayload[key] = list.filter((row: any) => String(row?.branchId || 'main') === readerBranch);
      }
    }
    // المصروفات الميدانية: المحامي بيبعت ومابيستقبلش. قرار المكتب — قائمة
    // المصروفات على تليفون المحامي بتفضل زي ما هي محليًا، والمكتب الرئيسي هو
    // المكان الوحيد اللي بيقرا كل المصروفات. (اتعكس بعد ما كان بينزل له صفّه.)
    // القائمة اتبنت فوق مفلترة على صاحب الحساب. المفتاح بيتبعت في الحالتين.

    // المراجعات المفتوحة فيها قيم أجهزة تانية: بتتبعت لمن يقدر يعتمد بس.
    const readerCanApprove = officeReader || isFullAccessRole(readerRole);
    if (readerCanApprove) {
      deltaPayload.reviews = visibleSyncReviews(req, store.reviews || []);
    }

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
      financeTransactions: countActive(financeRowsForReader, 'expense'),
    };

    // المكتب هو السلطة: لا يخرج من الخادم إلا ما يخص فرع الطالب ودوره.
    const visiblePayload = accessControl.filterSnapshot(req, deltaPayload) as Record<string, any>;

    // حالة المالية في الرد النهائي: الحجب الصامت ممنوع. لو المفتاح مش في الرد،
    // الرد بيقول كده وليه، والتليفون بيسجّلها في تقرير المزامنة — عشان «صفر
    // صفوف» ما تتقراش غلط على إن المكتب معندوش صفوف.
    const financeIncluded = Object.prototype.hasOwnProperty.call(visiblePayload, 'financeTransactions');
    visiblePayload.financeStatus = {
      included: financeIncluded,
      reason: financeIncluded
        ? ''
        : readerSeesFinance
        ? 'FILTERED_BY_PROFILE'
        : readerProfile
        ? 'NO_FINANCE_MODULE'
        : 'ACCOUNT_UNKNOWN',
      role: String(readerProfile?.role || (callerAuth ? '' : 'office')),
    };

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
  /**
   * سياسة كتابة المحامي المساعد: القراءة مفتوحة لكل الأدوار، والقيد على الكتابة.
   * صاحب المكتب (20 ديسمبر): المحامي بيضيف جلسات وقرارات، وبيعدّل اللي هو دخلّه
   * بس، وما بيحذفش، وما بيلمسش بيانات الموكلين ولا بيانات القضية الأساسية.
   * كل رفض بيتعدّ باسمه وبيرجع للجهاز في نفس الرد.
   */
  function enforceLawyerWriteRules(
    req: express.Request,
    callerAuth: any,
    pushed: { data: any; dropped: number; refused?: any },
    store: any
  ): { clientData: number; caseCore: number; notOwner: number; delete: number } {
    const counts = { clientData: 0, caseCore: 0, notOwner: 0, delete: 0 };
    const role = String(callerAuth?.device?.role || '');
    if (role !== 'assistant_lawyer') return counts;
    const uid = String(callerAuth?.device?.uid || callerUidOf(req) || '');
    const data = pushed.data || {};

    // 1) بيانات الموكلين: ممنوعة على المحامي بالكامل.
    if (Array.isArray(data.clients) && data.clients.length > 0) {
      counts.clientData += data.clients.length;
      delete data.clients;
    }

    // 2) السجلات: لا حذف، ولا تعديل على سجل مش بتاعه، ولا لمس لبيانات القضية.
    const CORE_FIELDS = ['no', 'court', 'caseType', 'type', 'opponent', 'clientId', 'client', 'year'];
    const listKeys = ['cases', 'sessions', 'hearings', 'documents', 'notes', 'archive', 'reviewCases', 'executions', 'borrowings', 'notebook_notes', 'legal_actions', 'document_loans'];
    for (const key of listKeys) {
      if (!Array.isArray(data[key])) continue;
      data[key] = data[key].filter((row: any) => {
        if (row && (row.isDeleted === true || row.is_deleted === true)) {
          counts.delete += 1;
          return false;
        }
        const id = String(row?.id || '');
        if (!id) return true;
        const prevList = key === 'hearings' ? (store.sessions || []) : (store[key] || []);
        const prev = Array.isArray(prevList) ? prevList.find((r: any) => String(r?.id || '') === id) : null;
        if (!prev) return true; // سجل جديد: الإضافة مسموحة
        // الملكية من اللي المكتب ختمه وقت الإنشاء (created_by_uid)، مش من اسم
        // مكتوب في السجل — الاسم مش معرّف.
        const owner = String(prev.created_by_uid || prev.createdByUid || prev.uploaded_by_uid || prev.ownerUid || '');
        if (owner && uid && owner !== uid) {
          counts.notOwner += 1;
          return false;
        }
        // بنقارن الحقول اللي التعديل بيبعتها فعلاً، مش الصف كله: الصف الجاي من
        // التليفون ناقص حقول بيضيفها المكتب (رقم القضية، السنة)، وكانت المقارنة
        // بترفض تعديل عنوان شرعي كأنه تعديل في بيانات القضية الأساسية.
        const touchesCore = key === 'cases' && CORE_FIELDS.some((f) => {
          if (!Object.prototype.hasOwnProperty.call(row, f)) return false;
          return String(row[f] ?? '').trim() !== String(prev[f] ?? '').trim();
        });
        if (touchesCore) {
          counts.caseCore += 1;
          return false;
        }
        return true;
      });
    }

    // 3) الحذف ممكن يوصل كخريطة معرّفات لوحده.
    for (const key of ['deletedIds', 'deleted_ids', 'tombstones']) {
      const map = (data as any)[key];
      if (map && typeof map === 'object') {
        const n = Object.keys(map).length;
        if (n > 0) {
          counts.delete += n;
          delete (data as any)[key];
        }
      }
    }

    const total = counts.clientData + counts.caseCore + counts.notOwner + counts.delete;
    if (total > 0) {
      pushed.dropped = (pushed.dropped || 0) + total;
      pushed.refused = {
        ...(pushed.refused || { module: 0, branch: 0, managerOnly: 0, finance: 0, financeIds: [] }),
        ...counts,
      };
      console.warn('[sync] lawyer-write-refused', JSON.stringify(counts));
    }
    return counts;
  }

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
        // سطر واحد لكل رفض: الجهاز، والرمز، والسبب — عشان يتقرأ من hub.log.
        console.warn(
          '[sync] refused',
          JSON.stringify({
            at: new Date().toISOString(),
            device: String(req.headers['x-legalai-device-id'] || req.headers['x-device-id'] || ''),
            status: callerAuth.statusCode || 401,
            error: callerAuth.error,
            message: callerAuth.message,
          })
        );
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
      // القراءة مفتوحة للكل؛ القيد على الكتابة — سياسة المحامي المساعد.
      enforceLawyerWriteRules(req, callerAuth, pushed, ensureStoreInitialized());
      if (pushed.dropped > 0) {
        // كل سبب باسمه: الفرع، الوحدة المقفولة، سجلات المدير، والمالية.
        console.warn('[core] dropped', JSON.stringify({ dropped: pushed.dropped, ...(pushed.refused || {}) }));
      }
      if (pushed.refused && pushed.refused.fieldFromOffice) {
        // مصروف ميداني جاي من جهاز المكتب: مرفوض بالاسم، والإدخال من التليفون بس.
        console.warn('[sync] refuse', JSON.stringify({
          code: 'FIELD_EXPENSE_PHONE_ONLY',
          count: pushed.refused.fieldFromOffice,
          ids: pushed.refused.fieldFromOfficeIds || [],
        }));
      }
      data = stampBranchOnPush(req, pushed.data);
      // الملفات اللي بتوصل من الجهاز بمرجع نقل: بنحلّ المرجع لمسار الملف
      // المكتمل قبل الدمج، والسجل ما بيتقبلش قبل ما النقل يخلص ويتحقق.
      try {
        data = resolveIncomingWebFileTransfers(data, deviceId);
      } catch (err: any) {
        if (err && err.status === 409) {
          return res.status(409).json({ success: false, error: err.error, message: err.message });
        }
        throw err;
      }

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
            deleteMap[String(row.id)] = String(deletionStamp(row) || new Date().toISOString());
          }
        }
      }
      const incomingDeletedIds = { ...((data as any)?.deletedIds || (data as any)?.tombstones || {}), ...deleteMap };
      // الحذف المطبوع (بنوعه) بيدخل بنوعه، مش كوقت فاضي: من غير النوع السيرفر
      // كان بيرمي حذف أي سجل المكتب ما استلمهوش.
      for (const [delId, delEntry] of extractTypedDeletionsFromPayload(data)) {
        const existing = (incomingDeletedIds as any)[delId];
        const existingHasType = existing && typeof existing === 'object' && (existing as any).type;
        if (!existingHasType) (incomingDeletedIds as any)[delId] = delEntry;
      }

      // ترتيب السلطة: المكتب الرئيسي أولاً، وبعده المدير العام. السجل اللي
      // المكتب حذفه ما بيرجعش بتعديل من أي جهاز — حتى لو الجهاز مدير عام.
      // الصفوف دي بتتشال من الدفعة قبل أي دمج، وبتترجع في الرد باسمها.
      const refusedRevival: string[] = [];
      if (!isOffice) {
        const officeDeleted = new Set<string>([
          ...Object.keys((store.tombstones || {}) as Record<string, unknown>),
          ...Object.keys((store.deletedIds || {}) as Record<string, unknown>),
        ]);
        if (officeDeleted.size > 0) {
          for (const key of ['clients', 'cases', 'sessions', 'hearings', 'documents', 'notes', 'executions', 'borrowings', 'financeTransactions', 'archive', 'reviewCases', 'audio_notes']) {
            const list = (data as any)?.[key];
            if (!Array.isArray(list)) continue;
            (data as any)[key] = list.filter((row: any) => {
              const id = String(row?.id || row?.uuid || '');
              if (id && officeDeleted.has(id)) {
                refusedRevival.push(id);
                return false;
              }
              return true;
            });
          }
        }
      }

      // applyVersionGuard بيتنادى للشكل بس (ترقيم، وحقول created_by/updated_by/history):
      // conflict resolution بتاعه مبيشتغلش هنا (officeLocal دايمًا) لأن قرار
      // التعارض بقى في النواة — المراجعة عند المدير العام، مش حسم بالنسخة.
      // الشكل بس: مفيش فلترة هنا. القبول والرفض بيتقرروا في mergeStore بعد كده،
      // وأي فلترة هنا كانت بتسقّط صفوف التعديل قبل ما حد يشوفها.
      const shapedGuard = applyVersionGuard(
        store && typeof store === 'object' ? store : {},
        data,
        deviceId,
        hubActorOf(req).profile?.uid || '',
        { officeLocal: true, shapeOnly: true },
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
          ? list.map(fn).filter(Boolean).map((row: any) => {
              const shaped = { ...row, is_deleted: Boolean(row?.isDeleted ?? row?.is_deleted ?? false) };
              // أساس التعديل اللي الجهاز بعته بيتشكّل بنفس شكل الصف، وإلا الفرق
              // بينهم بيطلع حقول شكل مش تعديل مستخدم.
              if (shaped && shaped.__base && typeof shaped.__base === 'object') {
                try {
                  shaped.__base = fn(shaped.__base);
                } catch {
                  /* لو الشكل فشل، الأساس يفضل زي ما هو */
                }
              }
              return shaped;
            })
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
      // جهاز مش المكتب: طلب الاعتماد بيتعمل بالكود اللي بيعمله من 1.2.14 (نفس
      // الشكل اللي شاشة الاعتماد بتقراه)، وبعد ما يتحط في الطابور بنمر عليه
      // بقاعدة النواة: طلبين من جهازين على نفس السجل = مراجعة واحدة عند المدير.
      // دور الجهاز اللي باعت: المكتب هو اللي بيقرر، مش الجهاز.
      const deviceRow = (Array.isArray(store.lawyerDevices) ? store.lawyerDevices : []).find(
        (d: any) => d && String(d.deviceId || '') === String(deviceId || '')
      );
      // الدور من سجلات المكتب لصاحب الجهاز: صف الجهاز، وإلا صف المستخدم، وإلا
      // التوكن (وهو برضه صادر من المكتب). اللي الجهاز بيقوله عن نفسه مابيتسمعش.
      const officeUserRole = (() => {
        const users: any[] = Array.isArray((store as any)?.users) ? (store as any).users : [];
        const owner = users.find((u: any) => u && (String(u.uid || '') === String(deviceRow?.uid || '')
          || (Array.isArray(u.deviceIds) && u.deviceIds.includes(String(deviceId || '')))));
        return String(owner?.role || '');
      })();
      // الحساب هو الأصل: الدور من صف المستخدم عند المكتب، وبعده صف الجهاز.
      const deviceRole = String(officeUserRole || deviceRow?.role || callerAuth?.device?.role || 'assistant_lawyer');
      const deviceIsManager = isFullAccessRole(deviceRole);

      // ── قاعدة الصلاحيات على الخادم، مش إخفاء زرار في الشاشة ──
      // العملاء: إضافة وتعديل وحذف للمدير العام بس.
      // القضايا: بيانات القضية الأساسية مش من جهاز محامي (الجلسات والقرارات مفتوحة له).
      // أي صف بيتشال من الدفعة قبل الدمج، وبيرجع في الرد باسمه.
      if (!isOffice && !isFullAccessRole(deviceRole)) {
        const beforeClients = new Map<string, any>(
          (Array.isArray(store.clients) ? store.clients : []).map((row: any) => [String(row?.id || ''), row])
        );
        const clientFields = ['name', 'phone', 'status', 'address', 'nationalId', 'isDeleted'];
        const clientSig = (row: any) => clientFields.map((f) => String(row?.[f] ?? '')).join('|');
        const keptClients: any[] = [];
        for (const row of Array.isArray((data as any).clients) ? (data as any).clients : []) {
          const old = beforeClients.get(String(row?.id || ''));
          if (!old || clientSig(old) !== clientSig(row)) {
            rejectedRecords.push({ collection: 'clients', id: row?.id || '', error: 'CLIENT_MANAGER_ONLY', role: deviceRole });
            continue;
          }
          keptClients.push(row);
        }
        if (Array.isArray((data as any).clients)) (data as any).clients = keptClients;
      }
      if (!isOffice && deviceRole === 'assistant_lawyer') {
        const CORE_CASE_FIELDS = ['no', 'client', 'clientId', 'court', 'caseType', 'type', 'year', 'branchId', 'opponent'];
        const beforeCases = new Map<string, any>(
          (Array.isArray(store.cases) ? store.cases : []).map((row: any) => [String(row?.id || ''), row])
        );
        const keptCases: any[] = [];
        for (const row of Array.isArray((data as any).cases) ? (data as any).cases : []) {
          const old = beforeCases.get(String(row?.id || ''));
          const coreChanged =
            !old || CORE_CASE_FIELDS.some((f) => String(row?.[f] ?? '') !== String(old?.[f] ?? ''));
          if (coreChanged) {
            rejectedRecords.push({ collection: 'cases', id: row?.id || '', error: 'CASE_CORE_OFFICE_ONLY', role: deviceRole });
            continue;
          }
          keptCases.push(row);
        }
        if (Array.isArray((data as any).cases)) (data as any).cases = keptCases;
      }
      // ── المحامي: يعدّل اللي هو كتبه بس، وما بيحذفش حاجة ──
      // الملكية من اللي المكتب سجّله وقت الإنشاء (created_by_uid اللي الخادم
      // بيختمه، وإلا created_by المحفوظ)، مش من اللي التليفون بيقوله.
      if (!isOffice && deviceRole === 'assistant_lawyer') {
        const actorProfile = hubActorOf(req).profile || null;
        const actorUid = String(actorProfile?.uid || deviceRow?.uid || '');
        const actorName = String(actorProfile?.displayName || deviceRow?.lawyerName || '');
        const ownerEditableKeys = ['sessions', 'hearings', 'reviewCases'];
        const editableFields = ['date', 'no', 'client', 'clientName', 'caseId', 'caseNo', 'court', 'action', 'requiredAction', 'decision', 'chamber', 'notes', 'status', 'isArchived'];
        const rowSig = (row: any) => editableFields.map((f) => String(row?.[f] ?? '')).join('|');
        for (const key of ownerEditableKeys) {
          if (!Array.isArray((data as any)[key])) continue;
          const beforeRows = new Map<string, any>(
            (Array.isArray((store as any)[key]) ? (store as any)[key] : []).map((row: any) => [String(row?.id || ''), row])
          );
          const kept: any[] = [];
          for (const row of (data as any)[key]) {
            const rowId = String(row?.id || '');
            const old = beforeRows.get(rowId);
            const oldDeleted = old?.isDeleted === true || old?.is_deleted === true;
            if ((row?.isDeleted === true || row?.is_deleted === true) && !oldDeleted) {
              rejectedRecords.push({ collection: key, id: rowId, error: 'DELETE_REQUIRES_MANAGER', role: deviceRole });
              continue;
            }
            if (!old) {
              kept.push({ ...row, created_by_uid: actorUid || row?.created_by_uid, created_by: row?.created_by || actorName });
              continue;
            }
            const ownerUid = String(old?.created_by_uid || '');
            const ownerName = String(old?.created_by || '');
            const isOwner = Boolean(actorUid && ownerUid === actorUid) || Boolean(actorName && ownerName === actorName);
            // المقارنة على الحقول القابلة للتعديل بس: الصف اللي جهاز تاني
            // بيعيد إرساله من غير تعديل (والشكل زوّد عليه حقول) مش تعديل.
            if (rowSig(old) !== rowSig(row) && !isOwner) {
              rejectedRecords.push({ collection: key, id: rowId, error: 'SESSION_OWNER_ONLY', role: deviceRole });
              continue;
            }
            kept.push(row);
          }
          (data as any)[key] = kept;
        }
      }
      if (rejectedRecords.length) {
        console.warn('[sync] role rule', JSON.stringify({ deviceId, role: deviceRole, rejected: rejectedRecords.slice(0, 10) }));
      }

      // قناة الفرز: لو الجهاز بعت على قناة مش قناته، المكتب بيرفض الطلب هنا
      // قبل أي كتابة. القناة من سجل الجهاز، والدور اللي في الجسم مش بيفرق.
      // القناة بقت جوّه التوكن: المكتب بيقرا رقمها من التوكن ويصنّف الدفعة بيه.
      // الجهاز ما بيختارش قناة وما بيعلنش حاجة — ودفعة بتوكن مش حامل رقم قناة
      // أو بتوكن مش بتاع الجهاز بترفض باسمها قبل أي كتابة.
      const bearerToken = extractBearerTokenFromReq(req);
      // كل رفض في مسار الرفع بيتكتب بسطر واحد فيه السبب والجهاز ودور التوكن
      // ودور الصف — عشان «آخر مزامنة غير مكتملة» تبقى ليها سبب مكتوب مش تخمين.
      const logRefusal = (code: string, detail: Record<string, unknown> = {}) => {
        try {
          const claims = parseDeviceToken(bearerToken);
          console.log(
            '[sync] refuse',
            JSON.stringify({
              at: new Date().toISOString(),
              code,
              path: req.path,
              deviceId,
              tokenRole: String(claims?.r || ''),
              tokenChannel: Number(claims?.c || 0),
              storedRole: String(deviceRow?.role || ''),
              rowRole: deviceRole,
              ...detail,
            })
          );
        } catch {
          /* اللوج مايكسرش الرد */
        }
      };
      const tokenRefusal = tokenChannelRefusal(req, deviceRow, bearerToken);
      if (tokenRefusal) {
        logRefusal(String((tokenRefusal as any).error || 'TOKEN_REFUSED'), tokenRefusal as any);
        return res.status(403).json({ success: false, ...tokenRefusal });
      }
      const tokenClaims = parseDeviceToken(bearerToken);
      const tokenChannel = CHANNEL_NAME_BY_NUMBER[Number(tokenClaims?.c || 0)] || '';
      if (tokenChannel && deviceRole && tokenChannel !== syncChannelOfRole(deviceRole)) {
        logRefusal('TOKEN_CHANNEL_MISMATCH', { tokenChannelName: tokenChannel });
        return res.status(403).json({
          success: false,
          error: 'TOKEN_CHANNEL_MISMATCH',
          message: 'قناة التوكن مش قناة دور الجهاز عند المكتب. الطلب ما اتنفذش.',
          expectedChannel: channelNumberForRole(deviceRole),
          expectedChannelName: tokenChannel,
        });
      }
      const wrongChannel = channelRefusal(req, rawBody, deviceRole);
      if (wrongChannel) {
        logRefusal(String((wrongChannel as any).error || 'WRONG_CHANNEL'), wrongChannel as any);
        return res.status(403).json({ success: false, ...wrongChannel });
      }

      // الحذف: للمدير العام أو المكتب بس. طلب حذف من أي دور تاني بيترفض هنا،
      // قبل أي كتابة، ومفيش حاجة بتتغيّر.
      //
      // لكن: المكتب بيبعت خريطة المحذوفات للجهاز في كل سحب، والجهاز بيرجّعها
      // في كل دفع. الحذف اللي أصدره المكتب مش طلب حذف من الجهاز، وكان بيرفض
      // الدفعة كلها DELETE_REQUIRES_MANAGER لأي جهاز مش مدير — فالتليفون ما
      // يقدرش يرفع أي تعديل بعد أول حذف من المكتب، وده اللي كان بيوقف الرفع.
      // بنرفض بس الحذف الجديد اللي المكتب ما يعرفهوش.
      const knownDeletionIds = new Set<string>([
        ...Object.keys((store.deletedIds || {}) as Record<string, unknown>),
        ...Object.keys((store.tombstones || {}) as Record<string, unknown>),
      ]);
      const requestedNewDeletions = Object.keys(incomingDeletedIds).filter((id) => !knownDeletionIds.has(id));
      const echoedDeletions = Object.keys(incomingDeletedIds).length - requestedNewDeletions.length;
      if (!isOffice && !deviceIsManager && requestedNewDeletions.length > 0) {
        logRefusal('DELETE_REQUIRES_MANAGER', { requestedDeletions: requestedNewDeletions.slice(0, 5), count: requestedNewDeletions.length });
        return res.status(403).json({
          success: false,
          error: 'DELETE_REQUIRES_MANAGER',
          message: 'الحذف للمدير العام أو المكتب الرئيسي فقط. العملية ما اتعملتش.',
          rejectedDeletions: requestedNewDeletions,
        });
      }

      // رموز الربط اللي جهاز المدير العام أصدرها وهو أوفلاين. المكتب بيستقبلها
      // ويصنّفها كأنها صادرة من الشاشة الرئيسية. أي جهاز تاني بعتها → مرفوضة
      // باسمها قبل أي كتابة، والطلب كله ما بيتنفذش.
      const rawPairingCodes = (rawBody as any).pairingCodes || (rawBody as any).pairing_codes || (data as any)?.pairingCodes;
      const hasPairingCodes = Array.isArray(rawPairingCodes) && rawPairingCodes.length > 0;
      if (hasPairingCodes && !isOffice && !isFullAccessRole(deviceRole)) {
        return res.status(403).json({
          success: false,
          error: 'PAIRING_REQUIRES_GENERAL_MANAGER',
          message: 'إصدار رموز الربط من جهاز للمدير العام فقط، أو من المكتب الرئيسي. الطلب ما اتنفذش.',
          refusedPairingCodes: (rawPairingCodes as any[]).map((c) => String(c?.code || '')),
        });
      }
      const pairingResult = hasPairingCodes
        ? reconcileIssuedPairingCodes(rawPairingCodes as any[], {
            uid: String(hubActorOf(req).profile?.uid || deviceRow?.uid || ''),
            deviceId: String(deviceId || ''),
          })
        : null;

      // مفيش طابور اعتماد خلاص: أي دور مسموح له يكتب، كتابته بتتطبق على المخزن
      // الوحيد في نفس الدورة وبتظهر على الطرف التاني على طول. اللي مش مسموح له
      // بيترفض عند المصدر بالاسم (مالية، حذف، وحدة مقفولة) قبل أي كتابة.
      // كان هنا: `return handleDeviceProposalPush(req, res)` لكل جهاز مش مدير —
      // وده اللي كان بيحوّل سجلاته لطلبات `pending_review` تفضل مخفية.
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
      // وقت السجل بتاع صاحبه، مش وقت وصوله المكتب.
      // قبل كده كل دفعة كانت بتختم الصفوف بوقت الوصول، فسحبة التغييرات
      // (آخر 5 دقايق) كانت بترجّع كل السجلات كل دورة: 414 ألف حرف و9 ثواني
      // كل مزامنة على التليفون بدل دلتا صغيرة.
      data = preserveRecordStamps(data, rawBody);
      // بوابة canEdit: الإسناد قرار إداري. جهاز مش مدير ما يقدرش يغيّر
      // assigned_to لقضية موجودة — بيترفض عند الباب بدل ما يتنفّذ ويترفض بعدين.
      const canEditRow = (row: any, previous: any): boolean => {
        if (isOffice || !previous) return true;
        const nextAssign = JSON.stringify(row?.assigned_to ?? null);
        const prevAssign = JSON.stringify(previous?.assigned_to ?? null);
        if (nextAssign === prevAssign) return true;
        return isFullAccessRole(deviceRole);
      };
      if (process.env.LEGALAI_SYNC_DEBUG === '1') {
        console.log('[sync-debug]', JSON.stringify({
          collections: Object.fromEntries(Object.entries(data || {}).filter(([, v]) => Array.isArray(v)).map(([k, v]: [string, any]) => [k, v.length])),
          storeCounts: Object.fromEntries(['sessions','cases','clients'].map((k) => [k, Array.isArray((shapedStore as any)[k]) ? (shapedStore as any)[k].length : -1])),
          isOffice,
        }));
      }
      const { store: nextStore, report } = authorityMergeStore(
        shapedStore,
        { ...data, deletedIds: incomingDeletedIds },
        { deviceId, isOffice, at: new Date().toISOString(), canEdit: canEditRow, authorRole: deviceRole, authorName: String((req as any).legalaiActor?.profile?.displayName || ''), authorUid: String((req as any).legalaiActor?.profile?.uid || '') },
      );
      // المكتب هو الأساس: أي تعارض بين تعديل جهاز ونسخة المكتب بيترفض بالاسم،
      // وبيرجع للجهاز في نفس الرد عشان يعرف ليه تعديله ما اتنفذش.
      // الهوية هي اللي بتحدد: جهاز مربوط بيدفع، حتى لو الطلب جاي من نفس جهاز
      // المكتب (لوب‑باك). isOffice لوحده كان بيخلط الاتنين.
      if (callerAuth?.device && Array.isArray(report?.conflicts)) {
        for (const conflict of report.conflicts) {
          rejectedRecords.push({
            collection: String((conflict as any)?.collection || ''),
            id: String((conflict as any)?.id || ''),
            error: 'OFFICE_IS_MASTER',
            role: deviceRole,
          });
        }
      }
      // تعارض جهاز مع نسخة المكتب بيتسجل كاقتراح معلّق، وبعدها بيترفع لقائمة
      // المراجعة. فشل التسجيل مايوقفش الدفع: التعديل اتحفظ فوق، والخطأ بيتسجل.
      // ونفس الجهاز ما بيفتحش مراجعة تانية بنفس التعديل — مفتاح واحد لكل
      // (جهاز، سجل) — فإعادة الإرسال مش بتعمل ضجيج.
      if (callerAuth?.device && Array.isArray(report?.conflicts) && report.conflicts.length > 0) {
        try {
          if (!Array.isArray(nextStore.pendingApprovals)) nextStore.pendingApprovals = [];
          const entityTypeByCollection: Record<string, string> = {
            clients: 'client', cases: 'case', sessions: 'session', hearings: 'session',
            documents: 'document', notes: 'note', executions: 'execution',
            borrowings: 'borrow', archive: 'archive', reviewCases: 'review_case',
            audio_notes: 'audio_note', financeTransactions: 'expense',
          };
          for (const conflict of report.conflicts) {
            const collection = String((conflict as any)?.collection || '');
            const recordId = String((conflict as any)?.id || '');
            const entityType = entityTypeByCollection[collection] || '';
            if (!entityType || !recordId || !deviceId) continue;
            const already = nextStore.pendingApprovals.some(
              (p: any) => p && p.status === 'pending_review' && p.entityType === entityType &&
                String(p.recordId) === recordId && String(p.deviceId) === String(deviceId)
            );
            if (already) continue;
            nextStore.pendingApprovals.push({
              entityType,
              recordId,
              deviceId: String(deviceId),
              channel: String(SYNC_CHANNEL_BY_ROLE[deviceRole] || ''),
              operation: 'upsert',
              record: (conflict as any)?.rejected,
              status: 'pending_review',
              at: new Date().toISOString(),
            });
          }
          promoteCompetingProposalsToReview(nextStore);
        } catch (err) {
          console.warn('[approvals] conflict record failed', String(err));
        }
      }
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
      ensureClientFileNumbers(nextStore);
      ensureOpponentRecords(nextStore);
      officeDbStore = nextStore;
      // دفعة اترفضت بالكامل بقاعدة دور: مفيش أي سجل دخل، فمفيش كتابة على المخزن.
      const nothingApplied = report.applied.length === 0 && rejectedRecords.length > 0;
      const persisted = nothingApplied ? false : persistOfficeDbStoreSync();
      // سطر واحد لكل مزامنة ناجحة: مين، وكم سجل دخل، وكم اترفض، وهل الحفظ تم.
      console.log(
        '[sync] ok',
        JSON.stringify({
          at: new Date().toISOString(),
          device: deviceId,
          applied: report.applied.length,
          unchanged: report.unchanged,
          rejected: rejectedRecords.length,
          echoedDeletions,
          conflicts: report.conflicts.length,
          underReview: (report.underReview || []).length,
          persisted,
        })
      );
      return res.json({
        success: true,
        core: 'authority',
        // الحفظ على القرص: لو فشل، ده بيقول للجهاز إن الكتابة مش مضمونة.
        persisted,
        ...(persisted ? {} : { persistError: lastPersistError, persistPath: DB_STORAGE_PATH }),
        rejected: rejectedRecords.length,
        rejectedReasons: rejectedRecords.slice(0, 10),
        // سجلات اتجاهلت لأنها مش من فرع الجهاز: بتتقال بالعدد بدل ما تختفي.
        ...(pushed.dropped > 0 ? { droppedByScope: pushed.dropped } : {}),
        // وأسباب الرفض بالاسم: مالية، فرع، وحدة مقفولة، سجلات مدير.
        ...(pushed.dropped > 0 && pushed.refused ? { refused: pushed.refused } : {}),
        // كود مسمّى للرفض الميداني: الواجهة تقول السبب بدل ما السجل يختفي.
        ...(pushed.refused && pushed.refused.fieldFromOffice
          ? { refusedFieldExpenses: pushed.refused.fieldFromOffice, refusedFieldExpenseCode: 'FIELD_EXPENSE_PHONE_ONLY' }
          : {}),
        // محذوفات المكتب اللي الجهاز رجّعها: مفيش حذف جديد، مش خطأ.
        echoedDeletions,
        applied: report.applied.length,
        ...(persisted ? { savedFieldExpenseIds: report.applied
          .filter((r) => r.collection === 'financeTransactions' && r.change !== 'deleted' &&
            data.financeTransactions?.some((row: any) => row.id === r.id && row.scope === 'field' && !row.isDeleted))
          .map((r) => r.id) } : {}),
        unchanged: report.unchanged,
        conflicts: report.conflicts.length,
        underReview: report.underReview,
        reviews: visibleSyncReviews(req, nextStore.reviews || []),
        server_time: officeDbStore.updated_at || new Date().toISOString(),
        ...(refusedRevival.length > 0 ? { refusedRevival } : {}),
        ...(pairingResult ? { pairing: pairingResult } : {}),
        message: report.underReview.length > 0 ? 'في تعديلات مستنية قرار المدير العام' : 'تم استقبال البيانات',
      });
    } catch (err) {
      console.warn('[core] sync failed:', String(err));
      return res.status(500).json({ success: false, error: 'تعذر حفظ البيانات' });
    }
  };

  // قنوات الفرز الثلاث: كل قناة وقد إيه مستني فيها. المكتب بيقرا التفرزة من
  // هنا، مش بيسأل الأجهزة. المكتب المحلي دايمًا مسموح؛ غيره للمديرين.
  app.get('/api/sync/channels', (req, res) => {
    try {
      const officeCaller = isLoopbackRequest(req);
      const role = callerRoleOf(req);
      if (!officeCaller && !isFullAccessRole(role)) {
        return res.status(403).json({
          success: false,
          error: 'CHANNELS_REQUIRE_MANAGER',
          message: 'قنوات الفرز للمدير العام أو المكتب الرئيسي فقط.',
        });
      }
      const store = ensureStoreInitialized();
      const channels: Record<string, { pending: number; devices: string[]; lawyerNames: string[] }> = {
        assistant: { pending: 0, devices: [], lawyerNames: [] },
        general_manager: { pending: 0, devices: [], lawyerNames: [] },
        };
      for (const item of Array.isArray(store.pendingApprovals) ? store.pendingApprovals : []) {
        if (!item || item.status !== 'pending_review') continue;
        const key = String(item.channel || 'assistant');
        if (!channels[key]) channels[key] = { pending: 0, devices: [], lawyerNames: [] };
        channels[key].pending += 1;
        const dev = String(item.deviceId || '');
        if (dev && !channels[key].devices.includes(dev)) channels[key].devices.push(dev);
        const who = String(item.lawyerName || '');
        if (who && !channels[key].lawyerNames.includes(who)) channels[key].lawyerNames.push(who);
      }
      const openReviews = (Array.isArray(store.reviews) ? store.reviews : [])
        .filter((r: any) => r && r.status === 'open')
        .map((r: any) => ({ collection: r.collection, id: r.id, channels: r.channels || [] }));
      const totalPending = Object.values(channels).reduce((sum, c) => sum + c.pending, 0);
      return res.json({ success: true, channels, openReviews, totalPending });
    } catch (err) {
      return res.status(500).json({ success: false, error: String(err) });
    }
  });

  // قرار المدير العام على تعديلين متعارضين: يعتمد واحد، أو يرفض الاتنين.
  app.get('/api/sync/reviews', (req, res) => {
    try {
      // القائمة للمكتب وللمدير العام بس. مدير الفرع طرف في الخلاف، مش الحكم.
      const actor = hubActorOf(req);
      const readerRole = callerRoleOf(req);
      if (!actor.profile || (actor.profile && !isMainOfficeActor(req) && !isFullAccessRole(readerRole))) {
        return res.status(403).json({
          success: false,
          error: 'APPROVALS_OFFICE_ONLY',
          message: 'قائمة الاعتماد للمدير العام على جهاز المكتب فقط.',
        });
      }
      const store = ensureStoreInitialized();
      const open = visibleSyncReviews(req, store.reviews || []);
      // المحسوم كمان: تعديل المكتب بيتطبق فورًا وبيتعرض في القائمة كبند معتمد
      // باسم صاحبه ووقته، وآخر القرارات بتفضل ظاهرة لحد ما تدخل الجديدة.
      const all = Array.isArray(store.reviews) ? store.reviews : [];
      const decided = all.filter((row: any) => row && row.status !== 'open').slice(-100).reverse();
      return res.json({ success: true, reviews: open, decided });
    } catch (err) {
      return res.status(500).json({ success: false, error: String(err) });
    }
  });

  // حالة تعديلات الجهاز اللي بيطلب: بيفتح ولا اتحسم؟ عشان الجهاز يمسح
  // تعديله المحلي لما المكتب يحسمه (معتمد أو مرفوض) وياخد نسخة المكتب.
  app.get('/api/sync/my-reviews', (req, res) => {
    try {
      const deviceId = reqDeviceId(req);
      if (!deviceId) return res.json({ success: true, open: [], decided: [] });
      const store = ensureStoreInitialized();
      const rows = Array.isArray(store.reviews) ? store.reviews : [];
      const open: string[] = [];
      const decided: string[] = [];
      for (const row of rows) {
        const mine = Array.isArray(row?.candidates) && row.candidates.some((c: any) => String(c?.deviceId || '') === deviceId);
        if (!mine) continue;
        if (row.status === 'open') open.push(String(row.id));
        else decided.push(String(row.id));
      }
      return res.json({ success: true, open, decided });
    } catch (err) {
      return res.status(500).json({ success: false, error: String(err) });
    }
  });

  app.post('/api/sync/reviews/decide', (req, res) => {
    try {
      const body = req.body || {};
      const collection = String(body.collection || '');
      const id = String(body.id || '');
      if (!collection || !id) return res.status(400).json({ success: false, error: 'ناقص' });
      // الاعتماد للمدير العام أو للمكتب نفسه بس. مدير الفرع ما بيعتمدش.
      const deciderRole = callerRoleOf(req);
      const deciderIsOffice = isLoopbackRequest(req);
      if (!deciderIsOffice && !isFullAccessRole(deciderRole)) {
        return res.status(403).json({
          success: false,
          error: 'APPROVAL_REQUIRES_GENERAL_MANAGER',
          message: 'الاعتماد للمدير العام على جهاز المكتب فقط.',
        });
      }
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
  // مسار الكتابة على المكتب، ومعه مسار القناة الصريح: /api/sync/channel/:channel.
  // الاتنين بيدخلوا نفس النواة — الفرق إن القناة بتتقال باسمها، والمكتب بيتحقق
  // إنها قناة الجهاز نفسه.
  app.post(['/api/sync', '/api/sync/channel/:channel'], (req, res) => {
    // مسار واحد للكتابة على المكتب. مفيش مسار تاني ومفيش نواة تانية.
    // الكتابة كمان محتاجة هوية: توكن جهاز مربوط أو واجهة المكتب.
    const callerAuth = checkSyncCallerAuth(req);
    if (!callerAuth) {
      const actor = (req as any).legalaiActor;
      if (!actor || actor.source !== 'office') {
        return res.status(401).json({
          success: false,
          error: 'SYNC_AUTH_REQUIRED',
          message: 'الكتابة على المكتب محتاجة توكن جهاز مربوط أو واجهة المكتب. مفيش كتابة من غير هوية.',
        });
      }
    } else if (!callerAuth.valid) {
      return res.status(callerAuth.statusCode || 401).json({
        success: false,
        error: callerAuth.error,
        message: callerAuth.message,
      });
    }
    return handleSyncViaAuthorityCore(req, res);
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
  /**
   * اختصار مجلد الخصم التاني: ملف اختصار ويندوز ظاهر في المستكشف باسم
   * «ملفات القضية — افتح من هنا»، بيفتح مجلد الخصم الأساسي. ملف صغير واحد،
   * مش نسخة من المستندات، وبيتنقل مع النسخ الاحتياطي من غير ما يتكسر.
   */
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

      // مكان القضية بيتحدد من عدد الخصوم: خصم واحد → مجلد الخصم،
      // أكتر من خصم → «قضايا الخصوم المشتركة» وبس. مفيش نسخة ولا اختصار.
      const opponentNames = oppEntries
        .map((o: any) => String(o?.name || '').trim())
        .filter(Boolean);
      const placementFolder =
        opponentNames.length > 1
          ? SHARED_CASES_FOLDER
          : sanitizeName(opponentNames[0]) || 'خصم_غير_محدد';

      const writeCaseTree = (baseRoot: string, cItem: any, folderName: string) => {
        const sCli = sanitizeName(cItem.name) || 'موكل_بدون_اسم';
        const targetDir = path.join(baseRoot, sCli, folderName);
        const cPath = path.join(targetDir, `دعوى_${safeCaseNo}`);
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
المكان في الشجرة: ${folderName === SHARED_CASES_FOLDER ? 'قضايا الخصوم المشتركة (القضية لها أكتر من خصم)' : `مجلد الخصم: ${folderName}`}
تاريخ الإنشاء والتنظيم: ${new Date().toLocaleString('ar-EG')}
المسار: ${cPath}
======================================================`;

        fs.writeFileSync(path.join(cPath, 'بطاقة_القضية.txt'), caseContent, 'utf-8');

        // ملف ملخّص الخصم بيتكتب في مجلد الخصم بس — القضية المشتركة مالهاش خصم واحد.
        if (folderName !== SHARED_CASES_FOLDER) {
          const oppSummary = buildCumulativeOpponentSummary(
            folderName,
            opponentRole,
            cItem.name,
            cItem.role || clientRole,
            targetDir,
            { no: caseNo || safeCaseNo, sub: caseSub, court: caseCourt },
            allCasesForClientOpp
          );
          fs.writeFileSync(path.join(targetDir, `ملف_الخصم_${folderName}.txt`), oppSummary, 'utf-8');
        }
      };

      /**
       * القضية الموجودة بتفضل مكانها. بنقرا مكانها الحالي (قراءة بس) عشان
       * ما نعملش نسخة تانية في المجلد المشترك لما عدد الخصوم يتغيّر.
       * مفيش نقل ولا حذف ولا إعادة تسمية لأي بيانات قديمة — قرار المكتب:
       * الشكل الجديد بيسري على القضايا الجديدة بس.
       */
      const findExistingCaseFolder = (baseRoot: string, cItem: any) => {
        const sCli = sanitizeName(cItem.name) || 'موكل_بدون_اسم';
        const clientDir = path.join(baseRoot, sCli);
        if (!fs.existsSync(clientDir)) return '';
        for (const ent of fs.readdirSync(clientDir, { withFileTypes: true })) {
          if (!ent.isDirectory()) continue;
          const candidate = path.join(clientDir, ent.name, `دعوى_${safeCaseNo}`);
          if (fs.existsSync(candidate)) return candidate;
        }
        return '';
      };

      const existingPaths: string[] = [];
      for (const cItem of clientEntries) {
        const localRoot = path.join(process.cwd(), 'workspace_storage', 'الموكلين');
        try {
          const existing = findExistingCaseFolder(localRoot, cItem);
          if (existing) existingPaths.push(existing);
          else writeCaseTree(localRoot, cItem, placementFolder);
        } catch (fsErr) {
          console.warn('Local fs notice:', fsErr);
        }
        if (process.platform === 'win32') {
          try {
            const existing = findExistingCaseFolder(clientsBasePath, cItem);
            if (existing) existingPaths.push(existing);
            else writeCaseTree(clientsBasePath, cItem, placementFolder);
          } catch (err) {
            console.warn('Case folder notice:', err);
          }
        }
      }

      // مسار مجلد القضية بيتخزن على سجل القضية نفسه، فـ«افتح المجلد» بيمشي
      // من السجل مش بيدوّر على القرص، وبيفضل صح بعد أي نقل.
      const storedFolderPath = (() => {
        if (existingPaths.length > 0) return existingPaths[existingPaths.length - 1];
        const root = process.platform === 'win32'
          ? clientsBasePath
          : path.join(process.cwd(), 'workspace_storage', 'الموكلين');
        const sCli = sanitizeName(primaryClient.name) || 'موكل_بدون_اسم';
        return path.join(root, sCli, placementFolder, `دعوى_${safeCaseNo}`);
      })();
      if (officeDbStore && Array.isArray(officeDbStore.cases)) {
        const row = officeDbStore.cases.find(
          (c: any) => String(c?.no || '').trim() === String(caseNo || '').trim()
        );
        if (row) {
          row.folder_path = storedFolderPath;
          row.folder_kind = placementFolder === SHARED_CASES_FOLDER ? 'shared' : 'opponent';
          row.folder_opponent = placementFolder === SHARED_CASES_FOLDER ? '' : placementFolder;
          try { persistOfficeDbStoreSync(); } catch { /* الحفظ بيقول فشله لوحده */ }
        }
      }

      return res.json({
        success: true,
        clientFolder,
        opponentFolder: placementFolder === SHARED_CASES_FOLDER ? path.join(clientFolder, SHARED_CASES_FOLDER) : opponentFolder,
        sharedCasesFolder: placementFolder === SHARED_CASES_FOLDER ? SHARED_CASES_FOLDER : '',
        existingFolder: existingPaths[existingPaths.length - 1] || '',
        caseFolder,
        opponentFilePath,
        caseFilePath,
        message: `تم إنشاء وترتيب ملف الخصم (${safeOpp}) داخل ملف الموكل بنجاح`,
      });
    } catch (err: any) {
      return res.status(500).json({ error: err.message });
    }
  });

  /**
   * مجلد القضية من سجلها: المسار المخزّن على القضية، ولو مش موجود بيتحسب
   * من شكل الشجرة (خصم واحد → مجلد الخصم، أكتر من خصم → قضايا الخصوم
   * المشتركة). لو المجلد مش موجود على القرص، بنقول ده صريح وبنعيد إنشائه.
   */
  app.post('/api/cases/folder', (req, res) => {
    try {
      const body = (req.body || {}) as any;
      const caseNo = String(body.caseNo || '').trim();
      const caseId = String(body.caseId || '').trim();
      const recreate = body.recreate === true;
      const rows: any[] = Array.isArray(officeDbStore?.cases) ? officeDbStore.cases : [];
      const row = caseId
        ? rows.find((c: any) => String(c?.id || '') === caseId)
        : rows.find((c: any) => String(c?.no || '').trim() === caseNo);
      if (!row) {
        return res.status(404).json({ success: false, error: 'CASE_NOT_FOUND', message: 'القضية مش موجودة في السجلات.' });
      }
      const clientName = String(body.clientName || row.client || (Array.isArray(row.clients) ? row.clients[0]?.name : '') || '').trim();
      const opponentNames = Array.isArray(row.opponents) && row.opponents.length > 0
        ? row.opponents.map((o: any) => String(o?.name || '').trim()).filter(Boolean)
        : String(row.opp || row.opponent || '').split(/[،,]/).map((x: string) => x.trim()).filter(Boolean);
      const folderName = opponentNames.length > 1
        ? SHARED_CASES_FOLDER
        : sanitizeName(opponentNames[0]) || 'خصم_غير_محدد';
      const root = String(body.baseRoot || '').trim()
        ? path.resolve(String(body.baseRoot).trim())
        : path.join(process.cwd(), 'workspace_storage', 'الموكلين');
      const derived = path.join(
        root,
        sanitizeName(clientName) || 'موكل_بدون_اسم',
        folderName,
        `دعوى_${sanitizeName(String(row.no || caseNo)) || 'رقم_دعوى_غير_مسجل'}`
      );
      const stored = String(row.folder_path || '').trim();
      const candidate = stored || derived;
      const exists = fs.existsSync(candidate);

      if (!exists && !recreate) {
        return res.json({
          success: true,
          exists: false,
          folderPath: candidate,
          folderKind: folderName === SHARED_CASES_FOLDER ? 'shared' : 'opponent',
          message: `مجلد القضية مش موجود على الجهاز: ${candidate}`,
          canRecreate: true,
        });
      }
      if (!exists && recreate) {
        const subFolders = ['1 - مستندات وأدلة الدعوى', '2 - محاضر الجلسات والأحكام', '3 - مذكرات الدفاع وطلبات المحكمة'];
        fs.mkdirSync(candidate, { recursive: true });
        subFolders.forEach((sub) => fs.mkdirSync(path.join(candidate, sub), { recursive: true }));
        fs.writeFileSync(
          path.join(candidate, 'بطاقة_القضية.txt'),
          `======================================================\nرقم القضية: ${row.no || 'غير مسجل'}\nالموكل: ${clientName}\nالخصوم: ${opponentNames.join('، ')}\nالمكان في الشجرة: ${folderName === SHARED_CASES_FOLDER ? SHARED_CASES_FOLDER : `مجلد الخصم: ${folderName}`}\nتاريخ إعادة الإنشاء: ${new Date().toLocaleString('ar-EG')}\n======================================================`,
          'utf-8'
        );
      }
      if (row.folder_path !== candidate) {
        row.folder_path = candidate;
        row.folder_kind = folderName === SHARED_CASES_FOLDER ? 'shared' : 'opponent';
        row.folder_opponent = folderName === SHARED_CASES_FOLDER ? '' : folderName;
        try { persistOfficeDbStoreSync(); } catch { /* الحفظ بيقول فشله لوحده */ }
      }
      return res.json({
        success: true,
        exists: true,
        recreated: !exists && recreate,
        folderPath: candidate,
        folderKind: folderName === SHARED_CASES_FOLDER ? 'shared' : 'opponent',
        message: exists ? '' : 'اتعمل مجلد القضية من جديد.',
      });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: 'CASE_FOLDER_FAILED', message: err?.message || String(err) });
    }
  });

  // ---------- شجرة ملفات المكتب على القرص (قراءة فقط) ----------
  // المجلدات دي على جهاز المكتب، فمفيش قراءة من برّه إلا للمدير العام.
  const foldersGuard = (req: any, res: any) => {
    const role = callerRoleOf(req);
    if (!isLoopbackRequest(req) && !isFullAccessRole(role)) {
      res.status(403).json({
        success: false,
        error: 'FOLDERS_OFFICE_ONLY',
        message: 'قراءة مجلدات المكتب بتتم على جهاز المكتب أو من المدير العام.',
      });
      return false;
    }
    return true;
  };

  const resolveRoot = (raw: any) => {
    const given = String(raw || '').trim();
    if (!given) return path.join(process.cwd(), 'workspace_storage', 'الموكلين');
    return path.resolve(given);
  };

  app.post('/api/folders/tree', (req, res) => {
    try {
      if (!foldersGuard(req, res)) return;
      const body = (req.body || {}) as any;
      const baseRoot = resolveRoot(body.baseRoot);
      if (!fs.existsSync(baseRoot)) {
        return res.status(404).json({
          success: false,
          error: 'FOLDERS_ROOT_MISSING',
          message: `مجلد الموكلين مش موجود على الجهاز: ${baseRoot}`,
        });
      }
      const clientName = String(body.clientName || '').trim();
      const clients = clientName
        ? [scanClientDir(path.join(baseRoot, clientName))].filter((c) => c.opponents.length > 0)
        : scanClientRoot(baseRoot);
      return res.json({ success: true, baseRoot, clients, scannedAt: new Date().toISOString() });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: 'FOLDERS_TREE_FAILED', message: err?.message || String(err) });
    }
  });

  app.post('/api/folders/drift-report', (req, res) => {
    try {
      if (!foldersGuard(req, res)) return;
      const baseRoot = resolveRoot((req.body || {}).baseRoot);
      if (!fs.existsSync(baseRoot)) {
        return res.status(404).json({
          success: false,
          error: 'FOLDERS_ROOT_MISSING',
          message: `مجلد الموكلين مش موجود على الجهاز: ${baseRoot}`,
        });
      }
      const documents = Array.isArray(officeDbStore?.documents) ? officeDbStore.documents : [];
      const report = buildDriftReport(baseRoot, scanClientRoot(baseRoot), documents);
      return res.json({ success: true, report });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: 'FOLDERS_DRIFT_REPORT_FAILED', message: err?.message || String(err) });
    }
  });

  /**
   * تسجيل ملف حطه المستخدم بإيده في مجلد القضية: بيتحوّل لسجل مستند
   * في البرنامج بدل ما يفضل ملف مجهول على القرص. الملف نفسه ما بيتحركش.
   */
  app.post('/api/folders/register-file', (req, res) => {
    try {
      if (!foldersGuard(req, res)) return;
      const body = (req.body || {}) as any;
      const baseRoot = resolveRoot(body.baseRoot);
      const clientName = String(body.clientName || '').trim();
      const opponent = String(body.opponent || '').trim();
      const caseNo = String(body.caseNo || '').trim();
      const relPath = String(body.relPath || '').trim();
      if (!clientName || !relPath) {
        return res.status(400).json({ success: false, error: 'REGISTER_FIELDS_MISSING', message: 'اسم الموكل ومسار الملف مطلوبين.' });
      }
      const fullPath = path.resolve(baseRoot, clientName, opponent, relPath);
      const rootResolved = path.resolve(baseRoot);
      if (!fullPath.startsWith(rootResolved + path.sep)) {
        return res.status(400).json({ success: false, error: 'REGISTER_PATH_OUTSIDE_ROOT', message: 'مسار الملف برّه مجلد الموكلين.' });
      }
      let st: fs.Stats | null = null;
      try {
        st = fs.statSync(fullPath);
      } catch {
        st = null;
      }
      if (!st || !st.isFile()) {
        return res.status(404).json({ success: false, error: 'REGISTER_FILE_MISSING', message: 'الملف مش موجود على القرص بالمسار ده.' });
      }
      const fileName = path.basename(fullPath);
      const existing = (Array.isArray(officeDbStore?.documents) ? officeDbStore.documents : []).find(
        (d: any) =>
          String(d?.file_name || '').trim().toLowerCase() === fileName.toLowerCase() &&
          String(d?.case_no || '').trim() === caseNo
      );
      if (existing) {
        return res.json({ success: true, alreadyRegistered: true, document: existing });
      }
      const doc = {
        id: `doc_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
        title: fileName.replace(/\.[^.]+$/, ''),
        file_name: fileName,
        file_path: fullPath,
        file_url: '',
        size_bytes: st.size,
        file_size_bytes: st.size,
        client_name: clientName,
        opponent_name: opponent,
        case_no: caseNo,
        doc_type: 'مستند مضاف يدوياً',
        document_category: 'general',
        source: 'folder_scan',
        created_at: new Date().toISOString(),
      };
      if (!officeDbStore) officeDbStore = {} as any;
      if (!Array.isArray(officeDbStore.documents)) officeDbStore.documents = [];
      officeDbStore.documents.push(doc);
      officeDbStore.updated_at = new Date().toISOString();
      const saved = persistOfficeDbStoreSync();
      return res.json({ success: true, saved, document: doc });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: 'REGISTER_FILE_FAILED', message: err?.message || String(err) });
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
      if (fs.existsSync(LOCAL_OFFICE_STORE_PATH)) {
        return JSON.parse(fs.readFileSync(LOCAL_OFFICE_STORE_PATH, 'utf-8'));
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
  // حالة المكتب من الجهاز نفسه: واجهة الشبكة + Tailscale. قراءة محلية بحتة —
  // مفيش أي طلب خارجي، ومفيش أي انتظار. الضوء ده حالة، مش وصلة.
  app.get('/api/office/self-status', (req, res) => {
    let tailscale = false;
    let interfacesUp = 0;
    try {
      const all = os.networkInterfaces();
      for (const name of Object.keys(all)) {
        for (const info of all[name] || []) {
          if (!info || info.internal) continue;
          interfacesUp += 1;
          if (/^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(String(info.address || ''))) tailscale = true;
        }
      }
    } catch {
      /* لو القراءة فشلت، بنقول الحقيقة: مش قادرين نتأكد */
    }
    res.json({ success: true, tailscale, interfacesUp, at: new Date().toISOString() });
  });

  app.get('/api/office/devices', requireLocalAdmin, async (req, res) => {
    try {
      // الجهاز اللي بيسأل مش لازم يعرف رقم المكتب: بنستخدم مكتب المخزن نفسه.
      const officeId =
        (req.query.officeId as string) ||
        String(getLocalOfficeStore()?.officeId || '') ||
        'legalai_master_office';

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
    const profile = requireFullAccess(req, res);
    if (!profile) return;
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
      const onDisk = JSON.parse(openStoreText(fs.readFileSync(DB_STORAGE_PATH, 'utf-8')));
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
  // مجلد النسخ جوه مجلد بيانات المكتب، مش في مجلد التشغيل: النسخ ما تضيعش
  // لو البرنامج اتشغّل من مكان تاني.
  const BACKUPS_DIR = path.join(DATA_DIR, '.office_sync_backups');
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
        meshIp: netInfo.dedicatedMeshIp || '',
        port: 5050,
        bindMode: 'all',
        requireApproval: true,
        allowNewPairing: true,
        autoBackupHours: 6,
        lastAutoBackupAt: null,
        officeName: OFFICE_NAME_FROM_SETUP,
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
          officeDbStore.users.find((u: any) => u && isFullAccessRole(u.role) && !u.disabled) ||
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

  // آخر نتيجة حفظ: بتتعرض في /api/health عشان الواجهة تقولها للمستخدم بدل
  // ما الحفظ يفشل في صمت والبيانات تختفي بعد إعادة التشغيل.
  let lastPersistOkAt = '';
  let lastPersistError = '';

  /**
   * أرقام ملفات الموكلين: رقم لكل موكل، بيتاخد مرة واحدة، ما بيتغيّرش، وما
   * بيتعاد استخدامه — حتى لو الموكل اتحذف. الرقم هو هوية المجلد على القرص،
   * فالاسم يقدر يتغيّر والرقم يفضل. الترقيم بيتم على المكتب مرة واحدة لكل
   * موكل مالوش رقم، وبيتخزن في المخزن نفسه.
   */
  function ensureClientFileNumbers(target: any): boolean {
    if (!target || typeof target !== 'object') return false;
    const clients = Array.isArray(target.clients) ? target.clients : [];
    if (clients.length === 0) return false;
    const counters = target.counters && typeof target.counters === 'object' ? { ...target.counters } : {};
    let next = Number(counters.clientFileNo) > 0 ? Number(counters.clientFileNo) : 100;
    const used = new Set<number>();
    for (const client of clients) {
      const value = Number(client?.fileNo);
      if (Number.isFinite(value) && value > 0) used.add(value);
    }
    let changed = false;
    // الأقدم الأول: الرقم بيمشي مع ترتيب الإنشاء، فالسجل القديم ما بياخدش رقم متأخر.
    const pending = clients
      .filter((client: any) => client && !(Number(client.fileNo) > 0))
      .sort((a: any, b: any) => String(a.created_at || '').localeCompare(String(b.created_at || '')));
    for (const client of pending) {
      next += 1;
      while (used.has(next)) next += 1;
      client.fileNo = next;
      used.add(next);
      changed = true;
    }
    if (changed || Number(counters.clientFileNo) !== next) {
      target.counters = { ...counters, clientFileNo: next };
      return true;
    }
    return false;
  }

  /**
   * تطبيع اسم الخصم للمقارنة: التشكيل والتطويل و«أ/إ/آ» و«ى/ي» و«ة/ه»
   * والمسافات الزيادة ما بيفرقوش. الاسم المعروض ما بيتغيّرش — ده مفتاح
   * مطابقة بس، عشان «محمد فتحي» و«محمد فتحى» يبقوا خصم واحد.
   */
  function normalizeOpponentName(raw: unknown): string {
    return String(raw || '')
      .replace(/[\u0617-\u061A\u064B-\u0652\u0670\u06D6-\u06ED]/g, '')
      .replace(/[أإآٱ]/g, 'ا')
      .replace(/ى/g, 'ي')
      .replace(/ئ/g, 'ي')
      .replace(/ؤ/g, 'و')
      .replace(/ة/g, 'ه')
      .replace(/[\u0640\u200f\u200e]/g, '')
      .replace(/[^\p{L}\p{N}\s]/gu, ' ')
      // المسافة بين الكلمتين بتفضل هنا: هي الفرق بين «محمد فتحي» و«محمد فتحى»
      // وبين «محمد علي» و«محمدعلي». توحيد المسافات بيحصل في مفتاح الكتابة لوحده.
      .replace(/\s+/g, ' ')
      .trim()
      .toLowerCase();
  }

  /**
   * الخصوم سجلات حقيقية: لكل خصم سجل باسمه ورقم ملف ثابت، والقضية بتشير
   * لسجلات الخصوم بأرقامها (opponentIds) مش بنص الاسم.
   *
   * - الاسم المطبَّع هو مفتاح التكرار: سجلين بنفس الاسم المطبَّع بيتحوّلوا
   *   لسجل واحد، والتاني بيتحفظ كاسم بديل (aliases) ومعلَّم إنه ادمج — مش
   *   بيتمسح، عشان أي قضية قديمة كانت بتشيره تفضل مفهومة.
   * - رقم الملف بيتاخد مرة واحدة وما بيتعاد استخدامه، زي أرقام الموكلين.
   */
  function ensureOpponentRecords(target: any): boolean {
    if (!target || typeof target !== 'object') return false;
    const cases = Array.isArray(target.cases) ? target.cases : [];
    const records: any[] = Array.isArray(target.opponents) ? target.opponents.filter((r: any) => r && typeof r === 'object') : [];
    const counters = target.counters && typeof target.counters === 'object' ? { ...target.counters } : {};
    let changed = false;

    const namesFromCases: { name: string; caseRow: any }[] = [];
    for (const caseRow of cases) {
      if (!caseRow || caseRow.isDeleted || caseRow.is_deleted) continue;
      const collected: string[] = [];
      if (Array.isArray(caseRow.opponents)) {
        for (const o of caseRow.opponents) {
          const name = typeof o === 'string' ? o : String(o?.name || '').trim();
          if (name) collected.push(name);
        }
      }
      if (collected.length === 0) {
        const legacy = String(caseRow.opp || caseRow.opponent || '').trim();
        if (legacy) {
          legacy
            .split(/[،,]/)
            .map((part) => part.trim())
            .filter(Boolean)
            .forEach((name) => collected.push(name));
        }
      }
      for (const name of collected) namesFromCases.push({ name, caseRow });
    }

    if (records.length === 0 && namesFromCases.length === 0) return false;

    // مفتاح الهوية = الاسم زي ما اتكتب بالحرف: بيشيل التشكيل والتطويل
    // والمسافات الزيادة وحالة الحرف بس. مش بيوحّد «ى/ي» ولا «ة/ه» ولا «أ/ا»،
    // عشان «محمد فتحي» و«محمد فتحى» يبقوا سجلين منفصلين لحد ما المكتب يوافق
    // على الدمج. التوحيد الكامل بيحصل في مفتاح الكتابة بتاع تقرير الدمج بس.
    const identityKey = (raw: unknown) =>
      String(raw || '')
        .replace(/[\u0617-\u061A\u064B-\u0652\u0670\u06D6-\u06ED]/g, '')
        .replace(/[\u0640\u200f\u200e]/g, '')
        .replace(/\s+/g, ' ')
        .trim()
        .toLowerCase();

    const byIdentity = new Map<string, any>();
    for (const rec of records) {
      if (rec.isMerged) continue;
      const key = identityKey(rec.name);
      if (!key) continue;
      if (!rec.spellingKey) {
        rec.spellingKey = normalizeOpponentName(rec.name).replace(/\s+/g, '');
        changed = true;
      }
      if (!byIdentity.has(key)) byIdentity.set(key, rec);
    }

    let next = Number(counters.opponentFileNo) > 0 ? Number(counters.opponentFileNo) : 100;
    const used = new Set<number>();
    for (const rec of records) {
      const value = Number(rec?.fileNo);
      if (Number.isFinite(value) && value > 0) used.add(value);
    }
    const seenNames = new Set<string>();
    for (const { name } of namesFromCases) {
      const key = identityKey(name);
      if (!key || seenNames.has(key)) continue;
      seenNames.add(key);
      if (byIdentity.has(key)) continue;
      next += 1;
      while (used.has(next)) next += 1;
      used.add(next);
      const rec = {
        id: `opp_${next}`,
        name: String(name).trim().replace(/\s+/g, ' '),
        fileNo: next,
        createdAt: new Date().toISOString(),
        aliases: [],
        spellingKey: normalizeOpponentName(name).replace(/\s+/g, ''),
        source: 'case',
      };
      records.push(rec);
      byIdentity.set(key, rec);
      changed = true;
    }

    // ربط كل قضية بسجل خصمها المكتوب. مفيش دمج هنا خالص.
    for (const { name, caseRow } of namesFromCases) {
      const rec = byIdentity.get(identityKey(name));
      if (!rec?.id) continue;
      const ids: string[] = Array.isArray(caseRow.opponentIds) ? caseRow.opponentIds.filter(Boolean) : [];
      if (!ids.includes(rec.id)) {
        caseRow.opponentIds = [...ids, rec.id];
        changed = true;
      }
    }

    if (changed || Number(counters.opponentFileNo) !== next) {
      target.opponents = records;
      target.counters = { ...counters, opponentFileNo: next };
      return true;
    }
    return false;
  }

  function persistOfficeDbStoreSync(): boolean {
    try {
      persistOfficeDbStoreSyncInner();
      STORE_REVISION += 1;
      lastPersistOkAt = new Date().toISOString();
      lastPersistError = '';
      return true;
    } catch (err) {
      lastPersistError = String((err as Error)?.message || err);
      console.warn('[store] persist failed:', lastPersistError);
      return false;
    }
  }

  function persistOfficeDbStoreSyncInner() {
    if (!officeDbStore) return;
    // قاعدة واحدة: مفيش كتابة لمخزن ما اتحمّلش، ومفيش كتابة مخزن فاضي فوق
    // مخزن فيه سجلات. الحالتين دول هما اللي بيمسحوا شغل المحامي في السكوت.
    if (storeLoadSource === 'failed') {
      throw new Error(
        `المخزن اللي على القرص (${DB_STORAGE_PATH}) ما اتحمّلش، فمش بنكتب فوقه. النسخة الاحتياطية: ${DB_STORAGE_PATH}.bak`
      );
    }
    if (storeRowsAtBoot > 0 && countStoreRows(officeDbStore) === 0) {
      throw new Error(
        `رفض كتابة مخزن فاضي فوق مخزن فيه ${storeRowsAtBoot} سجل (المسار: ${DB_STORAGE_PATH})`
      );
    }
    officeDbStore.updated_at = new Date().toISOString();
    // كتابة على ملف مؤقت وبعدين استبدال: لو العملية اتقطعت في النص، المخزن
    // القديم بيفضل سليم بدل ما يبقى نص ملف — مفيش حالة نصف مكتوبة.
    // نسخة احتياطية من الملف الحالي قبل أي كتابة جديدة — بنفس الطريقة الذرّية:
    // لو العملية اتقطعت في نص النسخ، النسخة القديمة السليمة تفضل مكانها بدل ما
    // يبقى عندنا ملفين نصهم مكتوب.
    try {
      if (fs.existsSync(DB_STORAGE_PATH)) {
        const bakTmp = `${DB_STORAGE_PATH}.bak.tmp-${process.pid}`;
        fs.copyFileSync(DB_STORAGE_PATH, bakTmp);
        fs.renameSync(bakTmp, `${DB_STORAGE_PATH}.bak`);
      }
    } catch {
      /* النسخة الاحتياطية إضافة أمان، مش شرط للحفظ */
    }
    // كتابة على ملف مؤقت، وتفريغه على القرص بالـfsync قبل الاستبدال: من غير
    // الـfsync ممكن اسم الملف يتغيّر قبل ما محتواه يوصل للقرص، فيطلع ملف صفر
    // أو نصّه بعد انقطاع كهرباء — وده بالظبط شكل الملف «غير المقروء».
    const tmpPath = `${DB_STORAGE_PATH}.tmp-${process.pid}`;
    const payload = sealStorePayload(JSON.stringify(officeDbStore, null, 2));
    // أي مستند اتشال أو اتحذف: بايتاته بتتشال معاه، مش تفضل قابلة للتحميل.
    try { sweepDocumentTransfers(); } catch { /* التنظيف مش شرط للحفظ */ }
    const fd = fs.openSync(tmpPath, 'w');
    try {
      fs.writeFileSync(fd, payload, 'utf-8');
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    fs.renameSync(tmpPath, DB_STORAGE_PATH);
    // نتأكد إن الملف على القرص فعلًا قبل ما نقول إن الحفظ تم.
    const onDisk = fs.readFileSync(DB_STORAGE_PATH, 'utf-8');
    if (onDisk.length < 2) throw new Error('الملف على القرص فاضي بعد الكتابة');
    if (STORE_SEAL_KEY && !isSealedStoreText(onDisk)) throw new Error('الملف اتكتب مش مقفول');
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
        if (byDevice.wipeRequired) {
          return {
            valid: false,
            statusCode: 401,
            error: 'ACCOUNT_DELETED',
            accessStatus: 'deleted',
            device: byDevice,
            message: 'الحساب ده اتشال من المكتب، فكل بياناته على الجهاز ده اتمسحت. اربط الجهاز من جديد بحساب تاني.',
          };
        }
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

  // ── التوكن بيحمل الدور والفرع والقناة ────────────────────────────────────
  // قناتين بس: 1 المدير العام، 2 المحامي المساعد. المكتب الرئيسي هو الهب
  // نفسه، فمالهوش قناة إرسال ولا رقم.
  // التوكن هو المصدر الوحيد: المكتب بيصدره مرة واحدة عند الربط، والجهاز ما
  // بيختارش وما بيعلنش حاجة — المكتب بيقرا من التوكن وبيصنّف.
  const CHANNEL_NUMBER_BY_ROLE: Record<string, number> = {
    general_manager: 1,
    assistant_lawyer: 2,
  };
  const CHANNEL_NAME_BY_NUMBER: Record<number, string> = {
    1: 'general_manager',
    2: 'assistant',
  };

  // أرقام اتلغت: 3 كان المحامي و4 كان المكتب. التوكنات اللي اتصدرت قبل
  // الترقيم الجديد لسه في إيد أجهزة مربوطة، فبنقراها بالرقم الجديد بدل ما
  // نقفل الجهاز على صاحبه.
  const LEGACY_CHANNEL_NUMBERS: Record<number, number> = { 3: 2, 4: 0 };

  function channelNumberForRole(role: string): number {
    return CHANNEL_NUMBER_BY_ROLE[String(role || '').trim()] || 0;
  }

  function normalizeChannelNumber(number: number): number {
    const mapped = LEGACY_CHANNEL_NUMBERS[number];
    return mapped === undefined ? number : mapped;
  }

  function deviceTokenSigningKey(): string {
    const store = ensureStoreInitialized();
    if (!store.deviceTokenKey) {
      store.deviceTokenKey = crypto.randomBytes(32).toString('hex');
      persistOfficeDbStoreSync();
    }
    return String(store.deviceTokenKey);
  }

  /** التوكن: lai1.<payload b64url>.<hmac>. الحمولة فيها الجهاز والحساب والدور والفرع ورقم القناة. */
  function mintDeviceToken(claims: { deviceId: string; uid: string; role: string; branchId: string }): string {
    const payload = {
      v: 1,
      d: String(claims.deviceId || ''),
      u: String(claims.uid || ''),
      r: String(claims.role || ''),
      b: String(claims.branchId || 'main'),
      c: channelNumberForRole(claims.role),
      iat: Date.now(),
      n: crypto.randomBytes(9).toString('hex'),
    };
    const body = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
    const sig = crypto.createHmac('sha256', deviceTokenSigningKey()).update(body).digest('base64url');
    return `lai1.${body}.${sig}`;
  }

  function parseDeviceToken(token: string): any | null {
    const raw = String(token || '').trim();
    if (!raw.startsWith('lai1.')) return null;
    const parts = raw.split('.');
    if (parts.length !== 3) return null;
    const [, body, sig] = parts;
    const expected = crypto.createHmac('sha256', deviceTokenSigningKey()).update(body).digest('base64url');
    const a = Buffer.from(sig);
    const b = Buffer.from(expected);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
    try {
      const claims = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
      return claims && typeof claims === 'object' ? claims : null;
    } catch {
      return null;
    }
  }

  /**
   * فحص التوكن مقابل سجل الجهاز: القناة لازم تكون جواه ومطابقة لدور الجهاز،
   * والدور والفرع كمان. أي اختلاف بيترفض باسمه قبل أي كتابة.
   */
  // دور صاحب الجهاز من سجلات المكتب نفسه. مكان واحد، عشان حارس القناة وحارس
  // الدور يقرأوا نفس الحقيقة بدل ما كل واحد يعمل بحثه.
  function accountRoleForDevice(deviceRow: any): string {
    try {
      const users: any[] = Array.isArray((officeDbStore as any)?.users) ? (officeDbStore as any).users : [];
      const owner = users.find((u: any) => u && (String(u.uid || '') === String(deviceRow?.uid || '')
        || (Array.isArray(u.deviceIds) && u.deviceIds.includes(String(deviceRow?.deviceId || '')))));
      return String(owner?.role || '');
    } catch { return ''; }
  }

  function tokenChannelRefusal(
    req: express.Request,
    deviceRow: any,
    token: string
  ): { error: string; message: string; expected?: number; declared?: number; expectedChannel?: number; expectedChannelName?: string } | null {
    if (isLoopbackRequest(req) && !token) return null;
    const claims = parseDeviceToken(token);
    if (!claims) {
      return {
        error: 'TOKEN_INVALID',
        message: 'توكن الجهاز مش سليم. اربط الجهاز من جديد برمز من المكتب.',
      };
    }
    const number = Number(claims.c || 0);
    const rowRole = String(deviceRow?.role || '');
    // صف الجهاز بيتبع حساب صاحبه في سجلات المكتب: لو المكتب غيّر دور الحساب،
    // صف الجهاز بيتظبط من سجل المكتب نفسه (مش من التوكن).
    const accountRole = accountRoleForDevice(deviceRow);
    // المكتب مالهوش قناة، فالتوكن بتاعه بيطلع بـ c=0 وده مش نقص في التوكن.
    // الاستثناء ده للدور المكتبي بس، والفحوصات اللي بعده كلها بتشتغل عليه زي
    // أي جهاز: توقيع التوكن، تطابق الجهاز، الدور المسجّل، والإلغاء.
    const officeHasNoChannel = String(accountRole || rowRole || '').trim() === 'office';
    if (!number && !officeHasNoChannel) {
      return {
        error: 'TOKEN_CHANNEL_MISSING',
        message: 'التوكن مش حامل رقم قناة. اربط الجهاز من جديد برمز من المكتب.',
      };
    }
    if (accountRole && rowRole && accountRole !== rowRole) {
      try {
        (deviceRow as any).role = accountRole;
        (deviceRow as any).roleFromAccountAt = new Date().toISOString();
        persistOfficeDbStoreSync();
        console.log('[sync] device-row-follows-account', JSON.stringify({ deviceId: deviceRow?.deviceId, from: rowRole, to: accountRole }));
      } catch { /* التوفيق مايكسرش الطلب */ }
    }
    const officeRole = accountRole || rowRole;
    // الدور من سجلات المكتب، مش من التوكن: التوكن مابيغيّرش صف الجهاز ولا صف
    // المستخدم. جهاز بيقول عن نفسه «مدير عام» وهو مسجّل محامي مساعد، المكتب
    // بيعتبره محامي مساعد — والفرق بيتسجل، مش بيتنفّذ.
    if (officeRole && String(claims.r || '') !== officeRole) {
      // الجهاز قال عن نفسه دور غير اللي المكتب حاططه للحساب: المكتب بيمشي على
      // سجله ويرفض الطلب بالاسم، مش يسمع كلام الجهاز.
      return {
        error: 'ROLE_MISMATCH',
        message: 'الدور اللي الجهاز قاله غير الدور المسجل للحساب عند المكتب. المكتب بيمشي على سجله، والطلب ما اتنفذش.',
        expected: channelNumberForRole(officeRole),
        declared: number,
      };
    }
    const effectiveRole = String((deviceRow as any)?.role || officeRole);
    const expectedChannelNumber = channelNumberForRole(effectiveRole);
    // المكتب مالهوش قناة: دوره ما بيتطابقش مع أي رقم، فما فيش رفض بسببه.
    if (expectedChannelNumber > 0 && normalizeChannelNumber(number) !== expectedChannelNumber) {
      return {
        error: 'TOKEN_CHANNEL_MISMATCH',
        message: `قناة التوكن (${number}) مش قناة دور الجهاز (${expectedChannelNumber}). الطلب ما اتنفذش.`,
        expected: expectedChannelNumber,
        declared: number,
        expectedChannel: expectedChannelNumber,
        expectedChannelName: CHANNEL_NAME_BY_NUMBER[channelNumberForRole(rowRole)] || '',
      };
    }
    if (String(claims.d || '') && deviceRow && String(claims.d) !== String(deviceRow.deviceId || '')) {
      return {
        error: 'TOKEN_DEVICE_MISMATCH',
        message: 'التوكن مش بتاع الجهاز ده. الطلب ما اتنفذش.',
      };
    }
    return null;
  }

  function checkSyncCallerAuth(req: express.Request, parsedBody?: any) {
    const body = parsedBody || req.body || {};
    const token = extractBearerTokenFromReq(req);
    // جهاز المكتب نفسه (loopback أو عنوانه الذاتي) هو السلطة المحلية: يزامن
    // بدون توكن جهاز، مثل ما كان قبل enforce. لكن لو الطلب معاه توكن جهاز
    // معروف، فهو جهاز بيعلن نفسه — وبيتحاسب كجهاز حتى لو جاي من نفس الجهاز.
    if (isLoopbackRequest(req) || isOwnMachineAddress(req)) {
      const known = token
        ? listNormalizedWebDevices().find(
            (d: any) => d && (d.authToken === token || d.sessionToken === token || d.revokedToken === token)
          )
        : null;
      if (!known) return null;
    }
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

    // تحصين إضافي، مش إصلاح عيب مُثبت: التوكن إلزامي على مسار المزامنة.
    // اللي فات فوق هو الحالات المسموحة صراحةً (جهاز المكتب نفسه، أو طلب
    // مجهول بيترفض بالاسم). اللي بيوصل هنا معاه هوية بيعلنها، ومعرّف الجهاز
    // مش سر (بيبان في السجلات وفي شاشة الربط) — فبنطلب التوكن دايماً.
    // ملاحظة أمانة: الحالة البعيدة (جهاز على الشبكة بمعرّف معروف ومن غير
    // توكن) مش مثبت إنها كانت بتوصل للسطر ده؛ اتقفل المسار لأن تكلفة قفله
    // صفر، مش لأنه اتثبت إنه مفتوح.
    return authenticateMeshReq(req, { requireToken: true, body });
  }

  function pruneWebBackups(maxKeep = 2, protectFileNames: string[] = []) {
    // التقليم بيشتغل على كل مجلد نسخ على حدة: مجلد المستخدم أولًا، ومجلد
    // البرنامج كمان، عشان ما يتكومش في أي مكان.
    let removed = 0;
    for (const dir of webBackupDirs()) removed += pruneWebBackupsIn(dir, maxKeep, protectFileNames);
    return removed;
  }
  function pruneWebBackupsIn(dir: string, maxKeep: number, protectFileNames: string[] = []) {
    if (!fs.existsSync(dir)) return 0;
    const protectedSet = new Set(protectFileNames.map((n) => path.basename(String(n))));
    const files = fs.readdirSync(dir).filter((f) => f.endsWith('.json'));
    const parsedEntries = files
      .map((fileName) => {
        try {
          const fullPath = path.join(dir, fileName);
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
    // مفيش مسار افتراضي: النسخة السريعة بتتكتب في المجلد اللي المستخدم اختاره
    // بس، لأنه ملف نصي فيه أسماء موكلين. لو مفيش مجلد، أو المجلد اختفى، ده
    // فشل باسمه — إلا نسخة ما قبل الاستعادة، دي شبكة أمان لحظية.
    const configuredDir = String(store?.meshConfig?.backupDirectory || store?.settings?.mesh_config?.backupDirectory || '').trim();
    const usableDir = Boolean(configuredDir) && fs.existsSync(configuredDir);
    if (!usableDir && label !== 'pre_restore') {
      throw new Error(configuredDir
        ? 'BACKUP_DESTINATION_UNAVAILABLE: مجلد النسخة السريعة مش متاح (اتحذف أو القرص مش موصول). اختار مجلد تاني.'
        : 'BACKUP_DESTINATION_REQUIRED: مفيش مجلد للنسخة السريعة. اختار المجلد الأول، ومفيش نسخة بتتعمل لحد ما تختار.');
    }
    const targetDir = usableDir ? configuredDir : BACKUPS_DIR;
    if (!fs.existsSync(targetDir)) {
      fs.mkdirSync(targetDir, { recursive: true });
    }
    const safeLabel = String(label || 'manual').replace(/[^a-zA-Z0-9_-]/g, '_');
    const now = new Date();
    const fileName = `backup_${now.toISOString().replace(/[:.]/g, '-')}_${safeLabel}.json`;
    const filePath = path.join(targetDir, fileName);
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

  // الربط والمزامنة والنسخ الاحتياطي: قرارات إدارية. المكتب نفسه (loopback) أو مدير.
  // إخفاء الشاشة مش كفاية — أي دور تاني بيترفض هنا بالاسم.
  const requireManagerOrOffice = (req: express.Request, res: express.Response, next: express.NextFunction) => {
    // جهاز المكتب لازم يثبت إنه هو: loopback لوحده مش كفاية (نفس الدرس اللي
    // اتاخد في مسجّل التعارضات — جهاز مربوط بيبعت من جهاز المكتب مش المكتب).
    if (isOfficeUiRequest(req)) return next();
    const actor = hubActorOf(req);
    const role = String((actor && actor.profile && actor.profile.role) || callerRoleOf(req) || '');
    if (isFullAccessRole(role)) return next();
    return res.status(403).json({ success: false, error: 'FORBIDDEN', message: 'الربط والمزامنة والنسخ الاحتياطي للمديرين فقط' });
  };
  app.use('/api/mesh', (req, res, next) => {
    // القراءة العادية مسموحة (حالة الشبكة)؛ القرارات والنسخ والتشخيص الحسّاس لأ.
    const plainRead = req.method === 'GET' && !/^\/(audit-log|wipe-command|backups)/.test(req.path);
    if (plainRead) return next();
    // مسار الجهاز على نقله هو (رفع/إكمال ملف) مسموح للجهاز المربوط: نفس
    // الاستثناء اللي في بوابة /api/mesh التانية، وإلا تليفون المحامي ما يقدرش
    // يرفع مستند.
    if (isDeviceOwnedMeshRoute(req)) return next();
    return requireManagerOrOffice(req, res, next);
  });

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
      return sendServerError(res, err);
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
      return sendServerError(res, err);
    }
  });

  // منفذ المكتب (اللي الربط والمزامنة بيمشوا عليه). بيتحفظ في ports.json اللي
  // البرنامج بيقراه وقت التشغيل، فالتغيير بيبان بعد إعادة التشغيل — والشاشة بتقول كده.
  app.post('/api/mesh/hub-port', (req, res) => {
    try {
      const profile = requireFullAccess(req, res, 'منفذ المكتب للمدير العام فقط.');
      if (!profile) return;
      const requested = Number((req.body || {}).port);
      if (!Number.isInteger(requested) || requested < 1024 || requested > 65535) {
        return res.status(400).json({ success: false, error: 'BAD_PORT', message: 'المنفذ لازم يكون رقم بين 1024 و65535.' });
      }
      const file = path.join(DATA_DIR, 'ports.json');
      let current: any = {};
      try { current = JSON.parse(fs.readFileSync(file, 'utf8')) || {}; } catch { current = {}; }
      const next = { ...current, hub: requested };
      fs.writeFileSync(file, JSON.stringify(next, null, 2));
      appendAuditEntry('mesh_config', 'hub_port', String(requested), 'web');
      return res.json({ success: true, port: requested, restartRequired: requested !== PORT, currentPort: PORT });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: 'HUB_PORT_FAILED', message: String(err && err.message ? err.message : err) });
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
      return sendServerError(res, err);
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
      return sendServerError(res, err);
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
      return sendServerError(res, err);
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

  app.get('/api/mesh/config', (req, res) => {
    const store = ensureStoreInitialized();
    const { profile } = hubActorOf(req);
    const fullView = Boolean(profile && isFullAccessRole(profile.role)) || isOfficeUiRequest(req);
    if (!fullView) {
      // أقل معلومات تكفي الربط: اسم المكتب وهل الربط مفتوح والمنفذ. عنوان المكتب
      // على الشبكة وتفاصيل إعداداته مابتطلعش لطلب غير موثق.
      return res.json({
        success: true,
        config: {
          officeId: store.meshConfig?.officeId || '',
          officeName: store.meshConfig?.officeName || '',
          allowNewPairing: Boolean(store.meshConfig?.allowNewPairing),
        },
        serverStatus: { isRunning: true, port: store.meshConfig?.port || 5050 },
      });
    }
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
      // الإعداد ده بقى بلا أثر: كل دفع من جهاز بيتحوّل لطلب اعتماد دايمًا.
      // بنحفظه زي ما هو عشان النسخ القديمة ما تتكسرش، ومش بيتقرا في أي قرار.
      requireApproval: prev.requireApproval,
      allowNewPairing: typeof body.allowNewPairing === 'boolean' ? body.allowNewPairing : prev.allowNewPairing !== false,
      autoBackupHours: body.autoBackupHours !== undefined && Number.isFinite(Number(body.autoBackupHours))
        ? Math.max(0, Number(body.autoBackupHours))
        : prev.autoBackupHours,
      officeName: typeof body.officeName === 'string' && body.officeName.trim() ? body.officeName.trim() : prev.officeName,
      // مجلد النسخ: لازم يكون مسار مطلق وموجود، ومش جوّه مجلد بيانات البرنامج.
      backupDirectory: (() => {
        if (body.backupDirectory === undefined) return prev.backupDirectory || '';
        const wanted = String(body.backupDirectory || '').trim();
        if (!wanted) return '';
        if (!path.isAbsolute(wanted) || !fs.existsSync(wanted)) return prev.backupDirectory || '';
        const insideApp = path.relative(path.resolve(DATA_DIR), path.resolve(wanted));
        if (!insideApp || (!insideApp.startsWith('..') && !path.isAbsolute(insideApp))) return prev.backupDirectory || '';
        return path.resolve(wanted);
      })(),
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

  app.get('/api/mesh/devices', (req, res) => {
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
    // المدير العام بيشوف المكتب كله. أي حساب تاني بيشوف صفّه هو، وبيتعرف
    // عليه من التوكن أو من معرّف الجهاز اللي في الطلب.
    const actorProfile = (req as any).legalaiActor?.profile || null;
    if (!actorProfile) return res.status(401).json({ success: false, error: 'UNAUTHENTICATED' });
    const isOfficeManager = isFullAccessRole(actorProfile.role);
    const visible = isOfficeManager
      ? devices
      : devices.filter((device: any) => String(device?.deviceId || '') === String((req as any).legalaiActor?.deviceId || '').trim());
    // Never expose bearer/session/revocation tokens through the inventory API,
    // including to managers. Tokens are delivered only by the pairing flow.
    const safeDevices = visible.map(({ authToken, sessionToken, revokedToken, ...rest }: any) => rest);
    return res.json({ success: true, devices: safeDevices, scope: isOfficeManager ? 'office' : 'own' });
  });

  app.post('/api/mesh/devices', async (req, res) => {
    try {
      const store = ensureStoreInitialized();
      // المسار ده بيعمل جهاز جديد ويصدر اعتماد، فهو اقتران جديد بيخضع لنفس
      // المفتاح. مسار QR (devices/:id/qr) بيدير اعتماد جهاز قائم، فمش داخل هنا.
      if (store.meshConfig?.allowNewPairing === false) {
        return res.status(403).json({
          success: false,
          error: 'PAIRING_DISABLED',
          message: 'إقران أجهزة جديدة متوقف من إعدادات المكتب. المسار ده بيعمل جهاز جديد فمقفول مع المفتاح.',
        });
      }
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
        office_id: officeIdentityId(),
        mesh_ip: body.serverMeshIp || store.meshConfig.meshIp,
        port: store.meshConfig.port || 5050,
        lawyer_id: device.lawyerId,
        lawyer_name: device.lawyerName,
        device_id: device.deviceId,
        auth_token: device.authToken,
        issued_at: now,
      };

      const qrDataUrl = await buildDeviceQr(payload);

      return res.json({ success: true, device, qrDataUrl, payload });
    } catch (err: any) {
      return sendServerError(res, err);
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
        office_id: officeIdentityId(),
        mesh_ip: body.meshIp || body.serverMeshIp || store.meshConfig.meshIp,
        port: Number(body.port) || store.meshConfig.port || 5050,
        lawyer_id: device.lawyerId,
        lawyer_name: device.lawyerName,
        device_id: device.deviceId,
        auth_token: token,
        issued_at: new Date().toISOString(),
      };
      const qrDataUrl = await buildDeviceQr(payload);
      return res.json({ success: true, device, qrDataUrl, payload });
    } catch (err: any) {
      return sendServerError(res, err);
    }
  });

  app.delete('/api/mesh/devices/:deviceId', (req, res) => {
    const store = ensureStoreInitialized();
    const { deviceId } = req.params;
    const idx = store.lawyerDevices.findIndex((d: any) => d.deviceId === deviceId);
    if (idx < 0) return res.status(404).json({ success: false, error: 'DEVICE_NOT_FOUND' });
    const current = store.lawyerDevices[idx];

    if (req.query?.permanent === 'true' || req.query?.permanent === '1') {
      const isRevoked = isRevokedDevice(current);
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
    const isRevoked = isRevokedDevice(current);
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
    // الجهاز بيتبع حسابه: حساب موقوف أو مش موجود = مفيش تفعيل، ومفيش توكن،
    // ومفيش تغيير في حالة الجهاز. التفعيل مش باب خلفي لقيد الحساب.
    const ownerUid = String(current.uid || current.ownerUid || '').trim();
    if (ownerUid) {
      const owner = (Array.isArray(store.users) ? store.users : []).find((u: any) => u && String(u.uid || '') === ownerUid);
      const ownerActive = Boolean(owner) && owner.isActive !== false && owner.disabled !== true;
      if (!ownerActive) {
        return res.status(403).json({
          success: false,
          error: 'DEVICE_OWNER_INACTIVE',
          message: 'حساب صاحب الجهاز موقوف أو مش موجود. رجّع الحساب الأول وبعدها فعّل جهازه.',
        });
      }
    }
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

  /** حارس مسارات نقل الملفات: رد واحد موحّد لما توكن الجهاز مش صالح، وإلا هوية الجهاز. */
  const requireMeshAuth = (req: express.Request, res: express.Response): any | null => {
    const auth = authenticateMeshReq(req);
    if (!auth.valid) {
      res.status(auth.statusCode || 401).json({ success: false, error: auth.error, message: auth.message });
      return null;
    }
    return auth;
  };

  // Chunked Binary File Transfer Routes (matches Electron p2pServer.cjs & Android companion protocol)
  app.post('/api/mesh/files/start', (req, res) => {
    try {
      const auth = requireMeshAuth(req, res);
      if (!auth) return;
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
      const auth = requireMeshAuth(req, res);
      if (!auth) return;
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
      const auth = requireMeshAuth(req, res);
      if (!auth) return;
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
      const auth = requireMeshAuth(req, res);
      if (!auth) return;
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
      const auth = requireMeshAuth(req, res);
      if (!auth) return;
      const id = safeWebTransferId(req.params.transferId);
      const entry = webDownloadTransfers.get(id);
      const index = Number(req.params.index);
      if (!entry || !Number.isInteger(index) || index < 0 || index >= entry.chunk_count) {
        return res.status(404).json({ success: false, error: 'DOWNLOAD_TRANSFER_NOT_FOUND' });
      }
      // ملكية التحويل مش كفاية: لازم الجهاز ده يشوف المستند نفسه.
      const storeForDoc = ensureStoreInitialized();
      const docRow = documentRowFor(storeForDoc, String(entry.collection || 'documents'), String(entry.record_id || ''));
      if (!docRow || docRow.isDeleted === true || docRow.is_deleted === true) {
        dropTransferBytes(id);
        return res.status(410).json({ success: false, error: 'DOCUMENT_DELETED', message: 'المستند ده اتشال، وملفه مبقاش موجود على المكتب.' });
      }
      const actorForDoc: any = (req as any).legalaiActor;
      if (!deviceMaySeeDocument(actorForDoc?.profile, auth.device, docRow)) {
        return res.status(403).json({ success: false, error: 'DOCUMENT_NOT_YOURS', message: 'المستند ده مش من حق الجهاز ده. المكتب رفض التحميل.' });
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
    // قناة الفرز: ?channel=assistant|general_manager يفتح قناة
    // واحدة بس. الغياب معناه كل القنوات.
    const channelFilter = String(req.query?.channel || '').trim().toLowerCase();
    const allApprovals = (Array.isArray(store.pendingApprovals) ? store.pendingApprovals : []).filter((item: any) => item &&
      (isMainOfficeActor(req) || (item.entityType !== 'field_expense' && !isFieldFinanceRow(item.record))));
    const byStatus = statusFilter === 'all'
      ? allApprovals
      : allApprovals.filter((i: any) => i.status === statusFilter);
    const items = channelFilter
      ? byStatus.filter((i: any) => String(i.channel || 'assistant') === channelFilter)
      : byStatus;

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
          channel: String(i?.channel || ''),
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
      channel: String(i?.channel || ''),
      submittedAt: i?.submittedAt || null,
      reviewedAt: i?.reviewedAt || null,
      rejectionReason: i?.rejectionReason || null,
      recordPreview: previewOf(i?.record),
    });
    return res.json({ success: true, items: items.map(wireItemSafe), flattened: true });
  });

  /** مقدمة مسارات الاعتماد: الحارس، والطلب، وقاعدة إن قرار المكتب ما بيتغيّرش من جهاز. */
  const approvalPrelude = (req: express.Request, res: express.Response) => {
    const role = callerRoleOf(req);
    if (!isLoopbackRequest(req) && !isFullAccessRole(role)) {
      res.status(403).json({ success: false, error: 'APPROVAL_REQUIRES_MANAGER', message: 'الاعتماد للمدير العام أو المكتب الرئيسي فقط.' });
      return null;
    }
    const store = ensureStoreInitialized();
    const idx = store.pendingApprovals.findIndex((i: any) => i.id === req.params.id);
    if (idx < 0) {
      res.status(404).json({ success: false, error: 'APPROVAL_NOT_FOUND' });
      return null;
    }
    const item = store.pendingApprovals[idx];
    if (!isLoopbackRequest(req) && item.status !== 'pending_review') {
      res.status(409).json({
        success: false,
        error: 'DECISION_MADE_BY_OFFICE',
        message: 'الطلب ده اتحسم من المكتب الرئيسي، وقرار المكتب ما بيتغيّرش من جهاز.',
        status: item.status,
      });
      return null;
    }
    return { store, idx, item };
  };

  app.post('/api/mesh/approvals/:id/approve', (req, res) => {
    const prelude = approvalPrelude(req, res);
    if (!prelude) return;
    const { store, idx, item } = prelude;
    {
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
        // السجل المعتمد لازم يتطبع «approved» قبل الدمج: الطلب نفسه محفوظ
        // عليه pending_review، والسحب بيرمي أي سجل pending_review (server.ts:2883)،
        // فكان الاعتماد بينجح والسجل يفضل مخفي للأبد.
        const approvedRecord = {
          ...item.record,
          isDeleted: false,
          is_deleted: false,
          approval_status: 'approved',
          reviewed_at: at,
          updatedAt: Math.max(Date.now(), toEpochMs(item.record.updatedAt ?? item.record.updated_at, 0)),
          updated_at: at,
        };
        const { store: afterApprove } = authorityMergeStore(store, { [collection]: [approvedRecord] }, { deviceId: 'pc_local', isOffice: true, at });
        officeDbStore = afterApprove;
      }
      const targetIdx = officeDbStore.pendingApprovals.findIndex((i: any) => i.id === req.params.id);
      if (targetIdx >= 0) officeDbStore.pendingApprovals[targetIdx] = { ...officeDbStore.pendingApprovals[targetIdx], status: 'approved', reviewedAt: at, record: { ...(officeDbStore.pendingApprovals[targetIdx].record || {}), approval_status: 'approved' } };
      appendAuditEntry(item.entityType, 'approve_upsert', item.recordId, 'web');
      persistOfficeDbStoreSync();
      return res.json({ success: true, item: officeDbStore.pendingApprovals[targetIdx] });
    }
  });

  app.post('/api/mesh/approvals/:id/reject', (req, res) => {
    const prelude = approvalPrelude(req, res);
    if (!prelude) return;
    const { store, idx, item } = prelude;
    const nowMs = Date.now();
    const now = new Date(nowMs).toISOString();
    const reason = String(req.body?.reason || 'تم الرفض من مدير المكتب');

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

  // النسخة السريعة بقت في المجلد اللي المستخدم اختاره، فالبحث والاستعادة
  // والحذف لازم يدوّروا فيه الأول، وبعدين في مجلد البرنامج (نسخ قديمة أو
  // نسخة ما قبل الاستعادة).
  function webBackupDirs(): string[] {
    const store = ensureStoreInitialized();
    const chosen = String(store?.meshConfig?.backupDirectory || '').trim();
    return chosen && fs.existsSync(chosen) ? [chosen, BACKUPS_DIR] : [BACKUPS_DIR];
  }
  function findWebBackup(name: string): string | null {
    for (const dir of webBackupDirs()) {
      const candidate = path.join(dir, name);
      if (fs.existsSync(candidate)) return candidate;
    }
    return null;
  }

  app.get('/api/mesh/backups', (_req, res) => {
    try {
      const seen = new Set<string>();
      const entries: { dir: string; fileName: string }[] = [];
      for (const dir of webBackupDirs()) {
        if (!fs.existsSync(dir)) continue;
        for (const fileName of fs.readdirSync(dir).filter((f) => f.endsWith('.json'))) {
          if (seen.has(fileName)) continue;
          seen.add(fileName);
          entries.push({ dir, fileName });
        }
      }
      const backups = entries
        .map(({ dir, fileName }) => {
          try {
            const fullPath = path.join(dir, fileName);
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
      return sendServerError(res, err);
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
      return sendServerError(res, err);
    }
  });

  app.post('/api/mesh/backups/:id/restore', (req, res) => {
    try {
      const cleanName = path.basename(String(req.params.id || ''));
      const targetPath = findWebBackup(cleanName);
      if (!targetPath) return res.status(404).json({ success: false, error: 'BACKUP_FILE_NOT_FOUND' });
      const parsed = JSON.parse(fs.readFileSync(targetPath, 'utf-8'));
      if (!parsed || !parsed.data) return res.status(400).json({ success: false, error: 'INVALID_BACKUP_FORMAT' });
      createWebLocalBackup('pre_restore', { skipPrune: true });
      officeDbStore = parsed.data;
      appendAuditEntry('backup', 'restore', cleanName, 'web');
      persistOfficeDbStoreSync();
      pruneWebBackups(2);
      return res.json({ success: true, restoredFrom: cleanName });
    } catch (err: any) {
      return sendServerError(res, err);
    }
  });

  app.delete('/api/mesh/backups/:id', (req, res) => {
    try {
      const cleanName = path.basename(String(req.params.id || ''));
      if (!cleanName || !cleanName.endsWith('.json')) {
        return res.status(400).json({ success: false, error: 'INVALID_BACKUP_NAME' });
      }
      // الحذف بيدوّر في مجلد المستخدم الأول وبعدين في مجلد البرنامج، وكل مسار
      // بيتأكد إنه جوّه واحد من الاتنين قبل الحذف.
      const allowedDirs = webBackupDirs().map((dir) => path.resolve(dir));
      const targetPath = allowedDirs
        .map((dir) => path.resolve(dir, cleanName))
        .find((candidate) => candidate.startsWith(path.dirname(candidate) + path.sep) && fs.existsSync(candidate)
          && allowedDirs.some((dir) => candidate.startsWith(dir + path.sep)));
      if (!targetPath) {
        return res.status(404).json({ success: false, error: 'BACKUP_FILE_NOT_FOUND' });
      }
      fs.unlinkSync(targetPath);
      appendAuditEntry('backup', 'delete', cleanName, 'web');
      persistOfficeDbStoreSync();
      return res.json({ success: true, deletedFileName: cleanName });
    } catch (err: any) {
      return sendServerError(res, err);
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
      return sendServerError(res, err);
    }
  });

  /**
   * كل تعديل جاي من جهاز مربوط بيتحوّل طلب للمكتب، والمكتب هو اللي يعتمده.
   * دي القاعدة الوحيدة: الجهاز نسخة، والمكتب هو الأصل.
   */
  /**
   * جهازين قدّموا تعديل على نفس السجل: الطلبين مايتعرضوش كاعتمادين منفصلين،
   * بيبقوا بند مراجعة واحد فيه النسختين، والمدير العام يعتمد واحدة أو يرفض
   * الاتنين. بيتنادى بعد ما الطابور يتكتب، فشكل الطلب نفسه مايتغيّرش.
   */
  const promoteCompetingProposalsToReview = (store: any): number => {
    if (!store || !Array.isArray(store.pendingApprovals)) return 0;
    if (!Array.isArray(store.reviews)) store.reviews = [];
    const byRecord = new Map<string, any[]>();
    for (const item of store.pendingApprovals) {
      if (!item || item.status !== 'pending_review' || (item.operation || 'upsert') !== 'upsert') continue;
      const key = `${item.entityType}::${item.recordId}`;
      if (!byRecord.has(key)) byRecord.set(key, []);
      byRecord.get(key)!.push(item);
    }
    let opened = 0;
    for (const [key, items] of byRecord) {
      const devices = new Set(items.map((i) => String(i.deviceId || '')).filter(Boolean));
      if (devices.size < 2) continue;
      const [entityType, recordId] = key.split('::');
      const collection = ({ client: 'clients', case: 'cases', session: 'sessions', document: 'documents', note: 'notes', execution: 'executions', borrow: 'borrowings', expense: 'financeTransactions', archive: 'archive', review_case: 'reviewCases', audio_note: 'audio_notes' } as Record<string, string>)[entityType] || '';
      if (!collection) continue;
      const existing = store.reviews.find((r: any) => r && r.status === 'open' && r.id === recordId && r.collection === collection);
      const currentRow = (Array.isArray(store[collection]) ? store[collection] : []).find((r: any) => r && String(r.id) === String(recordId)) || null;
      const candidates = items.slice(0, 2).map((i) => ({ deviceId: String(i.deviceId || ''), channel: String(i.channel || ''), row: i.record }));
      if (existing) {
        for (const c of candidates) if (!existing.candidates.some((x: any) => x.deviceId === c.deviceId)) existing.candidates.push(c);
      } else {
        store.reviews.push({
          collection, id: recordId,
          baseVersion: Number(currentRow?.version) || 1,
          baseRow: currentRow,
          candidates,
          channels: [...new Set(candidates.map((c) => String(c.channel || '')).filter(Boolean))],
          status: 'open',
          openedAt: new Date().toISOString(),
        });
        opened += 1;
      }
      for (const item of items) item.status = 'in_review';
    }
    return opened;
  };


  // مسار واحد للدفع من جهاز: /api/sync. المسارات القديمة (p2p/sync, /sync, /sync/push,
  // mesh/sync/push|propose) اتشالت — مفيش نسخة قديمة محتاجة تتوافق معاها.
  // مسار الطابور /api/mesh/sync/push اتشال هو كمان: مفيش اعتماد خلاص.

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
    // نفس سياسة المزامنة الرئيسية: المسار ده كان بيرجّع كل حاجة لأي جهاز.
    const pullRole = String((req as any).legalaiActor?.profile?.role || '');
    if (!isFullAccessRole(pullRole)) {
      return res.status(403).json({
        success: false,
        error: 'PULL_REQUIRES_FULL_ACCESS',
        message: 'المسار ده للمدير العام أو المكتب الرئيسي فقط. الأجهزة بتزامن من /api/sync.',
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
      // الترتيب المقصود: إثبات صلاحية المُصدر أولًا، وتعطيل الربط من الإعدادات
      // شرط إضافي بعده — مش بديل عنه. المسار ده بيصدر اعتماد جهاز، فمينفعش
      // يبقى مفتوح لأي حد حتى لو الربط مفعّل.
      const pairIssuerProfile = hubActorOf(req).profile;
      const pairIsIssuer = Boolean(pairIssuerProfile && isFullAccessRole(pairIssuerProfile.role));
      if (!pairIsIssuer && !isOfficeUiRequest(req)) {
        return res.status(403).json({
          success: false,
          error: 'PAIRING_REQUIRES_GENERAL_MANAGER',
          message: 'إقران جهاز جديد للمكتب بيتم من جهاز المكتب أو من المدير العام.',
        });
      }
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
        office_id: officeIdentityId(),
        office_name: store.meshConfig.officeName,
        paired_device: pairedRecord,
      });
    } catch (err: any) {
      return sendServerError(res, err);
    }
  });

  app.get('/api/p2p/devices', (req, res) => {
    // كان بيرجّع صفوف الأجهزة زي ما هي، بتوكناتها، لأي طالب.
    if (!requireFullAccess(req, res, 'قائمة الأجهزة للمدير العام أو المكتب الرئيسي فقط.')) return;
    const store = ensureStoreInitialized();
    const devices = (Array.isArray(store.lawyerDevices) ? store.lawyerDevices : []).map(
      ({ authToken, sessionToken, revokedToken, ...rest }: any) => rest
    );
    return res.json({ success: true, devices });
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
  };

  httpServer.on('error', (err: any) => {
    if (err && err.code === 'EAFNOSUPPORT') {
      httpServer.listen(PORT, '0.0.0.0', onListening);
      return;
    }
    console.error('[server] listen failed:', err);
  });

  try { loadTransferIndex(); } catch { /* فهرس مش متاح */ }
  httpServer.listen(PORT, onListening);
}

startServer();
