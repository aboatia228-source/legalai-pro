import React, { useMemo, useState } from 'react';
import {
  AlertCircle,
  BookMarked,
  CalendarClock,
  CalendarPlus,
  CheckCircle2,
  Gavel,
  RefreshCw,
  Search,
  Stamp,
} from 'lucide-react';
import { CaseItem, Client, DocumentItem, ExecutionItem, NoteItem, Session } from '../types';
import {
  DeadlineAndPrecedentResult,
  buildJudicialCaseContext,
  requestDeadlinesResearch,
} from '../lib/judicialAiClient';

interface LegalDeadlinesResearcherProps {
  cases: CaseItem[];
  clients: Client[];
  sessions: Session[];
  executions: ExecutionItem[];
  notes: NoteItem[];
  documents: DocumentItem[];
  onAddNotice?: (notice: Partial<ExecutionItem>) => void;
  onAddSession?: (session: Omit<Session, 'id'>) => void;
  onAddNote?: (note: Omit<NoteItem, 'id'>) => void;
  onNotify?: (msg: string) => void;
}

const DEADLINE_PRESETS = [
  'استئناف حكم مدني أو تجاري أو أسرة (40 يوماً)',
  'استئناف حكم مستعجل أو دعوى تنفيذ وقتية (15 يوماً)',
  'الطعن بالنقض في المواد المدنية أو الجنائية (60 يوماً)',
  'معارضة في حكم جنحة غيابي (10 أيام)',
  'استئناف حكم جنحة حضوري / حضوري اعتباري (10 أيام)',
  'التظلم من أمر الأداء (10 أيام)',
  'دعوى إلغاء قرار إداري أو طعن أمام الإدارية العليا (60 يوماً)',
  'تجديد الدعوى المدنية من الشطب (60 يوماً)',
  'دعوى سقوط الخصومة أو انقضائها بمضي المدة',
];

