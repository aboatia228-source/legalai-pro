/**
 * تقرير آخر مزامنة: بيخلي الجهاز يقول الحقيقة بنفسه.
 *
 * الغرض: لما الأرقام ما تطابقش بين المكتب والتليفون، الشاشة دي بتورّي
 * الطلب اللي اتبعت، وحجم الرد وزمنه، وعدد سجلات كل نوع عند المكتب وعند
 * التليفون بعد الدمج، وأرقام المالية بالتفصيل. من غير تخمين.
 */
import { APP_VERSION, APP_VERSION_CODE } from './appVersion';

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

function formatNumber(value: number): string {
  return Number(value || 0).toLocaleString('en-US');
}

/** نص عربي واضح للنسخ أو القراءة من الشاشة. */
export function formatSyncDiagnostic(report: SyncDiagnostic | null): string {
  if (!report) return 'لسه مفيش مزامنة اتسجلت على الجهاز.';
  const lines: string[] = [];
  lines.push('تقرير آخر مزامنة');
  lines.push(`الوقت: ${new Date(report.at).toLocaleString('ar-EG')}`);
  lines.push(`نسخة التطبيق على التليفون: ${APP_VERSION} (${APP_VERSION_CODE})`);
  lines.push(`دور الحساب على الجهاز: ${report.role || 'غير معروف'}`);
  lines.push(
    `نسخة المكتب: ${report.hubVersion || 'غير معروفة'} — API ${report.hubApiVersion || '؟'} — اشتغل من: ${
      report.hubStartedAt ? new Date(report.hubStartedAt).toLocaleString('ar-EG') : 'غير معروف'
    }`
  );
  lines.push('');
  lines.push(`الطلب: ${report.url}`);
  lines.push(`النوع: ${report.kind === 'full' ? 'سحبة كاملة' : 'سحبة تغييرات (دلتا)'}`);
  lines.push(
    `الرد: حالة ${report.status || 'بدون'} — الحجم ${formatNumber(report.bytes)} حرف — الزمن ${formatNumber(
      report.ms
    )} مللي ثانية${report.aborted ? ' — اتقطع (timeout)' : ''}`
  );
  if (report.error) lines.push(`الخطأ: ${report.error}`);
  lines.push('');
  lines.push('كل نوع: المكتب / التليفون');
  Object.keys(report.collections || {}).forEach((key) => {
    const row = report.collections[key];
    lines.push(`- ${COLLECTION_LABELS[key] || key}: ${formatNumber(row.hub)} / ${formatNumber(row.local)}`);
  });
  lines.push('');
  lines.push(
    `ناقص على التليفون: ${report.short.length ? report.short.map((k) => COLLECTION_LABELS[k] || k).join('، ') : 'مفيش'}`
  );
  lines.push(`سحبة كاملة اتعملت في نفس الدورة: ${report.fullPullTriggered ? 'أيوه' : 'لأ'}`);
  if (report.finance) {
    const f = report.finance;
    lines.push('');
    lines.push('المالية:');
    lines.push(`- على التليفون: قبض ${f.localIncome} (${formatNumber(f.localIncomeTotal)}) — صرف ${f.localExpense} (${formatNumber(f.localExpenseTotal)})`);
    lines.push(`- في رد المكتب: قبض ${f.payloadIncome} (${formatNumber(f.payloadIncomeTotal)}) — صرف ${f.payloadExpense} (${formatNumber(f.payloadExpenseTotal)})`);
    lines.push(`- أحدث تحديث عند التليفون لسند قبض: ${f.localNewestIncome || 'مفيش'}`);
    lines.push(`- أحدث تحديث في رد المكتب لسند قبض: ${f.payloadNewestIncome || 'مفيش'}`);
  }
  if (report.applyTrace) {
    const t = report.applyTrace;
    lines.push('');
    lines.push('مسار تطبيق المالية:');
    lines.push(`- صلاحية المالية على الجهاز: ${t.canUseFinance ? 'مفتوحة' : 'مقفولة (البند اتخطى)'}`);
    lines.push(`- صفوف المالية في الرد: ${formatNumber(t.payloadCount)} — بعد الدمج: ${formatNumber(t.mergedCount)}`);
    lines.push(`- إصلاح الاتجاه اشتغل: ${t.repairRan ? 'أيوه' : 'لأ'} — عدد الصفوف اللي اتصلحت: ${formatNumber(t.repairedCount)}`);
    if (t.sampleId) {
      lines.push(
        `- نموذج ${t.sampleId}: النوع في الرد «${t.samplePayloadType || '؟'}» — على التليفون «${t.sampleLocalType || '؟'}»`
      );
      lines.push(`  تحديث الرد: ${t.samplePayloadUpdatedAt || '؟'} — تحديث التليفون: ${t.sampleLocalUpdatedAt || '؟'}`);
    }
    lines.push(
      `- اللي الشاشة بتقراه من التخزين: ${formatNumber(t.screenStoreCount)} صف — قبض ${formatNumber(
        t.screenStoreIncome
      )} / صرف ${formatNumber(t.screenStoreExpense)}`
    );
  }
  if (report.reachability) {
    lines.push('');
    lines.push(`الاتصال بالمكتب: ${report.reachability.ok ? 'متاح' : 'غير متاح'} — ${report.reachability.reason}`);
    if (report.reachability.detail) lines.push(`تفاصيل الاتصال: ${report.reachability.detail}`);
  }
  return lines.join('\n');
}
