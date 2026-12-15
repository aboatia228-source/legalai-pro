import React from 'react';
import { TabId, ThemeMode } from '../types';
import { canAccessModule, type RoleProfile } from '../auth/roles';
import { APP_LOGO_DATA_URI } from '../lib/appLogo';
import { 
  Home, 
  Users, 
  CalendarDays, 
  FolderTree, 
  StickyNote,
  Stamp, 
  FileSignature, 
  BrainCircuit, 
  Landmark, 
  BookOpen, 
  Radio,
  SlidersHorizontal,
  Coins,
  Wallet,
  ShieldCheck,
  FileSearch,
  ScanLine,
  ChevronRight,
  ChevronLeft,
  PanelRightClose,
  PanelRightOpen
} from 'lucide-react';

interface Props {
  activeTab: TabId;
  onSelectTab: (tab: TabId) => void;
  brandTitle?: string;
  tomorrowSessionCount: number;
  reviewCasesCount?: number;
  pendingApprovalsCount?: number;
  isOpenMobile?: boolean;
  onCloseMobile?: () => void;
  themeMode?: ThemeMode;
  isCollapsed?: boolean;
  onToggleCollapse?: () => void;
  /** Signed-in role: navigation is filtered by the shared permission matrix. */
  profile?: RoleProfile | null;
}

interface NavItem {
  id: TabId;
  label: string;
  icon: React.ElementType;
  badge?: number;
}