export const LegalDeadlinesResearcher: React.FC<LegalDeadlinesResearcherProps> = ({
  cases,
  clients,
  sessions,
  executions,
  notes,
  documents,
  onAddNotice,
  onAddSession,
  onAddNote,
  onNotify,
}) => {
  const activeCases = useMemo(() => (cases || []).filter((c) => !c.isDeleted), [cases]);

  const [queryType, setQueryType] = useState<'deadline' | 'precedent' | 'procedure' | 'mixed'>('mixed');
  const [actionOrJudgmentType, setActionOrJudgmentType] = useState<string>(DEADLINE_PRESETS[0]);
  const [eventDate, setEventDate] = useState<string>(() => new Date().toISOString().split('T')[0]);
  const [courtDegree, setCourtDegree] = useState<string>('محكمة أول درجة / استئناف');
  const [selectedCaseId, setSelectedCaseId] = useState<string>('');
  const [queryText, setQueryText] = useState<string>('');
  const [loading, setLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<DeadlineAndPrecedentResult | null>(null);

  const selectedCase = useMemo(
    () => (selectedCaseId ? activeCases.find((c) => c.id === selectedCaseId) || null : null),
    [activeCases, selectedCaseId]
  );

  const caseContext = useMemo(() => {
    if (!selectedCase) return null;
    return buildJudicialCaseContext({
      caseItem: selectedCase,
      clients,
      sessions,
      executions,
      notes,
      documents,
    });
  }, [selectedCase, clients, sessions, executions, notes, documents]);

  const handleSearch = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!actionOrJudgmentType.trim() && !queryText.trim()) {
      setError('اختر نوع الإجراء أو اكتب سؤالك القانوني أولاً.');
      return;
    }

    setLoading(true);
    setError(null);
    try {
      const res = await requestDeadlinesResearch({
        queryType,
        actionOrJudgmentType,
        eventDate: eventDate || undefined,
        courtDegree,
        queryText: queryText.trim() || actionOrJudgmentType,
        caseContext,
      });
      setResult(res);
    } catch (err: any) {
      setError(err?.message || 'تعذر إجراء الاستعلام القانوني حالياً.');
    } finally {
      setLoading(false);
    }
  };

  const statusTone = (statusLabel?: string) => {
    const label = (statusLabel || '').trim();
    if (label.includes('منتهي')) {
      return 'text-red-700 dark:text-red-400 border-red-200 dark:border-red-900/60 bg-red-50/70 dark:bg-red-950/30';
    }
    if (label.includes('عاجل')) {
      return 'text-amber-700 dark:text-amber-400 border-amber-200 dark:border-amber-900/60 bg-amber-50/70 dark:bg-amber-950/30';
    }
    return 'text-emerald-700 dark:text-emerald-400 border-emerald-200 dark:border-emerald-900/60 bg-emerald-50/70 dark:bg-emerald-950/30';
  };

  return (
    <div
      className="sheet-surface bg-white/95 dark:bg-slate-900/95 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-sm text-slate-900 dark:text-slate-100 overflow-hidden"
      dir="rtl"
    >
      {/* Header */}
      <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-900 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-slate-900 dark:bg-amber-500 text-white dark:text-slate-950 flex items-center justify-center shrink-0">
            <CalendarClock className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-sm sm:text-base font-bold text-slate-900 dark:text-white leading-tight">
              مستشار المواعيد الإجرائية والسوابق القضائية
            </h2>
            <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5">
              حساب دقيق لمدد الطعن والتجديد طبقاً لقانون المرافعات والإجراءات، مع استخلاص مبادئ محكمة النقض والإدارية العليا
            </p>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 items-stretch">
        {/* Query Builder */}
        <form
          onSubmit={handleSearch}
          className="lg:col-span-4 p-4 space-y-3.5 border-b lg:border-b-0 lg:border-l border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900"
        >
          <div className="space-y-1.5">
            <label className="block text-xs font-bold text-slate-800 dark:text-slate-200">
              نطاق الاستعلام:
            </label>
            <div className="grid grid-cols-2 gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg text-[11px]">
              {[
                { id: 'mixed', label: 'استعلام شامل' },
                { id: 'deadline', label: 'حساب ميعاد طعن' },
                { id: 'precedent', label: 'سوابق ومبادئ نقض' },
                { id: 'procedure', label: 'اختصاص وإجراءات' },
              ].map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setQueryType(t.id as any)}
                  className={`px-2 py-1.5 rounded-md font-semibold transition cursor-pointer whitespace-nowrap truncate ${
                    queryType === t.id
                      ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-xs'
                      : 'text-slate-600 dark:text-slate-300'
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-1.5">
            <label className="block text-xs font-bold text-slate-800 dark:text-slate-200">
              الإجراء أو نوع الحكم:
            </label>
            <select
              value={actionOrJudgmentType}
              onChange={(e) => setActionOrJudgmentType(e.target.value)}
              className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg px-2.5 py-2 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:border-amber-500"
            >
              {DEADLINE_PRESETS.map((preset) => (
                <option key={preset} value={preset}>
                  {preset}
                </option>
              ))}
            </select>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="block text-[11px] font-bold text-slate-700 dark:text-slate-300 mb-1">
                تاريخ الحكم / الإعلان:
              </label>
              <input
                type="date"
                value={eventDate}
                onChange={(e) => setEventDate(e.target.value)}
                className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg px-2 py-1.5 text-xs tabular-nums focus:outline-none focus:border-amber-500"
              />
            </div>
            <div>
              <label className="block text-[11px] font-bold text-slate-700 dark:text-slate-300 mb-1">
                درجة / جهة التقاضي:
              </label>
              <input
                type="text"
                value={courtDegree}
                onChange={(e) => setCourtDegree(e.target.value)}
                placeholder="مدني / أسرة / جنح / إداري"
                className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg px-2.5 py-1.5 text-xs focus:outline-none focus:border-amber-500"
              />
            </div>
          </div>

          {activeCases.length > 0 && (
            <div>
              <label className="block text-[11px] font-bold text-slate-700 dark:text-slate-300 mb-1">
                ربط بقضية من المكتب (اختياري):
              </label>
              <select
                value={selectedCaseId}
                onChange={(e) => setSelectedCaseId(e.target.value)}
                className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:border-amber-500"
              >
                <option value="">-- بدون ربط بقضية محددة --</option>
                {activeCases.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.no} — {c.client}
                  </option>
                ))}
              </select>
            </div>
          )}

          <div>
            <label className="block text-xs font-bold text-slate-800 dark:text-slate-200 mb-1">
              السؤال القانوني أو واقعة الاستعلام:
            </label>
            <textarea
              rows={3}
              value={queryText}
              onChange={(e) => setQueryText(e.target.value)}
              placeholder="مثال: صدر حكم غيابي في دعوى صحة توقيع أو تبديد، متى يبدأ ميعاد المعارضة وما أثر إعلان المتهم لجهة الإدارة؟"
              className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg p-2.5 text-xs leading-relaxed resize-none focus:outline-none focus:border-amber-500"
            />
          </div>

          {error && (
            <div className="p-2.5 rounded-lg border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/40 text-xs text-red-700 dark:text-red-300 flex items-start gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          <button
            type="submit"
            disabled={loading}
            className="w-full py-2.5 px-4 rounded-xl bg-slate-900 dark:bg-amber-500 hover:bg-slate-800 dark:hover:bg-amber-400 text-white dark:text-slate-950 font-bold text-xs flex items-center justify-center gap-2 transition cursor-pointer disabled:opacity-60 whitespace-nowrap"
          >
            {loading ? <RefreshCw className="w-4 h-4 animate-spin" /> : <Search className="w-4 h-4" />}
            <span>{loading ? 'جاري البحث وحساب المواعيد...' : 'حساب الميعاد والبحث في المبادئ'}</span>
          </button>
        </form>

        {/* Results Pane */}
        <div className="lg:col-span-8 p-5 bg-slate-50/50 dark:bg-slate-950/40 flex flex-col gap-4 min-h-[500px]">
          {loading ? (
            <div className="space-y-3 animate-pulse">
              <div className="h-28 w-full bg-slate-200 dark:bg-slate-800 rounded-xl" />
              <div className="h-36 w-full bg-slate-200 dark:bg-slate-800 rounded-xl" />
              <div className="h-24 w-full bg-slate-200 dark:bg-slate-800 rounded-xl" />
            </div>
          ) : !result ? (
            <div className="flex-1 flex flex-col items-center justify-center text-center py-14 px-6">
              <div className="w-14 h-14 rounded-2xl bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 flex items-center justify-center text-slate-700 dark:text-amber-400 mb-3">
                <Gavel className="w-7 h-7" />
              </div>
              <h3 className="text-sm font-bold text-slate-900 dark:text-white mb-1.5">
                حساب المواعيد واستخلاص المبادئ القضائية
              </h3>
              <p className="text-xs text-slate-600 dark:text-slate-400 max-w-md leading-relaxed">
                حدّد نوع الحكم أو الإجراء وتاريخ الصدور أو الإعلان، أو اطرح سؤالاً في الاختصاص والسوابق للحصول على الميعاد النهائي الدقيق والقاعدة القانونية الحاكمة.
              </p>
            </div>
          ) : (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-bold text-slate-900 dark:text-white m-0">{result.title}</h3>
                <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                  {onAddNotice && result.recommendedReminder?.suggestedDate && (
                    <button
                      type="button"
                      onClick={() => {
                        onAddNotice({
                          type: 'إعلان قضائي',
                          caseNo: selectedCase?.no || result.title,
                          client: selectedCase?.client || 'الموكل',
                          court: selectedCase?.court || courtDegree,
                          caseType: result.recommendedReminder.title || result.title,
                          date: result.recommendedReminder.suggestedDate,
                          action:
                            result.recommendedReminder.actionText ||
                            `آخر ميعاد قانوني: ${result.deadlineCalculation.calculatedLastDate}`,
                        });
                        onNotify?.('تم إدراج الموعد القانوني في جدول الإعلانات والتنبيهات');
                      }}
                      className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-bold transition cursor-pointer whitespace-nowrap"
                    >
                      <Stamp className="w-3.5 h-3.5" />
                      <span>إدراج بجدول الإعلانات</span>
                    </button>
                  )}
                  {onAddSession && result.recommendedReminder?.suggestedDate && (
                    <button
                      type="button"
                      onClick={() => {
                        onAddSession({
                          date: result.recommendedReminder.suggestedDate,
                          no: selectedCase?.no || 'متابعة ميعاد طعن',
                          client: selectedCase?.client || 'الموكل',
                          caseId: selectedCase?.id,
                          court: selectedCase?.court || courtDegree,
                          action: result.recommendedReminder.actionText || result.title,
                        });
                        onNotify?.('تمت إضافة التذكير إلى رول الجلسات');
                      }}
                      className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-700 text-xs font-semibold transition cursor-pointer whitespace-nowrap"
                    >
                      <CalendarPlus className="w-3.5 h-3.5" />
                      <span>إضافة للرول</span>
                    </button>
                  )}
                  {onAddNote && (
                    <button
                      type="button"
                      onClick={() => {
                        onAddNote({
                          title: result.title,
                          content: [
                            result.deadlineCalculation.hasDeadline
                              ? `الميعاد: ${result.deadlineCalculation.legalDays} يوماً — ينتهي في ${result.deadlineCalculation.calculatedLastDate} (${result.deadlineCalculation.governingRule})`
                              : '',
                            result.principles
                              .map((p) => `• ${p.courtName} — ${p.principleTitle}: ${p.summary}`)
                              .join('\n'),
                            result.practicalSteps.length
                              ? `الخطوات العملية:\n${result.practicalSteps.map((s, i) => `${i + 1}. ${s}`).join('\n')}`
                              : '',
                          ]
                            .filter(Boolean)
                            .join('\n\n'),
                          caseId: selectedCase?.id,
                          caseNo: selectedCase?.no,
                          clientName: selectedCase?.client,
                          court: selectedCase?.court,
                          category: 'تكليف إجرائي',
                          color: 'emerald',
                          created_at: new Date().toISOString().split('T')[0],
                        });
                        onNotify?.('تم حفظ نتيجة الاستعلام والمواعيد في المفكرة');
                      }}
                      className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-700 text-xs font-semibold transition cursor-pointer whitespace-nowrap"
                    >
                      <BookMarked className="w-3.5 h-3.5" />
                      <span>حفظ بالمفكرة</span>
                    </button>
                  )}
                </div>
              </div>

              {/* Deadline Card */}
              {result.deadlineCalculation && (
                <div
                  className={`p-4 rounded-xl border space-y-2 ${statusTone(
                    result.deadlineCalculation.statusLabel
                  )}`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="text-xs font-bold flex items-center gap-1.5">
                      <CalendarClock className="w-4 h-4" />
                      <span>
                        {result.deadlineCalculation.hasDeadline
                          ? `المدة القانونية: ${result.deadlineCalculation.legalDays} يوماً · آخر ميعاد: ${result.deadlineCalculation.calculatedLastDate}`
                          : 'القاعدة الإجرائية الحاكمة'}
                      </span>
                    </div>
                    <span className="text-xs font-bold tabular-nums">
                      الحالة: {result.deadlineCalculation.statusLabel || 'استرشادي'}
                    </span>
                  </div>
                  {result.deadlineCalculation.governingRule && (
                    <p className="text-xs leading-relaxed m-0 text-slate-800 dark:text-slate-200">
                      {result.deadlineCalculation.governingRule}
                    </p>
                  )}
                  {result.deadlineCalculation.distanceAndHolidayNote && (
                    <div className="text-[11px] text-slate-700 dark:text-slate-300 pt-1 border-t border-black/10 dark:border-slate-200/70 dark:border-white/10">
                      مواعيد المسافة والعطلات: {result.deadlineCalculation.distanceAndHolidayNote}
                    </div>
                  )}
                </div>
              )}

              {/* Judicial Principles */}
              {result.principles.length > 0 && (
                <div className="space-y-2">
                  <h4 className="text-xs font-bold text-slate-900 dark:text-white">
                    المبادئ والسوابق القضائية ذات الصلة
                  </h4>
                  <div className="space-y-2">
                    {result.principles.map((p, idx) => (
                      <div
                        key={idx}
                        className="p-3.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-1"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="text-xs font-bold text-slate-900 dark:text-white">
                            {p.principleTitle}
                          </span>
                          <span className="text-[11px] text-slate-500 dark:text-slate-400">
                            {p.courtName}
                          </span>
                        </div>
                        <p className="text-xs text-slate-700 dark:text-slate-300 leading-relaxed m-0">
                          {p.summary}
                        </p>
                        {p.citationNote && (
                          <div className="text-[11px] text-amber-700 dark:text-amber-400">
                            المرجع القانوني: {p.citationNote}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Practical Steps */}
              {result.practicalSteps.length > 0 && (
                <div className="p-4 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-2">
                  <h4 className="text-xs font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                    <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                    <span>خطوات التنفيذ الإجرائية الموصى بها</span>
                  </h4>
                  <ol className="space-y-1.5 text-xs text-slate-700 dark:text-slate-300 pr-4 list-decimal m-0">
                    {result.practicalSteps.map((step, i) => (
                      <li key={i} className="leading-relaxed">
                        {step}
                      </li>
                    ))}
                  </ol>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

export default LegalDeadlinesResearcher;
