import React, { useState, useEffect, useRef, useCallback } from 'react';
import { 
  Scissors, 
  Copy, 
  Clipboard, 
  CheckSquare, 
  Eraser, 
  RotateCcw,
  Sparkles,
  Layers,
  Trash2 } from 'lucide-react';

interface MenuPosition {
  x: number;
  y: number;
}

interface InputContextMenuProps {
  onNotify?: (message: string) => void;
  themeMode?: 'light' | 'dark';
}

/**
 * Safely updates an input or textarea value triggering React 16/17/18 synthetic onChange event.
 */
function setNativeValue(element: HTMLInputElement | HTMLTextAreaElement, value: string) {
  try {
    const proto = element instanceof HTMLTextAreaElement 
      ? window.HTMLTextAreaElement.prototype 
      : window.HTMLInputElement.prototype;
    const nativeSetter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;

    if (nativeSetter) {
      nativeSetter.call(element, value);
    } else {
      element.value = value;
    }

    // Bypass React's internal _valueTracker check so React recognizes the change
    const tracker = (element as any)._valueTracker;
    if (tracker) {
      tracker.setValue(value === '' ? '__force_react_change__' : '');
    }

    // Dispatch synthetic input and change events that bubble
    element.dispatchEvent(new Event('input', { bubbles: true, cancelable: true }));
    element.dispatchEvent(new Event('change', { bubbles: true, cancelable: true }));
  } catch (err) {
    element.value = value;
    element.dispatchEvent(new Event('input', { bubbles: true, cancelable: true }));
    element.dispatchEvent(new Event('change', { bubbles: true, cancelable: true }));
  }
}

