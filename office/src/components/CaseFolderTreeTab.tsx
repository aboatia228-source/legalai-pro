import { useCallback, useEffect, useMemo, useState } from 'react';
import { FolderTree, RefreshCw, FileWarning, GitMerge, FilePlus2, Loader2 } from 'lucide-react';
import type { Client } from '../types';

/**
 * شاشة شجرة ملفات القضايا: بتعرض اللي على القرص فعلاً — الموكل ← الخصم ←
 * القضية ← المستندات — مش اللي في السجلات بس. ومعاها تقرير الترحيل
 * (القضايا المكرّرة) وتقرير الانحراف (ملفات على القرص مش مسجّلة، أو سجلات
 * ملفها مش موجود)، وتسجيل الملف اللي المستخدم حاطه بإيده.
 *
 * كل النداءات للقراءة فقط، ما عدا تسجيل ملف — ده بيكتب سجل مستند،
 * والملف نفسه ما بيتحركش ولا بيتمسح.
 */

interface TreeFile {
  name: string;
  relPath: string;
  sizeBytes: number;
  modifiedAt: string;
}

interface TreeCase {
  caseNo: string;
  dirName: string;
  relPath: string;
  files: TreeFile[];
  subFolders: { name: string; fileCount: number }[];
}

interface TreeOpponent {
  name: string;
  relPath: string;
  cases: TreeCase[];
  fileCount: number;
}

interface TreeClient {
  name: string;
  relPath: string;
  opponents: TreeOpponent[];
  sharedCases: TreeCase[];
  hasSharedFolder: boolean;
}

interface MigrationMove {
  clientName: string;
  caseNo: string;
  kind: 'to-shared' | 'keep-one' | 'needs-decision';
  copies: { opponent: string; fileCount: number; relPath: string; files: string[] }[];
  targetFolder: string;
  targetPath: string;
  keepOpponent: string;
  removeOpponents: string[];
  opponentCount: number;
  reason: string;
}

interface MigrationReport {
  clientCount: number;
  opponentCount: number;
  caseCount: number;
  fileCount: number;
  toShared: MigrationMove[];
  keepOne: MigrationMove[];
  needsDecision: MigrationMove[];
  notes: string[];
}

interface OpponentCandidate {
  id: string;
  name: string;
  fileNo: number;
  caseCount: number;
}

interface OpponentGroup {
  matchKey: string;
  variants: OpponentCandidate[];
  proposedKeeperId: string;
  proposedKeeperName: string;
  differences: string[];
}

interface OpponentReport {
  spellingGroups: OpponentGroup[];
  needDecision: { variants: OpponentCandidate[]; note: string }[];
  totals: { records: number; spellingGroups: number; needDecision: number };
  notes: string[];
}

interface DriftReport {
  unregisteredFiles: { clientName: string; opponent: string; caseNo: string; relPath: string }[];
  missingFiles: { clientName: string; caseNo: string; fileName: string; documentId: string }[];
  diskFileCount: number;
  registeredDocumentCount: number;
  notes: string[];
}

interface Props {
  clients: Client[];
  clientsBasePath?: string;
  /** الوصول من شاشة القضايا: بيفتح الموكل ده على طول. */
  initialClient?: string;
  initialCaseNo?: string;
  onBack?: () => void;
  onNotify?: (message: string, type?: 'success' | 'error' | 'info') => void;
}

