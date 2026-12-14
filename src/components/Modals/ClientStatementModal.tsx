import React, { useRef } from 'react';
import {
  X,
  Printer,
  CheckCircle2,
  Receipt,
  AlertCircle,
} from 'lucide-react';
import { 
  Client, 
  CaseItem, 
  FinanceTransaction, 
  LawyerProfile, 
  ClientSettlementRecord 
} from '../../types';
import { doesCaseBelongToClient } from '../../lib/folderUtils';
import { printRenderedElementPdf } from '../../lib/printPdfUtils';
import { APP_LOGO_PRINT_DATA_URI } from '../../lib/appLogo';

interface Props {
  isOpen: boolean;
  onClose: () => void;
  client?: Client | null;
  profile: LawyerProfile;
  transactions: FinanceTransaction[];
  agreedFees: number;
  settlement?: ClientSettlementRecord;
  cases: CaseItem[];
  receiptTransaction?: FinanceTransaction | null; // If viewing a single receipt
}

const toAmount = (value: unknown): number => {
  const amount = Number(value);
  return Number.isFinite(amount) ? amount : 0;
};

export const ClientStatementModal: React.FC<Props> = ({
  isOpen,
  onClose,
  client,
  profile,
  transactions,
  agreedFees,
  settlement,
  cases,
  receiptTransaction,
}) => {
  const printRef = useRef<HTMLDivElement>(null);

  if (!isOpen) return null;

  // If viewing a single receipt
  const isSingleReceipt = !!receiptTransaction;

  // Filter transactions for this client if statement
  const clientTransactions = isSingleReceipt
    ? [receiptTransaction!]
    : transactions.filter((t) =>
        !t.isDeleted && (t.clientId === client?.id || t.clientName === client?.name)
      );

  // Financial calculations
  const totalPaid = clientTransactions
    .filter((t) => t.type === 'income')
    .reduce((sum, t) => sum + toAmount(t.amount), 0);

  const totalExpenses = clientTransactions
    .filter((t) => t.type === 'expense')
    .reduce((sum, t) => sum + toAmount(t.amount), 0);

  const normalizedAgreedFees = toAmount(agreedFees);
  const balanceBeforeClamping = normalizedAgreedFees - totalPaid;
  const remainingBalance = Math.max(0, balanceBeforeClamping);
  const clientCredit = normalizedAgreedFees > 0 ? Math.max(0, -balanceBeforeClamping) : 0;
  const isFullySettled = settlement?.isSettled === true ||
    (!isSingleReceipt && normalizedAgreedFees > 0 && balanceBeforeClamping <= 0);

  const clientCases = client ? cases.filter((c) => doesCaseBelongToClient(c, client.name)) : [];

  const handlePrint = () => {
    const docTitle = isSingleReceipt
      ? `سند إيصال رقم ${receiptTransaction?.receiptNo || 'مكتبي'}`
      : `كشف حساب الموكل - ${client?.name || ''}`;
    printRenderedElementPdf({
      element: printRef.current,
      title: docTitle,
      fileName: docTitle,
    });
  };

  const todayStr = new Date().toLocaleDateString('ar-EG', {
    weekday: 'long',
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  });

  return (
    <div 
      className="fixed inset-0 z-50 flex items-center justify-center p-4 modal-backdrop-clean animate-in fade-in duration-150"
      onClick={onClose}
    >
      <div 
        className="w-full max-w-3xl liquid-glass rounded-3xl p-6 shadow-2xl border border-white/20 text-slate-800 dark:text-slate-100 max-h-[95vh] flex flex-col"
        onClick={(e) => e.stopPropagation()}
        dir="rtl"
      >
        {/* Modal Top Bar (Hidden in Print) */}
        <div className="flex items-center justify-between pb-4 mb-4 border-b border-white/10 shrink-0 print:hidden">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-amber-500/15 text-amber-400 flex items-center justify-center border border-amber-400/30">
              <Receipt className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-base font-extrabold text-slate-900 dark:text-slate-100">
                {isSingleReceipt ? `سند إيصال رسمي رقم: ${receiptTransaction?.receiptNo || 'مكتبي'}` : `كشف حساب والتصفية المالية للموكل: ${client?.name || ''}`}
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                مستند مالي رسمي معتمد ومجهز للطباعة والأرشفة
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              onClick={handlePrint}
              className="flex items-center gap-1.5 px-4 py-2 bg-gradient-to-r from-amber-500 to-amber-600 hover:from-amber-400 hover:to-amber-500 text-slate-950 font-bold rounded-xl text-xs transition-all shadow-md cursor-pointer"
            >
              <Printer className="w-4 h-4" />
              <span>فتح PDF للطباعة</span>
            </button>
            <button
              onClick={onClose}
              className="p-2 rounded-xl text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-white/10 transition-colors cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Printable Paper View */}
        <div 
          ref={printRef}
          className="print-paper-sheet bg-white text-slate-900 p-8 rounded-2xl border border-slate-300 shadow-lg overflow-y-auto print:shadow-none print:border-none print:p-0 print:m-0"
        >
          {/* Header with Lawyer Official Letterhead */}
          <div className="border-b-2 border-amber-600 pb-4 mb-6">
            <div className="flex justify-between items-start">
              <div>
                <h1 className="text-xl font-black text-slate-900 tracking-wide">
                  {profile.name || 'مكتب المحاماة والاستشارات القانونية'}
                </h1>
                <p className="text-xs font-bold text-amber-800 mt-0.5">
                  {profile.title || 'محامٍ بالنقض والدستورية والإدارية العليا'}
                </p>
                {profile.union && (
                  <p className="text-[11px] text-slate-600 mt-0.5">
                    رقم القيد بنقابة المحامين: <span className="font-bold">{profile.union}</span>
                  </p>
                )}
                {profile.phone && (
                  <p className="text-[11px] text-slate-600 mt-0.5">
                    هاتف المكتب: <span className="font-bold font-mono">{profile.phone}</span>
                  </p>
                )}
                {profile.address && (
                  <p className="text-[11px] text-slate-600 mt-0.5">
                    العنوان: {profile.address}
                  </p>
                )}
              </div>

              <div className="text-left flex flex-col items-end">
                <div className="w-16 h-16 rounded-2xl bg-white border border-amber-400 p-1 flex items-center justify-center mb-1.5 shadow-sm">
                  <img
                    src={APP_LOGO_PRINT_DATA_URI}
                    alt="شعار التطبيق"
                    className="w-full h-full object-contain"
                  />
                </div>
                <span className="text-[10px] font-bold text-slate-400 font-mono block">
                  التاريخ: {todayStr}
                </span>
                <span className="text-[11px] font-black text-slate-700 font-mono mt-0.5">
                  {isSingleReceipt ? `إيصال: ${receiptTransaction?.receiptNo || 'مباشر'}` : 'كشف حساب مالي تفصيلي'}
                </span>
              </div>
            </div>
          </div>

          {/* Client & Case Overview Banner */}
          <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 mb-6 grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
            <div>
              <span className="text-slate-500 font-semibold block mb-0.5">بيانات الموكل:</span>
              <div className="font-extrabold text-sm text-slate-900">
                {client?.name || receiptTransaction?.clientName || 'موكل عام'}
              </div>
              {client?.phone && (
                <div className="text-slate-600 mt-0.5">
                  الهاتف: <span className="font-mono font-bold">{client.phone}</span>
                </div>
              )}
              {client?.poa && (
                <div className="text-slate-600 mt-0.5">
                  التوكيل: {client.poa}
                </div>
              )}
            </div>

            <div>
              <span className="text-slate-500 font-semibold block mb-0.5">القضايا والملفات المرتبطة:</span>
              {clientCases.length > 0 ? (
                <div className="space-y-1">
                  {clientCases.map((c) => (
                    <div key={c.id} className="text-slate-800 font-medium">
                      • {c.no} {c.court ? `(${c.court})` : ''} - الخصم: {c.opp}
                    </div>
                  ))}
                </div>
              ) : receiptTransaction?.caseNo ? (
                <div className="text-slate-800 font-medium">
                  • القضية رقم: {receiptTransaction.caseNo}
                </div>
              ) : (
                <div className="text-slate-500">لا توجد قضايا مقيدة بالاسم</div>
              )}
            </div>
          </div>

          {/* Financial Summary KPI Boxes */}
          {!isSingleReceipt && (
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-6">
              <div className="p-3.5 rounded-xl border border-slate-200 bg-slate-50 text-center">
                <span className="text-[11px] font-bold text-slate-600 block mb-1">
                  إجمالي الأتعاب المتفق عليها
                </span>
                <span className="text-lg font-black text-slate-900 font-mono">
                  {normalizedAgreedFees.toLocaleString()} ج.م
                </span>
              </div>

              <div className="p-3.5 rounded-xl border border-emerald-200 bg-emerald-50 text-center">
                <span className="text-[11px] font-bold text-emerald-800 block mb-1">
                  إجمالي المسدد (المقبوضات)
                </span>
                <span className="text-lg font-black text-emerald-700 font-mono">
                  {totalPaid.toLocaleString()} ج.م
                </span>
              </div>

              <div className="p-3.5 rounded-xl border border-rose-200 bg-rose-50 text-center">
                <span className="text-[11px] font-bold text-rose-800 block mb-1">
                  المصروفات المسجلة
                </span>
                <span className="text-lg font-black text-rose-700 font-mono">
                  {totalExpenses.toLocaleString()} ج.م
                </span>
              </div>

              <div className={`p-3.5 rounded-xl border text-center ${
                normalizedAgreedFees <= 0
                  ? 'border-slate-200 bg-slate-50 text-slate-700'
                  : remainingBalance === 0
                    ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                    : 'border-amber-200 bg-amber-50 text-amber-900'
              }`}>
                <span className="text-[11px] font-bold block mb-1">
                  {normalizedAgreedFees <= 0 ? 'الأتعاب المتفق عليها' : remainingBalance === 0 ? 'حالة التصفية المالية' : 'المتبقي بذمة الموكل'}
                </span>
                <span className="text-lg font-black font-mono">
                  {normalizedAgreedFees <= 0
                    ? 'غير مسجلة'
                    : remainingBalance > 0
                      ? `${remainingBalance.toLocaleString()} ج.م`
                      : clientCredit > 0
                        ? `رصيد زائد ${clientCredit.toLocaleString()} ج.م`
                        : 'خالص الحساب (مسدد)'}
                </span>
              </div>
            </div>
          )}

          {/* Single Receipt Detailed View */}
          {isSingleReceipt && receiptTransaction && (
            <div className="border border-slate-200 rounded-xl p-5 mb-6 space-y-4 bg-slate-50">
              <div className="flex justify-between items-center border-b border-slate-200 pb-3">
                <span className="font-bold text-slate-600">نوع السند:</span>
                <span className="font-extrabold text-sm px-3 py-1 bg-emerald-100 text-emerald-800 rounded-lg">
                  {receiptTransaction.type === 'income' ? 'سند قبض واستلام أتعاب' : 'سند صرف مصروفات'}
                </span>
              </div>

              <div className="flex justify-between items-center border-b border-slate-200 pb-3">
                <span className="font-bold text-slate-600">المبلغ المدفوع:</span>
                <span className="text-xl font-black text-slate-900 font-mono text-emerald-700">
                  {toAmount(receiptTransaction.amount).toLocaleString()} جنيهاً مصرياً فقط لا غير
                </span>
              </div>

              <div className="flex justify-between items-center border-b border-slate-200 pb-3">
                <span className="font-bold text-slate-600">طريقة السداد:</span>
                <span className="font-bold text-slate-800">{receiptTransaction.paymentMethod || 'نقداً'}</span>
              </div>

              <div className="flex justify-between items-center border-b border-slate-200 pb-3">
                <span className="font-bold text-slate-600">تصنيف المبلغ:</span>
                <span className="font-bold text-slate-800">{receiptTransaction.category}</span>
              </div>

              {receiptTransaction.notes && (
                <div className="pt-1">
                  <span className="font-bold text-slate-600 block mb-1">البيان:</span>
                  <p className="text-xs text-slate-700 leading-relaxed bg-white p-3 rounded-lg border border-slate-200">
                    {receiptTransaction.notes}
                  </p>
                </div>
              )}
            </div>
          )}

          {/* Full Transactions Statement Table */}
          {!isSingleReceipt && (
            <div className="mb-6">
              <h3 className="text-xs font-black text-slate-800 uppercase tracking-wider mb-2">
                بيان سندات القبض وحركات الحساب المسجلة:
              </h3>
              <table className="w-full text-right text-xs border border-slate-200 rounded-xl overflow-hidden">
                <thead className="bg-slate-100 text-slate-800 font-bold border-b border-slate-200">
                  <tr>
                    <th className="p-2.5">رقم السند</th>
                    <th className="p-2.5">التاريخ</th>
                    <th className="p-2.5">النوع والتصنيف</th>
                    <th className="p-2.5">طريقة الدفع</th>
                    <th className="p-2.5">المبلغ</th>
                    <th className="p-2.5">البيان</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {clientTransactions.length > 0 ? (
                    clientTransactions.map((tx, i) => (
                      <tr key={tx.id || i} className="hover:bg-slate-50">
                        <td className="p-2.5 font-mono text-slate-600">{tx.receiptNo || `#${i + 1}`}</td>
                        <td className="p-2.5 font-mono text-slate-700">{tx.date}</td>
                        <td className="p-2.5 font-semibold">
                          <span className={tx.type === 'income' ? 'text-emerald-700 font-bold' : 'text-rose-700 font-bold'}>
                            {tx.type === 'income' ? '(+) ' : '(-) '} {tx.category}
                          </span>
                        </td>
                        <td className="p-2.5 text-slate-600">{tx.paymentMethod || 'نقداً'}</td>
                        <td className={`p-2.5 font-black font-mono ${tx.type === 'income' ? 'text-emerald-700' : 'text-rose-700'}`}>
                          {toAmount(tx.amount).toLocaleString()} ج.م
                        </td>
                        <td className="p-2.5 text-slate-600 max-w-xs truncate">{tx.notes || '-'}</td>
                      </tr>
                    ))
                  ) : (
                    <tr>
                      <td colSpan={6} className="p-4 text-center text-slate-400">
                        لا توجد سندات أو حركات مالية مسجلة بعد لهذا الموكل.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          )}

          {/* Settlement Status Declaration */}
          <div className="border-t border-slate-200 pt-4 mt-6">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div>
                <div className="flex items-center gap-2 text-xs font-bold text-slate-800">
                  {isFullySettled ? (
                    <>
                      <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                      <span className="text-emerald-800">
                        إقرار تصفية الحساب: تمت تصفية وتسوية الحساب المالي للموكل بالكامل.
                      </span>
                    </>
                  ) : (
                    <>
                      <AlertCircle className="w-4 h-4 text-amber-600" />
                      <span className="text-amber-800">
                        {isSingleReceipt
                          ? 'هذا المستند يثبت حركة مالية واحدة فقط؛ راجع كشف الحساب للتأكد من إجمالي الرصيد والتصفية.'
                          : normalizedAgreedFees <= 0
                            ? 'لم تُسجل الأتعاب المتفق عليها؛ لا يمكن تحديد الرصيد المتبقي من البيانات الحالية.'
                            : `حساب جاري قيد السداد: متبقي بذمة الموكل مبلغ (${remainingBalance.toLocaleString()} ج.م) لحين اكتمال التصفية.`}
                      </span>
                    </>
                  )}
                </div>
                {settlement?.notes && (
                  <p className="text-[11px] text-slate-500 mt-1">
                    ملاحظات التصفية: {settlement.notes}
                  </p>
                )}
              </div>

              {/* Signatures */}
              <div className="flex items-center gap-8 text-center text-xs pt-2">
                <div>
                  <span className="text-slate-500 block mb-6">توقيع المستلم بالمكتب:</span>
                  <div className="font-bold text-slate-800 border-t border-dashed border-slate-400 pt-1 min-w-[120px]">
                    {profile.name || 'إدارة المكتب'}
                  </div>
                </div>

                <div>
                  <span className="text-slate-500 block mb-6">توقيع الموكل / القائم بالسداد:</span>
                  <div className="font-bold text-slate-800 border-t border-dashed border-slate-400 pt-1 min-w-[120px]">
                    {client?.name || receiptTransaction?.clientName || 'الموكل'}
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
