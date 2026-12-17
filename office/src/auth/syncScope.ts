/**
 * نطاق المزامنة حسب الصلاحيات الحيّة.
 *
 * كل نوع سجل في المزامنة تابع لشاشة. لو صلاحية الشاشة مقفولة للحساب،
 * النوع ده ما بيتسحبش للجهاز وما بيتدفعش منه — فلا بيانات شاشة مقفولة
 * توصل الجهاز، وما فيش سجلات بتتراكم في طابور المزامنة بلا فايدة.
 */
import { canAccessModule, type RoleProfile } from './roles';

/** نوع السجل في الـpayload ← الشاشة/الصلاحية اللي بتحكمه. */
export const SYNC_ENTITY_MODULES: Record<string, string> = {
  clients: 'clients',
  cases: 'cases',
  archive: 'cases',
  sessions: 'calendar-sessions',
  hearings: 'calendar-sessions',
  documents: 'case-document-scanner',
  executions: 'execution-notices',
  borrowings: 'borrowing',
  notes: 'notes',
  audioNotes: 'notes',
  audio_notes: 'notes',
  reviewCases: 'review-cases',
  review_cases: 'review-cases',
  financeTransactions: 'finance',
  finance_transactions: 'finance',
  fieldExpenses: 'field-expenses',
  field_expenses: 'field-expenses',
};

const ENTITY_LABEL_AR: Record<string, string> = {
  clients: 'موكلين',
  cases: 'قضايا',
  archive: 'أرشيف',
  sessions: 'جلسات',
  hearings: 'جلسات',
  documents: 'مستندات',
  executions: 'إعلانات وتنفيذ',
  borrowings: 'إعارة',
  notes: 'ملاحظات',
  audioNotes: 'ملاحظات صوتية',
  audio_notes: 'ملاحظات صوتية',
  reviewCases: 'قضايا قيد الاطلاع',
  review_cases: 'قضايا قيد الاطلاع',
  financeTransactions: 'مالية',
  finance_transactions: 'مالية',
  fieldExpenses: 'مصروفات ميدانية',
  field_expenses: 'مصروفات ميدانية',
};

export interface SyncScopeResult {
  payload: Record<string, any>;
  dropped: Record<string, number>;
  allowed: string[];
}

/**
 * يرجّع نسخة من الـpayload فيها الأنواع المسموحة للحساب فقط.
 * أي مفتاح مش نوع سجل معروف (إعدادات، توكنز، إلخ) بيمرّ زي ما هو.
 */
export function filterSyncPayloadForProfile(
  payload: any,
  profile: RoleProfile | null | undefined
): SyncScopeResult {
  const dropped: Record<string, number> = {};
  const allowed: string[] = [];
  if (!payload || typeof payload !== 'object') return { payload: payload || {}, dropped, allowed };

  const out: Record<string, any> = {};
  for (const [key, value] of Object.entries(payload)) {
    const module = SYNC_ENTITY_MODULES[key];
    if (!module) {
      out[key] = value;
      continue;
    }
    // المالية استثناء مقصود: المحامي المساعد مالوش «المالية»، لكن من حقه
    // يرفع مصروفه الميداني. قبل كده كان المفتاح كله بيتشال لحسابه، فالمصروف
    // كان بيتسجل على شاشته ويضيع قبل ما يوصل المكتب. الصفوف نفسها بتتفلتر في
    // resolveFinanceForPush (ميداني وبس)، وهنا بنسمح بالمفتاح لصاحب «مصروفاتي»
    // مع صفوف الميداني بس.
    if (module === 'finance') {
      const canAllFinance = canAccessModule(profile, 'finance');
      const canFieldExpenses = canAccessModule(profile, 'field-expenses');
      if (canAllFinance) {
        out[key] = value;
        allowed.push(key);
      } else if (canFieldExpenses && Array.isArray(value)) {
        const fieldRows = value.filter((row: any) => {
          const scope = String(row?.scope || '').toLowerCase();
          return scope.includes('field');
        });
        if (fieldRows.length > 0) {
          out[key] = fieldRows;
          allowed.push(key);
        }
        if (value.length > fieldRows.length) {
          dropped[ENTITY_LABEL_AR[key] || key] = value.length - fieldRows.length;
        }
      } else if (Array.isArray(value) && value.length > 0) {
        dropped[ENTITY_LABEL_AR[key] || key] = value.length;
      }
      continue;
    }
    const ok = canAccessModule(profile, module);
    if (ok) {
      out[key] = value;
      allowed.push(key);
    } else if (Array.isArray(value) && value.length > 0) {
      dropped[ENTITY_LABEL_AR[key] || key] = value.length;
    }
  }
  return { payload: out, dropped, allowed };
}

/** سجلّ آخر فلترة، للفحص والتشخيص في الواجهة. */
export function recordScopeAudit(direction: 'pull' | 'push', result: SyncScopeResult): void {
  if (typeof window === 'undefined') return;
  const w = window as any;
  const entry = {
    direction,
    at: new Date().toISOString(),
    dropped: result.dropped,
    allowed: result.allowed,
  };
  w.__legalaiSyncScope = entry;
  w.__legalaiSyncScopeLog = Array.isArray(w.__legalaiSyncScopeLog)
    ? [...w.__legalaiSyncScopeLog.slice(-19), entry]
    : [entry];
}

