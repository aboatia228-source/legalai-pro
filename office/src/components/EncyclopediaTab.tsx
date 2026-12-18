import { UI } from '../lib/uiText';
import React, { useEffect, useMemo, useState } from 'react';
import { BookOpen, ChevronRight, Library, Search, Sparkles, AlertTriangle, ExternalLink } from 'lucide-react';
import { CaseItem, ExecutionItem, LawyerProfile } from '../types';
import { JudicialCategory } from './JudicialAIStudio';
import { getDocument, listDocuments, searchInLibrary, libraryCounts } from '../lib/judicial/libraryCorpus';
import { isDemoMode } from '../demo/demoMode';
import type { LibraryDoc } from '../lib/judicial/libraryCorpus';

interface Props {
  basePath: string;
  clientsBasePath?: string;
  profile?: LawyerProfile;
  onNavigateSettings: () => void;
  onOpenFolder: (path: string, title: string) => void;
  onOpenAddNoticeModal?: () => void;
  onNavigateNotices?: () => void;
  onNavigateCases?: () => void;
  onNavigateClients?: () => void;
  onAddCase?: (newCase: Partial<CaseItem>) => void;
  onAddNotice?: (newNotice: Partial<ExecutionItem>) => void;
  onNotify?: (msg: string) => void;
  onOpenAIStudio?: (category?: JudicialCategory, draftTitle?: string) => void;
  /** مرجع جاي من رد المستشار: بنفتح الموسوعة على نتيجة البحث عنه على طول. */
  initialQuery?: string;
}

interface LibraryDef {
  id: string;
  title: string;
  desc: string;
  branches: string[];
  needsMapping?: boolean;
  note?: string;
  links?: Array<{ label: string; url: string }>;
}

const LIBRARIES: LibraryDef[] = [
  { id: 'civil', title: 'المدني', desc: 'عرائض ودفوع ومذكرات وعقود الفرع المدني.', branches: ['civil'] },
  { id: 'criminal', title: 'الجنائي', desc: 'عرائض ودفوع ومذكرات الفرع الجنائي.', branches: ['criminal'] },
  { id: 'property', title: 'العقاري', desc: 'مستندات الفرع العقاري.', branches: ['property'] },
  { id: 'personal_status', title: 'الأحوال الشخصية', desc: 'عرائض ودفوع الأحوال الشخصية.', branches: ['personal_status'] },
  { id: 'administrative', title: 'الإداري', desc: 'مستندات الفرع الإداري.', branches: ['administrative'] },
  { id: 'commercial', title: 'التجاري والشركات', desc: 'عقود وعرائض الشركات والتجارة.', branches: ['companies_commercial'] },
  { id: 'labour', title: 'العمالي', desc: 'مستندات الفرع العمالي.', branches: ['labour'] },
  { id: 'cassation', title: 'أحكام محكمة النقض', desc: 'مبادئ دوائر النقض.', branches: [], needsMapping: true, note: 'أحكام النقض مش جوه التطبيق؛ بتتفتح من مصدرها الرسمي على النت، وباقي المكتبة شغالة من غير شبكة.' },
];

const KIND_FILTERS = [
  { id: '', label: 'الكل' },
  { id: 'pleading', label: 'صيغ' },
  { id: 'defence', label: 'دفوع' },
  { id: 'memo', label: 'مذكرات' },
  { id: 'contract', label: 'عقود' },
];

const PAGE = 30;
const BRANCH_LABELS: Record<string, string> = {
  civil: 'مدني', criminal: 'جنائي', property: 'عقاري', personal_status: 'أحوال',
  administrative: 'إداري', companies_commercial: 'تجاري', labour: 'عمالي', unclassified: 'غير مصنف',
};

