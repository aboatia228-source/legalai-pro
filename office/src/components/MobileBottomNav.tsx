import React from 'react';
import { Home, Users, CalendarDays, FolderTree, ClipboardList, Coins, Wallet, SlidersHorizontal, Menu } from 'lucide-react';
import { TabId } from '../types';
import { canAccessModule, type RoleProfile } from '../auth/roles';

interface Props {
  activeTab: TabId;
  onSelectTab: (tab: TabId) => void;
  tomorrowSessionCount: number;
  /** Signed-in role: the bar only renders modules the role may use. */
  profile?: RoleProfile | null;
  /** يفتح لوحة «المزيد» اللي فيها باقي الأقسام. */
  onOpenMore?: () => void;
  isMoreOpen?: boolean;
}

interface BottomItem {
  id: TabId;
  label: string;
  icon: React.ElementType;
}

export const MobileBottomNav: React.FC<Props> = ({
  activeTab,
  onSelectTab,
  tomorrowSessionCount,
  profile = null,
  onOpenMore,
  isMoreOpen = false,
}) => {
  const candidates: BottomItem[] = [
    { id: 'dashboard', label: 'الرئيسية', icon: Home },
    { id: 'clients', label: 'الموكلون', icon: Users },
    { id: 'calendar-sessions', label: 'الرول', icon: CalendarDays },
    { id: 'cases', label: 'القضايا', icon: FolderTree },
    { id: 'finance', label: 'المالية', icon: Coins },
    { id: 'field-expenses', label: 'مصروفاتي', icon: Wallet },
    // «قضايا قيد الاطلاع» في شريط التليفون: عمل المحامي المساعد الأساسي.
    // الموسوعة اتشالت من الشريط ولسه موجودة في قائمة الجانب.
    { id: 'review-cases', label: 'قيد الاطلاع', icon: ClipboardList },
    { id: 'settings', label: 'الإعدادات', icon: SlidersHorizontal },
  ];

  // Keep the assistant build free of finance: it falls through to field expenses.
  // خمسة أقسام في الشريط + «المزيد» في الخانة السادسة. الباقي كله جوه «المزيد».
  const items = candidates
    .filter((item) => canAccessModule(profile, item.id))
    .filter((item) => !(item.id === 'field-expenses' && canAccessModule(profile, 'finance')))
    .slice(0, 5);

  return (
    <nav
      className="mobile-bottomnav md:hidden fixed bottom-0 left-0 right-0 h-14 border-t border-slate-200 dark:border-white/10 z-30 flex items-center justify-around px-1 bg-white/95 dark:bg-slate-950/95 shadow-lg select-none"
      dir="rtl"
    >
      {items.map((item) => {
        const Icon = item.icon;
        const isActive = activeTab === item.id;
        return (
          <button
            key={item.id}
            onClick={() => onSelectTab(item.id)}
            className={`nav-item relative flex flex-col items-center justify-center flex-1 py-1 transition-colors cursor-pointer ${
              isActive ? 'is-active text-amber-400 font-bold' : 'text-slate-500 dark:text-slate-400 hover:text-slate-200'
            }`}
          >
            <Icon className="w-4 h-4" />
            <span className="mt-0.5 max-w-full truncate px-0.5 text-[10px] leading-tight">{item.label}</span>
            {item.id === 'calendar-sessions' && tomorrowSessionCount > 0 && (
              <span className="absolute top-0.5 right-3 w-4 h-4 rounded-full bg-amber-400 text-slate-950 font-bold text-[9px] flex items-center justify-center shadow-[0_0_8px_var(--accent-glow)]">
                {tomorrowSessionCount}
              </span>
            )}
          </button>
        );
      })}
      <button
        onClick={() => onOpenMore?.()}
        className={`nav-item relative flex flex-col items-center justify-center flex-1 py-1 transition-colors cursor-pointer ${
          isMoreOpen ? 'is-active text-amber-400 font-bold' : 'text-slate-500 dark:text-slate-400 hover:text-slate-200'
        }`}
      >
        <Menu className="w-4 h-4" />
        <span className="mt-0.5 max-w-full truncate px-0.5 text-[10px] leading-tight">المزيد</span>
      </button>
    </nav>
  );
};
