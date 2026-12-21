import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlignCenter,
  AlignJustify,
  AlignLeft,
  AlignRight,
  Bold,
  Eraser,
  Highlighter,
  IndentDecrease,
  IndentIncrease,
  Italic,
  List,
  ListOrdered,
  Palette,
  Redo2,
  Strikethrough,
  Table,
  Underline,
  Undo2,
} from 'lucide-react';

/**
 * A Word-like formatting surface over the pleading body.
 *
 * The body is one contentEditable document, so he can select any words and format them the way he
 * formats in Word: font, size, colour, highlight, bold, italic, underline, strike, alignment,
 * bullets and numbering, indentation, line spacing, tables. The HTML it holds is exactly what the
 * .docx exporter reads, so the exported file carries the same formatting.
 *
 * The bar itself belongs above the page, not over the text: when the screen offers a toolbar slot
 * (`#pleading-word-toolbar-slot`), the bar is portalled up into it and only the writing surface stays
 * on the sheet. Without a slot it falls back to the old inline bar, so nothing else breaks.
 */

/**
 * بيتنادى على أي HTML جاي من بره المحرر (مسودة، لصق، استرجاع) قبل ما يتحط في الصفحة:
 * بيشيل السكربتات والإطارات وأي معالج أحداث (onclick وأخواتها) وروابط javascript:،
 * وبيسيب التنسيق العادي (خط، حجم، لون، bold/italic/جداول) زي ما هو عشان المحرر مايتأثرش.
 */
const sanitizeEditorHtml = (html: string): string => {
  if (!html) return '';
  try {
    const doc = new DOMParser().parseFromString(html, 'text/html');
    doc.querySelectorAll('script, iframe, object, embed, link, meta, base').forEach((node) => node.remove());
    doc.querySelectorAll('*').forEach((node) => {
      for (const attr of Array.from(node.attributes)) {
        const name = attr.name.toLowerCase();
        const value = attr.value.replace(/\s+/g, '').toLowerCase();
        if (name.startsWith('on')) {
          node.removeAttribute(attr.name);
        } else if ((name === 'href' || name === 'src' || name === 'xlink:href') && value.startsWith('javascript:')) {
          node.removeAttribute(attr.name);
        }
      }
    });
    return doc.body.innerHTML;
  } catch {
    return '';
  }
};

export const WORD_TOOLBAR_SLOT_ID = 'pleading-word-toolbar-slot';

export interface PleadingWordEditorProps {
  html: string;
  onChange: (html: string) => void;
  fontStyle?: React.CSSProperties;
  className?: string;
  placeholder?: string;
}

const FONT_FAMILIES = [
  'Amiri',
  'Traditional Arabic',
  'Sakkal Majalla',
  'Simplified Arabic',
  'Times New Roman',
  'Arial',
  'Tahoma',
  'Calibri',
  'Georgia',
];

const FONT_SIZES = [9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 20, 22, 24, 28];

const LINE_SPACINGS = [
  { label: '1.0', value: '1' },
  { label: '1.15', value: '1.15' },
  { label: '1.5', value: '1.5' },
  { label: '1.75', value: '1.75' },
  { label: '2.0', value: '2' },
];

const BLOCK_TAGS = /^(P|DIV|LI|H1|H2|H3|H4|BLOCKQUOTE|TD|TH)$/;

const ToolButton: React.FC<{
  title: string;
  onClick: () => void;
  active?: boolean;
  children: React.ReactNode;
}> = ({ title, onClick, active, children }) => (
  <button
    type="button"
    title={title}
    onMouseDown={(e) => e.preventDefault()}
    onClick={onClick}
    className={`p-1.5 rounded-md border transition cursor-pointer shrink-0 ${
      active
        ? 'bg-amber-500 text-slate-950 border-amber-500'
        : 'bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-100 border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-700'
    }`}
  >
    {children}
  </button>
);