export const EncyclopediaTab: React.FC<Props> = ({ onOpenAIStudio, initialQuery,
}) => {
  const [libraryId, setLibraryId] = useState<string | null>(null);
  const [kind, setKind] = useState('');
  const [docs, setDocs] = useState<LibraryDoc[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<Array<LibraryDoc & { score: number; snippet: string }>>([]);
  const [doc, setDoc] = useState<LibraryDoc | null>(null);
  const [counts, setCounts] = useState<Record<string, number>>({});

  const library = libraryId ? LIBRARIES.find((l) => l.id === libraryId) : undefined;

  useEffect(() => {
    libraryCounts().then(setCounts).catch(() => setError('ملف المكتبة مش متاح على الجهاز.'));
    if (isDemoMode()) {
      const wanted = new URLSearchParams(window.location.search).get('library');
      const lib = wanted ? LIBRARIES.find((l) => l.id === wanted) : undefined;
      if (lib) void openLibrary(lib);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // مرجع من المستشار → بحث فوري في الموسوعة كلها، والمستخدم يشوف المادة بنفسه.
  useEffect(() => {
    const text = String(initialQuery || '').trim();
    if (text.length < 3) return;
    let cancelled = false;
    setQuery(text); setLibraryId(null); setDoc(null);
    (async () => {
      setLoading(true); setError(null);
      try {
        const hits = await searchInLibrary(text, { branches: [], kinds: [], limit: 25 });
        if (!cancelled) { setResults(hits); if (!hits.length) setError('مفيش مستند فيه الكلمة دي.'); }
      } catch {
        if (!cancelled) setError('ملف المكتبة مش متاح على الجهاز.');
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [initialQuery]);

  const countFor = useMemo(() => (lib: LibraryDef) => {
    if (lib.needsMapping) return null;
    return Object.entries(counts)
      .filter(([key]) => lib.branches.includes(key.split('|')[1]))
      .reduce((sum: number, [, value]) => sum + Number(value), 0);
  }, [counts]);

  const openLibrary = async (lib: LibraryDef) => {
    setLibraryId(lib.id); setDocs([]); setTotal(0); setKind(''); setQuery(''); setResults([]); setDoc(null); setError(null);
    if (lib.needsMapping) return;
    setLoading(true);
    try {
      const page = await listDocuments({ branches: lib.branches, offset: 0, limit: PAGE });
      setDocs(page.documents); setTotal(page.total);
    } catch { setError('ملف المكتبة مش متاح على الجهاز.'); }
    finally { setLoading(false); }
  };

  const applyKind = async (lib: LibraryDef, nextKind: string) => {
    setKind(nextKind); setResults([]); setLoading(true); setError(null);
    try {
      const page = await listDocuments({ branches: lib.branches, kinds: nextKind ? [nextKind] : [], offset: 0, limit: PAGE });
      setDocs(page.documents); setTotal(page.total);
    } catch { setError('ملف المكتبة مش متاح على الجهاز.'); }
    finally { setLoading(false); }
  };

  const loadMore = async (lib: LibraryDef) => {
    setLoading(true);
    try {
      const page = await listDocuments({ branches: lib.branches, kinds: kind ? [kind] : [], offset: docs.length, limit: PAGE });
      setDocs((prev) => [...prev, ...page.documents]); setTotal(page.total);
    } catch { setError('ملف المكتبة مش متاح على الجهاز.'); }
    finally { setLoading(false); }
  };

  const runSearch = async (scope: LibraryDef | undefined) => {
    const text = query.trim();
    if (text.length < 3) return;
    setLoading(true); setError(null);
    try {
      const hits = await searchInLibrary(text, {
        branches: scope ? scope.branches : [],
        kinds: scope && kind ? [kind] : [],
        limit: 25,
      });
      setResults(hits);
      if (!hits.length) setError('مفيش مستند فيه الكلمة دي.');
    } catch { setError('ملف المكتبة مش متاح على الجهاز.'); }
    finally { setLoading(false); }
  };

  const openDoc = async (id: string) => {
    setLoading(true);
    try {
      const found = await getDocument(id);
      if (found) setDoc(found);
    } finally { setLoading(false); }
  };

  const resultRow = (row: LibraryDoc & { snippet?: string }) => (
    <button key={row.id} onClick={() => void openDoc(row.id)}
            className="w-full text-right rounded-xl border border-slate-200 dark:border-white/10 p-3 cursor-pointer hover:border-amber-400/60">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[11px] font-bold text-slate-800 dark:text-slate-100 line-clamp-1">{row.citation || row.lawTitle}</span>
        <span className="text-[10px] text-slate-500 dark:text-slate-400 shrink-0">{BRANCH_LABELS[row.branch] || row.branch}</span>
      </div>
      <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-1 leading-6 line-clamp-3">{row.snippet || row.text.slice(0, 160)}</div>
    </button>
  );

  // ---------- reader ----------
  if (doc) {
    return (
      <div className="min-h-full flex flex-col p-4 sm:p-5 liquid-glass liquid-glass-card rounded-2xl gap-3 border border-slate-200/70 dark:border-white/10 shadow-xl">
        <button onClick={() => setDoc(null)} className="self-start flex items-center gap-1 text-xs font-bold text-amber-600 dark:text-amber-300 cursor-pointer">
          <ChevronRight className="w-4 h-4" /> رجوع
        </button>
        <h3 className="text-sm font-black text-slate-800 dark:text-slate-100">{doc.citation || doc.lawTitle}</h3>
        <p className="text-[11px] text-slate-500 dark:text-slate-400">{BRANCH_LABELS[doc.branch] || doc.branch} · {doc.kind}</p>
        <p className="text-[13px] leading-7 whitespace-pre-wrap text-slate-800 dark:text-slate-200">{doc.text}</p>
        {doc.source && (
          <span className="text-[10px] text-slate-400 dark:text-slate-500 break-all">{doc.source}</span>
        )}
      </div>
    );
  }

  // ---------- branch view ----------
  if (library) {
    return (
      <div className="min-h-full flex flex-col p-4 sm:p-5 liquid-glass liquid-glass-card rounded-2xl gap-3 border border-slate-200/70 dark:border-white/10 shadow-xl">
        <div className="flex items-center justify-between gap-2">
          <button onClick={() => { setLibraryId(null); setResults([]); setQuery(''); setError(null); }}
                  className="flex items-center gap-1 text-xs font-bold text-amber-600 dark:text-amber-300 cursor-pointer">
            <ChevronRight className="w-4 h-4" /> المكتبات
          </button>
          <h3 className="text-sm font-black text-slate-800 dark:text-slate-100">{library.title}</h3>
        </div>

        {library.needsMapping ? (
          <div className="rounded-xl border border-amber-400/40 bg-amber-500/5 p-4 text-xs leading-7 text-slate-700 dark:text-slate-200">{library.note}</div>
        ) : (
          <>
            <div className="flex gap-2">
              <div className="relative flex-1">
                <Search className="w-4 h-4 absolute right-3 top-1/2 -translate-y-1/2 text-slate-400" />
                <input value={query} onChange={(e) => setQuery(e.target.value)}
                       onKeyDown={(e) => { if (e.key === 'Enter') void runSearch(library); }}
                       placeholder={`ابحث داخل ${library.title}…`}
                       className="w-full rounded-xl border border-slate-200 dark:border-white/10 bg-white/70 dark:bg-white/5 pr-9 pl-3 py-2 text-xs text-slate-800 dark:text-slate-100" />
              </div>
              <button onClick={() => void runSearch(library)} className="px-3 rounded-xl bg-amber-500 text-slate-950 text-xs font-black cursor-pointer">بحث</button>
            </div>

            <div className="flex flex-wrap gap-1.5">
              {KIND_FILTERS.map((filter) => (
                <button key={filter.id || 'all'} onClick={() => void applyKind(library, filter.id)}
                        className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border cursor-pointer ${
                          kind === filter.id ? 'bg-amber-500 text-slate-950 border-amber-400' : 'border-slate-200 dark:border-white/10 text-slate-600 dark:text-slate-300'
                        }`}>{filter.label}</button>
              ))}
            </div>

            {error && (
              <div className="flex items-start gap-2 rounded-xl border border-amber-400/40 bg-amber-500/5 p-3 text-[11px] text-slate-700 dark:text-slate-200">
                <AlertTriangle className="w-4 h-4 text-amber-500 shrink-0" /><span>{error}</span>
              </div>
            )}

            <div className="space-y-2">
              {(results.length ? results : docs).map(resultRow)}
            </div>

            {loading && <p className="text-[11px] text-slate-500 dark:text-slate-400">جاري التحميل…</p>}
            {!loading && !results.length && docs.length < total && (
              <button onClick={() => void loadMore(library)}
                      className="w-full rounded-xl border border-amber-400/40 text-amber-600 dark:text-amber-300 text-[11px] font-bold py-2 cursor-pointer">
                المزيد ({docs.length} من {total})
              </button>
            )}
          </>
        )}
      </div>
    );
  }

  // ---------- libraries + global search ----------
  return (
    <div className="min-h-full flex flex-col">
      <div className="p-4 sm:p-5 liquid-glass liquid-glass-card rounded-2xl gap-4 border border-slate-200/70 dark:border-white/10 shadow-xl min-h-full flex flex-col">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h3 className="text-base font-bold text-slate-800 dark:text-slate-100 flex items-center gap-2">
              <BookOpen className="w-5 h-5 text-amber-500" />
              <span>المكتبة القانونية</span>
            </h3>
            <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
              المستندات جوه التطبيق. افتح، اقرأ، وابحث من غير شبكة.
            </p>
          </div>
          <button onClick={() => onOpenAIStudio?.('civil', UI.t17)}
                  className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-gradient-to-r from-amber-500 to-amber-600 text-slate-950 text-xs font-black shadow-md shadow-amber-500/25 cursor-pointer active:scale-95 self-start">
            <Sparkles className="w-4 h-4" /><span>صياغة عريضة (AI)</span>
          </button>
        </div>

        <div className="flex gap-2">
          <div className="relative flex-1">
            <Search className="w-4 h-4 absolute right-3 top-1/2 -translate-y-1/2 text-slate-400" />
            <input value={query} onChange={(e) => setQuery(e.target.value)}
                   onKeyDown={(e) => { if (e.key === 'Enter') void runSearch(undefined); }}
                   placeholder="ابحث في كل المكتبة…"
                   className="w-full rounded-xl border border-slate-200 dark:border-white/10 bg-white/70 dark:bg-white/5 pr-9 pl-3 py-2 text-xs text-slate-800 dark:text-slate-100" />
          </div>
          <button onClick={() => void runSearch(undefined)} className="px-3 rounded-xl bg-amber-500 text-slate-950 text-xs font-black cursor-pointer">بحث</button>
        </div>

        {error && (
          <div className="flex items-start gap-2 rounded-xl border border-amber-400/40 bg-amber-500/5 p-3 text-[11px] text-slate-700 dark:text-slate-200">
            <AlertTriangle className="w-4 h-4 text-amber-500 shrink-0" /><span>{error}</span>
          </div>
        )}

        {results.length > 0 ? (
          <div className="space-y-2">{results.map(resultRow)}</div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2.5 content-start">
            {LIBRARIES.map((lib) => {
              const count = countFor(lib);
              return (
                <button key={lib.id} onClick={() => void openLibrary(lib)}
                        className="text-right p-3.5 rounded-xl border border-slate-200/70 dark:border-white/10 liquid-glass hover:border-amber-400/60 transition-all cursor-pointer flex flex-col gap-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <h4 className="font-bold text-xs sm:text-sm text-slate-800 dark:text-slate-100 flex items-center gap-1.5">
                      <Library className="w-4 h-4 text-amber-500 shrink-0" />{lib.title}
                    </h4>
                    <span className="text-[10px] text-slate-500 dark:text-slate-400 shrink-0">
                      {lib.needsMapping ? 'روابط' : count === null ? '' : `${count} مستند`}
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed line-clamp-2">{lib.desc}</p>
                </button>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};

export default EncyclopediaTab;
