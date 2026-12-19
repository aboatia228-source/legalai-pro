import { useEffect, useMemo, useState } from 'react';
import { formatDate } from '../lib/format';
import {
  Download,
  Eye,
  FileText,
  FolderOpen,
  HardDrive,
  ScanLine,
  Trash2,
  X,
} from 'lucide-react';
import type { CaseItem, Client, DocumentItem } from '../types';
import type { DocumentRecord, Folder, PdfExportOptions } from '../types/documentScanner';
import { ScannerStudio } from './DocumentScanner/ScannerStudio';
import { generateHighQualityPdf, triggerBlobDownload } from '../utils/documentScanner/pdfGenerator';
import { getLocalPdfBlob, saveLocalPdfBlob } from '../utils/documentScanner/localPdfStore';
import { formatBytesArabic } from '../utils/documentScanner/storageFormat';
import { isNativeShell } from '../lib/hubEndpoint';

interface Props {
  clients: Client[];
  cases: CaseItem[];
  documents: DocumentItem[];
  initialCase?: CaseItem | null;
  initialClient?: Client | null;
  clientsBasePath: string;
  onSaveDocument: (document: DocumentItem) => void;
  onDeleteDocument?: (documentId: string) => void;
  onNotify: (message: string) => void;
  onOpenFolder: (path: string, title: string) => void;
  onExitScanner: () => void;
  isDark?: boolean;
}

const defaultFolders: Folder[] = [
  { id: 'petition', name: 'ملف العريضة', color: '#475569', createdAt: 1 },
  { id: 'notices', name: 'ملف الإعلانات', color: '#0369A1', createdAt: 2 },
  { id: 'rulings', name: 'ملف الأحكام', color: '#991B1B', createdAt: 3 },
  { id: 'portfolio', name: 'حافظة مستندات', color: '#0F766E', createdAt: 4 },
  { id: 'minutes', name: 'محاضر وجلسات', color: '#4338CA', createdAt: 5 },
  { id: 'contracts', name: 'عقود ومستندات', color: '#047857', createdAt: 6 },
  { id: 'ids', name: 'هويات وتوكيلات', color: '#7C2D12', createdAt: 7 },
];

const CATEGORY_LABELS = new Map<string, { name: string; color: string }>(
  defaultFolders.map((f) => [f.id, { name: f.name, color: f.color }])
);

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(reader.error || new Error('تعذر تجهيز ملف PDF للحفظ.'));
    reader.readAsDataURL(blob);
  });
}

