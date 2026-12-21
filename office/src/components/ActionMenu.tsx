import { UI } from '../lib/uiText';
import React, { useState, useRef, useEffect } from 'react';
import { isNativeShell } from '../lib/hubEndpoint';
import {
  MoreVertical,
  Edit3,
  FolderOpen,
  Copy,
  MessageSquare,
  Trash2,
  Check,
  ExternalLink,
  Bookmark,
  FileText,
} from 'lucide-react';

export interface ActionMenuItem {
  label: string;
  icon: React.ReactNode;
  onClick: () => void;
  variant?: 'default' | 'primary' | 'warning' | 'danger' | 'success';
  dividerBefore?: boolean;
}

interface Props {
  title?: string;
  items?: ActionMenuItem[];
  // Quick convenient props
  onEdit?: () => void;
  onOpenFolder?: () => void;
  /** الموكل المربوط بالسجل: لو اتبعت مع onOpenClientFolder، الزر بيفتح مجلده. */
  linkedClient?: { folder_path?: string | null; name?: string | null } | null;
  onOpenClientFolder?: (folderPath: string, clientName: string) => void;
  folderLabel?: string;
  onOpenDossier?: () => void;
  onWhatsApp?: () => void;
  onCopyText?: { label: string; text: string };
  onCopyFull?: { label: string; text: string };
  onDelete?: () => void;
  deleteLabel?: string;
  isSelected?: boolean;
  onToggleSelect?: () => void;
  align?: 'left' | 'right';
  className?: string;
}

