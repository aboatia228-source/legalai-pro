import { UI } from '../lib/uiText';
import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  BookMarked,
  CalendarPlus,
  FileCheck2,
  FileSearch,
  FileUp,
  FolderOpen,
  RefreshCw,
  Scale,
  ShieldAlert,
  ShieldCheck,
  Stamp,
  Trash2,
  Wand2,
} from 'lucide-react';
import { CaseItem, Client, DocumentItem, ExecutionItem, NoteItem, Session } from '../types';
import {
  CaseAnalysisReport,
  CaseDossierAttachment,
  JudicialDraftSeed,
  buildJudicialCaseContext,
  findCaseDocuments,
  readFileAsAttachment,
  readLocalDocumentAsAttachment,
  requestCaseDossierAnalysis,
} from '../lib/judicialAiClient';

interface CaseIntelligenceAnalyzerProps {
  cases: CaseItem[];
  clients: Client[];
  sessions: Session[];
  executions: ExecutionItem[];
  notes: NoteItem[];
  documents: DocumentItem[];
  onExportToDraftStudio: (seed: Omit<JudicialDraftSeed, 'id'>) => void;
  onAddNotice?: (notice: Partial<ExecutionItem>) => void;
  onAddSession?: (session: Omit<Session, 'id'>) => void;
  onAddNote?: (note: Omit<NoteItem, 'id'>) => void;
  onNotify?: (msg: string) => void;
}

const ANALYSIS_CACHE_KEY = 'legalai_case_analysis_cache_v1';

type ReportTab = 'overview' | 'defenses' | 'actions';

