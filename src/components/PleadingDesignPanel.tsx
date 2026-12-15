import React from 'react';
import { FileText, RotateCcw, Ruler, Save, Trash2, X } from 'lucide-react';
import { DEFAULT_DESIGN, PAPER_POINTS, fixedLinesForGender } from '../lib/docx/design';
import type { PleadingDesign } from '../lib/docx/design';

/**
 * شاشة تصميم العريضة: كل ما في الصفحة غير الكلام.
 *
 * مقاس الورق والهوامش والإطار، وموضع صندوق الهامش وحجمه ونصّه الثابت، والعلامة المائية
 * وشفافيتها وحجمها، وخط المتن وحجمه وتباعده. يُحفظ مرة واحدة، وكل عريضة تخرج به.
 */

export interface PleadingDesignPanelProps {
  design: PleadingDesign;
  onChange: (design: PleadingDesign) => void;
  onSave: () => void;
  onClose: () => void;
  onNotify?: (message: string) => void;
}

const NumberField: React.FC<{
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  suffix?: string;
  onChange: (value: number) => void;
}> = ({ label, value, min, max, step = 1, suffix = 'pt', onChange }) => (
  <label className="flex flex-col gap-1">
    <span className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">{label}</span>
    <div className="flex items-center gap-1 min-w-0">
      <input
        type="number"
        value={Math.round(value * 100) / 100}
        min={min}
        max={max}
        step={step}
        onChange={(e) => {
          const next = Number(e.target.value);
          if (Number.isFinite(next)) onChange(Math.min(max, Math.max(min, next)));
        }}
        className="w-full min-w-0 h-8 rounded-md border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 text-xs px-2 tabular-nums"
      />
      <span className="text-[10px] text-slate-500 dark:text-slate-400 shrink-0">{suffix}</span>
    </div>
  </label>
);

const Section: React.FC<{ title: string; children: React.ReactNode }> = ({ title, children }) => (
  <div className="min-w-0 rounded-xl border border-slate-200 dark:border-slate-700 p-3 space-y-2.5">
    <div className="text-xs font-bold text-slate-800 dark:text-slate-100">{title}</div>
    {children}
  </div>
);

