import React from 'react';
import { Search, X, Maximize2, Minimize2 } from 'lucide-react';

interface SectionHeaderBarProps {
  icon: React.ReactNode;
  title: string;
  count?: number;
  countLabel?: string;
  subtitle?: React.ReactNode;
  isFullscreen?: boolean;
  onToggleFullscreen?: () => void;
  searchQuery?: string;
  onSearchChange?: (val: string) => void;
  searchPlaceholder?: string;
  primaryActionLabel?: string;
  primaryActionIcon?: React.ReactNode;
  onPrimaryAction?: () => void;
  extraActions?: React.ReactNode;
}

export const SectionHeaderBar: React.FC<SectionHeaderBarProps> = ({
  icon,
  title,
  count,
  countLabel,
  subtitle,
  isFullscreen = false,
  onToggleFullscreen,
  searchQuery,
  onSearchChange,
  searchPlaceholder = 'بحث سريع...',
  primaryActionLabel,
  primaryActionIcon,
  onPrimaryAction,
  extraActions,
}) => {
  return (
    <div className="shrink-0 flex flex-col lg:flex-row lg:items-center justify-between gap-2.5 p-3 sm:p-3.5 border-b border-slate-200/80 dark:border-white/10">
      <div className="flex flex-col gap-0.5 min-w-0">
        <div className="flex items-center gap-2 flex-wrap">
          {icon}
          <h2 className="text-sm sm:text-base font-bold text-slate-900 dark:text-slate-100">{title}</h2>
          {typeof count === 'number' && (
            <span className="px-2 py-0.5 rounded-full text-[11px] font-bold tabular-nums bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-400/30">
              {countLabel ? `${count} ${countLabel}` : count}
            </span>
          )}
          {isFullscreen && (
            <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-400/40">
              ملء الشاشة • Esc للخروج
            </span>
          )}
        </div>
        {subtitle && (
          <div className="text-[11px] text-slate-600 dark:text-slate-300/80 mt-0.5">{subtitle}</div>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {onSearchChange && (
          <div className="relative flex-1 sm:flex-initial">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute right-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              placeholder={searchPlaceholder}
              value={searchQuery || ''}
              onChange={(e) => onSearchChange(e.target.value)}
              className="w-full sm:w-52 liquid-glass-input rounded-xl pr-8 pl-7 py-1.5 text-xs text-slate-100 placeholder-slate-400 focus:outline-none transition-all"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => onSearchChange('')}
                className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-200 cursor-pointer"
                title="مسح البحث"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        )}

        {extraActions}

        {onToggleFullscreen && (
          <button
            type="button"
            onClick={onToggleFullscreen}
            title={isFullscreen ? 'تصغير العرض (Esc)' : 'عرض السجل بالكامل'}
            className="flex items-center gap-1.5 px-3 py-2 liquid-glass-btn bg-white/[0.06] hover:bg-white/[0.12] border border-white/15 text-slate-200 rounded-xl text-xs font-bold transition-all cursor-pointer whitespace-nowrap shrink-0"
          >
            {isFullscreen ? (
              <>
                <Minimize2 className="w-4 h-4 text-amber-400" />
                <span>تصغير</span>
              </>
            ) : (
              <>
                <Maximize2 className="w-4 h-4 text-amber-400" />
                <span>عرض كامل</span>
              </>
            )}
          </button>
        )}

        {onPrimaryAction && primaryActionLabel && (
          <button
            type="button"
            onClick={onPrimaryAction}
            className="flex items-center gap-1.5 px-3.5 py-2 liquid-glass-btn bg-gradient-to-r from-amber-500 to-amber-600 hover:from-amber-400 hover:to-amber-500 text-slate-950 dark:text-white font-bold rounded-xl text-xs transition-all border-amber-400/40 shadow-[0_0_15px_rgba(245,158,11,0.25)] cursor-pointer whitespace-nowrap shrink-0"
          >
            {primaryActionIcon}
            <span>{primaryActionLabel}</span>
          </button>
        )}
      </div>
    </div>
  );
};
