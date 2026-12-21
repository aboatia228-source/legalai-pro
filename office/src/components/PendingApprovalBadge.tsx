import React from 'react';
import { Clock } from 'lucide-react';

/**
 * «في انتظار الاعتماد»: علامة على الصف اللي عدّله الجهاز ومستني قرار المكتب.
 *
 * كل تعديل من جهاز بيدخل قائمة الاعتماد، والقيمة اللي المكتب بيخدمها لسه
 * القديمة. العلامة دي بتقول للمحامي إن تعديله وصل واتسجل ومستني، بدل ما
 * يفتكر إنه اتحفظ وهو هيتغيّر تحته بعد شوية من غير ما يعرف.
 */
export const PENDING_APPROVAL_LABEL = 'في انتظار الاعتماد';

export function PendingApprovalBadge({ show, className = '' }: { show: boolean; className?: string }) {
  if (!show) return null;
  return (
    <span
      data-pending-approval="1"
      title="التعديل ده اترفع للمكتب ومستني اعتماد المدير العام"
      className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full bg-amber-500/15 border border-amber-400/30 text-amber-700 dark:text-amber-300 text-[10px] font-bold ${className}`}
    >
      <Clock className="w-3 h-3" />
      {PENDING_APPROVAL_LABEL}
    </span>
  );
}

export default PendingApprovalBadge;

/**
 * شريط واحد أعلى الشاشة: كام تعديل من تعديلات الجهاز مستني قرار المكتب.
 * الشاشات اللي صفوفها بتترسم بطريقة تانية (جدول سطح المكتب) بتاخد الشريط ده
 * بدل ما كل صف يتغيّر، والصفوف اللي بتتعرض ككارت بتاخد العلامة لوحدها.
 */
export function PendingApprovalNotice({ ids, className = '' }: { ids: Set<string>; className?: string }) {
  const count = ids.size;
  if (count === 0) return null;
  return (
    <div
      data-pending-approval-notice="1"
      className={`flex items-center gap-2 rounded-xl border border-amber-400/40 bg-amber-400/10 px-3 py-2 text-[11px] font-bold text-amber-700 dark:text-amber-200 ${className}`}
    >
      <Clock className="w-3.5 h-3.5" />
      عندك {count === 1 ? 'تعديل واحد' : `${count} تعديلات`} مستنية اعتماد المكتب — الشاشة بتعرض نسختك لحد ما المكتب يقرر.
    </div>
  );
}