const formatBytes = (n: number) => {
  if (!n) return '0';
  if (n < 1024) return `${n} بايت`;
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} ك.ب`;
  return `${(n / (1024 * 1024)).toFixed(1)} م.ب`;
};

export function CaseFolderTreeTab({ clients, clientsBasePath, initialClient, initialCaseNo, onBack, onNotify }: Props) {
  const baseRoot = String(clientsBasePath || '').trim();
  const [tree, setTree] = useState<TreeClient[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [migration, setMigration] = useState<MigrationReport | null>(null);
  const [drift, setDrift] = useState<DriftReport | null>(null);
  const [busyPanel, setBusyPanel] = useState<'' | 'tree' | 'migration' | 'drift' | 'opponents'>('');
  const [openClient, setOpenClient] = useState<string>(String(initialClient || ''));
  const [openOpponent, setOpenOpponent] = useState<string>('');
  const [registering, setRegistering] = useState('');
  const [opponents, setOpponents] = useState<OpponentReport | null>(null);
  const [merging, setMerging] = useState('');

  const post = useCallback(async (url: string, body: Record<string, unknown>) => {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || data?.success === false) {
      throw new Error(String(data?.message || data?.error || 'الطلب ما نجحش'));
    }
    return data;
  }, []);

  const loadTree = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const data = await post('/api/folders/tree', { baseRoot });
      setTree(Array.isArray(data.clients) ? data.clients : []);
    } catch (err: any) {
      setError(err?.message || 'مش قادر أقرا مجلدات المكتب');
      setTree([]);
    } finally {
      setLoading(false);
    }
  }, [baseRoot, post]);

  useEffect(() => {
    void loadTree();
  }, [loadTree]);

  const totals = useMemo(() => {
    let opponents = 0;
    let cases = 0;
    let files = 0;
    tree.forEach((c) => {
      opponents += c.opponents.length;
      c.opponents.forEach((o) => {
        cases += o.cases.length;
        files += o.fileCount;
      });
      cases += c.sharedCases.length;
      files += c.sharedCases.reduce((n, cs) => n + cs.files.length, 0);
    });
    return { clients: tree.length, opponents, cases, files };
  }, [tree]);

  const showMigration = async () => {
    setBusyPanel('migration');
    try {
      const data = await post('/api/folders/migration-report', { baseRoot });
      setMigration(data.report || null);
      setDrift(null);
    } catch (err: any) {
      onNotify?.(err?.message || 'تقرير الترحيل ما اشتغلش', 'error');
    } finally {
      setBusyPanel('');
    }
  };

  const showDrift = async () => {
    setBusyPanel('drift');
    try {
      const data = await post('/api/folders/drift-report', { baseRoot });
      setDrift(data.report || null);
      setMigration(null);
    } catch (err: any) {
      onNotify?.(err?.message || 'تقرير الانحراف ما اشتغلش', 'error');
    } finally {
      setBusyPanel('');
    }
  };

  const registerFile = async (row: DriftReport['unregisteredFiles'][number]) => {
    const key = `${row.clientName}|${row.relPath}`;
    setRegistering(key);
    try {
      await post('/api/folders/register-file', {
        baseRoot,
        clientName: row.clientName,
        opponent: row.opponent,
        caseNo: row.caseNo,
        relPath: row.relPath,
      });
      onNotify?.(`اتسجّل: ${row.relPath.split('/').pop()}`, 'success');
      await showDrift();
    } catch (err: any) {
      onNotify?.(err?.message || 'التسجيل ما نجحش', 'error');
    } finally {
      setRegistering('');
    }
  };

  const showOpponents = async () => {
    setBusyPanel('opponents');
    try {
      const res = await fetch('/api/opponents/merge-candidates');
      const data = await res.json().catch(() => ({}));
      if (!res.ok || data?.success === false) throw new Error(String(data?.message || 'التقرير ما اشتغلش'));
      setOpponents(data.report || null);
    } catch (err: any) {
      onNotify?.(err?.message || 'تقرير أسماء الخصوم ما اشتغلش', 'error');
    } finally {
      setBusyPanel('');
    }
  };

  const mergeGroup = async (ids: string[]) => {
    const key = ids.join('|');
    setMerging(key);
    try {
      const res = await fetch('/api/opponents/merge', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ids }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || data?.success === false) throw new Error(String(data?.message || 'الدمج ما نجحش'));
      onNotify?.('اتدمجت المجموعة — والاسم التاني محفوظ كاسم بديل', 'success');
      await showOpponents();
    } catch (err: any) {
      onNotify?.(err?.message || 'الدمج ما نجحش', 'error');
    } finally {
      setMerging('');
    }
  };

  const knownClients = useMemo(() => new Set(clients.map((c) => String(c.name || '').trim())), [clients]);

  return (
    <div className="space-y-4" dir="rtl">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          {onBack && (
            <button
              type="button"
              onClick={onBack}
              className="rounded-lg border border-slate-300 px-2 py-1 text-xs dark:border-slate-600"
            >
              رجوع للقضايا
            </button>
          )}
          <FolderTree className="h-5 w-5 text-emerald-500" />
          <h2 className="text-lg font-bold">شجرة ملفات القضايا</h2>
          {initialCaseNo && <span className="text-xs text-slate-500">قضية {initialCaseNo}</span>}
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => void loadTree()}
            className="flex items-center gap-1 rounded-lg border border-slate-300 px-3 py-1.5 text-sm dark:border-slate-600"
          >
            {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}
            تحديث الشجرة
          </button>
          <button
            type="button"
            onClick={() => void showMigration()}
            className="flex items-center gap-1 rounded-lg border border-amber-400 px-3 py-1.5 text-sm text-amber-700 dark:text-amber-300"
          >
            {busyPanel === 'migration' ? <Loader2 className="h-4 w-4 animate-spin" /> : <GitMerge className="h-4 w-4" />}
            تقرير الترحيل
          </button>
          <button
            type="button"
            onClick={() => void showOpponents()}
            className="flex items-center gap-1 rounded-lg border border-slate-400 px-3 py-1.5 text-sm"
          >
            {busyPanel === 'opponents' ? <Loader2 className="h-4 w-4 animate-spin" /> : <GitMerge className="h-4 w-4" />}
            أسماء الخصوم المتشابهة
          </button>
          <button
            type="button"
            onClick={() => void showDrift()}
            className="flex items-center gap-1 rounded-lg border border-rose-400 px-3 py-1.5 text-sm text-rose-700 dark:text-rose-300"
          >
            {busyPanel === 'drift' ? <Loader2 className="h-4 w-4 animate-spin" /> : <FileWarning className="h-4 w-4" />}
            تقرير الانحراف
          </button>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {[
          { label: 'الموكلون', value: totals.clients },
          { label: 'الخصوم', value: totals.opponents },
          { label: 'القضايا', value: totals.cases },
          { label: 'الملفات', value: totals.files },
        ].map((box) => (
          <div key={box.label} className="rounded-xl border border-slate-200 p-3 text-center dark:border-slate-700">
            <div className="text-xl font-bold">{box.value}</div>
            <div className="text-xs text-slate-500">{box.label}</div>
          </div>
        ))}
      </div>

      {error && (
        <div className="rounded-xl border border-rose-300 bg-rose-50 p-3 text-sm text-rose-800 dark:bg-rose-950 dark:text-rose-200">
          {error}
        </div>
      )}

      {!error && !loading && tree.length === 0 && (
        <div className="rounded-xl border border-slate-200 p-4 text-sm text-slate-600 dark:border-slate-700 dark:text-slate-300">
          مفيش مجلدات موكلين على الجهاز في المسار: {baseRoot || 'المسار الافتراضي'}.
        </div>
      )}

      <div className="space-y-2">
        {tree.map((client) => (
          <div key={client.name} className="rounded-xl border border-slate-200 dark:border-slate-700">
            <button
              type="button"
              onClick={() => setOpenClient(openClient === client.name ? '' : client.name)}
              className="flex w-full items-center justify-between px-3 py-2 text-sm font-bold"
            >
              <span className="flex items-center gap-2">
                {client.name}
                {!knownClients.has(client.name) && (
                  <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[11px] font-normal text-amber-800">
                    مجلد مش مسجّل كموكل
                  </span>
                )}
              </span>
              <span className="text-xs font-normal text-slate-500">
                {client.opponents.length} خصم — {client.opponents.reduce((n, o) => n + o.fileCount, 0)} ملف
              </span>
            </button>
            {openClient === client.name && (
              <div className="space-y-2 border-t border-slate-200 p-2 dark:border-slate-700">
                {client.opponents.map((opp) => {
                  const key = `${client.name}/${opp.name}`;
                  return (
                    <div key={key} className="rounded-lg bg-slate-50 p-2 dark:bg-slate-800/40">
                      <button
                        type="button"
                        onClick={() => setOpenOpponent(openOpponent === key ? '' : key)}
                        className="flex w-full items-center justify-between text-sm"
                      >
                        <span className="font-semibold">{opp.name}</span>
                        <span className="text-xs text-slate-500">{`${opp.cases.length} قضية — ${opp.fileCount} ملف`}</span>
                      </button>
                      {openOpponent === key && opp.cases.length > 0 && (
                        <div className="mt-2 space-y-1">
                          {opp.cases.map((cs) => (
                            <div key={cs.dirName} className="rounded border border-slate-200 p-2 text-xs dark:border-slate-700">
                              <div className="font-semibold">
                                قضية {cs.caseNo || 'بدون رقم'} — {cs.files.length} ملف
                              </div>
                              <div className="mt-1 flex flex-wrap gap-2">
                                {cs.subFolders.map((sf) => (
                                  <span key={sf.name} className="rounded bg-white px-1.5 py-0.5 text-[11px] dark:bg-slate-900">
                                    {sf.name}: {sf.fileCount}
                                  </span>
                                ))}
                              </div>
                              {cs.files.length > 0 && (
                                <ul className="mt-1 space-y-0.5">
                                  {cs.files.slice(0, 40).map((f) => (
                                    <li key={f.relPath} className="flex justify-between text-[11px] text-slate-600 dark:text-slate-300">
                                      <span>{f.name}</span>
                                      <span className="text-slate-400">{formatBytes(f.sizeBytes)}</span>
                                    </li>
                                  ))}
                                  {cs.files.length > 40 && (
                                    <li className="text-[11px] text-slate-400">و{cs.files.length - 40} ملف كمان</li>
                                  )}
                                </ul>
                              )}
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })}
                {client.hasSharedFolder && (
                  <div className="rounded-lg bg-amber-50 p-2 dark:bg-amber-950/30">
                    <div className="text-sm font-semibold">قضايا الخصوم المشتركة</div>
                    <div className="text-xs text-slate-600 dark:text-slate-300">
                      {client.sharedCases.length} قضية بأكتر من خصم — مكانها هنا وبس، ومش في مجلد أي خصم.
                    </div>
                    <div className="mt-1 space-y-1">
                      {client.sharedCases.map((cs) => (
                        <div key={cs.dirName} className="rounded border border-amber-200 p-2 text-[11px] dark:border-amber-800">
                          <span className="font-semibold">قضية {cs.caseNo || 'بدون رقم'}</span> — {cs.files.length} ملف
                        </div>
                      ))}
                    </div>
                  </div>
                )}
                {client.opponents.length === 0 && <div className="text-xs text-slate-500">مفيش خصوم في المجلد ده.</div>}
              </div>
            )}
          </div>
        ))}
      </div>

      {migration && (
        <div className="rounded-xl border border-amber-300 bg-amber-50/60 p-3 dark:bg-amber-950/30">
          <h3 className="mb-2 text-sm font-bold">تقرير الترحيل</h3>
          <div className="mb-2 grid grid-cols-2 gap-2 text-xs sm:grid-cols-4">
            <div>موكلون: {migration.clientCount}</div>
            <div>خصوم: {migration.opponentCount}</div>
            <div>قضايا: {migration.caseCount}</div>
            <div>ملفات: {migration.fileCount}</div>
          </div>
          {migration.toShared.length + migration.keepOne.length + migration.needsDecision.length === 0 ? (
            <div className="text-sm">مفيش قضايا مكرّرة في أكتر من مجلد خصم.</div>
          ) : (
            <div className="space-y-3">
              {migration.toShared.length > 0 && (
                <div>
                  <div className="mb-1 text-xs font-bold">قضايا لها أكتر من خصم — هتتنقل لـ«قضايا الخصوم المشتركة»</div>
                  {migration.toShared.map((mv) => (
                    <div key={`shared-${mv.clientName}-${mv.caseNo}`} className="rounded-lg bg-white p-2 text-xs dark:bg-slate-900">
                      <div className="font-semibold">{mv.clientName} — قضية {mv.caseNo} ({mv.opponentCount} خصوم)</div>
                      <div>موجودة في: {mv.copies.map((c) => `${c.opponent} (${c.fileCount} ملف)`).join('، ')}</div>
                      <div className="text-emerald-700 dark:text-emerald-300">هتتنقل لـ: {mv.targetPath}</div>
                    </div>
                  ))}
                </div>
              )}

              {migration.keepOne.length > 0 && (
                <div>
                  <div className="mb-1 text-xs font-bold">قضية بخصم واحد مكرّرة بنفس المحتوى — نسخة واحدة تفضل والباقي يتشال</div>
                  {migration.keepOne.map((mv) => (
                    <div key={`keep-${mv.clientName}-${mv.caseNo}`} className="rounded-lg bg-white p-2 text-xs dark:bg-slate-900">
                      <div className="font-semibold">{mv.clientName} — قضية {mv.caseNo} (خصم واحد)</div>
                      <div className="text-emerald-700 dark:text-emerald-300">تفضل في: {mv.keepOpponent}</div>
                      {mv.removeOpponents.length > 0 && <div className="text-rose-700 dark:text-rose-300">تتشال من: {mv.removeOpponents.join('، ')}</div>}
                    </div>
                  ))}
                </div>
              )}

              {migration.needsDecision.length > 0 && (
                <div>
                  <div className="mb-1 text-xs font-bold">محتاج قرارك — النسخ مختلفة أو القضية مش في السجلات</div>
                  {migration.needsDecision.map((mv) => (
                    <div key={`decide-${mv.clientName}-${mv.caseNo}`} className="rounded-lg bg-white p-2 text-xs dark:bg-slate-900">
                      <div className="font-semibold">{mv.clientName} — قضية {mv.caseNo}</div>
                      <div className="text-slate-600 dark:text-slate-300">{mv.reason}</div>
                      {mv.copies.map((c) => (
                        <div key={c.opponent} className="mt-1 rounded border border-slate-200 p-1 dark:border-slate-700">
                          <span className="font-semibold">{c.opponent}</span> — {c.fileCount} ملف
                          {c.files.length > 0 && <div className="text-[10px] text-slate-500">{c.files.slice(0, 8).join('، ')}{c.files.length > 8 ? '…' : ''}</div>}
                        </div>
                      ))}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
          <ul className="mt-2 list-disc pr-4 text-[11px] text-slate-600 dark:text-slate-300">
            {migration.notes.map((n) => (
              <li key={n}>{n}</li>
            ))}
          </ul>
        </div>
      )}

      {opponents && (
        <div className="rounded-xl border border-slate-300 bg-slate-50/60 p-3 dark:bg-slate-900/40">
          <h3 className="mb-1 text-sm font-bold">أسماء الخصوم المتشابهة</h3>
          <div className="mb-2 text-xs text-slate-600 dark:text-slate-300">
            مفيش دمج بيحصل لوحده. كل مجموعة بتتعرض بأسمائها وأرقامها وعدد قضاياها، والدمج بعد موافقتك بس، والاسم التاني بيتحفظ كاسم بديل ويمكن فك الدمج.
          </div>
          {opponents.spellingGroups.length === 0 && opponents.needDecision.length === 0 && (
            <div className="text-sm">مفيش أسماء خصوم متشابهة.</div>
          )}
          {opponents.spellingGroups.map((g) => (
            <div key={g.matchKey} className="mb-2 rounded-lg bg-white p-2 text-xs dark:bg-slate-900">
              <div className="font-semibold">نفس الاسم مكتوب بشكل مختلف</div>
              <div className="mt-1 space-y-0.5">
                {g.variants.map((v) => (
                  <div key={v.id} className="flex justify-between">
                    <span>{v.name}</span>
                    <span className="text-slate-500">رقم الملف {v.fileNo} — {v.caseCount} قضية</span>
                  </div>
                ))}
              </div>
              <div className="mt-1 text-slate-600 dark:text-slate-300">المقترح: يفضل «{g.proposedKeeperName}»</div>
              <button
                type="button"
                onClick={() => void mergeGroup(g.variants.map((v) => v.id))}
                className="mt-1 flex items-center gap-1 rounded border border-emerald-400 px-2 py-0.5 text-emerald-700 dark:text-emerald-300"
              >
                {merging === g.variants.map((v) => v.id).join('|') ? <Loader2 className="h-3 w-3 animate-spin" /> : <GitMerge className="h-3 w-3" />}
                ادمج المجموعة
              </button>
            </div>
          ))}
          {opponents.needDecision.length > 0 && (
            <div className="mt-2">
              <div className="mb-1 text-xs font-bold">محتاج قرارك</div>
              {opponents.needDecision.map((pair) => (
                <div key={pair.variants.map((v) => v.id).join('|')} className="mb-1 rounded bg-white p-2 text-[11px] dark:bg-slate-900">
                  <div>{pair.variants.map((v) => `${v.name} (رقم ${v.fileNo}، ${v.caseCount} قضية)`).join('  ↔  ')}</div>
                  <div className="text-slate-500">{pair.note}</div>
                </div>
              ))}
            </div>
          )}
          <ul className="mt-2 list-disc pr-4 text-[11px] text-slate-600 dark:text-slate-300">
            {opponents.notes.map((n) => (
              <li key={n}>{n}</li>
            ))}
          </ul>
        </div>
      )}

      {drift && (
        <div className="rounded-xl border border-rose-300 bg-rose-50/60 p-3 dark:bg-rose-950/30">
          <h3 className="mb-2 text-sm font-bold">تقرير الانحراف</h3>
          <div className="mb-2 text-xs">
            ملفات على القرص: {drift.diskFileCount} — سجلات مستندات: {drift.registeredDocumentCount}
          </div>
          <div className="mb-1 text-xs font-semibold">ملفات على القرص مش مسجّلة ({drift.unregisteredFiles.length})</div>
          {drift.unregisteredFiles.length === 0 ? (
            <div className="text-sm">كل الملفات اللي على القرص مسجّلة.</div>
          ) : (
            <div className="max-h-64 space-y-1 overflow-auto">
              {drift.unregisteredFiles.map((row) => {
                const key = `${row.clientName}|${row.relPath}`;
                return (
                  <div key={key} className="flex items-center justify-between gap-2 rounded bg-white px-2 py-1 text-[11px] dark:bg-slate-900">
                    <span>
                      {row.clientName} / {row.opponent} / قضية {row.caseNo || 'بدون رقم'} — {row.relPath}
                    </span>
                    <button
                      type="button"
                      onClick={() => void registerFile(row)}
                      className="flex shrink-0 items-center gap-1 rounded border border-emerald-400 px-2 py-0.5 text-emerald-700 dark:text-emerald-300"
                    >
                      {registering === key ? <Loader2 className="h-3 w-3 animate-spin" /> : <FilePlus2 className="h-3 w-3" />}
                      سجّل الملف
                    </button>
                  </div>
                );
              })}
            </div>
          )}
          <div className="mt-2 mb-1 text-xs font-semibold">سجلات ملفها مش موجود على القرص ({drift.missingFiles.length})</div>
          {drift.missingFiles.length === 0 ? (
            <div className="text-sm">مفيش سجلات فاقدة ملفها.</div>
          ) : (
            <div className="max-h-40 space-y-1 overflow-auto">
              {drift.missingFiles.map((row) => (
                <div key={row.documentId} className="rounded bg-white px-2 py-1 text-[11px] dark:bg-slate-900">
                  {row.clientName} / قضية {row.caseNo || 'بدون رقم'} — {row.fileName}
                </div>
              ))}
            </div>
          )}
          <ul className="mt-2 list-disc pr-4 text-[11px] text-slate-600 dark:text-slate-300">
            {drift.notes.map((n) => (
              <li key={n}>{n}</li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

export default CaseFolderTreeTab;
