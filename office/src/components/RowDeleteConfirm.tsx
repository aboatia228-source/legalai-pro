/**
 * زر حذف الصف بتأكيده: «حذف» ← «حذف؟ نعم / لا».
 * نفس الشكل كان مكتوب في كل تبويب على حدة؛ الشكل واحد واللي بيتغيّر
 * هو عنوان كل زر ونص التأكيد.
 */
import type { MouseEvent } from 'react';

type Props = {
  confirming: boolean;
  onAsk: () => void;
  onConfirm: () => void;
  onCancel: () => void;
  confirmTitle: string;
  triggerTitle: string;
};

export function RowDeleteConfirm({ confirming, onAsk, onConfirm, onCancel, confirmTitle, triggerTitle }: Props) {
  const stop = (fn: () => void) => (e: MouseEvent) => { e.stopPropagation(); fn(); };
  if (!confirming) {
    return (
      <button
        onClick={stop(onAsk)}
        className="px-2.5 py-1 rounded-lg bg-rose-500/10 border border-rose-500/30 text-rose-600 dark:text-rose-300 text-[10.5px] font-bold"
        title={triggerTitle}
      >
        حذف
      </button>
    );
  }
  return (
    <span className="flex items-center gap-1 bg-rose-500/15 border border-rose-500/40 rounded-lg px-1.5 py-0.5">
      <span className="text-[10px] text-rose-600 dark:text-rose-300 font-bold">حذف؟</span>
      <button
        onClick={stop(onConfirm)}
        className="px-1.5 py-0.5 bg-rose-600 text-white rounded text-[10px] font-bold"
        title={confirmTitle}
      >
        نعم
      </button>
      <button
        onClick={stop(onCancel)}
        className="px-1 py-0.5 bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-200 rounded text-[10px]"
        title="إلغاء الحذف"
      >
        لا
      </button>
    </span>
  );
}