function safeFileName(value: string): string {
  return (value || 'مستند_قضية').replace(/[\\/:*?"<>|]+/g, '_').trim() || 'مستند_قضية';
}

export function CaseDocumentScanner({
  clients,
  cases,
  documents,
  initialCase = null,
  initialClient = null,
  clientsBasePath,
  onSaveDocument,
  onDeleteDocument,
  onNotify,
  onOpenFolder,
  onExitScanner,
  isDark = false,
}: Props) {
  const [caseId, setCaseId] = useState(initialCase?.id || '');
  const [syncWithMobile, setSyncWithMobile] = useState(true);
  const [activeCategoryFilter, setActiveCategoryFilter] = useState<string>('all');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [previewPdf, setPreviewPdf] = useState<{ title: string; filename: string; url: string; blob: Blob } | null>(null);

  useEffect(() => {
    return () => {
      if (previewPdf?.url) {
        URL.revokeObjectURL(previewPdf.url);
      }
    };
  }, [previewPdf]);

  const selectedCase = cases.find((item) => item.id === caseId) || null;
  const linkedClient = useMemo(() => {
    if (initialClient) return initialClient;
    if (!selectedCase) return null;
    return (
      clients.find(
        (client) =>
          client.name === selectedCase.client ||
          (selectedCase.clients || []).some((party) => party.name === client.name)
      ) || null
    );
  }, [clients, selectedCase, initialClient]);

  const clientOnly = Boolean(initialClient);
  const caseDocuments = useMemo(
    () =>
      documents.filter((item) =>
        clientOnly
          ? item.client_name?.trim() === initialClient?.name.trim() && !item.case_id
          : item.case_id === selectedCase?.id
      ),
    [documents, clientOnly, initialClient?.name, selectedCase?.id]
  );

  const filteredDocuments = useMemo(() => {
    if (activeCategoryFilter === 'all') return caseDocuments;
    return caseDocuments.filter((item) => (item.document_category || 'petition') === activeCategoryFilter);
  }, [caseDocuments, activeCategoryFilter]);

  const scannerFolders = useMemo(() => defaultFolders, []);

  const savePdfInCase = async (
    pdf: { blob: Blob; sizeBytes: number; filename: string },
    title: string,
    extractedText: string,
    categoryId: string
  ) => {
    if (!selectedCase && !initialClient) throw new Error('اختر القضية أو ملف الموكل أولاً.');
    if (window.electronAPI?.isElectron && selectedCase && !selectedCase.dir) {
      throw new Error('لا يوجد مسار مجلد محفوظ لهذه القضية. افتح بيانات القضية واحفظ مسار مجلدها أولاً.');
    }

    const documentId = `scan_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const desktop = window.electronAPI;
    let filePath = '';

    // 1. Store binary PDF locally in browser IndexedDB
    const savedInIndexedDb = await saveLocalPdfBlob(documentId, pdf.blob, pdf.filename);
    const dataUrl = desktop?.saveDocumentFile || syncWithMobile ? await blobToDataUrl(pdf.blob) : '';
    const compressedBase64 = syncWithMobile && dataUrl.includes('base64,') ? dataUrl.split('base64,')[1] : undefined;

    // 2. If running in Electron desktop, also persist PDF file into the Case/Client category subfolder
    if (desktop?.saveDocumentFile) {
      const result = await desktop.saveDocumentFile({
        id: documentId,
        title,
        fileName: pdf.filename,
        contentBase64: dataUrl,
        mimeType: 'application/pdf',
        sizeBytes: pdf.sizeBytes,
        extractedText,
        categoryId,
        scannerSource: clientOnly ? 'client-scanner' : 'case-scanner',
        documentScope: clientOnly ? 'client' : 'case',
        deviceType: 'desktop',
        syncWithMobile,
        caseId: selectedCase?.id || '',
        caseNo: selectedCase?.no || '',
        caseDir: selectedCase?.dir,
        clientDir: initialClient
          ? initialClient.folder_path || `${clientsBasePath}\\${initialClient.name}`
          : undefined,
        clientId: linkedClient?.id,
        clientName: linkedClient?.name || selectedCase?.client || '',
        clientsBasePath,
        senderName: 'LegalAI Pro — ماسح المستندات المحلي',
      });
      if (!result.success) throw new Error(result.error || 'تعذر حفظ الملف داخل مجلد القضية.');
      filePath = result.filePath || '';
    } else if (typeof window !== 'undefined' && window.location.protocol.startsWith('http')) {
      // الغلاف الجديد مش بيوفّر حفظ الملف في مجلد القضية، فبنحفظه على المكتب
      // من السيرفر. لو ده فشل كمان، بنرمي الخطأ بالاسم — مفيش مستند بيتحفظ في
      // السكوت ومجلد القضية فاضي.
      const response = await fetch('/api/documents/save-file', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: documentId,
          title,
          fileName: pdf.filename,
          contentBase64: dataUrl || (await blobToDataUrl(pdf.blob)),
          mimeType: 'application/pdf',
          sizeBytes: pdf.sizeBytes,
          categoryId,
          caseDir: selectedCase?.dir,
          clientDir: initialClient ? initialClient.folder_path || `${clientsBasePath}\\${initialClient.name}` : undefined,
        }),
      });
      const saved = await response.json().catch(() => null);
      if (!response.ok || saved?.success !== true) {
        throw new Error(String(saved?.message || saved?.error || `حفظ المستند في مجلد القضية فشل (${response.status})`));
      }
      filePath = String(saved.filePath || '');
    } else if (!savedInIndexedDb) {
      triggerBlobDownload(pdf.blob, pdf.filename);
    }

    const saved: DocumentItem = {
      id: documentId,
      title,
      file_url: filePath,
      file_path: filePath,
      file_name: pdf.filename,
      mime_type: 'application/pdf',
      compressed_base64: compressedBase64,
      case_id: selectedCase?.id || '',
      case_no: selectedCase?.no || '',
      client_id: linkedClient?.id,
      client_name: linkedClient?.name || selectedCase?.client || '',
      file_type: 'application/pdf',
      size_bytes: pdf.sizeBytes,
      extracted_text: extractedText,
      document_category: categoryId,
      document_scope: clientOnly ? 'client' : 'case',
      scanner_source: clientOnly ? 'client-scanner' : 'case-scanner',
      syncWithMobile,
      uploaded_by: 'LegalAI Pro — ماسح المستندات',
      device_type: desktop ? 'desktop' : 'mobile',
      isDeleted: false,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
      updatedAt: Date.now(),
    };
    onSaveDocument(saved);
    onNotify(
      syncWithMobile
        ? '✅ تم حفظ ملف PDF وإدراجه في مزامنة الهاتف بنجاح.'
        : '✅ تم حفظ ملف PDF في الأرشفة المكتبية المحلية فقط.'
    );
  };

  const saveScannedDocument = async (record: DocumentRecord) => {
    if (!selectedCase && !initialClient) throw new Error('اختر القضية أو ملف الموكل أولاً.');
    const pdfOptions: PdfExportOptions = {
      filename: safeFileName(`${selectedCase?.no || initialClient?.name}_${record.title}`),
      pageSize: 'a4',
      quality: 'high',
      margin: 'small',
    };
    const pdf = await generateHighQualityPdf(record.pages, pdfOptions);
    await savePdfInCase(pdf, record.title, record.extractedText, record.folderId);
  };

  const handlePreviewLocalPdf = async (item: DocumentItem) => {
    const localRec = await getLocalPdfBlob(item.id);
    if (localRec?.blob) {
      if (previewPdf?.url) URL.revokeObjectURL(previewPdf.url);
      const url = URL.createObjectURL(localRec.blob);
      setPreviewPdf({
        title: item.title,
        filename: localRec.filename || `${safeFileName(item.title)}.pdf`,
        url,
        blob: localRec.blob,
      });
      return;
    }
    if (item.file_url) {
      onOpenFolder(item.file_url, item.title);
      return;
    }
    onNotify('تعذر العثور على نسخة PDF المحلية في هذا المتصفح.');
  };

  const handleDownloadLocalPdf = async (item: DocumentItem) => {
    const localRec = await getLocalPdfBlob(item.id);
    if (localRec?.blob) {
      triggerBlobDownload(localRec.blob, localRec.filename || `${safeFileName(item.title)}.pdf`);
      return;
    }
    if (item.file_url) {
      onOpenFolder(item.file_url, item.title);
      return;
    }
    onNotify('ملف PDF غير متوفر للتنزيل في المتصفح الحالي.');
  };

  return (
    <div
      className={`min-h-full flex flex-col rounded-2xl border border-slate-200/70 dark:border-white/10 liquid-glass p-3 sm:p-4 ${
        isDark ? 'dark' : ''
      }`}
      dir="rtl"
    >
      <div className="space-y-3">
        <section className="rounded-2xl border border-amber-200/70 bg-white/80 p-4 shadow-sm dark:border-amber-300/10 dark:bg-slate-900/70">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <ScanLine className="h-5 w-5 text-amber-600 shrink-0" />
              <div>
                <h2 className="font-bold">
                  {clientOnly ? 'مستندات خاصة بالموكل (PDF محلي)' : 'ماسح ومؤرشف مستندات القضية (PDF محلي)'}
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {clientOnly
                    ? `ستُحفظ ملفات PDF محلياً في مجلد مستقل داخل ملف ${initialClient?.name} وقاعدة المتصفح المحلية.`
                    : 'اختر القضية والتصنيف القضائي؛ يتم مسح وتهذيب الصفحات وتحويلها لملف PDF محلياً دون دخول طابور المزامنة.'}
                </p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setSyncWithMobile(true)}
                className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[11px] font-bold whitespace-nowrap shrink-0 cursor-pointer transition ${
                  syncWithMobile
                    ? 'bg-emerald-500/20 border-emerald-500/40 text-emerald-700 dark:text-emerald-300'
                    : 'bg-slate-100 dark:bg-white/5 border-slate-200 dark:border-white/10 text-slate-500 dark:text-slate-400'
                }`}
              >
                <HardDrive className="h-3.5 w-3.5" />
                <span>حفظ ومزامنة مع الهاتف</span>
              </button>
              <button
                type="button"
                onClick={() => setSyncWithMobile(false)}
                className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[11px] font-bold whitespace-nowrap shrink-0 cursor-pointer transition ${
                  !syncWithMobile
                    ? 'bg-amber-500/20 border-amber-500/40 text-amber-700 dark:text-amber-300'
                    : 'bg-slate-100 dark:bg-white/5 border-slate-200 dark:border-white/10 text-slate-500 dark:text-slate-400'
                }`}
              >
                <HardDrive className="h-3.5 w-3.5" />
                <span>أرشفة مكتبية فقط</span>
              </button>
            </div>
          </div>

          <div className="flex flex-wrap items-end gap-3">
            {!clientOnly && (
              <label className="min-w-[260px] flex-1 text-xs font-semibold text-slate-600 dark:text-slate-300">
                القضية
                <select
                  value={caseId}
                  onChange={(event) => setCaseId(event.target.value)}
                  className="mt-1 block w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm dark:border-white/10 dark:bg-slate-950"
                >
                  <option value="">اختر قضية</option>
                  {cases
                    .filter((item) => !item.isDeleted)
                    .map((item) => (
                      <option key={item.id} value={item.id}>
                        {item.no} — {item.client}
                      </option>
                    ))}
                </select>
              </label>
            )}
            {clientOnly && <span className="text-sm font-semibold">الموكل: {initialClient?.name}</span>}
            {selectedCase && (
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-600 dark:text-slate-300">
                <span>
                  الموكل: <b>{selectedCase.client}</b>
                </span>
                <span>
                  المحكمة: <b>{selectedCase.court || 'غير محددة'}</b>
                </span>
                {selectedCase.dir && !isNativeShell() && (
                  <button
                    type="button"
                    onClick={() => onOpenFolder(selectedCase.dir, selectedCase.no)}
                    className="inline-flex items-center gap-1 font-bold text-amber-700 hover:underline dark:text-amber-300 whitespace-nowrap shrink-0"
                  >
                    <FolderOpen className="h-3.5 w-3.5" /> فتح مجلد القضية
                  </button>
                )}
              </div>
            )}
          </div>
        </section>

        {selectedCase || clientOnly ? (
          <>
            <div className="rounded-xl border border-emerald-200 bg-emerald-50/80 px-4 py-2 text-xs text-emerald-900 dark:border-emerald-300/15 dark:bg-emerald-400/5 dark:text-emerald-200">
              {syncWithMobile
                ? 'سيتم تحويل المستند إلى ملف PDF وحفظه داخل مجلد القضية مع مزامنته تلقائياً إلى تطبيق الهاتف عند الطلب.'
                : 'وضع الأرشفة المكتبية: تُحفظ ملفات PDF محلياً داخل مجلد القضية وقاعدة المتصفح دون إرسالها إلى الهاتف.'}
            </div>
            <ScannerStudio
              folders={scannerFolders}
              editingDocument={null}
              pendingSample={null}
              onClearPendingSample={() => {}}
              onSaveDocument={async (record) => {
                try {
                  await saveScannedDocument(record);
                } catch (error) {
                  onNotify(error instanceof Error ? error.message : 'تعذر حفظ مستند القضية.');
                }
              }}
              onCancelToLibrary={onExitScanner}
              libraryLabel={clientOnly ? `ملف ${initialClient?.name || 'الموكل'}` : 'القضايا'}
              autoAnalyzeWithAi={false}
              defaultFolderId="petition"
              saveButtonLabel="حفظ كملف PDF محلي"
              exportFilenamePrefix={selectedCase?.no || initialClient?.name || 'مستندات_الموكل'}
              onExportPdf={async (pdf, options, pages, categoryId) => {
                const title = options.filename.replace(/\.pdf$/i, '').trim() || 'مستند ممسوح';
                const extractedText = pages
                  .map((page) => page.extractedText.trim())
                  .filter(Boolean)
                  .join('\n\n---\n\n');
                await savePdfInCase(pdf, title, extractedText, categoryId);
              }}
            />
          </>
        ) : (
          <div className="flex min-h-32 md:min-h-64 flex-col items-center justify-center rounded-2xl border border-dashed border-slate-300 bg-white/50 p-4 md:p-8 text-center dark:border-white/15 dark:bg-white/[0.02]">
            <ScanLine className="mb-3 h-9 w-9 text-amber-500" />
            <p className="font-bold">اختر القضية لبدء المسح المتعدد</p>
            <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
              سيظهر هنا استوديو المسح والتهذيب الجماعي وقائمة ملفات PDF المحفوظة محلياً.
            </p>
          </div>
        )}

        {(selectedCase || clientOnly) && (
          <section className="rounded-2xl border border-slate-200 bg-white/75 p-4 space-y-3 dark:border-white/10 dark:bg-slate-900/60">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-bold flex items-center gap-2">
                <FileText className="h-4 w-4 text-amber-600" />
                <span>
                  {clientOnly
                    ? `ملفات PDF المحلية للموكل (${caseDocuments.length})`
                    : `ملفات PDF المحلية للقضية (${caseDocuments.length})`}
                </span>
              </h3>

              {/* Category Filter Pills */}
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setActiveCategoryFilter('all')}
                  className={`rounded-lg px-2.5 py-1 text-[11px] font-semibold transition-colors whitespace-nowrap shrink-0 ${
                    activeCategoryFilter === 'all'
                      ? 'bg-amber-500 text-slate-950 font-bold'
                      : 'bg-slate-100 text-slate-700 hover:bg-slate-200 dark:bg-white/5 dark:text-slate-300 dark:hover:bg-white/10'
                  }`}
                >
                  الكل ({caseDocuments.length})
                </button>
                {defaultFolders.map((cat) => {
                  const count = caseDocuments.filter(
                    (d) => (d.document_category || 'petition') === cat.id
                  ).length;
                  if (count === 0) return null;
                  return (
                    <button
                      key={cat.id}
                      type="button"
                      onClick={() => setActiveCategoryFilter(cat.id)}
                      className={`rounded-lg px-2.5 py-1 text-[11px] font-semibold transition-colors whitespace-nowrap shrink-0 tabular-nums ${
                        activeCategoryFilter === cat.id
                          ? 'bg-amber-500 text-slate-950 font-bold'
                          : 'bg-slate-100 text-slate-700 hover:bg-slate-200 dark:bg-white/5 dark:text-slate-300 dark:hover:bg-white/10'
                      }`}
                    >
                      {cat.name} ({count})
                    </button>
                  );
                })}
              </div>
            </div>

            {filteredDocuments.length > 0 ? (
              <div className="divide-y divide-slate-100 dark:divide-white/10">
                {filteredDocuments.map((item) => {
                  const catInfo = CATEGORY_LABELS.get(item.document_category || '') || {
                    name: 'ملف PDF محلي',
                    color: '#64748B',
                  };
                  return (
                    <div
                      key={item.id}
                      className="flex flex-wrap items-center justify-between gap-3 py-2.5 text-sm"
                    >
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-bold text-slate-900 dark:text-slate-100">
                            {item.title}
                          </span>
                          <span
                            className="inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[10px] font-bold text-white whitespace-nowrap shrink-0"
                            style={{ backgroundColor: catInfo.color }}
                          >
                            {catInfo.name}
                          </span>
                          {Number(item.size_bytes) > 0 && (
                            <span className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                              {formatBytesArabic(Number(item.size_bytes))}
                            </span>
                          )}
                          <span className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                            {item.created_at ? formatDate(new Date(item.created_at)) : ''}
                          </span>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => void handlePreviewLocalPdf(item)}
                          className="inline-flex items-center gap-1 rounded-lg bg-blue-600/10 border border-blue-500/25 px-2.5 py-1 text-xs font-semibold text-blue-700 hover:bg-blue-600/20 dark:text-blue-300 whitespace-nowrap shrink-0"
                        >
                          <Eye className="h-3.5 w-3.5" />
                          <span>معاينة PDF</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => void handleDownloadLocalPdf(item)}
                          className="inline-flex items-center gap-1 rounded-lg bg-emerald-600/10 border border-emerald-500/25 px-2.5 py-1 text-xs font-semibold text-emerald-700 hover:bg-emerald-600/20 dark:text-emerald-300 whitespace-nowrap shrink-0"
                        >
                          <Download className="h-3.5 w-3.5" />
                          <span>تنزيل</span>
                        </button>

                        {item.file_url && (
                          <button
                            type="button"
                            onClick={() => onOpenFolder(item.file_url, item.title)}
                            className="inline-flex items-center gap-1 rounded-lg bg-amber-500/10 border border-amber-500/25 px-2.5 py-1 text-xs font-semibold text-amber-700 hover:bg-amber-500/20 dark:text-amber-300 whitespace-nowrap shrink-0"
                          >
                            <FolderOpen className="h-3.5 w-3.5" />
                            <span>المجلد</span>
                          </button>
                        )}

                        {onDeleteDocument &&
                          (confirmDeleteId === item.id ? (
                            <div className="inline-flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => {
                                  onDeleteDocument(item.id);
                                  setConfirmDeleteId(null);
                                }}
                                className="rounded-lg bg-rose-600 px-2.5 py-1 text-xs font-bold text-white hover:bg-rose-500 whitespace-nowrap shrink-0"
                              >
                                تأكيد الحذف
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteId(null)}
                                className="rounded-lg bg-slate-200 px-2 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-300 dark:bg-white/10 dark:text-slate-200 whitespace-nowrap shrink-0"
                              >
                                إلغاء
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(item.id)}
                              className="inline-flex items-center gap-1 rounded-lg bg-rose-500/10 border border-rose-500/25 px-2 py-1 text-xs font-semibold text-rose-600 hover:bg-rose-500/20 dark:text-rose-300 whitespace-nowrap shrink-0"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                              <span>حذف</span>
                            </button>
                          ))}
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : (
              <p className="text-xs text-slate-600 dark:text-slate-400">
                لم تُحفظ ملفات PDF ممسوحة في هذا التصنيف بعد.
              </p>
            )}
          </section>
        )}
      </div>

      {/* Inline PDF Viewer Modal (avoids window.open inside iframe) */}
      {previewPdf && (
        <div
          className="fixed inset-0 z-[260] flex items-center justify-center bg-slate-950/75 p-4 backdrop-blur-sm"
          onClick={() => setPreviewPdf(null)}
          role="dialog"
          aria-modal="true"
          aria-label="معاينة ملف PDF"
        >
          <div
            className="flex h-[88vh] w-full max-w-5xl flex-col overflow-hidden rounded-2xl border border-white/15 bg-white shadow-2xl dark:bg-slate-900"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-3 border-b border-slate-200 px-4 py-3 dark:border-slate-800">
              <div className="flex items-center gap-2 min-w-0">
                <FileText className="h-5 w-5 text-amber-600 shrink-0" />
                <h3 className="truncate text-sm font-bold text-slate-900 dark:text-white">
                  {previewPdf.title}
                </h3>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => triggerBlobDownload(previewPdf.blob, previewPdf.filename)}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-emerald-700 whitespace-nowrap"
                >
                  <Download className="h-3.5 w-3.5" />
                  <span>تنزيل PDF</span>
                </button>
                <button
                  type="button"
                  onClick={() => setPreviewPdf(null)}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                >
                  <X className="h-4 w-4" />
                  <span>إغلاق</span>
                </button>
              </div>
            </div>
            <iframe
              src={previewPdf.url}
              title={previewPdf.title}
              className="flex-1 w-full bg-slate-100 dark:bg-slate-950"
            />
          </div>
        </div>
      )}
    </div>
  );
}
