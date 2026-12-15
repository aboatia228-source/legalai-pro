import React, { useEffect } from 'react';
import {
  Wallet, ScanLine, FileSearch, StickyNote, Stamp, FileSignature,
  BrainCircuit, Landmark, BookOpen, SlidersHorizontal, ShieldCheck, Radio, X,
} from 'lucide-react';
import { TabId } from '../types';
import { canAccessModule, type RoleProfile } from '../auth/roles';
import { announceSheetOpen, onOtherSheetOpen } from '../lib/sheetBus';

interface MoreSection {
  id: TabId;
  label: string;
  icon: React.ElementType;
}

/** كل الأقسام اللي مش في الشريط السفلي. الشريط بيشيل خمسة، والباقي هنا. */
const SECTIONS: MoreSection[] = [
  { id: 'field-expenses', label: 'مصروفاتي', icon: Wallet },
  { id: 'case-document-scanner', label: 'مسح مستندات القضايا', icon: ScanLine },
  { id: 'review-cases', label: 'قضايا قيد الاطلاع', icon: FileSearch },
  { id: 'notes', label: 'المفكرة وملاحظات القضايا', icon: StickyNote },
  { id: 'execution-notices', label: 'الإعلانات والتنفيذ والخبراء', icon: Stamp },
  { id: 'borrowing', label: 'تتبع إعارة المستندات', icon: FileSignature },
  { id: 'ai-assistant', label: 'الذكاء الصناعي القضائي', icon: BrainCircuit },
  { id: 'gov-browser', label: 'المتصفح الحكومي والنيابة', icon: Landmark },
  { id: 'encyclopedia', label: 'مفاتيح الإجراءات والموسوعة', icon: BookOpen },
  { id: 'settings', label: 'إعدادات المستخدم', icon: SlidersHorizontal },
  { id: 'users-permissions', label: 'المستخدمون والصلاحيات', icon: ShieldCheck },
  { id: 'mesh-sync', label: 'الربط الشبكي والمزامنة', icon: Radio },
];

const PC_ONLY_MODULES: TabId[] = ['users-permissions'];

interface Props {
  open: boolean;
  onClose: () => void;
  onSelectTab: (tab: TabId) => void;
  profile?: RoleProfile | null;
  reviewCasesCount?: number;
  pendingApprovalsCount?: number;
  hidePcOnly?: boolean;
}

export const MoreMenuSheet: React.FC<Props> = ({
  open,
  onClose,
  onSelectTab,
  profile = null,
  reviewCasesCount = 0,
  pendingApprovalsCount = 0,
  hidePcOnly = false,
}) => {
  useEffect(() => {
    if (!open) return;
    announceSheetOpen('more');
    return onOtherSheetOpen('more', onClose);
  }, [open, onClose]);

  if (!open) return null;

  const items = SECTIONS.filter((item) => {
    if (!canAccessModule(profile, item.id)) return false;
    if (hidePcOnly && PC_ONLY_MODULES.includes(item.id)) {
      return String(profile?.role || '') === 'general_manager';
    }
    return true;
  });

  return (
    <div className="md:hidden fixed inset-x-0 top-0 bottom-14 z-[80]" dir="rtl">
      <div className="absolute inset-0 bg-slate-950/50 animate-fade-in" onClick={onClose} />
      <div className="more-sheet absolute bottom-14 left-0 right-0 max-h-[70vh] overflow-y-auto rounded-t-2xl border-t border-slate-200 dark:border-white/10 shadow-[0_-18px_40px_-18px_rgba(15,23,42,0.45)] p-3">
        <div className="flex items-center justify-between mb-2">
          <span className="text-xs font-black">المزيد</span>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg bg-slate-100 dark:bg-white/10 cursor-pointer"
            aria-label="إغلاق"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="grid grid-cols-2 gap-2">
          {items.map((item) => {
            const Icon = item.icon;
            const badge =
              item.id === 'review-cases' ? reviewCasesCount
              : item.id === 'mesh-sync' ? pendingApprovalsCount
              : 0;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  onSelectTab(item.id);
                  onClose();
                }}
                className="relative flex items-center gap-2 rounded-xl border border-slate-200/80 dark:border-white/10 bg-slate-50/80 dark:bg-white/5 px-2.5 py-2.5 text-[11px] font-semibold text-right cursor-pointer transition-colors hover:bg-slate-100 dark:hover:bg-white/10"
              >
                <Icon className="w-4 h-4 shrink-0 text-slate-600 dark:text-slate-300" />
                <span className="leading-tight">{item.label}</span>
                {badge > 0 && (
                  <span className="absolute top-1 left-1 min-w-4 h-4 px-1 rounded-full bg-amber-400 text-slate-950 text-[9px] font-bold flex items-center justify-center">
                    {badge}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
};
