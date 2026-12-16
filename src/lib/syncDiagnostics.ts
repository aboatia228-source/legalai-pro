/**
 * تقرير آخر مزامنة: بيخلي الجهاز يقول الحقيقة بنفسه.
 *
 * الغرض: لما الأرقام ما تطابقش بين المكتب والتليفون، الشاشة دي بتورّي
 * الطلب اللي اتبعت، وحجم الرد وزمنه، وعدد سجلات كل نوع عند المكتب وعند
 * التليفون بعد الدمج، وأرقام المالية بالتفصيل. من غير تخمين.
 */
import { APP_VERSION, APP_VERSION_CODE } from './appVersion';
import { formatNumber as fmtNumber, formatDateTime as fmtDateTime } from './format';

export interface SyncDiagnosticCollection {
  /** العدد اللي المكتب قال إنه عنده. */
  hub: number;
  /** العدد اللي التليفون معاه بعد الدمج. */
  local: number;
}

export interface SyncDiagnosticFinance {
  localIncome: number;
  localExpense: number;
  payloadIncome: number;
  payloadExpense: number;
  localIncomeTotal: number;
  localExpenseTotal: number;
  payloadIncomeTotal: number;
  payloadExpenseTotal: number;
  localNewestIncome: string;
  payloadNewestIncome: string;
}

export interface SyncDiagnostic {
  at: string;
  url: string;
  kind: 'full' | 'delta';
  status: number;
  bytes: number;
  ms: number;
  aborted: boolean;
  error: string;
  hubVersion: string;
  hubApiVersion: string;
  /**
   * هل المكتب بعت مفتاح المالية في الرد، ولو لأ فليه؟
   * من غير السطر ده، «صفر صفوف» بتتقرا غلط: مش ممكن نعرف إذا كان المكتب
   * معندوش صفوف ولا بيحجبها عن الحساب.
   */
  financeStatus: { included: boolean; reason: string; role: string };
  hubStartedAt: string;
  collections: Record<string, SyncDiagnosticCollection>;
  short: string[];
  fullPullTriggered: boolean;
  finance: SyncDiagnosticFinance | null;
  applyTrace: FinanceApplyTrace;
  reachability: { ok: boolean; reason: string; detail: string } | null;
  role: string;
}

const STORAGE_KEY = 'legalai_sync_diagnostic';

/**
 * أثر تطبيق المالية من آخر سحبة: هل بند المالية اشتغل أصلًا؟ هل الإصلاح
 * اشتغل ولا اتخطى؟ وعدد الصفوف اللي اتصلحت. بيتكتب من محرك المزامنة
 * ويتقرأ في التقرير، عشان نعرف المسار اللي اتاخد بالظبط.
 */
export interface FinanceApplyTrace {
  canUseFinance: boolean;
  repairRan: boolean;
  repairedCount: number;
  payloadCount: number;
  mergedCount: number;
  sampleId: string;
  samplePayloadType: string;
  sampleLocalType: string;
  samplePayloadUpdatedAt: string;
  sampleLocalUpdatedAt: string;
  screenStoreCount: number;
  screenStoreIncome: number;
  screenStoreExpense: number;
  /**
   * تقرير اتجاه المالية: المكتب فيه كام قبض وكام صرف، والتليفون استقبل كام
   * منهم صح. أي فرق بين الاتنين بيتقال هنا باسمه، ومش بيتسكت عليه.
   */
  directionReport: {
    officeIncome: number;
    officeExpense: number;
    appliedIncome: number;
    appliedExpense: number;
    /** سجلات جت من غير نوع ولا تصنيف معروف: بتتقال بمعرّفها وتصنيفها. */
    unclassified: Array<{ id: string; category: string }>;
    /** نص المشكلة بالعربي، فاضي لو مفيش مشكلة. */
    problem: string;
  };
}

export const financeApplyTrace: FinanceApplyTrace = {
  canUseFinance: false,
  repairRan: false,
  repairedCount: 0,
  payloadCount: 0,
  mergedCount: 0,
  sampleId: '',
  samplePayloadType: '',
  sampleLocalType: '',
  samplePayloadUpdatedAt: '',
  sampleLocalUpdatedAt: '',
  screenStoreCount: 0,
  screenStoreIncome: 0,
  screenStoreExpense: 0,
  directionReport: { officeIncome: 0, officeExpense: 0, appliedIncome: 0, appliedExpense: 0, unclassified: [], problem: '' },
};

export function resetFinanceApplyTrace(): void {
  Object.assign(financeApplyTrace, {
    canUseFinance: false,
    repairRan: false,
    repairedCount: 0,
    payloadCount: 0,
    mergedCount: 0,
    sampleId: '',
    samplePayloadType: '',
    sampleLocalType: '',
    samplePayloadUpdatedAt: '',
    sampleLocalUpdatedAt: '',
    screenStoreCount: 0,
    screenStoreIncome: 0,
    screenStoreExpense: 0,
    directionReport: { officeIncome: 0, officeExpense: 0, appliedIncome: 0, appliedExpense: 0, unclassified: [], problem: '' },
  });
}

export function saveSyncDiagnostic(report: SyncDiagnostic): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(report));
  } catch {
    /* best effort */
  }
}

export function readSyncDiagnostic(): SyncDiagnostic | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as SyncDiagnostic) : null;
  } catch {
    return null;
  }
}

const COLLECTION_LABELS: Record<string, string> = {
  clients: 'موكلين',
  cases: 'قضايا',
  sessions: 'جلسات',
  documents: 'مستندات',
  notes: 'ملاحظات',
  financeTransactions: 'حركات مالية',
};