export const InputContextMenu: React.FC<InputContextMenuProps> = ({ 
  onNotify,
  themeMode = 'light'
}) => {
  const [isOpen, setIsOpen] = useState(false);
  const [position, setPosition] = useState<MenuPosition>({ x: 0, y: 0 });
  const [targetElement, setTargetElement] = useState<HTMLInputElement | HTMLTextAreaElement | null>(null);
  const [hasSelection, setHasSelection] = useState(false);
  const [hasContent, setHasContent] = useState(false);
  const [isReadOnly, setIsReadOnly] = useState(false);
  const [fieldInfo, setFieldInfo] = useState<{ name: string; type: string }>({ name: '', type: '' });
  
  // Inline paste box fallback state if browser clipboard access is blocked
  const [showManualPaste, setShowManualPaste] = useState(false);
  const [manualPasteValue, setManualPasteValue] = useState('');

  const menuRef = useRef<HTMLDivElement>(null);
  const selectionRangeRef = useRef<{ start: number; end: number }>({ start: 0, end: 0 });

  // Close context menu
  const handleClose = useCallback(() => {
    setIsOpen(false);
    setShowManualPaste(false);
    setManualPasteValue('');
  }, []);

  // Global listener to sync clipboard fallback on copy/cut anywhere in the page
  useEffect(() => {
    const handleGlobalCopyOrCut = () => {
      const selected = window.getSelection()?.toString();
      if (selected) {
        (window as any).__appClipboard = selected;
        try {
          localStorage.setItem('app_clipboard_fallback', selected);
        } catch {}
      }
    };

    document.addEventListener('copy', handleGlobalCopyOrCut);
    document.addEventListener('cut', handleGlobalCopyOrCut);
    return () => {
      document.removeEventListener('copy', handleGlobalCopyOrCut);
      document.removeEventListener('cut', handleGlobalCopyOrCut);
    };
  }, []);

  // Listen for contextmenu events globally
  useEffect(() => {
    const handleContextMenu = (e: MouseEvent) => {
      // If user holds Shift, allow the browser's native context menu to show
      if (e.shiftKey) {
        return;
      }

      // Check if clicked element or its parent is an editable input or textarea
      const target = e.target as HTMLElement | null;
      if (!target) return;

      const inputOrTextarea = target.closest<HTMLInputElement | HTMLTextAreaElement>(
        'input:not([type="checkbox"]):not([type="radio"]):not([type="file"]):not([type="submit"]):not([type="button"]):not([type="image"]), textarea'
      );

      if (!inputOrTextarea) {
        return;
      }

      // We found a text input/textarea! Intercept and show custom rich context menu
      e.preventDefault();
      e.stopPropagation();

      const start = inputOrTextarea.selectionStart ?? 0;
      const end = inputOrTextarea.selectionEnd ?? 0;
      const val = inputOrTextarea.value || '';

      const isSelect = start !== end;
      const hasText = val.length > 0;
      const readOnly = inputOrTextarea.readOnly || inputOrTextarea.disabled;

      // Save exact selection snapshot
      selectionRangeRef.current = { start, end };

      // Extract field info
      const fieldPlaceholder = inputOrTextarea.getAttribute('placeholder') || '';
      const fieldName = inputOrTextarea.getAttribute('name') || 
                        inputOrTextarea.getAttribute('aria-label') || 
                        inputOrTextarea.id || 
                        fieldPlaceholder || 
                        (inputOrTextarea.tagName === 'TEXTAREA' ? 'مربع نص' : 'حقل إدخال');
      const fieldType = inputOrTextarea.tagName === 'TEXTAREA' ? 'نص طويل' : (inputOrTextarea.type || 'نص');

      setTargetElement(inputOrTextarea);
      setHasSelection(isSelect);
      setHasContent(hasText);
      setIsReadOnly(readOnly);
      setShowManualPaste(false);
      setFieldInfo({
        name: fieldName.length > 25 ? fieldName.substring(0, 25) + '...' : fieldName,
        type: fieldType
      });

      // Calculate screen position with bounds detection to prevent overflow
      const menuWidth = 240;
      const menuHeight = 340;
      const screenWidth = window.innerWidth;
      const screenHeight = window.innerHeight;

      let x = e.clientX;
      let y = e.clientY;

      if (x - menuWidth < 10) {
        x = 10;
      } else if (x + menuWidth > screenWidth) {
        x = screenWidth - menuWidth - 10;
      }

      if (y + menuHeight > screenHeight) {
        y = Math.max(10, y - menuHeight);
      }

      setPosition({ x, y });
      setIsOpen(true);
    };

    window.addEventListener('contextmenu', handleContextMenu, { capture: true });
    return () => {
      window.removeEventListener('contextmenu', handleContextMenu, { capture: true });
    };
  }, []);

  // Close when clicking outside, scrolling, or pressing Escape
  useEffect(() => {
    if (!isOpen) return;

    const handlePointerDown = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        handleClose();
      }
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        handleClose();
      }
    };

    const handleScrollOrResize = () => {
      handleClose();
    };

    window.addEventListener('pointerdown', handlePointerDown);
    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('scroll', handleScrollOrResize, true);
    window.addEventListener('resize', handleScrollOrResize);

    return () => {
      window.removeEventListener('pointerdown', handlePointerDown);
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('scroll', handleScrollOrResize, true);
      window.removeEventListener('resize', handleScrollOrResize);
    };
  }, [isOpen, handleClose]);

  // Command: Cut (قص)
  const handleCut = async () => {
    if (!targetElement || isReadOnly) return;
    const original = targetElement.value || '';
    if (!original) {
      onNotify?.('⚠️ الحقل فارغ لا يحتوي على بيانات للقص');
      handleClose();
      return;
    }

    const { start, end } = selectionRangeRef.current;
    let cutText = '';
    let newValue = '';
    let newCursor = 0;

    if (start !== end && end <= original.length) {
      cutText = original.substring(start, end);
      newValue = original.substring(0, start) + original.substring(end);
      newCursor = start;
    } else {
      // Cut all content when no specific range is selected
      cutText = original;
      newValue = '';
      newCursor = 0;
    }

    if (!cutText) return;

    // Save to clipboard & app internal buffer
    (window as any).__appClipboard = cutText;
    try {
      localStorage.setItem('app_clipboard_fallback', cutText);
      await navigator.clipboard.writeText(cutText);
    } catch {
      // Fallback if navigator.clipboard is restricted
      try {
        targetElement.select();
        document.execCommand('cut');
      } catch {}
    }

    setNativeValue(targetElement, newValue);
    targetElement.focus();
    targetElement.setSelectionRange(newCursor, newCursor);
    onNotify?.(start !== end ? '✂️ تم قص النص المحدد إلى الحافظة' : '✂️ تم قص كامل البيانات إلى الحافظة');
    handleClose();
  };

  // Command: Copy (نسخ)
  const handleCopySelection = async () => {
    if (!targetElement) return;
    const original = targetElement.value || '';
    if (!original) {
      onNotify?.('⚠️ الحقل فارغ لا يحتوي على نص للنسخ');
      handleClose();
      return;
    }

    const { start, end } = selectionRangeRef.current;
    let textToCopy = '';
    if (start !== end && end <= original.length) {
      textToCopy = original.substring(start, end);
    } else {
      textToCopy = original;
    }

    (window as any).__appClipboard = textToCopy;
    try {
      localStorage.setItem('app_clipboard_fallback', textToCopy);
      await navigator.clipboard.writeText(textToCopy);
    } catch {
      try {
        targetElement.select();
        document.execCommand('copy');
      } catch {}
    }

    onNotify?.(start !== end ? '📋 تم نسخ النص المحدد إلى الحافظة' : '📋 تم نسخ كامل محتوى الحقل إلى الحافظة');
    handleClose();
  };

  // Helper to insert text into target input
  const insertTextToTarget = (text: string) => {
    if (!targetElement || isReadOnly) return;
    const { start, end } = selectionRangeRef.current;
    const original = targetElement.value || '';
    const safeStart = Math.min(start, original.length);
    const safeEnd = Math.min(end, original.length);

    const newValue = original.substring(0, safeStart) + text + original.substring(safeEnd);
    setNativeValue(targetElement, newValue);
    const newCursor = safeStart + text.length;
    targetElement.focus();
    targetElement.setSelectionRange(newCursor, newCursor);
    onNotify?.('📥 تم لصق النص بنجاح');
  };

  // Command: Paste (لصق)
  const handlePaste = async () => {
    if (!targetElement || isReadOnly) return;

    let pasted = false;

    // 1. Try system clipboard read API
    try {
      if (navigator.clipboard && navigator.clipboard.readText) {
        const text = await navigator.clipboard.readText();
        if (text) {
          insertTextToTarget(text);
          pasted = true;
          handleClose();
          return;
        }
      }
    } catch {
      // Permission denied or blocked in iframe
    }

    // 2. Try app internal clipboard / localStorage fallback
    if (!pasted) {
      const fallbackText = (window as any).__appClipboard || localStorage.getItem('app_clipboard_fallback');
      if (fallbackText) {
        insertTextToTarget(fallbackText);
        pasted = true;
        handleClose();
        return;
      }
    }

    // 3. If clipboard is restricted and no fallback text exists, show safe in-menu paste input
    if (!pasted) {
      setShowManualPaste(true);
    }
  };

  // Submit manual paste fallback
  const handleManualPasteSubmit = (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (manualPasteValue) {
      insertTextToTarget(manualPasteValue);
      (window as any).__appClipboard = manualPasteValue;
      try {
        localStorage.setItem('app_clipboard_fallback', manualPasteValue);
      } catch {}
    }
    handleClose();
  };

  // Command: Select All (تحديد الكل)
  const handleSelectAll = () => {
    if (!targetElement) return;
    targetElement.focus();
    targetElement.select();
    selectionRangeRef.current = { start: 0, end: targetElement.value.length };
    setHasSelection(true);
    onNotify?.('🔍 تم تحديد كل النص في الحقل');
  };

  // Command: Delete / Clear Data (حذف البيانات / مسح الحقل)
  const handleDeleteData = () => {
    if (!targetElement || isReadOnly) return;
    const original = targetElement.value || '';
    const { start, end } = selectionRangeRef.current;

    if (start !== end && end <= original.length) {
      // Delete selected text
      const newValue = original.substring(0, start) + original.substring(end);
      setNativeValue(targetElement, newValue);
      targetElement.focus();
      targetElement.setSelectionRange(start, start);
      onNotify?.('🗑️ تم حذف النص المحدد');
    } else {
      // Clear entire field
      setNativeValue(targetElement, '');
      targetElement.focus();
      onNotify?.('🗑️ تم تفريغ وحذف كل البيانات من الحقل');
    }
    handleClose();
  };

  // Command: Clear Field Completely (مسح الحقل بالكامل)
  const handleClearField = () => {
    if (!targetElement || isReadOnly) return;
    setNativeValue(targetElement, '');
    targetElement.focus();
    onNotify?.('🗑️ تم تفريغ الحقل بالكامل');
    handleClose();
  };

  // Command: Undo (تراجع)
  const handleUndo = () => {
    if (!targetElement || isReadOnly) return;
    targetElement.focus();
    try {
      document.execCommand('undo');
      onNotify?.('↩️ تراجع عن التعديل');
    } catch {
      // ignore
    }
    handleClose();
  };

  if (!isOpen) return null;

  const isLight = themeMode === 'light';

  return (
    <div
      id="input-context-menu"
      ref={menuRef}
      className={`fixed z-[99999] min-w-[240px] max-w-[300px] rounded-2xl p-1.5 shadow-2xl transition-all duration-100 animate-in fade-in select-none fast-gpu ${
        isLight
          ? 'bg-white border border-slate-200 shadow-2xl text-slate-800 ring-1 ring-black/5'
          : 'bg-[#0f172a] border border-amber-500/30 shadow-2xl text-slate-100 ring-1 ring-white/10'
      }`}
      style={{
        left: `${position.x}px`,
        top: `${position.y}px`,
      }}
      dir="rtl"
      onContextMenu={(e) => e.preventDefault()}
      onMouseDown={(e) => {
        // Prevent stealing focus from the input unless clicking in the manual paste field
        if ((e.target as HTMLElement)?.tagName !== 'INPUT') {
          e.preventDefault();
        }
      }}
    >
      {/* Header Info */}
      <div className={`px-3 py-1.5 mb-1 rounded-xl flex items-center justify-between border-b ${
        isLight 
          ? 'bg-amber-50/70 border-amber-200/50 text-amber-950' 
          : 'bg-amber-950/30 border-amber-500/20 text-amber-300'
      }`}>
        <div className="flex items-center gap-1.5 overflow-hidden">
          <Sparkles className="w-3.5 h-3.5 text-amber-500 shrink-0" />
          <span className="text-[11px] font-bold truncate">
            {fieldInfo.name || 'أوامر حقل الكتابة'}
          </span>
        </div>
        <span className={`text-[10px] px-1.5 py-0.5 rounded font-medium shrink-0 ${
          isLight ? 'bg-amber-100/70 text-amber-800' : 'bg-amber-500/20 text-amber-200'
        }`}>
          {fieldInfo.type}
        </span>
      </div>

      {/* Fallback Manual Paste Input when browser clipboard API is blocked */}
      {showManualPaste && (
        <form onSubmit={handleManualPasteSubmit} className="p-2 mb-1.5 bg-amber-500/10 rounded-xl border border-amber-500/30">
          <label className="block text-[10px] font-bold text-amber-600 dark:text-amber-400 mb-1">
            ألصق النص هنا (Ctrl + V) ثم اضغط تأكيد:
          </label>
          <div className="flex items-center gap-1">
            <input
              type="text"
              autoFocus
              value={manualPasteValue}
              onChange={(e) => setManualPasteValue(e.target.value)}
              placeholder="نص اللصق..."
              className="w-full px-2 py-1 text-xs rounded-lg border border-slate-300 dark:border-white/20 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-1 focus:ring-amber-500"
            />
            <button
              type="submit"
              className="px-2.5 py-1 text-[11px] font-bold rounded-lg bg-amber-500 hover:bg-amber-600 text-slate-950 shrink-0 cursor-pointer"
            >
              تأكيد
            </button>
          </div>
        </form>
      )}

      {/* Menu Options */}
      <div className="space-y-0.5 text-xs font-medium">
        {/* Cut (قص) */}
        <button
          id="btn-ctx-cut"
          type="button"
          onClick={handleCut}
          disabled={!hasContent || isReadOnly}
          className={`w-full flex items-center justify-between px-3 py-2 rounded-xl transition-all text-right ${
            !hasContent || isReadOnly
              ? 'opacity-40 cursor-not-allowed'
              : isLight
                ? 'hover:bg-amber-500/15 text-slate-800 hover:text-amber-900 active:scale-[0.98]'
                : 'hover:bg-amber-500/20 text-slate-200 hover:text-amber-300 active:scale-[0.98]'
          }`}
        >
          <div className="flex items-center gap-2.5">
            <Scissors className="w-4 h-4 text-amber-500 shrink-0" />
            <span>{hasSelection ? 'قص النص المحدد' : 'قص بيانات الحقل'}</span>
          </div>
          <kbd className={`text-[10px] px-1.5 py-0.5 rounded font-mono ${
            isLight ? 'bg-slate-100 text-slate-500 border border-slate-200' : 'bg-slate-800 text-slate-500 dark:text-slate-400 border border-slate-700'
          }`}>
            Ctrl+X
          </kbd>
        </button>

        {/* Copy (نسخ) */}
        <button
          id="btn-ctx-copy"
          type="button"
          onClick={handleCopySelection}
          disabled={!hasContent}
          className={`w-full flex items-center justify-between px-3 py-2 rounded-xl transition-all text-right ${
            !hasContent
              ? 'opacity-40 cursor-not-allowed'
              : isLight
                ? 'hover:bg-amber-500/15 text-slate-800 hover:text-amber-900 active:scale-[0.98]'
                : 'hover:bg-amber-500/20 text-slate-200 hover:text-amber-300 active:scale-[0.98]'
          }`}
        >
          <div className="flex items-center gap-2.5">
            <Copy className="w-4 h-4 text-sky-500 shrink-0" />
            <span>{hasSelection ? 'نسخ المحدد' : 'نسخ كل الحقل'}</span>
          </div>
          <kbd className={`text-[10px] px-1.5 py-0.5 rounded font-mono ${
            isLight ? 'bg-slate-100 text-slate-500 border border-slate-200' : 'bg-slate-800 text-slate-500 dark:text-slate-400 border border-slate-700'
          }`}>
            Ctrl+C
          </kbd>
        </button>

        {/* Paste (لصق) */}
        <button
          id="btn-ctx-paste"
          type="button"
          onClick={handlePaste}
          disabled={isReadOnly}
          className={`w-full flex items-center justify-between px-3 py-2 rounded-xl transition-all text-right ${
            isReadOnly
              ? 'opacity-40 cursor-not-allowed'
              : isLight
                ? 'hover:bg-amber-500/15 text-slate-800 hover:text-amber-900 active:scale-[0.98]'
                : 'hover:bg-amber-500/20 text-slate-200 hover:text-amber-300 active:scale-[0.98]'
          }`}
        >
          <div className="flex items-center gap-2.5">
            <Clipboard className="w-4 h-4 text-emerald-500 shrink-0" />
            <span>لصق من الحافظة</span>
          </div>
          <kbd className={`text-[10px] px-1.5 py-0.5 rounded font-mono ${
            isLight ? 'bg-slate-100 text-slate-500 border border-slate-200' : 'bg-slate-800 text-slate-500 dark:text-slate-400 border border-slate-700'
          }`}>
            Ctrl+V
          </kbd>
        </button>

        <div className={`my-1 border-t ${isLight ? 'border-slate-200/80' : 'border-white/10'}`} />

        {/* Select All (تحديد الكل) */}
        <button
          id="btn-ctx-select-all"
          type="button"
          onClick={handleSelectAll}
          disabled={!hasContent}
          className={`w-full flex items-center justify-between px-3 py-2 rounded-xl transition-all text-right ${
            !hasContent
              ? 'opacity-40 cursor-not-allowed'
              : isLight
                ? 'hover:bg-amber-500/15 text-slate-800 hover:text-amber-900 active:scale-[0.98]'
                : 'hover:bg-amber-500/20 text-slate-200 hover:text-amber-300 active:scale-[0.98]'
          }`}
        >
          <div className="flex items-center gap-2.5">
            <CheckSquare className="w-4 h-4 text-indigo-500 shrink-0" />
            <span>تحديد كل النص</span>
          </div>
          <kbd className={`text-[10px] px-1.5 py-0.5 rounded font-mono ${
            isLight ? 'bg-slate-100 text-slate-500 border border-slate-200' : 'bg-slate-800 text-slate-500 dark:text-slate-400 border border-slate-700'
          }`}>
            Ctrl+A
          </kbd>
        </button>

        {/* Delete Data / Delete Selection (حذف البيانات / حذف النص المحدد) */}
        <button
          id="btn-ctx-delete-data"
          type="button"
          onClick={handleDeleteData}
          disabled={!hasContent || isReadOnly}
          className={`w-full flex items-center justify-between px-3 py-2 rounded-xl transition-all text-right ${
            !hasContent || isReadOnly
              ? 'opacity-40 cursor-not-allowed'
              : isLight
                ? 'hover:bg-rose-500/15 text-rose-700 active:scale-[0.98]'
                : 'hover:bg-rose-500/20 text-rose-400 active:scale-[0.98]'
          }`}
        >
          <div className="flex items-center gap-2.5">
            <Trash2 className="w-4 h-4 text-rose-500 shrink-0" />
            <span>{hasSelection ? 'حذف النص المحدد' : 'حذف بيانات الحقل'}</span>
          </div>
          <span className="text-[10px] text-rose-500/80 font-mono font-semibold">Delete</span>
        </button>

        {/* Clear Entire Field if there was selection */}
        {hasSelection && (
          <button
            id="btn-ctx-clear-all"
            type="button"
            onClick={handleClearField}
            disabled={!hasContent || isReadOnly}
            className={`w-full flex items-center justify-between px-3 py-2 rounded-xl transition-all text-right ${
              !hasContent || isReadOnly
                ? 'opacity-40 cursor-not-allowed'
                : isLight
                  ? 'hover:bg-rose-500/15 text-rose-700 active:scale-[0.98]'
                  : 'hover:bg-rose-500/20 text-rose-400 active:scale-[0.98]'
            }`}
          >
            <div className="flex items-center gap-2.5">
              <Eraser className="w-4 h-4 text-rose-500 shrink-0" />
              <span>مسح الحقل بالكامل</span>
            </div>
            <span className="text-[10px] text-rose-500/70 font-semibold">تفريغ</span>
          </button>
        )}

        {/* Undo (تراجع) */}
        <button
          id="btn-ctx-undo"
          type="button"
          onClick={handleUndo}
          disabled={isReadOnly}
          className={`w-full flex items-center justify-between px-3 py-2 rounded-xl transition-all text-right ${
            isReadOnly
              ? 'opacity-40 cursor-not-allowed'
              : isLight
                ? 'hover:bg-amber-500/15 text-slate-800 hover:text-amber-900 active:scale-[0.98]'
                : 'hover:bg-amber-500/20 text-slate-200 hover:text-amber-300 active:scale-[0.98]'
          }`}
        >
          <div className="flex items-center gap-2.5">
            <RotateCcw className="w-4 h-4 text-amber-500 shrink-0" />
            <span>تراجع عن التعديل</span>
          </div>
          <kbd className={`text-[10px] px-1.5 py-0.5 rounded font-mono ${
            isLight ? 'bg-slate-100 text-slate-500 border border-slate-200' : 'bg-slate-800 text-slate-500 dark:text-slate-400 border border-slate-700'
          }`}>
            Ctrl+Z
          </kbd>
        </button>
      </div>

      {/* Footer hint */}
      <div className={`mt-1.5 pt-1.5 border-t px-2 text-[10px] text-center flex items-center justify-center gap-1 ${
        isLight ? 'border-slate-200 text-slate-500 dark:text-slate-400' : 'border-white/5 text-slate-500'
      }`}>
        <Layers className="w-3 h-3 text-slate-500 dark:text-slate-400 shrink-0" />
        <span>Shift + يمين الماوس لإظهار قائمة المتصفح</span>
      </div>
    </div>
  );
};
