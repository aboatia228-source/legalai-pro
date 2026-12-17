import React, { useState, useEffect, useRef } from 'react';
import {
  X,
  DollarSign,
  Save,
  ArrowDownLeft,
  ArrowUpRight,
  Calendar,
  User,
  Briefcase,
  Receipt,
} from 'lucide-react';
import { CATEGORY_CONSULTATION_FEES, CATEGORY_COURT_FEES, CATEGORY_EXPERT_FEES, CATEGORY_OFFICE_ADMIN, CaseItem, Client, FinanceTransaction, PaymentMethod, TransactionCategory, TransactionType } from '../../types';
import { doesCaseBelongToClient } from '../../lib/folderUtils';

interface Props {
  isOpen: boolean;
  onClose: () => void;
  onSave: (transaction: FinanceTransaction) => void;
  clients: Client[];
  cases: CaseItem[];
  editingTransaction?: FinanceTransaction | null;
  initialClientId?: string;
  initialType?: TransactionType;
}

export const TransactionModal: React.FC<Props> = ({
  isOpen,
  onClose,
  onSave,
  clients,
  cases,
  editingTransaction,
  initialClientId,
  initialType = 'income',
}) => {
  const [type, setType] = useState<TransactionType>(initialType);
  const [category, setCategory] = useState<TransactionCategory>('أتعاب محاماة');
  const [amount, setAmount] = useState<string>('');
  const [date, setDate] = useState<string>(new Date().toISOString().split('T')[0]);
  const [clientId, setClientId] = useState<string>('');
  const [clientName, setClientName] = useState<string>('');
  const [caseId, setCaseId] = useState<string>('');
  const [caseNo, setCaseNo] = useState<string>('');
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('نقداً');
  const [receiptNo, setReceiptNo] = useState<string>('');
  const [notes, setNotes] = useState<string>('');
  const [isSettled, setIsSettled] = useState<boolean>(false);
  const [formError, setFormError] = useState<string | null>(null);

  // نفس القاعدة: قائمة الموكلين بتتقرا من مرجع حي، مش من اعتماديات الفورم.
  const clientsRef = useRef(clients);
  clientsRef.current = clients;
  const editingTransactionRef = useRef(editingTransaction);
  editingTransactionRef.current = editingTransaction;

  useEffect(() => {
    const clients = clientsRef.current;
    const editingTransaction = editingTransactionRef.current;
    if (editingTransaction) {
      setType(editingTransaction.type);
      setCategory(editingTransaction.category);
      setAmount(editingTransaction.amount ? String(editingTransaction.amount) : '');
      setDate(editingTransaction.date || new Date().toISOString().split('T')[0]);
      setClientId(editingTransaction.clientId || '');
      setClientName(editingTransaction.clientName || '');
      setCaseId(editingTransaction.caseId || '');
      setCaseNo(editingTransaction.caseNo || '');
      setPaymentMethod(editingTransaction.paymentMethod || 'نقداً');
      setReceiptNo(editingTransaction.receiptNo || '');
      setNotes(editingTransaction.notes || editingTransaction.description || '');
      setIsSettled(!!editingTransaction.isSettled);
    } else {
      const generatedNo = `${type === 'income' ? 'REC' : 'EXP'}-${new Date().getFullYear()}-${Math.floor(1000 + Math.random() * 9000)}`;
      setType(initialType);
      setCategory(initialType === 'income' ? 'أتعاب محاماة' : CATEGORY_COURT_FEES);
      setAmount('');
      setDate(new Date().toISOString().split('T')[0]);
      setPaymentMethod('نقداً');
      setReceiptNo(generatedNo);
      setNotes('');
      setIsSettled(false);

      if (initialClientId) {
        setClientId(initialClientId);
        const foundClient = clients.find((c) => c.id === initialClientId);
        if (foundClient) {
          setClientName(foundClient.name);
        }
      } else {
        setClientId('');
        setClientName('');
      }
      setCaseId('');
      setCaseNo('');
    }
  }, [editingTransaction?.id, isOpen, initialClientId, initialType]);

  // Handle client selection change
  const handleClientChange = (selectedId: string) => {
    setClientId(selectedId);
    const found = clients.find((c) => c.id === selectedId);
    if (found) {
      setClientName(found.name);
      // If client has cases, auto-select or clear
      const clientCases = cases.filter((c) => doesCaseBelongToClient(c, found.name));
      if (clientCases.length === 1) {
        setCaseId(clientCases[0].id);
        setCaseNo(clientCases[0].no);
      } else {
        setCaseId('');
        setCaseNo('');
      }
    } else {
      setClientName('');
      setCaseId('');
      setCaseNo('');
    }
  };

  const handleCaseChange = (selectedCaseId: string) => {
    setCaseId(selectedCaseId);
    const foundCase = cases.find((c) => c.id === selectedCaseId);
    if (foundCase) {
      setCaseNo(foundCase.no);
      if (!clientId) {
        const foundClient = clients.find((cl) => cl.name === foundCase.client);
        if (foundClient) {
          setClientId(foundClient.id);
          setClientName(foundClient.name);
        }
      }
    } else {
      setCaseNo('');
    }
  };

  if (!isOpen) return null;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    const numAmount = parseFloat(amount);
    if (isNaN(numAmount) || numAmount <= 0) {
      setFormError('يرجى إدخال مبلغ صحيح أكبر من الصفر');
      return;
    }
    if (!date) {
      setFormError('يرجى تحديد تاريخ المعاملة');
      return;
    }

    const transaction: FinanceTransaction = {
      id: editingTransaction?.id || `fin-${Date.now()}-${Math.random().toString(36).substr(2, 5)}`,
      type,
      category,
      amount: numAmount,
      date,
      clientId: clientId || undefined,
      clientName: clientName || (clientId ? clients.find((c) => c.id === clientId)?.name : undefined),
      caseId: caseId || undefined,
      caseNo: caseNo || undefined,
      notes: notes.trim() || undefined,
      description: notes.trim() || editingTransaction?.description || undefined,
      receiptNo: receiptNo.trim() || undefined,
      paymentMethod,
      isSettled,
      created_by: editingTransaction?.created_by,
      device_type: editingTransaction?.device_type || 'desktop',
      created_at: editingTransaction?.created_at || new Date().toISOString(),
      updated_at: new Date().toISOString(),
      device_name: editingTransaction?.device_name || 'كمبيوتر المكتب',
    };

    onSave(transaction);
    onClose();
  };

  // Filter cases for selected client
  const resolvedSelectedName = clientName || clients.find((cl) => cl.id === clientId)?.name || '';
  const availableCases = clientId
    ? cases.filter((c) => doesCaseBelongToClient(c, resolvedSelectedName))
    : cases;

  return (
    <div 
      className="fixed inset-0 z-50 flex items-center justify-center p-4 modal-backdrop-clean animate-in fade-in duration-150"
      onClick={onClose}
    >
      <div 
        className="w-full max-w-xl liquid-glass rounded-3xl p-6 shadow-2xl border border-white/20 text-slate-800 dark:text-slate-100 max-h-[92vh] overflow-y-auto"
        onClick={(e) => e.stopPropagation()}
        dir="rtl"
      >
        {/* Header */}
        <div className="flex items-center justify-between pb-4 mb-4 border-b border-white/10 dark:border-white/10">
          <div className="flex items-center gap-3">
            <div className={`w-10 h-10 rounded-2xl flex items-center justify-center font-bold shrink-0 shadow-sm ${
              type === 'income' 
                ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border border-emerald-400/30' 
                : 'bg-rose-500/15 text-rose-600 dark:text-rose-400 border border-rose-400/30'
            }`}>
              {type === 'income' ? <ArrowDownLeft className="w-5 h-5" /> : <ArrowUpRight className="w-5 h-5" />}
            </div>
            <div>
              <h2 className="text-base font-extrabold text-slate-900 dark:text-slate-100">
                {editingTransaction ? 'تعديل السند المالي' : type === 'income' ? 'إضافة سند قبض / دخل (أتعاب)' : 'إضافة سند صرف / مصروفات قضائية'}
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                توثيق المعاملة المالية في خزينة المكتب وسجل حسابات الموكلين
              </p>
            </div>
          </div>

          <button
            onClick={onClose}
            className="p-2 rounded-xl text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-white/10 transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {editingTransaction?.device_type === 'mobile' && (
          <div className="mb-4 px-3 py-2 rounded-xl bg-amber-500/10 border border-amber-500/30 text-[11px] font-bold text-amber-600 dark:text-amber-300 flex items-center justify-between gap-2">
            <span>📱 مصروف ميداني وارد من هاتف المحامي: {editingTransaction.created_by || editingTransaction.device_name || 'تطبيق الأندرويد'}</span>
            <span className="font-mono text-[10px] opacity-80">يُخصم من رصيد الخزينة</span>
          </div>
        )}

        <form onSubmit={handleSubmit} noValidate className="space-y-4 text-xs">
          {/* Transaction Type Switch */}
          <div>
            <label className="block text-slate-700 dark:text-slate-300 font-bold mb-1.5">
              نوع المعاملة المالية:
            </label>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => {
                  setType('income');
                  if (category.includes('مصاريف')) setCategory('أتعاب محاماة');
                }}
                className={`py-2.5 px-3 rounded-xl font-bold flex items-center justify-center gap-2 border transition-all cursor-pointer ${
                  type === 'income'
                    ? 'bg-emerald-500 text-white border-emerald-600 shadow-md scale-[1.01]'
                    : 'bg-slate-100 dark:bg-white/5 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-white/10 hover:bg-slate-200/60 dark:hover:bg-white/10'
                }`}
              >
                <ArrowDownLeft className="w-4 h-4" />
                <span>سند قبض / دخل وأتعاب (+)</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setType('expense');
                  if (!category.includes('مصاريف')) setCategory(CATEGORY_COURT_FEES);
                }}
                className={`py-2.5 px-3 rounded-xl font-bold flex items-center justify-center gap-2 border transition-all cursor-pointer ${
                  type === 'expense'
                    ? 'bg-rose-500 text-white border-rose-600 shadow-md scale-[1.01]'
                    : 'bg-slate-100 dark:bg-white/5 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-white/10 hover:bg-slate-200/60 dark:hover:bg-white/10'
                }`}
              >
                <ArrowUpRight className="w-4 h-4" />
                <span>سند صرف / مصروفات قضائية (-)</span>
              </button>
            </div>
          </div>

          {/* Amount & Date */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-slate-700 dark:text-slate-300 font-bold mb-1">
                المبلغ المالي (ج.م) *
              </label>
              <div className="relative">
                <input
                  type="number"
                  step="any"
                  required
                  placeholder="0.00"
                  value={amount}
                  onChange={(e) => setAmount(e.target.value)}
                  className="w-full pl-3 pr-9 py-2.5 rounded-xl border border-slate-300 dark:border-white/15 bg-white dark:bg-slate-900/60 font-bold text-base text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-amber-500"
                />
                <DollarSign className="w-4 h-4 text-amber-500 absolute right-3 top-3" />
              </div>
            </div>

            <div>
              <label className="block text-slate-700 dark:text-slate-300 font-bold mb-1">
                تاريخ المعاملة *
              </label>
              <div className="relative">
                <input
                  type="date"
                  required
                  value={date}
                  onChange={(e) => setDate(e.target.value)}
                  className="w-full pl-3 pr-9 py-2.5 rounded-xl border border-slate-300 dark:border-white/15 bg-white dark:bg-slate-900/60 font-medium text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-amber-500"
                />
                <Calendar className="w-4 h-4 text-slate-400 absolute right-3 top-3" />
              </div>
            </div>
          </div>

          {/* Category & Payment Method */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-slate-700 dark:text-slate-300 font-bold mb-1">
                تصنيف الحركة المالية
              </label>
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value as TransactionCategory)}
                className="w-full px-3 py-2.5 rounded-xl border border-slate-300 dark:border-white/15 bg-white dark:bg-slate-900 font-semibold text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-amber-500"
              >
                {type === 'income' ? (
                  <>
                    <option value="أتعاب محاماة">أتعاب محاماة كاملة</option>
                    <option value="دفعة مقدمة أتعاب">دفعة مقدمة أتعاب</option>
                    <option value="مؤخر أتعاب">مؤخر أتعاب / قسط</option>
                    <option value={CATEGORY_CONSULTATION_FEES}>أتعاب استشارة وصياغة عقود</option>
                    <option value="أخرى">أخرى (دخل متنوع)</option>
                  </>
                ) : (
                  <>
                    <option value={CATEGORY_COURT_FEES}>مصاريف قضائية ورسوم محكمة</option>
                    <option value={CATEGORY_EXPERT_FEES}>أمانة خبير / مصاريف محضرين</option>
                    <option value="انتقالات وبدل سفر">انتقالات وبدل سفر وإجراءات</option>
                    <option value="تصوير">تصوير ومستندات</option>
                    <option value="دمغات">دمغات وطوابع</option>
                    <option value="مواصلات">مواصلات وانتقالات ميدانية</option>
                    <option value="رسوم">رسوم إدارية وقضائية</option>
                    <option value="ضيافة">ضيافة ومصروفات جانبية</option>
                    <option value={CATEGORY_OFFICE_ADMIN}>إداريات ومصروفات مكتبية</option>
                    <option value="أخرى">أخرى (مصروفات عامة)</option>
                  </>
                )}
                {category &&
                  ![
                    'أتعاب محاماة',
                    'دفعة مقدمة أتعاب',
                    'مؤخر أتعاب',
                    CATEGORY_CONSULTATION_FEES,
                    CATEGORY_COURT_FEES,
                    CATEGORY_EXPERT_FEES,
                    'انتقالات وبدل سفر',
                    'تصوير',
                    'دمغات',
                    'مواصلات',
                    'رسوم',
                    'ضيافة',
                    CATEGORY_OFFICE_ADMIN,
                    'أخرى',
                  ].includes(category) && <option value={category}>{category}</option>}
              </select>
            </div>

            <div>
              <label className="block text-slate-700 dark:text-slate-300 font-bold mb-1">
                طريقة الدفع والسداد
              </label>
              <select
                value={paymentMethod}
                onChange={(e) => setPaymentMethod(e.target.value as PaymentMethod)}
                className="w-full px-3 py-2.5 rounded-xl border border-slate-300 dark:border-white/15 bg-white dark:bg-slate-900 font-semibold text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-amber-500"
              >
                <option value="نقداً">نقداً (خزينة المكتب)</option>
                <option value="تحويل بنكي">تحويل بنكي (Bank Transfer)</option>
                <option value="محفظة إلكترونية">محفظة إلكترونية (فودافون كاش / إنستاباي)</option>
                <option value="شيك">شيك بنكي</option>
              </select>
            </div>
          </div>

          {/* Client & Case Linking */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-slate-700 dark:text-slate-300 font-bold mb-1">
                الموكل المعني
              </label>
              <div className="relative">
                <select
                  value={clientId}
                  onChange={(e) => handleClientChange(e.target.value)}
                  className="w-full pl-3 pr-9 py-2.5 rounded-xl border border-slate-300 dark:border-white/15 bg-white dark:bg-slate-900 font-medium text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-amber-500"
                >
                  <option value="">-- اختياري: غير مرتبط بموكل محدد --</option>
                  {clients.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name} {c.phone ? `(${c.phone})` : ''}
                    </option>
                  ))}
                </select>
                <User className="w-4 h-4 text-slate-400 absolute right-3 top-3" />
              </div>
            </div>

            <div>
              <label className="block text-slate-700 dark:text-slate-300 font-bold mb-1">
                القضية المرتبطة
              </label>
              <div className="relative">
                <select
                  value={caseId}
                  onChange={(e) => handleCaseChange(e.target.value)}
                  disabled={availableCases.length === 0}
                  className="w-full pl-3 pr-9 py-2.5 rounded-xl border border-slate-300 dark:border-white/15 bg-white dark:bg-slate-900 font-medium text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-amber-500 disabled:opacity-50"
                >
                  <option value="">-- اختياري: غير مرتبط بقضية محددة --</option>
                  {availableCases.map((cs) => (
                    <option key={cs.id} value={cs.id}>
                      {cs.no} {cs.court ? `- ${cs.court}` : ''}
                    </option>
                  ))}
                </select>
                <Briefcase className="w-4 h-4 text-slate-400 absolute right-3 top-3" />
              </div>
            </div>
          </div>

          {/* Receipt Number & Settlement Flag */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-center">
            <div>
              <label className="block text-slate-700 dark:text-slate-300 font-bold mb-1">
                رقم السند / الإيصال
              </label>
              <div className="relative">
                <input
                  type="text"
                  placeholder="مثال: REC-2026-1001"
                  value={receiptNo}
                  onChange={(e) => setReceiptNo(e.target.value)}
                  className="w-full pl-3 pr-9 py-2.5 rounded-xl border border-slate-300 dark:border-white/15 bg-white dark:bg-slate-900 font-mono text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-amber-500"
                />
                <Receipt className="w-4 h-4 text-slate-400 absolute right-3 top-3" />
              </div>
            </div>

            <div className="pt-4">
              <label className="flex items-center gap-2.5 p-2.5 rounded-xl bg-slate-100 dark:bg-white/5 border border-slate-200 dark:border-white/10 cursor-pointer hover:bg-slate-200/50 dark:hover:bg-white/10 transition-colors">
                <input
                  type="checkbox"
                  checked={isSettled}
                  onChange={(e) => setIsSettled(e.target.checked)}
                  className="w-4 h-4 accent-amber-500 rounded"
                />
                <div>
                  <span className="font-bold text-slate-800 dark:text-slate-200 block">
                    معاملة خاضعة للتصفية النهائية
                  </span>
                  <span className="text-[10px] text-slate-500 dark:text-slate-400 block">
                    تعليم هذا السند كمبلغ مسوى ضمن التصفية المالية للموكل
                  </span>
                </div>
              </label>
            </div>
          </div>

          {/* Notes / Statement */}
          <div>
            <label className="block text-slate-700 dark:text-slate-300 font-bold mb-1">
              البيان والملاحظات التفصيلية
            </label>
            <textarea
              rows={2}
              placeholder="مثال: سداد الدفعة الأولى من أتعاب دعوى صحة التعاقد رقم 4582 لسنة 2026 بموجب إيصال استلام نقدية..."
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              className="w-full p-2.5 rounded-xl border border-slate-300 dark:border-white/15 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-amber-500"
            />
          </div>

          {formError && (
            <div className="p-2.5 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-500 dark:text-rose-400 text-xs font-bold flex items-center gap-2">
              <span>⚠️</span>
              <span>{formError}</span>
            </div>
          )}

          {/* Buttons */}
          <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-200 dark:border-white/10">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2.5 rounded-xl text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-white/10 font-bold cursor-pointer transition-colors"
            >
              إلغاء
            </button>
            <button
              type="submit"
              className="flex items-center gap-2 px-5 py-2.5 bg-gradient-to-r from-amber-500 to-amber-600 hover:from-amber-400 hover:to-amber-500 text-slate-950 font-extrabold rounded-xl shadow-md transition-all cursor-pointer"
            >
              <Save className="w-4 h-4" />
              <span>{editingTransaction ? 'حفظ التعديلات' : 'تسجيل السند وحفظه'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