/** نص عربي واضح للنسخ أو القراءة من الشاشة. */
export function formatSyncDiagnostic(report: SyncDiagnostic | null): string {
  if (!report) return 'لسه مفيش مزامنة اتسجلت على الجهاز.';
  const lines: string[] = [];
  lines.push('تقرير آخر مزامنة');
  lines.push(`الوقت: ${fmtDateTime(report.at)}`);
  lines.push(`نسخة التطبيق على التليفون: ${APP_VERSION} (${APP_VERSION_CODE})`);
  lines.push(`دور الحساب على الجهاز: ${report.role || 'غير معروف'}`);
  lines.push(
    `نسخة المكتب: ${report.hubVersion || 'غير معروفة'} — API ${report.hubApiVersion || '؟'} — اشتغل من: ${
      report.hubStartedAt ? fmtDateTime(report.hubStartedAt) : 'غير معروف'
    }`
  );
  lines.push('');
  lines.push(`الطلب: ${report.url}`);
  lines.push(`النوع: ${report.kind === 'full' ? 'سحبة كاملة' : 'سحبة تغييرات (دلتا)'}`);
  lines.push(
    `الرد: حالة ${report.status || 'بدون'} — الحجم ${fmtNumber(report.bytes)} حرف — الزمن ${fmtNumber(
      report.ms
    )} مللي ثانية${report.aborted ? ' — اتقطع (timeout)' : ''}`
  );
  if (report.error) lines.push(`الخطأ: ${report.error}`);
  lines.push('');
  lines.push('كل نوع: المكتب / التليفون');
  Object.keys(report.collections || {}).forEach((key) => {
    const row = report.collections[key];
    lines.push(`- ${COLLECTION_LABELS[key] || key}: ${fmtNumber(row.hub)} / ${fmtNumber(row.local)}`);
  });
  lines.push('');
  lines.push(
    `ناقص على التليفون: ${report.short.length ? report.short.map((k) => COLLECTION_LABELS[k] || k).join('، ') : 'مفيش'}`
  );
  lines.push(`سحبة كاملة اتعملت في نفس الدورة: ${report.fullPullTriggered ? 'أيوه' : 'لأ'}`);
  const financeStatus = report.financeStatus;
  lines.push(
    !financeStatus
      ? 'حالة المالية في الرد: مش مسجلة (رد قديم)'
      : financeStatus.included
      ? 'المكتب بعت بند المالية في الرد (الصفر معناه مفيش صفوف عنده، مش إنه بيحجبها)'
      : `المكتب حجب بند المالية عن الحساب ده — السبب: ${
          financeStatus.reason === 'NO_FINANCE_MODULE'
            ? 'الحساب مش عنده صلاحية شاشة المالية'
            : financeStatus.reason === 'ACCOUNT_UNKNOWN'
            ? 'المكتب مش عارف الجهاز ده تابع لأنهي حساب'
            : financeStatus.reason || 'غير مذكور'
        }`
  );
  if (report.finance) {
    const f = report.finance;
    lines.push('');
    lines.push('المالية:');
    lines.push(`- على التليفون: قبض ${f.localIncome} (${fmtNumber(f.localIncomeTotal)}) — صرف ${f.localExpense} (${fmtNumber(f.localExpenseTotal)})`);
    lines.push(`- في رد المكتب: قبض ${f.payloadIncome} (${fmtNumber(f.payloadIncomeTotal)}) — صرف ${f.payloadExpense} (${fmtNumber(f.payloadExpenseTotal)})`);
    lines.push(`- أحدث تحديث عند التليفون لسند قبض: ${f.localNewestIncome || 'مفيش'}`);
    lines.push(`- أحدث تحديث في رد المكتب لسند قبض: ${f.payloadNewestIncome || 'مفيش'}`);
  }
  if (report.applyTrace) {
    const t = report.applyTrace;
    lines.push('');
    lines.push('مسار تطبيق المالية:');
    lines.push(`- صلاحية المالية على الجهاز: ${t.canUseFinance ? 'مفتوحة' : 'مقفولة (البند اتخطى)'}`);
    lines.push(`- صفوف المالية في الرد: ${fmtNumber(t.payloadCount)} — بعد الدمج: ${fmtNumber(t.mergedCount)}`);
    lines.push(`- إصلاح الاتجاه اشتغل: ${t.repairRan ? 'أيوه' : 'لأ'} — عدد الصفوف اللي اتصلحت: ${fmtNumber(t.repairedCount)}`);
    if (t.sampleId) {
      lines.push(
        `- نموذج ${t.sampleId}: النوع في الرد «${t.samplePayloadType || '؟'}» — على التليفون «${t.sampleLocalType || '؟'}»`
      );
      lines.push(`  تحديث الرد: ${t.samplePayloadUpdatedAt || '؟'} — تحديث التليفون: ${t.sampleLocalUpdatedAt || '؟'}`);
    }
    lines.push(
      `- اللي الشاشة بتقراه من التخزين: ${fmtNumber(t.screenStoreCount)} صف — قبض ${fmtNumber(
        t.screenStoreIncome
      )} / صرف ${fmtNumber(t.screenStoreExpense)}`
    );
  }
  if (report.reachability) {
    lines.push('');
    lines.push(`الاتصال بالمكتب: ${report.reachability.ok ? 'متاح' : 'غير متاح'} — ${report.reachability.reason}`);
    if (report.reachability.detail) lines.push(`تفاصيل الاتصال: ${report.reachability.detail}`);
  }
  return lines.join('\n');
}