export const CaseIntelligenceAnalyzer: React.FC<CaseIntelligenceAnalyzerProps> = ({
  cases,
  clients,
  sessions,
  executions,
  notes,
  documents,
  onExportToDraftStudio,
  onAddNotice,
  onAddSession,
  onAddNote,
  onNotify,
}) => {
  const activeCases = useMemo(() => (cases || []).filter((c) => !c.isDeleted), [cases]);
  const [selectedCaseId, setSelectedCaseId] = useState<string>(() => activeCases[0]?.id || '');
  const [selectedDocIds, setSelectedDocIds] = useState<string[]>([]);
  const [manualFiles, setManualFiles] = useState<CaseDossierAttachment[]>([]);
  const [focusQuestion, setFocusQuestion] = useState<string>('');
  const [loading, setLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [activeReportTab, setActiveReportTab] = useState<ReportTab>('overview');
  const [reportByKey, setReportByKey] = useState<Record<string, CaseAnalysisReport>>(() => {
    try {
      const raw = localStorage.getItem(ANALYSIS_CACHE_KEY);
      return raw ? JSON.parse(raw) : {};
    } catch {
      return {};
    }
  });

  useEffect(() => {
    if (!selectedCaseId && activeCases.length > 0) {
      setSelectedCaseId(activeCases[0].id);
    }
  }, [activeCases, selectedCaseId]);

  const selectedCase = useMemo(
    () => activeCases.find((c) => c.id === selectedCaseId) || null,
    [activeCases, selectedCaseId]
  );

  const caseDocuments = useMemo(
    () => (selectedCase ? findCaseDocuments(selectedCase, documents) : []),
    [selectedCase, documents]
  );

  useEffect(() => {
    setSelectedDocIds(caseDocuments.slice(0, 3).map((d) => d.id));
  }, [selectedCaseId]);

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

  const cacheKey = selectedCase ? selectedCase.id : '__manual__';
  const currentReport = reportByKey[cacheKey] || null;

  const persistReport = (key: string, nextReport: CaseAnalysisReport) => {
    setReportByKey((prev) => {
      const updated = { ...prev, [key]: nextReport };
      try {
        localStorage.setItem(ANALYSIS_CACHE_KEY, JSON.stringify(updated));
      } catch {
        // ignore quota limits
      }
      return updated;
    });
  };

  const toggleDocSelection = (docId: string) => {
    setSelectedDocIds((prev) => {
      if (prev.includes(docId)) return prev.filter((id) => id !== docId);
      if (prev.length + manualFiles.length >= 4) {
        onNotify?.('يمكن إرفاق 4 ملفات PDF أو صور كحد أقصى في جلسة التحليل الواحدة');
        return prev;
      }
      return [...prev, docId];
    });
  };

  const handleUploadFiles = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const fileList = event.target.files;
    const files: File[] = fileList ? Array.from(fileList) : [];
    event.target.value = '';
    if (!files.length) return;

    const remainingSlots = Math.max(0, 4 - selectedDocIds.length - manualFiles.length);
    if (remainingSlots <= 0) {
      onNotify?.('تم الوصول إلى الحد الأقصى (4 ملفات) لجلسة الفحص الحالية');
      return;
    }

    const loaded: CaseDossierAttachment[] = [];
    for (const f of files.slice(0, remainingSlots)) {
      try {
        const att = await readFileAsAttachment(f);
        loaded.push(att);
      } catch {
        onNotify?.(`تعذرت قراءة الملف ${f.name}`);
      }
    }
    if (loaded.length > 0) {
      setManualFiles((prev) => [...prev, ...loaded]);
    }
  };

  const handleRunAnalysis = async () => {
    if (!selectedCase && manualFiles.length === 0 && !focusQuestion.trim()) {
      setError('اختر قضية من السجل أو أرفق مستنداً محلياً لبدء التحليل القضائي.');
      return;
    }

    setLoading(true);
    setError(null);

    try {
      const attachedFromCase: CaseDossierAttachment[] = [];
      for (const docId of selectedDocIds) {
        const doc = caseDocuments.find((d) => d.id === docId);
        if (!doc) continue;
        const att = await readLocalDocumentAsAttachment(doc);
        if (att) attachedFromCase.push(att);
      }

      const attachments = [...attachedFromCase, ...manualFiles].slice(0, 4);
      const report = await requestCaseDossierAnalysis({
        caseContext,
        attachments,
        focusQuestion: focusQuestion.trim() || undefined,
      });

      persistReport(cacheKey, report);
      setActiveReportTab('overview');
      onNotify?.('اكتمل فحص ملف القضية واستخراج الدفوع والثغرات بنجاح');
    } catch (err: any) {
      setError(err?.message || 'تعذر إتمام تحليل ملف القضية حالياً.');
    } finally {
      setLoading(false);
    }
  };

  const handleExportDefensesToStudio = (customDefenseIndex?: number) => {
    if (!currentReport) return;
    const pickedDefenses =
      customDefenseIndex !== undefined
        ? [currentReport.recommendedDefenses[customDefenseIndex]].filter(Boolean)
        : currentReport.recommendedDefenses;

    const defensesText = pickedDefenses
      .map(
        (d, idx) =>
          `${idx + 1}. ${d.title} (${d.type} - ${d.legalBasis}):\n${d.argumentText}`
      )
      .join('\n\n');

    const articlesText = pickedDefenses
      .map((d) => d.legalBasis)
      .filter(Boolean)
      .join(' — ');

    const bodyParts = [
      currentReport.executiveSummary,
      currentReport.legalQualification ? `التكييف القانوني:\n${currentReport.legalQualification}` : '',
      defensesText ? `الدفوع والأسانيد القانونية:\n${defensesText}` : '',
    ]
      .filter(Boolean)
      .join('\n\n');

    onExportToDraftStudio({
      category: 'civil',
      caseId: selectedCase?.id,
      lawsuitType: selectedCase
        ? `مذكرة بدفاع في الدعوى رقم ${selectedCase.no}`
        : 'مذكرة دفاع وتحليل قانوني',
      marginTitle: 'مذكرة دفاع',
      facts: bodyParts,
      legalArticles: articlesText,
      customRequests:
        'أولاً: قبول الدفوع المبداة شكلاً وموضوعاً.\nثانياً: الحكم بطلبات الموكل ورفض ما عدا ذلك من طلبات مع إلزام الخصم بالمصروفات ومقابل أتعاب المحاماة.',
    });
  };

  const handleSaveReportToNotes = () => {
    if (!currentReport || !onAddNote) return;
    const contentLines = [
      `الملخص التنفيذي:\n${currentReport.executiveSummary}`,
      currentReport.legalQualification ? `\nالتكييف القانوني:\n${currentReport.legalQualification}` : '',
      currentReport.gapsAndRisks.length
        ? `\nالثغرات والمخاطر:\n${currentReport.gapsAndRisks
            .map((g, i) => `${i + 1}. [${g.severity}] ${g.title}: ${g.detail} — المعالجة: ${g.remedy}`)
            .join('\n')}`
        : '',
      currentReport.recommendedDefenses.length
        ? `\nالدفوع المقترحة:\n${currentReport.recommendedDefenses
            .map((d, i) => `${i + 1}. ${d.title} (${d.legalBasis}): ${d.argumentText}`)
            .join('\n')}`
        : '',
    ]
      .filter(Boolean)
      .join('\n');

    onAddNote({
      title: selectedCase
        ? `تقرير ذكاء قضائي: ${selectedCase.no}`
        : 'تقرير فحص مستندات بالذكاء القضائي',
      content: contentLines,
      caseId: selectedCase?.id,
      caseNo: selectedCase?.no,
      clientName: selectedCase?.client,
      court: selectedCase?.court,
      category: 'مذكرة دفاع',
      color: 'blue',
      created_at: new Date().toISOString().split('T')[0],
    });
    onNotify?.('تم حفظ تقرير التحليل القضائي في المفكرة');
  };

  return (
    <div
      className="sheet-surface bg-white/95 dark:bg-slate-900/95 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-sm text-slate-900 dark:text-slate-100 overflow-hidden"
      dir="rtl"
    >
      {/* Top Header */}
      <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-900 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-slate-900 dark:bg-amber-500 text-white dark:text-slate-950 flex items-center justify-center shrink-0">
            <FileSearch className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-sm sm:text-base font-bold text-slate-900 dark:text-white leading-tight">
              محلل ملفات القضايا والمستندات الممسوحة
            </h2>
            <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5">
              فحص شامل للوقائع والجلسات وملفات PDF المحلية لاستخلاص الثغرات والدفوع والمستندات الناقصة
            </p>
          </div>
        </div>
        {currentReport && (
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => handleExportDefensesToStudio()}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-bold transition cursor-pointer whitespace-nowrap shrink-0"
            >
              <Wand2 className="w-3.5 h-3.5" />
              <span>صياغة مذكرة دفاع في A4</span>
            </button>
            {onAddNote && (
              <button
                type="button"
                onClick={handleSaveReportToNotes}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-100 text-xs font-semibold transition cursor-pointer whitespace-nowrap shrink-0"
              >
                <BookMarked className="w-3.5 h-3.5" />
                <span>حفظ التقرير بالمفكرة</span>
              </button>
            )}
          </div>
        )}
      </div>

      {/* Main Split Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-12 items-stretch">
        {/* Input & Context Column */}
        <div className="lg:col-span-4 p-4 space-y-4 border-b lg:border-b-0 lg:border-l border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
          <div className="space-y-1.5">
            <label className="block text-xs font-bold text-slate-800 dark:text-slate-200">
              ملف القضية المرتبط:
            </label>
            <select
              value={selectedCaseId}
              onChange={(e) => setSelectedCaseId(e.target.value)}
              className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg px-2.5 py-2 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:border-amber-500"
            >
              <option value="">-- تحليل مستندات مرفقة بدون ربط قضية --</option>
              {activeCases.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.no} — {c.client} ضد {c.opp}
                </option>
              ))}
            </select>

            {caseContext && (
              <div className="pt-1 space-y-1">
                <div className="text-xs font-semibold text-slate-800 dark:text-slate-200 truncate">
                  {caseContext.subject || UI.t36}
                </div>
                <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                  <span>{caseContext.court || 'محكمة غير محددة'}</span>
                  <span aria-hidden="true">·</span>
                  <span>{caseContext.sessions.length} جلسة</span>
                  <span aria-hidden="true">·</span>
                  <span>{caseContext.executions.length} إعلان</span>
                  <span aria-hidden="true">·</span>
                  <span>{caseContext.documents.length} مستند</span>
                </div>
              </div>
            )}
          </div>

          {/* Local Scanned PDFs & Case Documents */}
          <div className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-bold text-slate-800 dark:text-slate-200 flex items-center gap-1.5">
                <FolderOpen className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
                <span>المستندات الممسوحة المحلية ({caseDocuments.length})</span>
              </span>
              <span className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                مختار {selectedDocIds.length + manualFiles.length}/4
              </span>
            </div>

            {caseDocuments.length === 0 ? (
              <p className="text-[11px] text-slate-500 dark:text-slate-400 m-0 leading-relaxed">
                لا توجد مستندات PDF أو صور ممسوحة مربوطة بهذه القضية بعد. يمكنك إرفاق ملف مباشرة من الأسفل.
              </p>
            ) : (
              <div className="space-y-1.5 pl-0.5">
                {caseDocuments.map((doc) => {
                  const checked = selectedDocIds.includes(doc.id);
                  return (
                    <label
                      key={doc.id}
                      className={`flex items-start gap-2 p-2 rounded-lg border text-[11px] cursor-pointer transition ${
                        checked
                          ? 'bg-amber-50/70 dark:bg-amber-500/10 border-amber-400/60'
                          : 'bg-slate-50 dark:bg-slate-800/60 border-slate-200 dark:border-slate-700'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleDocSelection(doc.id)}
                        className="mt-0.5 accent-amber-600 rounded shrink-0"
                      />
                      <div className="min-w-0 flex-1">
                        <div className="font-bold text-slate-900 dark:text-white truncate">{doc.title}</div>
                        <div className="text-[10px] text-slate-500 dark:text-slate-400">
                          {doc.document_category || 'مستند قضائي'} · {doc.extracted_text ? 'يتضمن نصاً مقروءاً' : 'ملف ممسوح'}
                        </div>
                      </div>
                    </label>
                  );
                })}
              </div>
            )}

            {/* Ad-hoc File Attachment */}
            <div className="pt-1">
              <label className="flex items-center justify-center gap-2 w-full px-3 py-2 rounded-lg border border-dashed border-slate-300 dark:border-slate-700 hover:border-amber-500 text-xs font-semibold text-slate-700 dark:text-slate-300 cursor-pointer transition">
                <FileUp className="w-3.5 h-3.5" />
                <span>إرفاق ملف PDF أو صورة إضافية للفحص</span>
                <input
                  type="file"
                  accept="application/pdf,image/*"
                  multiple
                  onChange={handleUploadFiles}
                  className="hidden"
                />
              </label>
              {manualFiles.length > 0 && (
                <div className="mt-2 space-y-1">
                  {manualFiles.map((file, idx) => (
                    <div
                      key={`${file.title}-${idx}`}
                      className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-[11px]"
                    >
                      <span className="truncate font-medium text-slate-800 dark:text-slate-200">
                        {file.title}
                      </span>
                      <button
                        type="button"
                        onClick={() => setManualFiles((prev) => prev.filter((_, i) => i !== idx))}
                        className="text-slate-500 dark:text-slate-400 hover:text-red-500 cursor-pointer shrink-0"
                        title="إزالة الملف"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Focus Prompt */}
          <div className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-1.5">
            <label className="block text-xs font-bold text-slate-800 dark:text-slate-200">
              محور تركيز التحليل (اختياري):
            </label>
            <textarea
              rows={3}
              value={focusQuestion}
              onChange={(e) => setFocusQuestion(e.target.value)}
              placeholder="مثال: استخرج ثغرات الإعلان أو الصفة في العريضة واقتراح أقوى الدفوع الشكلية والموضوعية..."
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
            type="button"
            onClick={handleRunAnalysis}
            disabled={loading}
            className="w-full py-2.5 px-4 rounded-xl bg-slate-900 dark:bg-amber-500 hover:bg-slate-800 dark:hover:bg-amber-400 text-white dark:text-slate-950 font-bold text-xs flex items-center justify-center gap-2 transition cursor-pointer disabled:opacity-60 whitespace-nowrap"
          >
            {loading ? <RefreshCw className="w-4 h-4 animate-spin" /> : <Scale className="w-4 h-4" />}
            <span>{loading ? 'جاري فحص الملفات واستخلاص الدفوع...' : 'بدء التحليل القضائي الشامل'}</span>
          </button>
        </div>

        {/* Report Display Column */}
        <div className="lg:col-span-8 p-5 bg-slate-50/50 dark:bg-slate-950/40 flex flex-col gap-4 min-h-[540px]">
          {loading ? (
            <div className="space-y-3 animate-pulse">
              <div className="h-8 w-56 bg-slate-200 dark:bg-slate-800 rounded-lg" />
              <div className="h-24 w-full bg-slate-200 dark:bg-slate-800 rounded-xl" />
              <div className="h-36 w-full bg-slate-200 dark:bg-slate-800 rounded-xl" />
              <div className="h-28 w-full bg-slate-200 dark:bg-slate-800 rounded-xl" />
            </div>
          ) : !currentReport ? (
            <div className="flex-1 flex flex-col items-center justify-center text-center py-14 px-6">
              <div className="w-14 h-14 rounded-2xl bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 flex items-center justify-center text-slate-700 dark:text-amber-400 mb-3">
                <FileSearch className="w-7 h-7" />
              </div>
              <h3 className="text-sm font-bold text-slate-900 dark:text-white mb-1.5">
                لوحة الفحص والتحليل الاستراتيجي للقضية
              </h3>
              <p className="text-xs text-slate-600 dark:text-slate-400 max-w-md leading-relaxed mb-4">
                اختر قضية من سجلات المكتب أو أرفق مستندات PDF الممسوحة لتشغيل فحص قانوني شامل يحدد التكييف، الثغرات الإجرائية، أقوى الدفوع والأسانيد، والمستندات المطلوب استيفاؤها.
              </p>
              <button
                type="button"
                onClick={handleRunAnalysis}
                className="px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold text-xs cursor-pointer transition whitespace-nowrap"
              >
                تحليل الملف المختار الآن
              </button>
            </div>
          ) : (
            <>
              {/* Segmented Report Tabs */}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="inline-flex items-center gap-1 p-1 bg-slate-200/70 dark:bg-slate-800 rounded-xl text-xs">
                  <button
                    type="button"
                    onClick={() => setActiveReportTab('overview')}
                    className={`px-3 py-1.5 rounded-lg font-semibold transition cursor-pointer whitespace-nowrap ${
                      activeReportTab === 'overview'
                        ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-xs'
                        : 'text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    الوقائع والتكييف والثغرات ({currentReport.gapsAndRisks.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setActiveReportTab('defenses')}
                    className={`px-3 py-1.5 rounded-lg font-semibold transition cursor-pointer whitespace-nowrap ${
                      activeReportTab === 'defenses'
                        ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-xs'
                        : 'text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    الدفوع والأسانيد ({currentReport.recommendedDefenses.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setActiveReportTab('actions')}
                    className={`px-3 py-1.5 rounded-lg font-semibold transition cursor-pointer whitespace-nowrap ${
                      activeReportTab === 'actions'
                        ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-xs'
                        : 'text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    المستندات والإجراءات ({currentReport.urgentActions.length})
                  </button>
                </div>
              </div>

              {activeReportTab === 'overview' && (
                <div className="space-y-4">
                  <div className="p-4 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-2.5">
                    <h4 className="text-xs font-bold text-slate-900 dark:text-white">الملخص التنفيذي للنزاع</h4>
                    <p className="text-xs text-slate-700 dark:text-slate-300 leading-relaxed m-0 whitespace-pre-line">
                      {currentReport.executiveSummary}
                    </p>
                    {currentReport.legalQualification && (
                      <div className="pt-2.5 border-t border-slate-100 dark:border-slate-800">
                        <div className="text-[11px] font-bold text-amber-700 dark:text-amber-400 mb-1">
                          التكييف القانوني الدقيق:
                        </div>
                        <p className="text-xs text-slate-700 dark:text-slate-300 leading-relaxed m-0">
                          {currentReport.legalQualification}
                        </p>
                      </div>
                    )}
                  </div>

                  {currentReport.strengthPoints.length > 0 && (
                    <div className="p-4 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-2">
                      <h4 className="text-xs font-bold text-emerald-700 dark:text-emerald-400 flex items-center gap-1.5">
                        <ShieldCheck className="w-4 h-4" />
                        <span>نقاط القوة في موقف الموكل</span>
                      </h4>
                      <ul className="space-y-1.5 text-xs text-slate-700 dark:text-slate-300 m-0 pr-4 list-disc">
                        {currentReport.strengthPoints.map((pt, i) => (
                          <li key={i} className="leading-relaxed">
                            {pt}
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}

                  <div className="space-y-2.5">
                    <h4 className="text-xs font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                      <ShieldAlert className="w-4 h-4 text-amber-600 dark:text-amber-400" />
                      <span>الثغرات والمخاطر المكتشفة</span>
                    </h4>
                    {currentReport.gapsAndRisks.length === 0 ? (
                      <p className="text-xs text-slate-500 dark:text-slate-400">لم تُرصد ثغرات إجرائية جوهرية.</p>
                    ) : (
                      <div className="space-y-2">
                        {currentReport.gapsAndRisks.map((gap, i) => (
                          <div
                            key={i}
                            className="p-3.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-1.5"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-xs font-bold text-slate-900 dark:text-white">
                                {gap.title}
                              </span>
                              <span
                                className={`text-[11px] font-bold ${
                                  gap.severity.includes('عالي')
                                    ? 'text-red-600 dark:text-red-400'
                                    : gap.severity.includes('متوسط')
                                    ? 'text-amber-600 dark:text-amber-400'
                                    : 'text-slate-500 dark:text-slate-400'
                                }`}
                              >
                                درجة الخطورة: {gap.severity}
                              </span>
                            </div>
                            <p className="text-xs text-slate-700 dark:text-slate-300 leading-relaxed m-0">
                              {gap.detail}
                            </p>
                            {gap.remedy && (
                              <div className="text-[11px] text-emerald-700 dark:text-emerald-400 pt-1 border-t border-slate-100 dark:border-slate-800">
                                المعالجة القانونية المقترحة: {gap.remedy}
                              </div>
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              )}

              {activeReportTab === 'defenses' && (
                <div className="space-y-2.5">
                  {currentReport.recommendedDefenses.map((def, idx) => (
                    <div
                      key={idx}
                      className="p-4 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-2"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <h4 className="text-xs font-bold text-slate-900 dark:text-white m-0">{def.title}</h4>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                            {def.type} · {def.legalBasis}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => handleExportDefensesToStudio(idx)}
                          className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-amber-500 hover:text-slate-950 text-xs font-semibold transition cursor-pointer whitespace-nowrap shrink-0"
                        >
                          <Wand2 className="w-3.5 h-3.5" />
                          <span>صياغة هذا الدفع في A4</span>
                        </button>
                      </div>
                      <p className="text-xs text-slate-700 dark:text-slate-300 leading-relaxed m-0 whitespace-pre-line">
                        {def.argumentText}
                      </p>
                    </div>
                  ))}
                </div>
              )}

              {activeReportTab === 'actions' && (
                <div className="space-y-4">
                  <div className="p-4 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-2">
                    <h4 className="text-xs font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                      <FileCheck2 className="w-4 h-4 text-amber-600 dark:text-amber-400" />
                      <span>المستندات والأدلة المطلوب استيفاؤها</span>
                    </h4>
                    {currentReport.missingDocuments.length === 0 ? (
                      <p className="text-xs text-slate-500 dark:text-slate-400 m-0">
                        المستندات المقدمة تبدو مكتملة وفق البيانات المتاحة.
                      </p>
                    ) : (
                      <ul className="space-y-1.5 text-xs text-slate-700 dark:text-slate-300 pr-4 list-disc m-0">
                        {currentReport.missingDocuments.map((docItem, idx) => (
                          <li key={idx} className="leading-relaxed">
                            {docItem}
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>

                  <div className="space-y-2">
                    <h4 className="text-xs font-bold text-slate-900 dark:text-white">
                      الإجراءات والمواعيد العاجلة المقترحة
                    </h4>
                    {currentReport.urgentActions.map((act, idx) => (
                      <div
                        key={idx}
                        className="p-3.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 flex flex-wrap items-start justify-between gap-3"
                      >
                        <div className="space-y-1 flex-1 min-w-[220px]">
                          <div className="text-xs font-bold text-slate-900 dark:text-white">{act.title}</div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                            {act.suggestedDate || 'موعد عاجل'} · {act.suggestedType}
                          </div>
                          <p className="text-xs text-slate-700 dark:text-slate-300 leading-relaxed m-0">
                            {act.detail}
                          </p>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          {onAddNotice && (
                            <button
                              type="button"
                              onClick={() => {
                                onAddNotice({
                                  type: 'إعلان قضائي',
                                  caseNo: selectedCase?.no || '',
                                  client: selectedCase?.client || 'الموكل',
                                  court: selectedCase?.court,
                                  caseType: act.title,
                                  date: act.suggestedDate || new Date().toISOString().split('T')[0],
                                  action: act.detail || act.title,
                                });
                                onNotify?.(`تمت إضافة "${act.title}" إلى جدول الإعلانات`);
                              }}
                              className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-amber-500 hover:text-slate-950 text-[11px] font-semibold transition cursor-pointer whitespace-nowrap"
                            >
                              <Stamp className="w-3.5 h-3.5" />
                              <span>لجدول الإعلانات</span>
                            </button>
                          )}
                          {onAddSession && (
                            <button
                              type="button"
                              onClick={() => {
                                onAddSession({
                                  date: act.suggestedDate || new Date().toISOString().split('T')[0],
                                  no: selectedCase?.no || 'متابعة إجرائية',
                                  client: selectedCase?.client || 'الموكل',
                                  caseId: selectedCase?.id,
                                  court: selectedCase?.court || 'المحكمة المختصة',
                                  action: `${act.title}: ${act.detail}`,
                                });
                                onNotify?.(`تمت إضافة "${act.title}" إلى رول الجلسات`);
                              }}
                              className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-amber-500 hover:text-slate-950 text-[11px] font-semibold transition cursor-pointer whitespace-nowrap"
                            >
                              <CalendarPlus className="w-3.5 h-3.5" />
                              <span>لرول الجلسات</span>
                            </button>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
};

export default CaseIntelligenceAnalyzer;