/**
 * كل مجموعة على الجهاز ومالكها.
 * مجموعة واحدة ممكن يكون فيها صفوف من أكتر من قسم (المالية والمصروفات
 * الميدانية)، فالقفل بيشيل صفوف القسم المقفول بس — مش المجموعة كلها.
 */
export const MODULE_CACHE_KEYS: Record<string, string[]> = {
  clients: ['pro_clients'],
  cases: ['pro_cases'],
  'calendar-sessions': ['pro_sessions'],
  'execution-notices': ['pro_execution'],
  borrowing: ['pro_borrowing'],
  notes: ['pro_notes', 'pro_audio_notes'],
  'review-cases': ['pro_review_cases'],
  'case-document-scanner': ['pro_phone_documents', 'pro_scanned_case_documents'],
  finance: ['pro_finance_transactions', 'pro_client_agreed_fees', 'pro_client_settlements'],
  'field-expenses': ['pro_finance_transactions'],
};

/** مين صاحب الصف جوه مجموعته. الميداني في مجموعة المالية لكن مالكه «المصروفات الميدانية». */
export function rowOwnerModule(key: string, row: any): string | null {
  if (key === 'pro_finance_transactions') {
    const scope = String(row?.scope || '').toLowerCase();
    return scope.includes('field') ? 'field-expenses' : 'finance';
  }
  for (const [module, keys] of Object.entries(MODULE_CACHE_KEYS)) {
    if (keys.includes(key)) return module;
  }
  return null;
}

/** يفلتر صفوف مجموعة حسب الأقسام المسموحة للحساب. */
export function filterRowsByOwnership(
  key: string,
  rows: any[],
  profile: RoleProfile | null | undefined
): { kept: any[]; removed: number } {
  if (!Array.isArray(rows)) return { kept: rows, removed: 0 };
  const kept = rows.filter((row) => {
    const owner = rowOwnerModule(key, row);
    if (!owner) return true;
    return canAccessModule(profile, owner);
  });
  return { kept, removed: rows.length - kept.length };
}

/** يشيل من الكاش صفوف الأقسام المقفولة بس، ويرجّع أسماء الأقسام اللي اتأثرت. */
export function pruneClosedModuleCaches(profile: RoleProfile | null | undefined): string[] {
  if (!profile) return [];
  const touched = new Set<string>();
  for (const keys of Object.values(MODULE_CACHE_KEYS)) {
    for (const key of keys) {
      let raw: string | null = null;
      try { raw = localStorage.getItem(key); } catch { raw = null; }
      if (raw === null) continue;
      let rows: any = null;
      try { rows = JSON.parse(raw); } catch { rows = null; }
      if (!Array.isArray(rows)) {
        const owner = rowOwnerModule(key, {});
        if (owner && !canAccessModule(profile, owner)) {
          try { localStorage.removeItem(key); } catch { /* ignore */ }
          touched.add(owner);
        }
        continue;
      }
      const { kept, removed } = filterRowsByOwnership(key, rows, profile);
      if (removed > 0) {
        try {
          if (kept.length === 0) localStorage.removeItem(key);
          else localStorage.setItem(key, JSON.stringify(kept));
        } catch { /* ignore */ }
        // القسم اللي اتشالت صفوفه هو صاحب الصفوف المشالة
        const owners = new Set(rows.map((r) => rowOwnerModule(key, r)).filter(Boolean) as string[]);
        for (const owner of owners) if (!canAccessModule(profile, owner)) touched.add(owner);
      }
    }
  }
  return Array.from(touched);
}

/**
 * مسح كامل لجهاز اتحذف حسابه من المكتب.
 *
 * أقوى من إلغاء الربط: إلغاء الربط بيوقف الجهاز ويسيبه شايل بياناته. لما
 * الحساب نفسه يتشال، الجهاز بيرجع كأنه لسه متثبت: مفيش سجلات، مفيش كاش،
 * مفيش توكن، ومفيش إعدادات حساب — ويقف على شاشة الربط.
 */
export function wipeDeviceStorage(): string[] {
  const removed: string[] = [];
  try {
    const keys: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key) keys.push(key);
    }
    for (const key of keys) {
      // بنمسح كل حاجة بتاعة البرنامج (pro_* وأي مفتاح فيه legalai) —
      // ونسيب مفاتيح المتصفح التانية زي ما هي.
      if (/^(pro_|legalai_|app_|office_)/.test(key) || /legalai/i.test(key)) {
        localStorage.removeItem(key);
        removed.push(key);
      }
    }
  } catch {
    /* التخزين مش متاح */
  }
  // IndexedDB (لو البرنامج استخدمها) تتشال كمان عشان ما يفضلش أثر.
  try {
    const idb = (globalThis as any).indexedDB;
    if (idb?.databases) {
      void idb.databases().then((list: any[]) => {
        for (const db of list || []) {
          if (db?.name && /legalai|office/i.test(db.name)) idb.deleteDatabase(db.name);
        }
      }).catch(() => {});
    }
  } catch {
    /* ignore */
  }
  return removed;
}