export const PleadingDesignPanel: React.FC<PleadingDesignPanelProps> = ({
  design,
  onChange,
  onSave,
  onClose,
  onNotify,
}) => {
  const patch = (partial: Partial<PleadingDesign>) => onChange({ ...design, ...partial });
  const patchBox = (partial: Partial<PleadingDesign['marginBox']>) =>
    onChange({ ...design, marginBox: { ...design.marginBox, ...partial } });
  const patchWatermark = (partial: Partial<PleadingDesign['watermark']>) =>
    onChange({ ...design, watermark: { ...design.watermark, ...partial } });
  const patchBody = (partial: Partial<PleadingDesign['body']>) =>
    onChange({ ...design, body: { ...design.body, ...partial } });
  const patchLetterhead = (partial: Partial<PleadingDesign['letterhead']>) =>
    onChange({ ...design, letterhead: { ...design.letterhead, ...partial } });

  return (
    <div className="fixed inset-0 z-[70] flex items-start justify-center bg-slate-950/50 backdrop-blur-sm p-3 sm:p-6 overflow-y-auto" onClick={onClose}>
      <div onClick={(e) => e.stopPropagation()} className="w-full max-w-3xl rounded-2xl bg-white dark:bg-slate-900 shadow-2xl border border-slate-200 dark:border-slate-700">
        <div className="flex items-center justify-between gap-2 px-4 py-3 border-b border-slate-200 dark:border-slate-700">
          <div className="flex items-center gap-2">
            <Ruler className="w-4 h-4 text-amber-600" />
            <span className="text-sm font-bold text-slate-900 dark:text-slate-50 whitespace-nowrap">تصميم العريضة</span>
            <span className="text-[11px] text-slate-500 dark:text-slate-400">
              يُحفظ مرة واحدة وتخرج به كل العرايض
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 grid grid-cols-1 sm:grid-cols-2 gap-3 items-start">
          <Section title="الصفحة والهوامش">
            <label className="flex flex-col gap-1">
              <span className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">مقاس الورق</span>
              <select
                value={design.pageSize}
                onChange={(e) => patch({ pageSize: e.target.value as PleadingDesign['pageSize'] })}
                className="h-8 rounded-md border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 text-xs px-2"
              >
                <option value="a4">
                  A4 — ٢١٠×٢٩٧ مم ({Math.round(PAPER_POINTS.a4.w)}×{Math.round(PAPER_POINTS.a4.h)} pt)
                </option>
                <option value="letter">
                  Letter — ٨.٥×١١ بوصة ({PAPER_POINTS.letter.w}×{PAPER_POINTS.letter.h} pt)
                </option>
              </select>
            </label>
            <div className="grid grid-cols-2 gap-2">
              <NumberField
                label="الهامش العلوي"
                value={design.marginTopPt}
                min={40}
                max={260}
                onChange={(v) => patch({ marginTopPt: v })}
              />
              <NumberField
                label="الهامش السفلي"
                value={design.marginBottomPt}
                min={20}
                max={160}
                onChange={(v) => patch({ marginBottomPt: v })}
              />
              <NumberField
                label="هامش اليمين"
                value={design.marginRightPt}
                min={20}
                max={160}
                onChange={(v) => patch({ marginRightPt: v })}
              />
              <NumberField
                label="هامش اليسار (عرض الهامش)"
                value={design.marginLeftPt}
                min={80}
                max={220}
                onChange={(v) => patch({ marginLeftPt: v })}
              />
            </div>
            <label className="flex items-start gap-2 text-[11px] font-semibold leading-5 text-slate-700 dark:text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={design.pageBorder}
                onChange={(e) => patch({ pageBorder: e.target.checked })}
                className="accent-amber-600 rounded"
              />
              <span>إطار مزدوج حول الصفحة</span>
            </label>
          </Section>

          <Section title="صندوق الهامش">
            <label className="flex items-start gap-2 text-[11px] font-semibold leading-5 text-slate-700 dark:text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={design.marginBox.show}
                onChange={(e) => patchBox({ show: e.target.checked })}
                className="accent-amber-600 rounded"
              />
              <span>إظهار صندوق الهامش في الصفحة الأولى</span>
            </label>
            <div className="grid grid-cols-3 gap-2">
              <NumberField
                label="العرض"
                value={design.marginBox.widthPt}
                min={40}
                max={110}
                onChange={(v) => patchBox({ widthPt: v })}
              />
              <NumberField
                label="من أعلى"
                value={design.marginBox.topPt}
                min={80}
                max={420}
                onChange={(v) => patchBox({ topPt: v })}
              />
              <NumberField
                label="الارتفاع"
                value={design.marginBox.heightPt}
                min={180}
                max={640}
                onChange={(v) => patchBox({ heightPt: v })}
              />
            </div>
            <label className="flex items-start gap-2 text-[11px] font-semibold leading-5 text-slate-700 dark:text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={design.marginBox.border}
                onChange={(e) => patchBox({ border: e.target.checked })}
                className="accent-amber-600 rounded"
              />
              <span>إطار الصندوق</span>
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                النص الثابت تحت نوع الورقة (سطر لكل سطر)
              </span>
              <textarea
                rows={5}
                dir="rtl"
                value={(design.marginBox.fixedLines || []).join('\n')}
                onChange={(e) => patchBox({ fixedLines: e.target.value.split('\n') })}
                className="w-full min-h-[110px] rounded-md border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 text-xs p-2 leading-6"
              />
            </label>
            <button
              type="button"
              onClick={() => patchBox({ fixedLines: fixedLinesForGender('male') })}
              className="text-[11px] font-semibold text-amber-700 dark:text-amber-400 hover:underline cursor-pointer"
            >
              إرجاع الصيغة الافتراضية (كطلب الطالب / وتحت مسؤوليته / وكيل الطالب / المحامى)
            </button>
          </Section>

          <Section title="العلامة المائية">
            <label className="flex items-start gap-2 text-[11px] font-semibold leading-5 text-slate-700 dark:text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={design.watermark.show}
                onChange={(e) => patchWatermark({ show: e.target.checked })}
                className="accent-amber-600 rounded"
              />
              <span>إظهار العلامة المائية خلف النص</span>
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                الشفافية — {Math.round(design.watermark.opacity * 100)}%
              </span>
              <input
                type="range"
                min={4}
                max={40}
                value={Math.round(design.watermark.opacity * 100)}
                onChange={(e) => patchWatermark({ opacity: Number(e.target.value) / 100 })}
                className="accent-amber-600"
              />
            </label>
            <label className="flex items-start gap-2 text-[11px] font-semibold leading-5 text-slate-700 dark:text-slate-300 cursor-pointer">
              <span className="px-2 py-1 rounded-md border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800">
                صورة العلامة المائية
              </span>
              <input
                type="file"
                accept="image/png,image/jpeg,image/webp"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (!file) return;
                  if (file.size > 900 * 1024) {
                    onNotify?.('حجم الصورة كبير. اختر صورة أقل من 900 كيلوبايت.');
                    return;
                  }
                  const reader = new FileReader();
                  reader.onload = () => patchWatermark({ imageDataUri: String(reader.result || '') });
                  reader.readAsDataURL(file);
                }}
              />
              <span className="text-[10px] text-slate-500 dark:text-slate-400">
                {design.watermark.imageDataUri ? 'مضبوطة — اضغط للتغيير' : 'الافتراضي: شعار المكتب'}
              </span>
            </label>
            <NumberField
              label="الحجم"
              value={design.watermark.sizePt}
              min={200}
              max={620}
              step={10}
              onChange={(v) => patchWatermark({ sizePt: v })}
            />
          </Section>

          <Section title="المتن والترويسة">
            <label className="flex flex-col gap-1">
              <span className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">خط المتن</span>
              <select
                value={design.body.fontFamily}
                onChange={(e) => patchBody({ fontFamily: e.target.value })}
                className="h-8 rounded-md border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 text-xs px-2"
              >
                {['Traditional Arabic', 'Amiri', 'Sakkal Majalla', 'Simplified Arabic', 'Times New Roman', 'Arial'].map(
                  (font) => (
                    <option key={font} value={font}>
                      {font}
                    </option>
                  )
                )}
              </select>
            </label>
            <div className="grid grid-cols-2 gap-2">
              <NumberField
                label="حجم المتن"
                value={design.body.fontSizePt}
                min={10}
                max={24}
                step={0.5}
                onChange={(v) => patchBody({ fontSizePt: v })}
              />
              <NumberField
                label="تباعد الأسطر"
                value={design.body.lineSpacing}
                min={1}
                max={2.5}
                step={0.05}
                suffix="×"
                onChange={(v) => patchBody({ lineSpacing: v })}
              />
            </div>
            <label className="flex items-start gap-2 text-[11px] font-semibold leading-5 text-slate-700 dark:text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={design.letterhead.showRule}
                onChange={(e) => patchLetterhead({ showRule: e.target.checked })}
                className="accent-amber-600 rounded"
              />
              <span>الخط الفاصل تحت الترويسة</span>
            </label>
            <label className="flex items-start gap-2 text-[11px] font-semibold leading-5 text-slate-700 dark:text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={design.letterhead.showText}
                onChange={(e) => patchLetterhead({ showText: e.target.checked })}
                className="accent-amber-600 rounded"
              />
              <span>نص الترويسة (عربي وإنجليزي) — مُغلق افتراضياً كما في النموذج</span>
            </label>
            <label className="flex items-start gap-2 text-[11px] font-semibold leading-5 text-slate-700 dark:text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={design.letterhead.showEnglish}
                onChange={(e) => patchLetterhead({ showEnglish: e.target.checked })}
                className="accent-amber-600 rounded"
              />
              <span>الترويسة الإنجليزية</span>
            </label>
          </Section>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 border-t border-slate-200 dark:border-slate-700">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                onChange(DEFAULT_DESIGN);
                onNotify?.('تم إرجاع التصميم إلى الافتراضي — اضغط حفظ لتثبيته');
              }}
              className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>الافتراضي</span>
            </button>
            <button
              type="button"
              onClick={() => {
                patchBox({ fixedLines: [] });
                patchWatermark({ show: false });
                onNotify?.('أُخفي الهامش والعلامة المائية — اضغط حفظ لتثبيت الاختيار');
              }}
              className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>صفحة نظيفة</span>
            </button>
          </div>
          <div className="flex items-center gap-2">
            <span className="hidden sm:inline-flex items-center gap-1 text-[11px] text-slate-500 dark:text-slate-400">
              <FileText className="w-3.5 h-3.5" />
              التغيير يظهر على الورقة فوراً
            </span>
            <button
              type="button"
              onClick={onSave}
              className="flex items-center gap-1.5 px-3 py-2 rounded-lg bg-slate-900 dark:bg-amber-500 text-white dark:text-slate-950 text-xs font-bold hover:bg-slate-800 dark:hover:bg-amber-400 cursor-pointer"
            >
              <Save className="w-3.5 h-3.5" />
              <span>حفظ التصميم</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

export default PleadingDesignPanel;
