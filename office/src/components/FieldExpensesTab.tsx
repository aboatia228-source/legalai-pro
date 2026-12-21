import { CATEGORY_COURT_FEES, CATEGORY_EXPERT_FEES } from '../types';
import { isOfficeHostEdition } from '../lib/hubEndpoint';
import React, { useMemo, useState } from 'react';
import { formatNumber } from '../lib/format';
import { computeFinanceTotals } from '../lib/financeTotals';
import { Wallet, Plus, Trash2, Calendar, Briefcase, Receipt, Info, User } from 'lucide-react';
import type { CaseItem, FinanceTransaction, TransactionCategory } from '../types';
import type { RoleProfile } from '../auth/roles';

interface Props {
  actor: RoleProfile;
  /** جهاز المكتب: عرض ومتابعة بس — الإدخال من التليفون. */
  readOnly?: boolean;
  transactions: FinanceTransaction[];
  cases: CaseItem[];
  onSave: (transaction: FinanceTransaction) => void;
  onDelete: (id: string) => void;
  onNotify: (message: string) => void;
}

const FIELD_CATEGORIES: TransactionCategory[] = [
  'انتقالات وبدل سفر',
  CATEGORY_COURT_FEES,
  CATEGORY_EXPERT_FEES,
  'أخرى',
];

const today = () => new Date().toISOString().slice(0, 10);

/**
 * Assistant lawyer screen: field expenses only.
 * No income, no agreed fees, no client accounts, no office totals.
 */
