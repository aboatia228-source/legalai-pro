/**
 * أسماء السجل الواحد في المزامنة.
 *
 * نفس السجل بيتكتب بأكتر من اسم: الجلسة session أو hearing، الإجراء execution
 * أو legal_action، الإعارة borrow أو document_loan، الملاحظة note أو
 * notebook_note، والمصروف expense أو finance أو field_expense أو field_expenses.
 * المكتب والتليفون لازم يقرروا من نفس الجدول، وإلا حذف سجل عند المكتب ما
 * بيتشافش عند التليفون والعكس.
 *
 * النسخة دي هي نسخة المكتب (فيها `field_expenses` بالجمع)، وهي المرجع.
 */
export const SYNC_ENTITY_ALIASES: Record<string, string[]> = {
  session: ['session', 'hearing'],
  hearing: ['session', 'hearing'],
  execution: ['execution', 'legal_action'],
  legal_action: ['execution', 'legal_action'],
  borrow: ['borrow', 'document_loan'],
  document_loan: ['borrow', 'document_loan'],
  note: ['note', 'notebook_note'],
  notebook_note: ['note', 'notebook_note'],
  expense: ['expense', 'finance', 'field_expense', 'field_expenses'],
  finance: ['expense', 'finance', 'field_expense', 'field_expenses'],
  field_expense: ['expense', 'finance', 'field_expense', 'field_expenses'],
  field_expenses: ['expense', 'finance', 'field_expense', 'field_expenses'],
};

/** أسماء السجل المقبولة لنوع متوقّع؛ النوع نفسه لو مش في الجدول. */
export function entityAliasesOf(expectedType: string): string[] {
  return SYNC_ENTITY_ALIASES[expectedType] || [expectedType];
}