export const ActionMenu: React.FC<Props> = ({
  title = 'خيارات الإجراءات',
  items,
  onEdit,
  onOpenFolder,
  linkedClient,
  onOpenClientFolder,
  folderLabel = UI.t21,
  onOpenDossier,
  onWhatsApp,
  onCopyText,
  onCopyFull,
  onDelete,
  deleteLabel = 'حذف السجل',
  isSelected,
  onToggleSelect,
  align = 'left',
  className = '',
}) => {
  const [isOpen, setIsOpen] = useState(false);
  // الهاتف: مفيش فتح مجلد ولا طباعة ولا تصدير لمسار على الجهاز.
  const phoneMode = isNativeShell();
  const DESKTOP_ONLY_LABELS = /مجلد|طباعة|تصدير إلى الجهاز|نسخ المسار|ملء الشاشة|فتح على الجهاز/;
  const visibleItems = (items || []).filter((it) => !(phoneMode && DESKTOP_ONLY_LABELS.test(it.label || '')));
  // نفس الحساب كان مكتوب في كل تبويب: مجلد الموكل المربوط، أو مفيش زر.
  const openFolder = onOpenFolder
    || (linkedClient && onOpenClientFolder
      ? () => onOpenClientFolder(linkedClient.folder_path || '', linkedClient.name || '')
      : undefined);
  const showOpenFolder = Boolean(openFolder) && !phoneMode;
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handleOutside = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setIsOpen(false);
        setConfirmDelete(false);
      }
    };
    const handleEscape = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setIsOpen(false);
        setConfirmDelete(false);
      }
    };

    if (isOpen) {
      document.addEventListener('mousedown', handleOutside);
      document.addEventListener('keydown', handleEscape);
    }
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleEscape);
    };
  }, [isOpen]);

  const handleCopyActionText = (text: string, keyName: string) => {
    navigator.clipboard.writeText(text).catch(() => {});
    try {
      (window as any).__appClipboard = text;
      localStorage.setItem('app_clipboard_fallback', text);
    } catch {}
    setCopiedKey(keyName);
    setTimeout(() => {
      setCopiedKey(null);
      setIsOpen(false);
    }, 900);
  };

  return (
    <div className={`relative inline-block text-right ${className}`} ref={menuRef}>
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          setIsOpen(!isOpen);
        }}
        className={`flex items-center justify-center gap-1 px-2 py-1 liquid-glass-btn rounded-lg text-xs font-semibold transition-all border cursor-pointer ${
          isOpen
            ? 'bg-amber-400 text-slate-950 border-amber-400 shadow-[0_0_12px_var(--accent-glow)]'
            : 'bg-white/[0.06] hover:bg-white/[0.12] text-slate-500 dark:text-slate-300 hover:text-slate-100 border-slate-200/70 dark:border-white/10'
        }`}
        title={title}
      >
        <MoreVertical className="w-3.5 h-3.5" />
        <span className="text-[11px] font-medium hidden sm:inline">الإجراءات</span>
      </button>

      {isOpen && (
        <div
          className={`absolute ${
            align === 'left' ? 'left-0' : 'right-0'
          } mt-1.5 w-52 py-1.5 dropdown-surface-clean rounded-xl z-50 text-xs animate-fade-in fast-gpu`}
          onClick={(e) => e.stopPropagation()}
        >
          <div className="px-3 py-1 text-[10px] font-bold text-amber-500 dark:text-amber-400 border-b border-slate-200 dark:border-white/10 uppercase tracking-wider mb-1">
            {title}
          </div>

          {/* Custom user provided items */}
          {items &&
            visibleItems.map((item, idx) => (
              <React.Fragment key={idx}>
                {item.dividerBefore && <div className="my-1 border-t border-slate-200 dark:border-white/10" />}
                <button
                  type="button"
                  onClick={() => {
                    item.onClick();
                    setIsOpen(false);
                  }}
                  className={`w-full flex items-center gap-2.5 px-3 py-2 text-right transition-colors hover:bg-slate-100 dark:hover:bg-white/[0.08] cursor-pointer ${
                    item.variant === 'danger'
                      ? 'text-rose-500 dark:text-rose-400 hover:text-rose-600 dark:hover:text-rose-300 hover:bg-rose-50 dark:hover:bg-rose-500/10'
                      : item.variant === 'primary'
                      ? 'text-amber-600 dark:text-amber-400 hover:text-amber-700 dark:hover:text-amber-300'
                      : 'text-slate-700 dark:text-slate-200'
                  }`}
                >
                  <span className="shrink-0">{item.icon}</span>
                  <span className="truncate">{item.label}</span>
                </button>
              </React.Fragment>
            ))}

          {/* Quick props actions */}
          {onEdit && (
            <button
              type="button"
              onClick={() => {
                onEdit();
                setIsOpen(false);
              }}
              className="w-full flex items-center gap-2.5 px-3 py-1.5 text-right text-slate-700 dark:text-slate-200 hover:text-amber-600 dark:hover:text-amber-400 hover:bg-slate-100 dark:hover:bg-white/[0.08] transition-colors cursor-pointer"
            >
              <Edit3 className="w-3.5 h-3.5 text-amber-500 shrink-0" />
              <span>تعديل السجل</span>
            </button>
          )}

          {showOpenFolder && (
            <button
              type="button"
              onClick={() => {
                openFolder?.();
                setIsOpen(false);
              }}
              className="w-full flex items-center gap-2.5 px-3 py-1.5 text-right text-slate-700 dark:text-slate-200 hover:text-amber-600 dark:hover:text-amber-300 hover:bg-slate-100 dark:hover:bg-white/[0.08] transition-colors cursor-pointer"
            >
              <FolderOpen className="w-3.5 h-3.5 text-amber-500 shrink-0" />
              <span className="truncate">{folderLabel}</span>
            </button>
          )}

          {onOpenDossier && (
            <button
              type="button"
              onClick={() => {
                onOpenDossier();
                setIsOpen(false);
              }}
              className="w-full flex items-center gap-2.5 px-3 py-1.5 text-right text-slate-700 dark:text-slate-200 hover:text-sky-600 dark:hover:text-sky-300 hover:bg-slate-100 dark:hover:bg-white/[0.08] transition-colors cursor-pointer"
            >
              <ExternalLink className="w-3.5 h-3.5 text-sky-500 shrink-0" />
              <span>فتح الملف الرقمي الشامل</span>
            </button>
          )}

          {onWhatsApp && (
            <button
              type="button"
              onClick={() => {
                onWhatsApp();
                setIsOpen(false);
              }}
              className="w-full flex items-center gap-2.5 px-3 py-1.5 text-right text-slate-700 dark:text-slate-200 hover:text-emerald-600 dark:hover:text-emerald-300 hover:bg-slate-100 dark:hover:bg-white/[0.08] transition-colors cursor-pointer"
            >
              <MessageSquare className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
              <span>محادثة واتساب مباشرة</span>
            </button>
          )}

          {/* Copy actions */}
          {onCopyText && (
            <button
              type="button"
              onClick={() => handleCopyActionText(onCopyText.text, 'text')}
              className="w-full flex items-center justify-between px-3 py-1.5 text-right text-slate-700 dark:text-slate-200 hover:text-amber-600 dark:hover:text-amber-300 hover:bg-slate-100 dark:hover:bg-white/[0.08] transition-colors cursor-pointer"
            >
              <div className="flex items-center gap-2.5 truncate">
                <Copy className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400 shrink-0" />
                <span className="truncate">{onCopyText.label}</span>
              </div>
              {copiedKey === 'text' && <Check className="w-3.5 h-3.5 text-emerald-500 shrink-0" />}
            </button>
          )}

          {onCopyFull && (
            <button
              type="button"
              onClick={() => handleCopyActionText(onCopyFull.text, 'full')}
              className="w-full flex items-center justify-between px-3 py-1.5 text-right text-slate-700 dark:text-slate-200 hover:text-amber-600 dark:hover:text-amber-300 hover:bg-slate-100 dark:hover:bg-white/[0.08] transition-colors cursor-pointer"
            >
              <div className="flex items-center gap-2.5 truncate">
                <FileText className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400 shrink-0" />
                <span className="truncate">{onCopyFull.label}</span>
              </div>
              {copiedKey === 'full' && <Check className="w-3.5 h-3.5 text-emerald-500 shrink-0" />}
            </button>
          )}

          {onToggleSelect && (
            <button
              type="button"
              onClick={() => {
                onToggleSelect();
                setIsOpen(false);
              }}
              className="w-full flex items-center gap-2.5 px-3 py-1.5 text-right text-slate-700 dark:text-slate-200 hover:text-amber-600 dark:hover:text-amber-300 hover:bg-slate-100 dark:hover:bg-white/[0.08] transition-colors cursor-pointer"
            >
              <Bookmark className={`w-3.5 h-3.5 shrink-0 ${isSelected ? 'text-amber-500 fill-amber-500' : 'text-slate-500 dark:text-slate-400'}`} />
              <span>{isSelected ? 'إلغاء تحديد السجل' : 'تحديد / تمييز السجل'}</span>
            </button>
          )}

          {onDelete && (
            <>
              <div className="my-1 border-t border-slate-200 dark:border-white/10" />
              {!confirmDelete ? (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setConfirmDelete(true);
                  }}
                  className="w-full flex items-center gap-2.5 px-3 py-1.5 text-right text-rose-500 dark:text-rose-400 hover:text-rose-600 dark:hover:text-rose-300 hover:bg-rose-50 dark:hover:bg-rose-500/10 transition-colors cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5 shrink-0" />
                  <span>{deleteLabel}</span>
                </button>
              ) : (
                <div 
                  className="px-2.5 py-2 mx-1.5 my-1 bg-rose-50 dark:bg-rose-950/40 rounded-xl border border-rose-200 dark:border-rose-500/30 text-center animate-in fade-in zoom-in-95 duration-150"
                  onClick={(e) => e.stopPropagation()}
                >
                  <p className="text-[11px] font-bold text-rose-700 dark:text-rose-300 mb-2">
                    تأكيد حذف هذا السجل نهائياً؟
                  </p>
                  <div className="flex items-center justify-center gap-2">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onDelete();
                        setConfirmDelete(false);
                        setIsOpen(false);
                      }}
                      className="px-3 py-1 rounded-lg bg-rose-600 hover:bg-rose-700 active:scale-95 text-white text-[11px] font-bold transition shadow-sm cursor-pointer"
                    >
                      نعم، حذف
                    </button>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setConfirmDelete(false);
                      }}
                      className="px-2.5 py-1 rounded-lg bg-slate-200 dark:bg-white/10 hover:bg-slate-300 dark:hover:bg-white/20 text-slate-700 dark:text-slate-300 text-[11px] font-medium transition cursor-pointer"
                    >
                      إلغاء
                    </button>
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
};
