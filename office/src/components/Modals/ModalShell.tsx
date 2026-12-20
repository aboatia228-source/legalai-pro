/**
 * هيكل النافذة المنبثقة: الرأس (عنوان + زر قفل) وشريط الخطأ.
 * كان نفس الشكل مكتوب في كل نافذة على حدة، فأي تعديل كان لازم يتعمل ست مرات.
 * اللون والمسافات بتنزل من هنا؛ اللي بيتغيّر بين الشاشات هو الأيقونة والنص بس.
 */
import type { ReactNode } from 'react';
import { X } from 'lucide-react';

type ModalHeaderProps = {
  icon: ReactNode;
  title: ReactNode;
  onClose: () => void;
  closeType?: 'button' | 'submit';
  closeClassName?: string;
};

export function ModalHeader({ icon, title, onClose, closeType, closeClassName }: ModalHeaderProps) {
  return (
    <div className="flex items-center justify-between border-b border-slate-200 dark:border-white/10 pb-3">
      <div className="flex items-center gap-2 text-amber-600 dark:text-amber-400 font-bold text-base">
        {icon}
        <span>{title}</span>
      </div>
      <button
        type={closeType}
        onClick={onClose}
        className={closeClassName || 'text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200 p-1 rounded-lg hover:bg-slate-100 dark:hover:bg-white/10 transition-colors cursor-pointer'}
      >
        <X className="w-5 h-5" />
      </button>
    </div>
  );
}

export function ModalError({ message }: { message?: string | null }) {
  if (!message) return null;
  return (
    <div className="p-3 bg-rose-500/10 border border-rose-500/30 rounded-xl text-xs text-rose-600 dark:text-rose-400 font-medium">
      ⚠️ {message}
    </div>
  );
}

/**
 * إطار النافذة المنبثقة: الخلفية المعتمة والسطح. نفس الشكل كان مكرّر في كل
 * نافذة؛ اللي بيتغيّر هو العرض وهل السطح بيتحرّك مع المحتوى الطويل.
 */
export function ModalFrame({ onClose, children, width = 'max-w-lg', scroll = true, dir }: {
  onClose: () => void;
  children: ReactNode;
  width?: string;
  scroll?: boolean;
  dir?: 'rtl';
}) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 modal-backdrop-clean animate-in fade-in duration-150" onClick={onClose}>
      <div
        className={`w-full ${width} modal-surface-clean rounded-2xl p-6 shadow-2xl space-y-4 fast-gpu${scroll ? ' max-h-[92vh] overflow-y-auto' : ''}`}
        onClick={(e) => e.stopPropagation()}
        dir={dir}
      >
        {children}
      </div>
    </div>
  );
}