export const Sidebar: React.FC<Props> = ({
  activeTab,
  onSelectTab,
  brandTitle = 'إدارة مكاتب المحاماة',
  tomorrowSessionCount,
  reviewCasesCount = 0,
  pendingApprovalsCount = 0,
  isOpenMobile = false,
  onCloseMobile,
  themeMode = 'light',
  isCollapsed = false,
  onToggleCollapse,
  hidePcOnly = false,
  profile = null,
}) => {
  const isDark = themeMode === 'dark';

  const allNavItems: NavItem[] = [
    { id: 'dashboard', label: 'الرئيسية وبطاقة المحامي', icon: Home },
    { id: 'clients', label: 'الموكلون والملفات الشاملة', icon: Users },
    { 
      id: 'calendar-sessions', 
      label: 'التقويم الرقمي ورول الجلسات', 
      icon: CalendarDays,
      badge: tomorrowSessionCount > 0 ? tomorrowSessionCount : undefined
    },
    { id: 'cases', label: 'ملفات القضايا والدعاوى', icon: FolderTree },
    { id: 'case-document-scanner', label: 'مسح مستندات القضايا', icon: ScanLine },
    {
      id: 'review-cases',
      label: 'قضايا قيد الاطلاع',
      icon: FileSearch,
      badge: reviewCasesCount > 0 ? reviewCasesCount : undefined,
    },
    { id: 'finance', label: 'المالية وحسابات الموكلين', icon: Coins },
    { id: 'field-expenses', label: 'المصروفات الميدانية', icon: Wallet },
    { id: 'notes', label: 'المفكرة وملاحظات القضايا', icon: StickyNote },
    { id: 'execution-notices', label: 'الإعلانات والتنفيذ والخبراء', icon: Stamp },
    { id: 'borrowing', label: 'تتبع إعارة المستندات والتوكيلات', icon: FileSignature },
    { id: 'ai-assistant', label: 'الذكاء الصناعي القضائي المتطور', icon: BrainCircuit },
    { id: 'gov-browser', label: 'المتصفح الحكومي والنيابة', icon: Landmark },
    { id: 'encyclopedia', label: 'مفاتيح الإجراءات والموسوعة', icon: BookOpen },
    { id: 'settings', label: 'إعدادات المستخدم والواجهة', icon: SlidersHorizontal },
    { id: 'users-permissions', label: 'المستخدمون والصلاحيات', icon: ShieldCheck },
  ];

  // Every item passes through the shared matrix, so a role never renders a
  // module it cannot use. The hub enforces the same matrix server-side.
  const PC_ONLY_MODULES = ['users-permissions'];
  // «المستخدمون والصلاحيات»: على الكمبيوتر كالمعتاد، وعلى التليفون للمدير العام فقط.
  const navItems: NavItem[] = allNavItems.filter((item) => {
    if (!canAccessModule(profile, item.id)) return false;
    if (hidePcOnly && PC_ONLY_MODULES.includes(item.id)) {
      return String(profile?.role || '') === 'general_manager';
    }
    return true;
  });

  const meshActionItem: NavItem = {
    id: 'mesh-sync',
    label: 'الربط الشبكي والمزامنة',
    icon: Radio,
    badge: pendingApprovalsCount > 0 ? pendingApprovalsCount : undefined,
  };

  return (
    <>
      {/* Mobile Backdrop */}
      {isOpenMobile && (
        <div 
          onClick={onCloseMobile}
          className="fixed inset-0 bg-black/70 z-40 md:hidden animate-fadeIn"
        />
      )}

      <aside className={`flex flex-col shrink-0 select-none z-40 transition-all duration-300 ease-in-out ${
        isCollapsed ? 'md:w-16 w-64' : 'w-64'
      } ${
        isDark
          ? 'liquid-glass text-slate-100 border-l border-slate-200/70 dark:border-white/10 shadow-2xl'
          : 'liquid-glass text-slate-800 border-l border-[#f1fcfc]/80 shadow-[0_4px_24px_rgba(0,0,0,0.04)]'
      } ${
        isOpenMobile 
          ? `fixed inset-y-0 right-0 max-w-[80vw] shadow-2xl translate-x-0 z-50 ${
              isDark ? 'mobile-drawer-solid' : 'mobile-drawer-solid-light'
            }`
          : 'max-md:hidden md:relative md:translate-x-0'
      }`}>
        {/* Brand Header */}
        <div className={`relative flex items-center justify-between border-b transition-colors ${
          isCollapsed ? 'px-2 py-3 justify-center' : 'px-4 py-3.5'
        } ${
          isDark 
            ? 'border-slate-200/70 dark:border-white/10 bg-white/[0.02]' 
            : 'border-slate-200/80 bg-slate-50/70'
        }`}>
          {!isCollapsed ? (
            <>
              <div className="flex items-center gap-3 overflow-hidden">
                <div className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 border overflow-hidden p-0.5 transition-all ${
                  isDark
                    ? 'liquid-glass-btn border-amber-400/40 bg-slate-900/90 shadow-[0_0_15px_var(--accent-glow)]'
                    : 'border-amber-400/50 bg-white shadow-sm'
                }`}>
                  <img
                    src={APP_LOGO_DATA_URI}
                    alt="شعار التطبيق"
                    className="w-full h-full object-contain rounded-lg"
                  />
                </div>
                <div className="overflow-hidden">
                  <h1 className={`text-sm font-extrabold truncate tracking-tight transition-colors ${
                    isDark ? 'text-amber-400' : 'text-slate-900'
                  }`}>
                    {brandTitle}
                  </h1>
                  <p className={`text-[11px] truncate font-medium transition-colors ${
                    isDark ? 'text-slate-500 dark:text-slate-300/80' : 'text-slate-600 dark:text-slate-400'
                  }`}>
                    نظام المحامي الرقمي
                  </p>
                </div>
              </div>

              {/* Toggle Collapse button (desktop) */}
              {onToggleCollapse && (
                <button
                  type="button"
                  onClick={onToggleCollapse}
                  className={`hidden md:flex p-1.5 rounded-lg transition-colors cursor-pointer ${
                    isDark 
                      ? 'text-slate-500 dark:text-slate-400 hover:text-amber-300 hover:bg-white/10' 
                      : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 hover:bg-slate-200/70'
                  }`}
                  title="ضم القائمة الجانبية (رموز فقط)"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
              )}
            </>
          ) : (
            /* Collapsed Header State: icon with expand toggle */
            <div className="flex flex-col items-center justify-center w-full gap-1.5">
              <button
                type="button"
                onClick={onToggleCollapse}
                className={`w-10 h-10 rounded-xl flex items-center justify-center transition-all border cursor-pointer group ${
                  isDark
                    ? 'liquid-glass-btn text-amber-400 border-amber-400/30 bg-amber-500/15 hover:bg-amber-500/25 shadow-[0_0_15px_var(--accent-glow)]'
                    : 'text-amber-700 border-amber-400/40 bg-gradient-to-br from-amber-50 to-amber-100 hover:bg-amber-200/80 shadow-sm'
                }`}
                title="توسيع القائمة الجانبية"
              >
                <ChevronLeft className="w-5 h-5 text-amber-400 group-hover:scale-110 transition-transform" />
              </button>
            </div>
          )}

          {/* Close button on mobile drawer */}
          {isOpenMobile && onCloseMobile && (
            <button
              onClick={onCloseMobile}
              className={`md:hidden p-1.5 rounded-lg transition-colors cursor-pointer ${
                isDark 
                  ? 'text-slate-500 dark:text-slate-400 hover:text-white hover:bg-white/10' 
                  : 'text-slate-500 dark:text-slate-400 hover:text-slate-700 hover:bg-slate-200/70'
              }`}
            >
              ✕
            </button>
          )}
        </div>

        {/* Nav items list */}
        <nav className={`flex-1 overflow-y-auto ${isCollapsed ? 'px-1.5 py-3 space-y-1.5' : 'px-2 py-2.5 space-y-1'}`}>
          {navItems.map((item) => {
            const Icon = item.icon;
            const isActive = activeTab === item.id;

            if (isCollapsed) {
              /* Collapsed item: ONLY Icon with floating tooltip */
              return (
                <div key={item.id} className="relative group flex justify-center w-full">
                  <button
                    type="button"
                    onClick={() => {
                      onSelectTab(item.id);
                      if (onCloseMobile) onCloseMobile();
                    }}
                    className={`relative w-10 h-10 flex items-center justify-center rounded-xl cursor-pointer transition-all duration-150 ${
                      isActive
                        ? isDark
                          ? 'bg-amber-500/30 text-amber-300 border border-amber-400/50 shadow-[0_0_14px_var(--accent-glow)]'
                          : 'bg-amber-500 text-white shadow-md'
                        : isDark
                          ? 'text-slate-500 dark:text-slate-400 hover:text-amber-300 hover:bg-white/[0.08]'
                          : 'text-slate-600 hover:text-slate-950 hover:bg-slate-100'
                    }`}
                    title={item.label}
                  >
                    <Icon className={`w-5 h-5 shrink-0 transition-transform ${isActive ? 'scale-110' : 'group-hover:scale-110'}`} />

                    {/* Compact Badge on icon */}
                    {item.badge !== undefined && (
                      <span className="absolute -top-1 -right-1 min-w-[16px] h-4 px-1 bg-amber-500 text-slate-950 font-black text-[9px] rounded-full flex items-center justify-center border-2 border-slate-900 shadow">
                        {item.badge}
                      </span>
                    )}
                  </button>

                  {/* Floating tooltip to the left side in RTL */}
                  <div className="absolute right-full mr-3 top-1/2 -translate-y-1/2 px-3 py-1.5 bg-slate-900/95 text-white text-xs font-bold rounded-xl shadow-2xl whitespace-nowrap opacity-0 pointer-events-none group-hover:opacity-100 transition-all duration-150 z-[999] border border-white/15 backdrop-blur-md">
                    <div className="flex items-center gap-1.5">
                      <span>{item.label}</span>
                      {item.badge !== undefined && (
                        <span className="px-1.5 py-0.2 bg-amber-400 text-slate-950 rounded-full font-extrabold text-[10px]">
                          {item.badge}
                        </span>
                      )}
                    </div>
                  </div>
                </div>
              );
            }

            /* Expanded item: Full icon + text + badge */
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  onSelectTab(item.id);
                  if (onCloseMobile) onCloseMobile();
                }}
                className={`w-full group flex items-center justify-between px-3 py-2.5 rounded-xl text-xs font-semibold cursor-pointer text-right transition-all duration-150 ${
                  isActive
                    ? isDark
                      ? 'bg-gradient-to-r from-amber-500/25 via-amber-500/15 to-transparent text-amber-300 border border-amber-400/35 border-r-4 border-r-amber-400 shadow-[inset_0_1px_1px_rgba(255,255,255,0.25),0_4px_12px_rgba(0,0,0,0.2)]'
                      : 'bg-gradient-to-r from-amber-500/15 via-amber-500/10 to-amber-500/5 text-amber-950 font-bold border border-amber-400/40 border-r-4 border-r-amber-500 shadow-sm'
                    : isDark
                      ? 'text-slate-500 dark:text-slate-300 hover:text-amber-300 hover:bg-white/[0.06] hover:border-slate-200/70 dark:border-white/10 border border-transparent'
                      : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100/90 hover:border-slate-200/80 border border-transparent'
                }`}
              >
                <div className="flex items-center gap-2.5 truncate">
                  <Icon className={`w-4 h-4 shrink-0 transition-transform ${
                    isActive 
                      ? isDark ? 'text-amber-400 scale-110' : 'text-amber-600 scale-110' 
                      : isDark ? 'text-slate-500 dark:text-slate-400' : 'text-slate-500 dark:text-slate-400 group-hover:text-slate-600'
                  }`} />
                  <span className="truncate">{item.label}</span>
                </div>
                {item.badge !== undefined && (
                  <span className={`px-1.5 py-0.5 text-[10px] font-bold rounded-full shrink-0 shadow-sm ${
                    isDark
                      ? 'bg-amber-400 text-slate-950 shadow-[0_0_10px_var(--accent-glow)]'
                      : 'bg-amber-500 text-white shadow-sm'
                  }`}>
                    {item.badge}
                  </span>
                )}
              </button>
            );
          })}
          {/* Standalone Action Button for Network Pairing & Sync placed directly below User & Interface Settings */}
          {isCollapsed ? (
            <div className="relative group flex justify-center w-full pt-1">
              <button
                type="button"
                onClick={() => {
                  onSelectTab(meshActionItem.id);
                  if (onCloseMobile) onCloseMobile();
                }}
                className={`relative w-10 h-10 flex items-center justify-center rounded-xl cursor-pointer transition-all duration-150 ${
                  activeTab === meshActionItem.id
                    ? isDark
                      ? 'bg-emerald-500/30 text-emerald-300 border border-emerald-400/50 shadow-[0_0_14px_rgba(16,185,129,0.35)]'
                      : 'bg-emerald-600 text-white shadow-md'
                    : isDark
                      ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 hover:bg-emerald-500/25'
                      : 'bg-emerald-50 text-emerald-700 border border-emerald-300/70 hover:bg-emerald-100'
                }`}
                title={meshActionItem.label}
              >
                <Radio className="w-5 h-5 shrink-0" />
                {meshActionItem.badge !== undefined && (
                  <span className="absolute -top-1 -right-1 min-w-[16px] h-4 px-1 bg-amber-500 text-slate-950 font-black text-[9px] rounded-full flex items-center justify-center border-2 border-slate-900 shadow">
                    {meshActionItem.badge}
                  </span>
                )}
              </button>
              <div className="absolute right-full mr-3 top-1/2 -translate-y-1/2 px-3 py-1.5 bg-slate-900/95 text-white text-xs font-bold rounded-xl shadow-2xl whitespace-nowrap opacity-0 pointer-events-none group-hover:opacity-100 transition-all duration-150 z-[999] border border-white/15 backdrop-blur-md">
                <div className="flex items-center gap-1.5">
                  <span>{meshActionItem.label}</span>
                  {meshActionItem.badge !== undefined && (
                    <span className="px-1.5 py-0.2 bg-amber-400 text-slate-950 rounded-full font-extrabold text-[10px]">
                      {meshActionItem.badge}
                    </span>
                  )}
                </div>
              </div>
            </div>
          ) : (
            <div className="pt-1">
              <button
                type="button"
                onClick={() => {
                  onSelectTab(meshActionItem.id);
                  if (onCloseMobile) onCloseMobile();
                }}
                className={`w-full group flex items-center justify-between px-3 py-2.5 rounded-xl text-xs font-bold cursor-pointer text-right transition-all duration-150 border ${
                  activeTab === meshActionItem.id
                    ? isDark
                      ? 'bg-gradient-to-r from-emerald-500/30 via-emerald-500/15 to-transparent text-emerald-300 border-emerald-400/50 border-r-4 border-r-emerald-400 shadow-[0_4px_14px_rgba(16,185,129,0.2)]'
                      : 'bg-emerald-600 text-white border-emerald-500 shadow-md'
                    : isDark
                      ? 'bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-300 border-emerald-500/30'
                      : 'bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border-emerald-300/70'
                }`}
              >
                <div className="flex items-center gap-2.5 truncate">
                  <Radio className={`w-4 h-4 shrink-0 ${
                    activeTab === meshActionItem.id
                      ? isDark ? 'text-emerald-300' : 'text-white'
                      : isDark ? 'text-emerald-400' : 'text-emerald-600'
                  }`} />
                  <span className="truncate">{meshActionItem.label}</span>
                </div>
                {meshActionItem.badge !== undefined && (
                  <span className={`px-1.5 py-0.5 text-[10px] font-bold rounded-full shrink-0 shadow-sm ${
                    isDark
                      ? 'bg-amber-400 text-slate-950'
                      : 'bg-amber-500 text-white'
                  }`}>
                    {meshActionItem.badge}
                  </span>
                )}
              </button>
            </div>
          )}
        </nav>

        {/* Footer Info */}
        <div className={`p-2.5 border-t text-[11px] text-center transition-colors ${
          isDark 
            ? 'border-slate-200/70 dark:border-white/10 bg-white/[0.02] text-slate-500 dark:text-slate-400' 
            : 'border-slate-200/80 bg-slate-50/70 text-slate-600 dark:text-slate-400'
        }`}>
          {!isCollapsed ? (
            <div className="flex items-center justify-between">
              <span className={`font-medium ${isDark ? 'text-amber-400/80' : 'text-amber-700'}`}>
                المنظومة الذكية O(1)
              </span>
              {onToggleCollapse && (
                <button
                  type="button"
                  onClick={onToggleCollapse}
                  className="p-1 text-slate-500 dark:text-slate-400 hover:text-amber-400 rounded-lg hover:bg-white/10 transition-colors cursor-pointer"
                  title="ضم القائمة (رموز فقط)"
                >
                  <PanelRightClose className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          ) : (
            <button
              type="button"
              onClick={onToggleCollapse}
              className="w-full flex items-center justify-center p-1 text-slate-500 dark:text-slate-400 hover:text-amber-400 rounded-lg hover:bg-white/10 transition-colors cursor-pointer"
              title="توسيع القائمة الجانبية"
            >
              <PanelRightOpen className="w-4 h-4" />
            </button>
          )}
        </div>
      </aside>
    </>
  );
};

