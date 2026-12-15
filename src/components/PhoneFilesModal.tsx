import React, { useState } from 'react';
import {
  FileText,
  Smartphone,
  Download,
  ExternalLink,
  RefreshCw,
  Search,
  X,
  Folder,
  Clock,
  Sparkles,
  Cloud,
  Mic,
  Trash2,
} from 'lucide-react';
import { AudioNoteItem, DocumentItem } from '../types';

const isSafeMediaUrl = (url?: string): boolean => {
  if (!url) return false;
  return /^(https?:\/\/|data:(audio|image|application\/pdf)|blob:|\/)/i.test(url.trim());
};

const formatDuration = (sec?: number): string => {
  const total = Math.max(0, Math.floor(Number(sec) || 0));
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
};

interface Props {
  isOpen: boolean;
  onClose: () => void;
  documents: DocumentItem[];
  audioNotes?: AudioNoteItem[];
  onDeleteDocument?: (id: string) => void;
  onDeleteAudioNote?: (id: string) => void;
  autoPullSecondsLeft: number;
  isPullingNow: boolean;
  onTriggerManualPull: () => void;
  lastPullTime?: string;
}

export const PhoneFilesModal: React.FC<Props> = ({
  isOpen,
  onClose,
  documents,
  audioNotes = [],
  onDeleteDocument,
  onDeleteAudioNote,
  autoPullSecondsLeft,
  isPullingNow,
  onTriggerManualPull,
  lastPullTime,
}) => {
  const [search, setSearch] = useState('');
  const [activeTab, setActiveTab] = useState<'documents' | 'audio'>('documents');

  if (!isOpen) return null;

  const filtered = documents.filter((doc) => {
    const q = search.toLowerCase().trim();
    if (!q) return true;
    return (
      doc.title.toLowerCase().includes(q) ||
      (doc.case_no && doc.case_no.toLowerCase().includes(q)) ||
      (doc.client_name && doc.client_name.toLowerCase().includes(q)) ||
      (doc.file_type && doc.file_type.toLowerCase().includes(q))
    );
  });

  const filteredAudio = audioNotes.filter((audio) => {
    const q = search.toLowerCase().trim();
    if (!q) return true;
    return (
      audio.title.toLowerCase().includes(q) ||
      (audio.caseNumber && audio.caseNumber.toLowerCase().includes(q)) ||
      (audio.noteType && audio.noteType.toLowerCase().includes(q)) ||
      (audio.notes && audio.notes.toLowerCase().includes(q))
    );
  });

  const phoneDocsCount = documents.filter((d) => d.device_type === 'mobile' || d.uploaded_by?.includes('هاتف')).length;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 modal-backdrop-clean animate-in fade-in duration-150" onClick={onClose}>
      <div 
        onClick={(e) => e.stopPropagation()}
        className="relative w-full max-w-3xl max-h-[90vh] flex flex-col rounded-3xl overflow-hidden modal-surface-clean border border-amber-400/25 shadow-2xl"
        dir="rtl"
      >
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-5 border-b border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-white/[0.03]">
          <div className="flex items-center gap-3">
            <div className="w-11 h-11 rounded-2xl bg-gradient-to-br from-amber-500 to-amber-700 flex items-center justify-center text-slate-950 shadow-lg shadow-amber-500/20">
              <Smartphone className="w-6 h-6" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h3 className="text-lg font-bold text-slate-900 dark:text-white">المحررات الممسوحة من الهاتف والمكتب</h3>
                <span className="px-2 py-0.5 rounded-full text-[11px] font-bold bg-amber-500/20 text-amber-600 dark:text-amber-300 border border-amber-400/30">
                  {documents.length} ملف
                </span>
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-300/80 mt-0.5">
                مزامنة ملفات المكتب والأجهزة المحلية تلقائياً
              </p>
            </div>
          </div>

          <button
            onClick={onClose}
            className="w-9 h-9 rounded-xl flex items-center justify-center bg-slate-100 dark:bg-white/[0.06] hover:bg-slate-200 dark:hover:bg-white/[0.12] text-slate-600 dark:text-slate-300 transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* 20s Auto-Pull Control Bar */}
        <div className="px-6 py-3.5 bg-amber-500/10 border-b border-amber-500/20 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="relative flex items-center justify-center">
              <span className="w-3 h-3 rounded-full bg-emerald-400 animate-ping absolute" />
              <span className="w-2.5 h-2.5 rounded-full bg-emerald-500" />
            </div>
            <div className="text-xs">
              <span className="font-bold text-emerald-300">السحب والمزامنة التلقائية كل 20 ثانية:</span>{' '}
              <span className="text-slate-200">
                السحب القادم بعد <strong className="text-amber-300 font-mono text-sm">{autoPullSecondsLeft}</strong> ثانية
              </span>
              {lastPullTime && (
                <span className="text-slate-500 dark:text-slate-400 mr-2 text-[11px]">
                  (آخر سحب: {lastPullTime})
                </span>
              )}
            </div>
          </div>

          <button
            onClick={onTriggerManualPull}
            disabled={isPullingNow}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold text-xs shadow-md transition-all disabled:opacity-50 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isPullingNow ? 'animate-spin' : ''}`} />
            <span>{isPullingNow ? 'جارٍ السحب الآن...' : 'سحب الملفات الآن'}</span>
          </button>
        </div>

        {/* Search & Stats */}
        <div className="p-6 space-y-4 overflow-y-auto flex-1">
          <div className="flex flex-col sm:flex-row gap-3 items-center justify-between">
            <div className="relative w-full sm:w-80">
              <Search className="w-4 h-4 text-slate-500 dark:text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="بحث باسم المستند، القضية، أو الموكل..."
                className="w-full pl-3 pr-9 py-2 rounded-xl bg-white/[0.05] border border-slate-200/70 dark:border-white/10 text-xs text-slate-900 dark:text-white placeholder:text-slate-500 dark:placeholder:text-slate-500 dark:text-slate-400 focus:outline-none focus:border-amber-400/50"
              />
            </div>

            <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-300 w-full sm:w-auto justify-between sm:justify-start">
              <button
                type="button"
                onClick={() => setActiveTab('documents')}
                className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-xs font-bold cursor-pointer transition ${
                  activeTab === 'documents'
                    ? 'bg-amber-500 text-slate-950 border-amber-400'
                    : 'bg-white/[0.04] border-slate-200/70 dark:border-white/10 text-slate-500 dark:text-slate-300'
                }`}
              >
                <FileText className="w-3.5 h-3.5" />
                <span>المستندات ({documents.length} · 📱 {phoneDocsCount})</span>
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('audio')}
                className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-xs font-bold cursor-pointer transition ${
                  activeTab === 'audio'
                    ? 'bg-rose-500 text-white border-rose-400'
                    : 'bg-white/[0.04] border-slate-200/70 dark:border-white/10 text-slate-500 dark:text-slate-300'
                }`}
              >
                <Mic className="w-3.5 h-3.5" />
                <span>التسجيلات الصوتية ({audioNotes.length})</span>
              </button>
            </div>
          </div>

          {/* Documents List */}
          {activeTab === 'documents' ? (
            filtered.length === 0 ? (
              <div className="text-center py-12 px-4 rounded-2xl bg-white/[0.02] border border-white/5 space-y-3">
                <div className="w-14 h-14 mx-auto rounded-2xl bg-white/[0.04] flex items-center justify-center text-slate-500 dark:text-slate-400">
                  <FileText className="w-7 h-7" />
                </div>
                <h4 className="text-sm font-bold text-slate-200">لا توجد ملفات مسحوبة حالياً تطابق البحث</h4>
                <p className="text-xs text-slate-500 dark:text-slate-400 max-w-sm mx-auto leading-relaxed">
                  تظهر ملفات PDF والصور التي تُمسح على الهاتف بعد اتصال الجهاز بشبكة مزامنة المكتب.
                </p>
                <button
                  onClick={onTriggerManualPull}
                  className="inline-flex items-center gap-2 px-3 py-1.5 rounded-xl bg-white/[0.08] hover:bg-white/[0.14] text-xs font-semibold text-amber-300 transition-all cursor-pointer"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>فحص وسحب يدوي الآن</span>
                </button>
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {filtered.map((doc) => {
                  const isMobile = doc.device_type === 'mobile' || doc.uploaded_by?.includes('هاتف');
                  const docHref = doc.compressed_base64
                    ? `data:${doc.mime_type || 'application/pdf'};base64,${doc.compressed_base64}`
                    : isSafeMediaUrl(doc.file_url)
                    ? doc.file_url
                    : '';
                  return (
                    <div
                      key={doc.id}
                      className="p-4 rounded-2xl bg-white/[0.03] hover:bg-white/[0.06] border border-slate-200/70 dark:border-white/10 transition-all flex flex-col justify-between group space-y-3"
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="flex items-start gap-3">
                          <div className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
                            isMobile ? 'bg-sky-500/20 text-sky-400' : 'bg-amber-500/20 text-amber-400'
                          }`}>
                            <FileText className="w-5 h-5" />
                          </div>
                          <div className="space-y-0.5 min-w-0">
                            <h4 className="text-xs font-bold text-slate-900 dark:text-white truncate max-w-[200px]" title={doc.title}>
                              {doc.title}
                            </h4>
                            {doc.case_no && (
                              <p className="text-[11px] text-amber-300 flex items-center gap-1 truncate">
                                <Folder className="w-3 h-3" />
                                <span>{doc.case_no}</span>
                              </p>
                            )}
                            {doc.client_name && (
                              <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                                الموكل: {doc.client_name}
                              </p>
                            )}
                          </div>
                        </div>

                        <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold shrink-0 ${
                          isMobile 
                            ? 'bg-sky-500/15 text-sky-300 border border-sky-400/30' 
                            : 'bg-emerald-500/15 text-emerald-300 border border-emerald-400/30'
                        }`}>
                          {isMobile ? 'هاتف أندرويد' : 'كمبيوتر المكتب'}
                        </span>
                      </div>

                      <div className="pt-2 border-t border-white/5 flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
                        <div className="flex items-center gap-1">
                          <Clock className="w-3 h-3 text-slate-600 dark:text-slate-400" />
                          <span>{doc.created_at ? new Date(doc.created_at).toLocaleTimeString('ar-EG', { hour: '2-digit', minute: '2-digit' }) : 'مسحوب تلقائياً'}</span>
                        </div>

                        <div className="flex items-center gap-1.5">
                          {doc.drive_file_id && (
                            <a
                              href={`https://drive.google.com/file/d/${encodeURIComponent(doc.drive_file_id)}/view`}
                              target="_blank"
                              rel="noreferrer"
                              className="p-1.5 rounded-lg bg-white/[0.06] hover:bg-amber-500 hover:text-slate-950 text-slate-500 dark:text-slate-300 transition-colors"
                              title="فتح في Google Drive"
                            >
                              <ExternalLink className="w-3.5 h-3.5" />
                            </a>
                          )}

                          {docHref && (
                            <a
                              href={docHref}
                              target="_blank"
                              rel="noreferrer"
                              download={doc.file_name || `${doc.title}${doc.title.toLowerCase().endsWith('.pdf') ? '' : doc.file_type === 'pdf' ? '.pdf' : '.jpg'}`}
                              className="flex items-center gap-1 px-2.5 py-1 rounded-lg bg-amber-500/20 hover:bg-amber-400 hover:text-slate-950 text-amber-300 font-semibold transition-all"
                            >
                              <Download className="w-3.5 h-3.5" />
                              <span>معاينة / تحميل</span>
                            </a>
                          )}

                          {onDeleteDocument && (
                            <button
                              type="button"
                              onClick={() => onDeleteDocument(doc.id)}
                              className="p-1.5 rounded-lg text-slate-500 dark:text-slate-400 hover:text-rose-400 hover:bg-rose-500/15 transition-colors cursor-pointer"
                              title="حذف الملف"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )
          ) : filteredAudio.length === 0 ? (
            <div className="text-center py-12 px-4 rounded-2xl bg-white/[0.02] border border-white/5 space-y-3">
              <div className="w-14 h-14 mx-auto rounded-2xl bg-white/[0.04] flex items-center justify-center text-rose-400">
                <Mic className="w-7 h-7" />
              </div>
              <h4 className="text-sm font-bold text-slate-200">لا توجد ملاحظات صوتية متزامنة حالياً</h4>
              <p className="text-xs text-slate-500 dark:text-slate-400 max-w-sm mx-auto leading-relaxed">
                عند تسجيل أقوال أو وقائع ميدانية على تطبيق الأندرويد، ستظهر هنا مع مشغل الصوت المباشر.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-3">
              {filteredAudio.map((audio) => {
                const audioSrc = audio.compressed_base64
                  ? `data:${audio.mime_type || 'audio/mp4'};base64,${audio.compressed_base64}`
                  : isSafeMediaUrl(audio.file_url)
                  ? audio.file_url
                  : '';
                return (
                  <div
                    key={audio.id}
                    className="p-4 rounded-2xl bg-white/[0.03] border border-slate-200/70 dark:border-white/10 space-y-2.5"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <Mic className="w-4 h-4 text-rose-400 shrink-0" />
                        <span className="text-xs font-bold text-slate-900 dark:text-white truncate">{audio.title}</span>
                        <span className="px-2 py-0.5 rounded-md bg-rose-500/15 text-rose-300 border border-rose-500/25 text-[10px] font-bold">
                          {audio.noteType || audio.note_type || 'تسجيل صوتي'}
                        </span>
                        <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                          {formatDuration(audio.durationSeconds ?? audio.duration_seconds)}
                        </span>
                      </div>
                      <div className="flex items-center gap-2">
                        {audio.caseNumber && (
                          <span className="text-[11px] text-amber-300 font-mono">دعوى: {audio.caseNumber}</span>
                        )}
                        {onDeleteAudioNote && (
                          <button
                            type="button"
                            onClick={() => onDeleteAudioNote(audio.id)}
                            className="p-1.5 rounded-lg text-slate-500 dark:text-slate-400 hover:text-rose-400 hover:bg-rose-500/15 transition-colors cursor-pointer"
                            title="حذف التسجيل الصوتي"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                    {audioSrc ? (
                      <audio controls preload="metadata" src={audioSrc} className="w-full h-9" />
                    ) : (
                      <p className="text-[11px] text-amber-300">
                        المسار المحلي: {audio.filePath || audio.file_path || 'ملف صوتي قيد التحميل'}
                      </p>
                    )}
                    {audio.notes && <p className="text-xs text-slate-500 dark:text-slate-400">{audio.notes}</p>}
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-6 py-4 bg-white/[0.02] border-t border-slate-200/70 dark:border-white/10 flex items-center justify-between">
          <div className="text-xs text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
            <Sparkles className="w-4 h-4 text-amber-400" />
            <span>نظام الحفظ اللحظي الآمن وتفادي التعارض التزامني (Server Timestamp)</span>
          </div>

          <button
            onClick={onClose}
            className="px-4 py-2 rounded-xl bg-white/[0.08] hover:bg-white/[0.14] text-xs font-bold text-slate-900 dark:text-white transition-colors"
          >
            إغلاق النافذة
          </button>
        </div>
      </div>
    </div>
  );
};
