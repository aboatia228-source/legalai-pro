import { UI } from '../../lib/uiText';
import React, { useState, useEffect } from 'react';
import { X, HandHelping, Edit3, FolderOpen } from 'lucide-react';
import { BORROW_AT_COURT, BorrowItem, CaseItem, Client } from '../../types';
import { doesCaseBelongToClient } from '../../lib/folderUtils';

interface Props {
  isOpen: boolean;
  onClose: () => void;
  clients: Client[];
  cases?: CaseItem[];
  borrowToEdit?: BorrowItem | null;
  onSave: (item: Omit<BorrowItem, 'id'>, editId?: string) => void;
}

export const BorrowModal: React.FC<Props> = ({ 
  isOpen, 
  onClose, 
  clients, 
  cases = [],
  borrowToEdit, 
  onSave 
}) => {
  const [doc, setDoc] = useState('');
  const [itemType, setItemType] = useState('أصل توكيل');
  const [poaNumber, setPoaNumber] = useState('');
  const [client, setClient] = useState('');
  const [person, setPerson] = useState('');
  const [phone, setPhone] = useState('');
  const [date, setDate] = useState(new Date().toISOString().split('T')[0]);
  const [returnDate, setReturnDate] = useState('');
  const [status, setStatus] = useState('معار حالياً');
  const [returnedDate, setReturnedDate] = useState('');
  const [notes, setNotes] = useState('');
  const [formError, setFormError] = useState<string | null>(null);

  useEffect(() => {
    if (isOpen) {
      if (borrowToEdit) {
        setDoc(borrowToEdit.doc || '');
        setItemType(borrowToEdit.itemType || borrowToEdit.item_type || 'أصل توكيل');
        setPoaNumber(borrowToEdit.poaNumber || borrowToEdit.poa_number || '');
        setClient(borrowToEdit.client || '');
        setPerson(borrowToEdit.person || '');
        setPhone(borrowToEdit.phone || '');
        setDate(borrowToEdit.date || new Date().toISOString().split('T')[0]);
        setReturnDate(borrowToEdit.returnDate || '');
        const resolvedStatus =
          borrowToEdit.status === 'قيد الإعارة'
            ? borrowToEdit.loan_status && borrowToEdit.loan_status !== 'تم الاسترداد'
              ? borrowToEdit.loan_status
              : 'معار حالياً'
            : borrowToEdit.status || borrowToEdit.loan_status || 'معار حالياً';
        setStatus(resolvedStatus);
        setReturnedDate(borrowToEdit.returnedDate || borrowToEdit.returned_date || '');
        setNotes(borrowToEdit.notes || '');
      } else {
        setDoc('');
        setItemType('أصل توكيل');
        setPoaNumber('');
        setClient('');
        setPerson('');
        setPhone('');
        setDate(new Date().toISOString().split('T')[0]);
        setReturnDate('');
        setStatus('معار حالياً');
        setReturnedDate('');
        setNotes('');
      }
      setFormError(null);
    }
  }, [isOpen, borrowToEdit]);

  if (!isOpen) return null;

  const isEditing = Boolean(borrowToEdit);

  const clientCases = client.trim()
    ? cases.filter((c) => doesCaseBelongToClient(c, client))
    : [];

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!doc.trim() || !person.trim() || !returnDate) {
      setFormError('الرجاء إدخال اسم المستند والمستعير وميعاد الإرجاع المتوقع!');
      return;
    }
    if (!date) {
      setFormError('الرجاء تحديد تاريخ الإعارة والتسليم!');
      return;
    }
    setFormError(null);

    const isReturned = status === 'تم الاسترداد';
    const finalReturnedDate = isReturned ? (returnedDate || new Date().toISOString().slice(0, 10)) : '';
    const trimmedType = itemType.trim() || 'أصل توكيل';
    const trimmedPoa = poaNumber.trim();

    onSave(
      {
        doc: doc.trim(),
        itemType: trimmedType,
        item_type: trimmedType,
        poaNumber: trimmedPoa || undefined,
        poa_number: trimmedPoa || undefined,
        client: client.trim(),
        person: person.trim(),
        phone: phone.trim(),
        date,
        returnDate,
        returnedDate: finalReturnedDate || undefined,
        returned_date: finalReturnedDate || undefined,
        status,
        loan_status: status,
        notes: notes.trim(),
        created_by: borrowToEdit?.created_by || UI.t24,
        device_type: borrowToEdit?.device_type || 'desktop',
        device_name: borrowToEdit?.device_name || UI.t24,
        updated_at: new Date().toISOString(),
      },
      borrowToEdit ? borrowToEdit.id : undefined
    );

    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 modal-backdrop-clean animate-in fade-in duration-150" onClick={onClose}>
      <div 
        className="w-full max-w-lg modal-surface-clean rounded-2xl p-6 shadow-2xl space-y-4 fast-gpu max-h-[92vh] overflow-y-auto"
        onClick={(e) => e.stopPropagation()}
        dir="rtl"
      >
        <div className="flex items-center justify-between border-b border-slate-200 dark:border-white/10 pb-3">
          <div className="flex items-center gap-2 text-amber-600 dark:text-amber-400 font-bold text-base">
            {isEditing ? <Edit3 className="w-5 h-5" /> : <HandHelping className="w-5 h-5" />}
            <span>{isEditing ? `تعديل إعارة مستند: ${borrowToEdit?.doc}` : 'تسجيل إعارة مستند / توكيل رسمي'}</span>
          </div>
          <button onClick={onClose} className="text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200 p-1 rounded-lg hover:bg-slate-100 dark:hover:bg-white/10 transition-colors cursor-pointer">
            <X className="w-5 h-5" />
          </button>
        </div>

        {formError && (
          <div className="p-3 bg-rose-500/10 border border-rose-500/30 rounded-xl text-xs text-rose-600 dark:text-rose-400 font-medium">
            ⚠️ {formError}
          </div>
        )}

        <form onSubmit={handleSubmit} noValidate className="space-y-3.5 text-xs">
          <div>
            <label className="block text-slate-300 font-medium mb-1.5">اسم وبيان المستند المستعار *</label>
            <input
              type="text"
              required
              value={doc}
              onChange={(e) => setDoc(e.target.value)}
              placeholder="مثال: أصل توكيل قضايا رقم 1420 ب لسنة 2025 / حافظة مستندات قضية 1245"
              className="w-full liquid-glass-input rounded-xl px-3 py-2 text-slate-100 placeholder:text-slate-500 focus:outline-none transition-all"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-slate-300 font-medium mb-1.5">نوع المستند / الأصل</label>
              <select
                value={itemType}
                onChange={(e) => setItemType(e.target.value)}
                className="w-full liquid-glass-input rounded-xl px-3 py-2 text-slate-100 bg-slate-900/95 border border-white/10 focus:outline-none cursor-pointer"
              >
                <option value="أصل توكيل">أصل توكيل</option>
                <option value="توكيل رسمي">توكيل رسمي</option>
                <option value="حافظة مستندات">حافظة مستندات</option>
                <option value="أصل عقد">أصل عقد</option>
                <option value="ملف قضية">ملف قضية</option>
                <option value="شهادة / مستند رسمي">شهادة / مستند رسمي</option>
                {itemType && !['أصل توكيل', 'توكيل رسمي', 'حافظة مستندات', 'أصل عقد', 'ملف قضية', 'شهادة / مستند رسمي'].includes(itemType) && (
                  <option value={itemType}>{itemType}</option>
                )}
              </select>
            </div>
            <div>
              <label className="block text-slate-300 font-medium mb-1.5">رقم التوكيل / القيد</label>
              <input
                type="text"
                value={poaNumber}
                onChange={(e) => setPoaNumber(e.target.value)}
                placeholder="مثال: 1420 ب لسنة 2025"
                className="w-full liquid-glass-input rounded-xl px-3 py-2 text-slate-100 placeholder:text-slate-500 focus:outline-none transition-all"
              />
            </div>
          </div>

          <div>
            <label className="block text-slate-300 font-medium mb-1.5 flex items-center justify-between">
              <span>الموكل المرتبط بالمستند</span>
              {clientCases.length > 0 && (
                <span className="text-[10px] text-amber-400 font-bold bg-amber-400/10 px-1.5 py-0.2 rounded border border-amber-400/20">
                  {clientCases.length} قضايا
                </span>
              )}
            </label>
            <input
              type="text"
              list="borrowClientsList"
              value={client}
              onChange={(e) => setClient(e.target.value)}
              placeholder="اسم الموكل..."
              className="w-full liquid-glass-input rounded-xl px-3 py-2 text-slate-100 placeholder:text-slate-500 focus:outline-none transition-all"
            />
            <datalist id="borrowClientsList">
              {clients.map((c) => (
                <option key={c.id} value={c.name} />
              ))}
            </datalist>

            {clientCases.length > 0 && (
              <div className="mt-2 p-2 rounded-xl bg-amber-400/5 border border-amber-400/20 space-y-1">
                <div className="text-[11px] font-semibold text-amber-300 flex items-center gap-1">
                  <FolderOpen className="w-3 h-3" />
                  قضايا مسجلة للموكل (انقر لتضمينها ببيان المستند):
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {clientCases.map((c) => (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => {
                        if (!doc.includes(c.no)) {
                          setDoc((prev) => (prev ? `${prev} (ملف قضية: ${c.no})` : `أوراق قضية رقم ${c.no}`));
                        }
                      }}
                      className="px-2.5 py-1 rounded-lg text-xs bg-white/5 hover:bg-white/10 text-slate-200 border border-white/10 hover:border-amber-400/40 cursor-pointer font-mono"
                    >
                      + قضية {c.no}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-slate-300 font-medium mb-1.5">اسم المستلم / المستعير *</label>
              <input
                type="text"
                required
                value={person}
                onChange={(e) => setPerson(e.target.value)}
                placeholder="مثال: أ. سامح عبد الستار (المحامي)"
                className="w-full liquid-glass-input rounded-xl px-3 py-2 text-slate-100 placeholder:text-slate-500 focus:outline-none transition-all"
              />
            </div>
            <div>
              <label className="block text-slate-300 font-medium mb-1.5">رقم هاتف المستلم</label>
              <input
                type="text"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="010XXXXXXXX"
                className="w-full liquid-glass-input rounded-xl px-3 py-2 text-slate-100 placeholder:text-slate-500 focus:outline-none transition-all"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-slate-300 font-medium mb-1.5">تاريخ الإعارة والتسليم</label>
              <input
                type="date"
                required
                value={date}
                onChange={(e) => setDate(e.target.value)}
                className="w-full liquid-glass-input rounded-xl px-3 py-2 text-slate-100 focus:outline-none transition-all"
              />
            </div>
            <div>
              <label className="block text-slate-300 font-medium mb-1.5">تاريخ الإرجاع المتوقع *</label>
              <input
                type="date"
                required
                value={returnDate}
                onChange={(e) => setReturnDate(e.target.value)}
                className="w-full liquid-glass-input rounded-xl px-3 py-2 text-slate-100 focus:outline-none transition-all"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-slate-300 font-medium mb-1.5">حالة الإعارة والاسترداد</label>
              <select
                value={status}
                onChange={(e) => {
                  const nextVal = e.target.value;
                  setStatus(nextVal);
                  if (nextVal === 'تم الاسترداد' && !returnedDate) {
                    setReturnedDate(new Date().toISOString().slice(0, 10));
                  } else if (nextVal !== 'تم الاسترداد') {
                    setReturnedDate('');
                  }
                }}
                className="w-full liquid-glass-input rounded-xl px-3 py-2 text-slate-100 bg-slate-900/95 border border-white/10 focus:outline-none cursor-pointer"
              >
                <option value="معار حالياً">معار حالياً</option>
                <option value={BORROW_AT_COURT}>مسلّم بالمحكمة / الخبير</option>
                <option value="متأخر الاسترداد">متأخر الاسترداد</option>
                <option value="تم الاسترداد">تم الاسترداد</option>
                <option value="قيد الإعارة">قيد الإعارة</option>
              </select>
            </div>
            {status === 'تم الاسترداد' && (
              <div>
                <label className="block text-slate-300 font-medium mb-1.5">تاريخ الاسترداد الفعلي</label>
                <input
                  type="date"
                  value={returnedDate}
                  onChange={(e) => setReturnedDate(e.target.value)}
                  className="w-full liquid-glass-input rounded-xl px-3 py-2 text-slate-100 focus:outline-none transition-all"
                />
              </div>
            )}
          </div>

          <div>
            <label className="block text-slate-300 font-medium mb-1.5">ملاحظات والتزامات الإرجاع</label>
            <textarea
              rows={2}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="مثال: تعهد بإرجاع أصل التوكيل فور إيداع صحيفة الدعوى بقلم الكتاب..."
              className="w-full liquid-glass-input rounded-xl px-3 py-2 text-slate-100 placeholder:text-slate-500 focus:outline-none transition-all"
            />
          </div>

          <div className="flex justify-end gap-2.5 pt-3 border-t border-white/10">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 liquid-glass-btn bg-white/[0.05] hover:bg-white/[0.1] text-slate-200 rounded-xl transition-all font-medium border border-white/10 cursor-pointer"
            >
              إلغاء
            </button>
            <button
              type="submit"
              className="px-4 py-2 liquid-glass-btn bg-gradient-to-r from-amber-500 to-amber-600 hover:from-amber-400 hover:to-amber-500 text-slate-950 font-bold rounded-xl transition-all border-amber-400/40 shadow-[0_0_12px_var(--accent-glow)] cursor-pointer"
            >
              {isEditing ? 'حفظ التعديلات' : 'تسجيل الإعارة'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