export const PleadingWordEditor: React.FC<PleadingWordEditorProps> = ({
  html,
  onChange,
  fontStyle,
  className,
  placeholder,
}) => {
  const editorRef = useRef<HTMLDivElement | null>(null);
  const [toolbarHost, setToolbarHost] = useState<HTMLElement | null>(null);
  const [activeFont, setActiveFont] = useState('Traditional Arabic');
  const [activeSize, setActiveSize] = useState(15.5);

  // The bar goes to the fixed toolbar above the page when the screen provides that slot.
  useEffect(() => {
    setToolbarHost(document.getElementById(WORD_TOOLBAR_SLOT_ID));
  }, []);

  // Keep the editing surface in step with the draft the engine produced, without stealing the caret.
  useEffect(() => {
    const el = editorRef.current;
    if (!el) return;
    if (document.activeElement === el) return;
    const safeHtml = sanitizeEditorHtml(html);
    if (el.innerHTML !== safeHtml) el.innerHTML = safeHtml;
  }, [html]);

  const emit = useCallback(() => {
    const el = editorRef.current;
    if (el) onChange(el.innerHTML);
  }, [onChange]);

  const focusEditor = () => {
    const el = editorRef.current;
    if (!el) return null;
    if (document.activeElement !== el) el.focus();
    try {
      document.execCommand('styleWithCSS', false, 'true');
    } catch {
      /* older engines: keep going with tag-based output */
    }
    return el;
  };

  const exec = (command: string, value?: string) => {
    focusEditor();
    document.execCommand(command, false, value);
    emit();
  };

  const blockOfSelection = (): HTMLElement | null => {
    const root = editorRef.current;
    const sel = window.getSelection();
    if (!root || !sel || sel.rangeCount === 0) return null;
    let node: Node | null = sel.getRangeAt(0).startContainer;
    while (node && node !== root) {
      if (node.nodeType === Node.ELEMENT_NODE && BLOCK_TAGS.test((node as HTMLElement).tagName)) {
        return node as HTMLElement;
      }
      node = node.parentNode;
    }
    return root;
  };

  /** Wrap the selected words in a span carrying the chosen style (font, size, colour...). */
  const applyInlineStyle = (styles: Record<string, string>) => {
    const el = focusEditor();
    if (!el) return;
    const sel = window.getSelection();
    if (!sel || sel.rangeCount === 0) return;
    const range = sel.getRangeAt(0);

    if (range.collapsed) {
      // Nothing selected: apply to the whole current block so typing continues in that style.
      const block = blockOfSelection();
      if (block) Object.assign(block.style, styles);
      emit();
      return;
    }

    const span = document.createElement('span');
    Object.assign(span.style, styles);
    try {
      span.appendChild(range.extractContents());
      range.insertNode(span);
      sel.removeAllRanges();
      const after = document.createRange();
      after.selectNodeContents(span);
      sel.addRange(after);
    } catch {
      /* a selection crossing block boundaries cannot be wrapped; leave it untouched */
    }
    emit();
  };

  const applyLineSpacing = (value: string) => {
    const el = focusEditor();
    if (!el) return;
    const sel = window.getSelection();
    if (!sel || sel.rangeCount === 0) return;
    const range = sel.getRangeAt(0);
    const blocks: HTMLElement[] = [];
    const collect = (node: Node) => {
      if (node.nodeType === Node.ELEMENT_NODE && BLOCK_TAGS.test((node as HTMLElement).tagName)) {
        blocks.push(node as HTMLElement);
        return;
      }
      node.childNodes.forEach(collect);
    };
    const startBlock = blockOfSelection();
    if (startBlock && startBlock !== el) {
      let sibling: Element | null = startBlock;
      const endNode = range.endContainer;
      // Walk forward through the blocks touched by the selection.
      while (sibling) {
        blocks.push(sibling as HTMLElement);
        if (sibling.contains(endNode)) break;
        sibling = sibling.nextElementSibling;
      }
    } else {
      collect(el);
    }
    if (blocks.length === 0) blocks.push(el);
    blocks.forEach((block) => {
      block.style.lineHeight = value;
    });
    emit();
  };

  const insertTable = (rows = 3, cols = 2) => {
    const cell = (tag: string, text: string) =>
      `<${tag} style="border:1px solid #000;padding:4pt 6pt;min-width:60pt">${text}</${tag}>`;
    const head = `<tr>${Array.from({ length: cols }, () => cell('td', '')).join('')}</tr>`;
    const body = Array.from({ length: Math.max(0, rows - 1) }, () => head).join('');
    const markup =
      `<table dir="rtl" style="border-collapse:collapse;width:100%;margin:6pt 0">` +
      `<tbody>${head}${body}</tbody></table><p><br></p>`;
    exec('insertHTML', markup);
  };

  const applyColour = (hex: string) => exec('foreColor', hex);
  const applyHighlight = (hex: string) => {
    focusEditor();
    document.execCommand('hiliteColor', false, hex);
    emit();
  };

  const toolbar = (
      <div
        className={
          toolbarHost
            ? 'w-full px-1 py-0.5 [&_button]:p-1 [&_select]:h-7 [&_select]:text-[11px] [&_input]:h-7 [&_.lucide]:w-3.5 [&_.lucide]:h-3.5'
            : 'sticky top-0 z-20 mb-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/95 dark:bg-slate-900/95 backdrop-blur px-2 py-1.5 shadow-sm'
        }
      >
        <div className="flex flex-wrap items-center gap-1.5">
          <select
            value={activeFont}
            onChange={(e) => {
              setActiveFont(e.target.value);
              applyInlineStyle({ fontFamily: e.target.value });
            }}
            className="h-8 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs px-1.5 max-w-[130px]"
            title="الخط"
          >
            {FONT_FAMILIES.map((font) => (
              <option key={font} value={font}>
                {font}
              </option>
            ))}
          </select>

          <select
            value={String(activeSize)}
            onChange={(e) => {
              const size = Number(e.target.value);
              setActiveSize(size);
              applyInlineStyle({ fontSize: `${size}pt` });
            }}
            className="h-8 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs px-1.5 w-[62px] tabular-nums"
            title="حجم الخط"
          >
            {FONT_SIZES.map((size) => (
              <option key={size} value={size}>
                {size}
              </option>
            ))}
          </select>

          <span className="w-px h-6 bg-slate-300 dark:bg-slate-700 mx-0.5" />

          <ToolButton title="عريض (Ctrl+B)" onClick={() => exec('bold')}>
            <Bold className="w-4 h-4" />
          </ToolButton>
          <ToolButton title="مائل (Ctrl+I)" onClick={() => exec('italic')}>
            <Italic className="w-4 h-4" />
          </ToolButton>
          <ToolButton title="تسطير (Ctrl+U)" onClick={() => exec('underline')}>
            <Underline className="w-4 h-4" />
          </ToolButton>
          <ToolButton title="يتوسطه خط" onClick={() => exec('strikeThrough')}>
            <Strikethrough className="w-4 h-4" />
          </ToolButton>

          <span className="w-px h-6 bg-slate-300 dark:bg-slate-700 mx-0.5" />

          <label
            className="flex items-center gap-1 h-8 px-1.5 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs cursor-pointer"
            title="لون الخط"
          >
            <Palette className="w-3.5 h-3.5 text-slate-600 dark:text-slate-300" />
            <input
              type="color"
              defaultValue="#8B0000"
              onChange={(e) => applyColour(e.target.value)}
              className="w-5 h-5 bg-transparent border-0 p-0 cursor-pointer"
            />
          </label>

          <label
            className="flex items-center gap-1 h-8 px-1.5 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs cursor-pointer"
            title="تظليل النص"
          >
            <Highlighter className="w-3.5 h-3.5 text-slate-600 dark:text-slate-300" />
            <input
              type="color"
              defaultValue="#FFFF00"
              onChange={(e) => applyHighlight(e.target.value)}
              className="w-5 h-5 bg-transparent border-0 p-0 cursor-pointer"
            />
          </label>

          <span className="w-px h-6 bg-slate-300 dark:bg-slate-700 mx-0.5" />

          <ToolButton title="محاذاة لليمين" onClick={() => exec('justifyRight')}>
            <AlignRight className="w-4 h-4" />
          </ToolButton>
          <ToolButton title="توسيط" onClick={() => exec('justifyCenter')}>
            <AlignCenter className="w-4 h-4" />
          </ToolButton>
          <ToolButton title="محاذاة لليسار" onClick={() => exec('justifyLeft')}>
            <AlignLeft className="w-4 h-4" />
          </ToolButton>
          <ToolButton title="ضبط (ضبط الطرفين)" onClick={() => exec('justifyFull')}>
            <AlignJustify className="w-4 h-4" />
          </ToolButton>

          <span className="w-px h-6 bg-slate-300 dark:bg-slate-700 mx-0.5" />

          <ToolButton title="قائمة نقطية" onClick={() => exec('insertUnorderedList')}>
            <List className="w-4 h-4" />
          </ToolButton>
          <ToolButton title="قائمة مرقمة" onClick={() => exec('insertOrderedList')}>
            <ListOrdered className="w-4 h-4" />
          </ToolButton>
          <ToolButton title="زيادة المسافة البادئة" onClick={() => exec('indent')}>
            <IndentIncrease className="w-4 h-4" />
          </ToolButton>
          <ToolButton title="تقليل المسافة البادئة" onClick={() => exec('outdent')}>
            <IndentDecrease className="w-4 h-4" />
          </ToolButton>

          <select
            defaultValue="1.75"
            onChange={(e) => applyLineSpacing(e.target.value)}
            className="h-8 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs px-1.5 w-[78px] tabular-nums"
            title="تباعد الأسطر"
          >
            {LINE_SPACINGS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>

          <ToolButton title="إدراج جدول" onClick={() => insertTable(3, 2)}>
            <Table className="w-4 h-4" />
          </ToolButton>
          <ToolButton title="إزالة التنسيق" onClick={() => exec('removeFormat')}>
            <Eraser className="w-4 h-4" />
          </ToolButton>

          <span className="w-px h-6 bg-slate-300 dark:bg-slate-700 mx-0.5" />

          <ToolButton title="تراجع (Ctrl+Z)" onClick={() => exec('undo')}>
            <Undo2 className="w-4 h-4" />
          </ToolButton>
          <ToolButton title="إعادة (Ctrl+Y)" onClick={() => exec('redo')}>
            <Redo2 className="w-4 h-4" />
          </ToolButton>
        </div>
      </div>
  );

  return (
    <div className={className} dir="rtl">
      {toolbarHost ? createPortal(toolbar, toolbarHost) : toolbar}

      <div
        ref={editorRef}
        contentEditable
        suppressContentEditableWarning
        dir="rtl"
        data-placeholder={placeholder || ''}
        onInput={emit}
        onBlur={emit}
        className="min-h-[420px] outline-none focus:outline-none text-right leading-[1.75] text-[15.5px] text-black"
        style={fontStyle}
      />
    </div>
  );
};

export default PleadingWordEditor;
