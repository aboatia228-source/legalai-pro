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
 * شاشة اتقفلت لحساب = بياناتها ما تفضلش على جهازه.
 * الفلترة على الشاشة بتخفي القسم، لكن الكاش المحلي كان بيفضل فيه سجلات
 * الشاشة المقفولة (اتأكد: pro_clients = 2 بعد قفل «الموكلين»). الدالة دي
 * بتمسح كاش كل وحدة مقفولة، واللي بيناديها بيفضّي الحالة في نفس اللحظة.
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
  'field-expenses': [],
};

/** يمسح كاش الوحدات المقفولة، ويرجّع أسماء الوحدات اللي اتشالت. */
export function pruneClosedModuleCaches(profile: RoleProfile | null | undefined): string[] {
  if (!profile) return [];
  const cleared: string[] = [];
  for (const [module, keys] of Object.entries(MODULE_CACHE_KEYS)) {
    if (canAccessModule(profile, module)) continue;
    for (const key of keys) {
      try {
        if (localStorage.getItem(key) !== null) localStorage.removeItem(key);
      } catch {
        /* الكاش مش حقيقة */
      }
    }
    cleared.push(module);
  }
  // المصروفات الميدانية ساكنة في نفس مجموعة المالية: لو المالية مفتوحة
  // والميداني مقفول، بنشيل صفوف الميداني بس من الكاش بدل ما نمسح المجموعة.
  if (!canAccessModule(profile, 'field-expenses') && canAccessModule(profile, 'finance')) {
    try {
      const raw = localStorage.getItem('pro_finance_transactions');
      if (raw) {
        const rows = JSON.parse(raw);
        if (Array.isArray(rows)) {
          const kept = rows.filter((row: any) => !String(row?.scope || '').toLowerCase().includes('field'));
          if (kept.length !== rows.length) localStorage.setItem('pro_finance_transactions', JSON.stringify(kept));
        }
      }
    } catch {
      /* الكاش مش حقيقة */
    }
    cleared.push('field-expenses');
  }
  return cleared;
}
