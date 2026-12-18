/**
 * الحساب الوحيد للمالية.
 *
 * قبل كده كل شاشة كانت بتجمع لوحدها: المالية، بطاقة القضية، كشف حساب الموكل،
 * مصروفات الميدان، المساعد، والطباعة. نفس الشهر كان ممكن يطلع بأرقام مختلفة
 * على شاشتين، ومحدش بيلاحظ. القواعد بقت هنا مرة واحدة:
 *
 * - السجل المحذوف مايتحسبش.
 * - القبض هو السجل اللي اتجاهه دخل، والصرف هو اللي اتجاهه مصروف — الاتجاه
 *   بيتقرر من التصنيف في النواة، ومحدش بيعيد تفسيره هنا.
 * - المصروف الميداني سجل واحد في نفس القائمة، فبيتحسب مرة واحدة بس.
 * - المبلغ غير الصالح بيتحسب صفر وميتقالش عليه إنه رقم.
 */
export type FinanceRow = Record<string, any>;

export interface FinanceTotals {
  income: number;
  expense: number;
  /** القبض ناقص الصرف */
  net: number;
  /** عدد السجلات اللي اتحسبت */
  counted: number;
  /** سجلات اتجاهها مش دخل ولا مصروف — بتتجاهل وبتحتاج قرار */
  ignored: number;
}

export const toAmount = (value: unknown): number => {
  const n = typeof value === 'number' ? value : Number(String(value ?? '').replace(/[^\d.-]/g, ''));
  return Number.isFinite(n) ? n : 0;
};

export const isDeletedRow = (row: FinanceRow | null | undefined): boolean =>
  Boolean(row && (row.isDeleted === true || row.is_deleted === true || row.deleted === true));

export function activeFinanceRows(rows: FinanceRow[] | null | undefined): FinanceRow[] {
  return (Array.isArray(rows) ? rows : []).filter((row) => row && !isDeletedRow(row));
}

export function computeFinanceTotals(rows: FinanceRow[] | null | undefined): FinanceTotals {
  let income = 0;
  let expense = 0;
  let counted = 0;
  let ignored = 0;
  for (const row of activeFinanceRows(rows)) {
    const type = String(row.type ?? row.transaction_type ?? '').toLowerCase();
    const amount = toAmount(row.amount);
    if (type === 'income') { income += amount; counted += 1; }
    else if (type === 'expense') { expense += amount; counted += 1; }
    else ignored += 1;
  }
  return { income, expense, net: income - expense, counted, ignored };
}

export interface ClientBalance {
  agreed: number;
  paid: number;
  expenses: number;
  /** المتبقي على الموكل: المتفق عليه ناقص المسدد. مابينقصش عن صفر. */
  remaining: number;
  /** رصيد زائد: المسدد فوق المتفق عليه */
  credit: number;
  settled: boolean;
}

/**
 * رصيد الموكل بيتحسب هنا مرة واحدة. «المدفوع» هو سجلات الدخل المربوطة
 * بالموكل، و«المصروفات» سجلات الصرف المربوطة بيه — الاتنين من نفس القائمة.
 */
export function computeClientBalance(params: {
  agreedFees: unknown;
  rows: FinanceRow[] | null | undefined;
  clientId?: string;
  clientName?: string;
  isSettled?: boolean;
}): ClientBalance {
  const agreed = Math.max(0, toAmount(params.agreedFees));
  const rows = activeFinanceRows(params.rows).filter((row) => {
    if (!params.clientId && !params.clientName) return true;
    const rowClient = String(row.clientId ?? row.client_id ?? '');
    const rowName = String(row.clientName ?? row.client_name ?? '');
    return (params.clientId && rowClient === String(params.clientId)) || (params.clientName && rowName === String(params.clientName));
  });
  const totals = computeFinanceTotals(rows);
  const paid = totals.income;
  const expenses = totals.expense;
  const remaining = Math.max(0, agreed - paid);
  return {
    agreed,
    paid,
    expenses,
    remaining,
    // رصيد زائد بس لما يكون فيه أتعاب متفق عليها؛ موكل بلا أتعاب مدفوعة له مش «رصيد زائد».
    credit: agreed > 0 && paid > agreed ? paid - agreed : 0,
    settled: Boolean(params.isSettled) || (agreed > 0 && paid >= agreed),
  };
}