export const FieldExpensesTab: React.FC<Props> = ({ actor, transactions, cases, onSave, onDelete, onNotify, readOnly }) => {
  const [date, setDate] = useState(today());
  const [amount, setAmount] = useState('');
  const [category, setCategory] = useState<TransactionCategory>('انتقالات وبدل سفر');
  const [caseId, setCaseId] = useState('');
  const [description, setDescription] = useState('');
  // جهاز المكتب: الشاشة للمتابعة والمراجعة بس. الإدخال من تليفون المحامي،
  // والهب نفسه بيرفض أي مصروف ميداني مصدره جهاز المكتب بكود مسمّى.
  // جهاز المكتب بيتعرف بطريقتين: الغلاف (إلكترون/Tauri) أو هوية الهب (uid=office).
  const viewOnly = readOnly !== undefined ? readOnly : isOfficeHostEdition() || actor?.uid === 'office';

  // جهاز المكتب (عرض بس): بيشوف مصروفات كل المحامين وإجماليها، ومع كل صف
  // اسم صاحبه. المحامي على تليفونه بيشوف مصروفاته هو بس.
  const mine = useMemo(() => {
    const rows = transactions.filter((tx) => tx.scope === 'field' && !tx.isDeleted);
    const scoped = viewOnly ? rows : rows.filter((tx) => tx.created_by_uid === actor.uid);
    return scoped.sort((a, b) => (b.date || '').localeCompare(a.date || ''));
  }, [transactions, actor.uid, viewOnly]);

  const total = useMemo(() => computeFinanceTotals(mine).expense, [mine]);
  const lawyerTotals = useMemo(() => {
    if (!viewOnly) return [];
    const byLawyer = new Map<string, { name: string; rows: FinanceTransaction[] }>();
    for (const row of mine) {
      const key = row.created_by_uid || row.created_by || 'unknown';
      const group = byLawyer.get(key) || { name: row.created_by || row.created_by_uid || 'محامي غير محدد', rows: [] };
      group.rows.push(row);
      byLawyer.set(key, group);
    }
    return Array.from(byLawyer, ([key, group]) => ({ key, name: group.name, amount: computeFinanceTotals(group.rows).expense }));
  }, [mine, viewOnly]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (viewOnly) {
      onNotify('المصروفات الميدانية بتتسجل من تليفون المحامي. الشاشة دي للمتابعة والمراجعة بس.');
      return;
    }
    // الإلزامي: المبلغ، و«اتصرفت في إيه» بكلام المحامي نفسه. القضية اختيارية —
    // ركن عربية أو أكل وشرب مالهمش قضية، وبيتسجلوا عادي وينزلوا من الخزنة.
    const missing: string[] = [];
    const value = Number(amount);
    if (!value || value <= 0) missing.push('المبلغ');
    if (!description.trim()) missing.push('اتصرفت في إيه');
    if (missing.length > 0) {
      onNotify(`⚠️ المصروف ما اتسجلش — ناقص: ${missing.join('، ')}.`);
      return;
    }
    const linkedCase = cases.find((c) => c.id === caseId);
    const tx: FinanceTransaction = {
      id: `tx-field-${Date.now()}`,
      type: 'expense',
      category,
      amount: value,
      date: date || today(),
      description: description.trim(),
      caseId: linkedCase?.id,
      caseNo: linkedCase?.no,
      clientName: linkedCase?.client,
      scope: 'field',
      created_by_uid: actor.uid,
      created_by: actor.displayName || actor.email || actor.uid,
      branchId: actor.branchId,
      created_at: new Date().toISOString(),
    };
    onSave(tx);
    setAmount('');
    setDescription('');
    setCaseId('');
    onNotify('✅ تم تسجيل المصروف الميداني.');
  };

  const inputClass =
    'w-full bg-slate-900/70 border border-white/15 rounded-xl px-3 py-2 text-xs text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-amber-400/60';

  return (
    <div className="space-y-5 animate-fadeIn flex-1 flex flex-col min-h-0" dir="rtl">
      <div className="p-6 liquid-glass liquid-glass-card rounded-2xl border border-slate-200/70 dark:border-white/10 shadow-xl space-y-1">
        <div className="flex items-center gap-2 text-amber-400">
          <Wallet className="w-5 h-5" />
          <span className="text-xs font-bold tracking-wide uppercase">المصروفات الميدانية</span>
        </div>
        <h2 className="text-xl font-black text-slate-100">{viewOnly ? 'مراجعة مصروفات العمل الميداني' : 'تسجيل مصروفات العمل الميداني'}</h2>
        <p className="text-xs text-slate-500 dark:text-slate-300/80 max-w-2xl leading-relaxed">
          {viewOnly ? 'المصروفات الواردة من تليفونات المحامين وإجمالي كل محامي.' : 'هنا تسجّل انتقالاتك ورسوم المحاكم والخبراء والمحضرين. لا تظهر لك مالية المكتب ولا حسابات الموكلين ولا الأتعاب.'}
        </p>
      </div>

      <div className={viewOnly ? 'space-y-4' : 'grid grid-cols-1 lg:grid-cols-3 gap-4'}>
        {!viewOnly && (
        <form onSubmit={handleSubmit} className="liquid-glass rounded-2xl border border-slate-200/70 dark:border-white/10 p-4 space-y-3">
          <fieldset disabled={viewOnly} className="space-y-3">
          <div className="flex items-center gap-2 text-xs font-bold text-slate-200">
            <Plus className="w-4 h-4 text-emerald-400" />
            <span>مصروف جديد</span>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <label className="text-[10px] text-slate-500 dark:text-slate-400 space-y-1 block">
              <span>المبلغ (ج.م)</span>
              <input
                type="number"
                min="1"
                step="0.5"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                className={inputClass}
                placeholder="0"
              />
            </label>
            <label className="text-[10px] text-slate-500 dark:text-slate-400 space-y-1 block">
              <span>التاريخ</span>
              <input type="date" value={date} onChange={(e) => setDate(e.target.value)} className={inputClass} />
            </label>
          </div>

          <label className="text-[10px] text-slate-500 dark:text-slate-400 space-y-1 block">
            <span>نوع المصروف</span>
            <select
              value={category}
              onChange={(e) => setCategory(e.target.value as TransactionCategory)}
              className={inputClass}
            >
              {FIELD_CATEGORIES.map((cat) => (
                <option key={cat} value={cat}>
                  {cat}
                </option>
              ))}
            </select>
          </label>

          <label className="text-[10px] text-slate-500 dark:text-slate-400 space-y-1 block">
            <span>القضية (اختياري)</span>
            <select value={caseId} onChange={(e) => setCaseId(e.target.value)} className={inputClass}>
              <option value="">بدون قضية</option>
              {cases.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.no} — {c.client}
                </option>
              ))}
            </select>
          </label>

          <div className="text-[10px] text-slate-500 dark:text-slate-400 space-y-1">
            <span>اتصرفت في إيه؟ (مطلوب)</span>
            {/* اختصارات سريعة، والكتابة الحرة مفتوحة زي ما هي — كلام المحامي بيتسجل
                زي ما هو، مش بيتحوّل لقايمة. */}
            <div className="flex flex-wrap gap-1.5 pb-1">
              {['ركن عربية', 'مواصلات', 'أكل وشرب', 'رسوم محكمة', 'خبراء ومحضرين'].map((quick) => (
                <button
                  key={quick}
                  type="button"
                  onClick={() => setDescription(quick)}
                  className="px-2 py-1 rounded-lg bg-white/10 hover:bg-white/20 border border-white/15 text-[10.5px] text-slate-200 transition cursor-pointer"
                >
                  {quick}
                </button>
              ))}
            </div>
            <input
              type="text"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              className={inputClass}
              placeholder="اكتبها بكلامك: ركن عربية، مواصلات، أكل وشرب…"
            />
          </div>

          <button
            type="submit"
            className="w-full flex items-center justify-center gap-2 px-4 py-2 rounded-xl bg-gradient-to-r from-emerald-500 to-emerald-600 text-slate-950 text-xs font-bold hover:from-emerald-400 hover:to-emerald-500"
          >
            <Plus className="w-4 h-4" />
            <span>تسجيل المصروف</span>
          </button>
          </fieldset>
        </form>
        )}

        <div className={`${viewOnly ? '' : 'lg:col-span-2'} liquid-glass rounded-2xl border border-slate-200/70 dark:border-white/10 p-4 space-y-3`}>
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2 text-xs font-bold text-slate-200">
              <Receipt className="w-4 h-4 text-amber-400" />
              <span>{viewOnly ? `مصروفات المحامين (${mine.length})` : `مصروفاتي (${mine.length})`}</span>
            </div>
            <span className="text-xs font-black text-amber-300">{formatNumber(total)} ج.م</span>
          </div>

          {lawyerTotals.length > 0 && (
            <div className="flex flex-wrap gap-2" aria-label="الإجمالي لكل محامي">
              {lawyerTotals.map(({ key, name, amount }) => (
                <span key={key} className="rounded-lg border border-slate-200 dark:border-white/10 px-2 py-1 text-xs">
                  {name}: {formatNumber(amount)} ج.م
                </span>
              ))}
            </div>
          )}
          {mine.length === 0 ? (
            <p className="text-[11px] text-slate-500 dark:text-slate-400">لا توجد مصروفات مسجّلة بعد.</p>
          ) : (
            <div className="space-y-2 max-h-[420px] overflow-y-auto">
              {mine.map((tx) => (
                <div
                  key={tx.id}
                  className="flex items-center justify-between gap-2 rounded-xl border border-slate-200/70 dark:border-white/10 bg-white/[0.02] p-2.5"
                >
                  <div className="min-w-0">
                    <p className="text-[11px] font-bold text-slate-100 truncate">
                      {tx.description || tx.category}
                    </p>
                    <p className="text-[10px] text-slate-500 dark:text-slate-400 flex items-center gap-2">
                      {viewOnly && (tx.created_by || tx.created_by_uid) && (
                        <>
                          <User className="w-3 h-3" /> {tx.created_by || tx.created_by_uid}
                        </>
                      )}
                      <Calendar className="w-3 h-3" /> {tx.date}
                      {tx.caseNo && (
                        <>
                          <Briefcase className="w-3 h-3" /> {tx.caseNo}
                        </>
                      )}
                    </p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <span className="text-[11px] font-bold text-rose-300">
                      {formatNumber((Number(tx.amount) || 0))} ج.م
                    </span>
                    {!viewOnly && (
                    <button
                      type="button"
                      onClick={() => onDelete(tx.id)}
                      className="p-1.5 rounded-lg border border-rose-500/30 text-rose-300 hover:bg-rose-500/10"
                      title="حذف المصروف"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}

          <div className="flex items-start gap-2 text-[10px] text-slate-500 dark:text-slate-400 border-t border-slate-200/70 dark:border-white/10 pt-2">
            <Info className="w-3.5 h-3.5 shrink-0 mt-0.5" />
            <span>
              {viewOnly ? 'المصروفات دي محسوبة في خزينة المكتب.' : 'المصروفات الميدانية بتترفع للمكتب. مالية المكتب ما بتظهرش لحساب المحامي المساعد.'}
            </span>
          </div>
        </div>
      </div>
    </div>
  );
};
