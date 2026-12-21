import { isFullAccessRole } from '../auth/roles';
/**
 * إيه اللي بيطلع من الجهاز في المالية.
 *
 * القاعدة: جهاز مربوط مايدفعش سجل مالي مكتبي (المكتب هو مصدر الحقيقة)،
 * والمصروف الميداني بيطلع. مدير عام على جهاز مش مربوط بيدفع الكل.
 *
 * الحالة اللي كانت بتضيع بصمت: لو كاش الدور مش مقروء، الكود القديم كان
 * بيفترض «مش مدير عام» ويصفّي على `created_by_uid` — ومع uid فاضي مفيش صف
 * بيمرّ، فالمالية بتوقف عن الرفع ومحدش بيعرف. دلوقتي بنرفض الدورة باسمها.
 */
export type FinancePushDecision =
  | { mode: 'all'; rows: any[] }
  | { mode: 'field-only'; rows: any[] }
  | { mode: 'refuse'; rows: []; reason: 'ROLE_CACHE_UNREADABLE' | 'ROLE_CACHE_EMPTY'; message: string };

export function resolveFinanceForPush(params: {
  rows: any[] | null | undefined;
  isPairedDevice: boolean;
  /** النص الخام لكاش الدور كما هو مخزّن، أو null لو مش موجود */
  roleCacheRaw: string | null;
  /**
   * المكتب نفسه (النسخة الرئيسية اللي بتتكلم مع مخزنها المحلي).
   * المكتب هو مصدر الحقيقة: ماليته لازم توصل مخزنه كاملة، ومينفعش يتطبق
   * عليه قرار «الجهاز المربوط مايدفعش مالية المكتب» ولا يترفض بسبب كاش دور
   * مش موجود — كان ده بيخلي مالية المكتب ما توصلش مخزنه أبدًا والتليفون
   * يشوف صفر.
   */
  isOfficeAuthority?: boolean;
}): FinancePushDecision {
  const rows = Array.isArray(params.rows) ? params.rows : [];

  // المكتب: كل المالية، بدون شرط.
  if (params.isOfficeAuthority) return { mode: 'all', rows };

  // جهاز مربوط: المكتب هو اللي يقرر، فالمكتبي مايطلعش من الجهاز.
  if (params.isPairedDevice) {
    return { mode: 'field-only', rows: rows.filter((row) => String(row?.scope || '') !== 'office') };
  }

  let role: string | null = null;
  let uid = '';
  let readable = false;
  if (params.roleCacheRaw !== null && params.roleCacheRaw !== undefined && String(params.roleCacheRaw).trim() !== '') {
    try {
      const cached = JSON.parse(params.roleCacheRaw);
      role = cached?.profile?.role || null;
      uid = String(cached?.profile?.uid || '');
      readable = Boolean(role);
    } catch {
      readable = false;
    }
  }

  // مفيش دور مقروء: منخمّنش. بنرفض ونقول السبب.
  if (!readable) {
    const reason = params.roleCacheRaw ? 'ROLE_CACHE_UNREADABLE' : 'ROLE_CACHE_EMPTY';
    return {
      mode: 'refuse',
      rows: [],
      reason,
      message:
        reason === 'ROLE_CACHE_UNREADABLE'
          ? 'تعذر قراءة صلاحية الحساب على الجهاز، فمفيش مالية اتبعتت. سجّل الخروج والدخول تاني.'
          : 'الجهاز مش عارف صلاحية الحساب لسه، فمفيش مالية اتبعتت. افتح البرنامج بحسابك تاني.',
    };
  }

  if (isFullAccessRole(role)) return { mode: 'all', rows };

  return {
    mode: 'field-only',
    rows: rows.filter((row) => {
      const scope = String(row?.scope || row?.type || '').toLowerCase();
      const isFieldExpense = scope.includes('field') || scope === 'field_expense' || scope === 'expense';
      const owner = String(row?.created_by_uid || row?.createdByUid || '');
      return isFieldExpense && (!owner || owner === uid);
    }),
  };
}
