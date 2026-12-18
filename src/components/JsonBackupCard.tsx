import { useEffect, useState, type ChangeEvent } from 'react';
import { Download, HardDriveDownload, FolderOpen, Upload } from 'lucide-react';
import { formatDateTime, formatNumber } from '../lib/format';
import { chooseBackupDirectory, createLocalBackup, fetchMeshConfig, listLocalBackups, openBackupDirectory } from '../lib/meshLinkClient';
import type { LocalBackupInfo } from '../types';

/**
 * النسخة السريعة (JSON) على شاشة النسخ الاحتياطي نفسها.
 *
 * دي النسخة اللي بتتعمل في ثانية وبتشتغل من زمان: فيها بيانات المكتب كلها
 * (الموكلين، القضايا، الجلسات، المالية) ومستندات السكانر مش جوّاها. النسخة
 * الكاملة المشفرة اللي تحت هي اللي بتحمل المستندات.
 */
const box = 'rounded-xl border border-slate-200 bg-slate-50 p-4 space-y-3 dark:border-white/10 dark:bg-slate-900';
const cta = 'rounded-lg border border-amber-400/60 bg-amber-100 px-3 py-2 text-xs font-bold text-amber-950 hover:bg-amber-200 disabled:opacity-50 dark:bg-amber-500/15 dark:text-amber-100';
const quiet = 'rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-50 dark:border-white/20 dark:bg-slate-800 dark:text-slate-100';
const detail = 'text-xs text-slate-600 dark:text-slate-300';

function size(bytes: number) {
  if (!bytes) return '';
  // الأرقام جوّه جملة عربية بتتقلب بصريًا، فبنحطها بين علامتي عزل LTR (U+2066/U+2069)
  // عشان «112.5 ميجابايت · 118,000,000 بايت» تتقرا صح.
  // رقم واحد لكل حجم، بالكيلو للملفات الصغيرة والميجا للكبيرة، عشان ما يبقاش
  // لنفس الملف رقمين مختلفين على الشاشة.
  const value = bytes < 1048576 ? bytes / 1024 : bytes / 1048576;
  const unit = bytes < 1048576 ? 'كيلوبايت' : 'ميجابايت';
  return `\u2066${formatNumber(value, 1)}\u2069 ${unit}`;
}
// التاريخ بيتنسّق بـ formatDateTime، مش formatNumber: formatNumber بياخد رقم،
// ولو ادّيته Date بيقرا أرقام نص التاريخ ويطلع رقم ملخبط.
// رسالة الخطأ بتيجي أحيانًا ومعاها كود إنجليزي في أولها؛ الشاشة بتعرض الكلام بس.
function clean(message: string) {
  return message.replace(/^[A-Z][A-Z_]+:\s*/, '').replace(/^Error invoking remote method [^:]*: (Error: )?/, '');
}
function when(iso?: string) {
  const time = Date.parse(iso || '');
  return Number.isFinite(time) ? formatDateTime(new Date(time)) : 'لسه مفيش';
}

export function JsonBackupCard({ onBeforeCreateBackup, onExport, onImport, onNotify, initialBackups, initialFolder }: {
  onBeforeCreateBackup?: () => Promise<unknown> | unknown;
  onExport?: () => void;
  onImport?: (event: ChangeEvent<HTMLInputElement>) => void;
  onNotify?: (message: string) => void;
  initialBackups?: LocalBackupInfo[];
  initialFolder?: string;
}) {
  const [backups, setBackups] = useState<LocalBackupInfo[]>(initialBackups || []);
  const [folder, setFolder] = useState(initialFolder || '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const refresh = () => {
    void listLocalBackups().then((rows) => setBackups(rows)).catch(() => setBackups([]));
    void fetchMeshConfig().then((result) => setFolder(result.config?.backupDirectory || '')).catch(() => {});
  };
  useEffect(refresh, []);
  const latest = backups[0];

  const create = async () => {
    setBusy(true); setError('');
    try {
      await onBeforeCreateBackup?.();
      const result = await createLocalBackup('manual');
      if (!result.success) throw new Error(result.error || 'تعذر إنشاء النسخة السريعة');
      onNotify?.(`تم إنشاء النسخة السريعة: ${result.fileName}`);
      refresh();
    } catch (e) { setError(clean(String((e as Error).message))); }
    finally { setBusy(false); }
  };
  const pickFolder = async () => {
    setBusy(true); setError('');
    try {
      const chosen = await chooseBackupDirectory();
      if (!chosen) return;
      refresh();
      onNotify?.('تم اختيار مجلد النسخ السريعة.');
    } catch (e) { setError(String((e as Error).message)); }
    finally { setBusy(false); }
  };
  return <section className={`${box} text-slate-900 dark:text-slate-100`} dir="rtl">
    <header className="space-y-1">
      <h4 className="flex items-center gap-2 font-bold"><HardDriveDownload className="size-4 text-emerald-600" />النسخة السريعة (JSON)</h4>
      <p className={detail}>بتتعمل في ثانية، وبتشمل بيانات المكتب: الموكلين والقضايا والجلسات والحركات المالية وإعدادات المكتب. مستندات السكانر مش جوّاها؛ دي بتيجي من النسخة الكاملة المشفرة تحت.</p>
    </header>
    {folder
      ? <p className="break-all text-xs" dir="ltr">{folder}</p>
      : <p className="rounded-lg border border-amber-400/70 bg-amber-50 p-2 text-xs font-semibold text-amber-950 dark:bg-amber-950/40 dark:text-amber-100">مفيش مجلد مختار، فمفيش نسخة سريعة بتتعمل. اختار نفس مجلد النسخة الكاملة، أو مجلد تاني لو عايزهم منفصلين.</p>}
    <p className={detail}>آخر نسخة سريعة: {when(latest?.createdAt)}{latest?.sizeBytes ? ` · ${size(latest.sizeBytes)}` : ''}</p>
    {latest?.counts && <p className={detail}>{formatNumber(latest.counts.clients)} موكل · {formatNumber(latest.counts.cases)} قضية · {formatNumber(latest.counts.sessions)} جلسة</p>}
    <p className={detail}>بنحتفظ بآخر نسختين، والأقدم بيتحذف تلقائيًا.</p>
    <div className="flex flex-wrap gap-2">
      <button type="button" className={cta} disabled={busy || !folder} onClick={() => void create()}>اعمل نسخة سريعة دلوقتي</button>
      <button type="button" className={folder ? quiet : cta} disabled={busy} onClick={() => void pickFolder()}><FolderOpen className="ms-1 inline size-4" /> {folder ? 'تغيير المجلد' : 'اختار مجلد النسخة السريعة'}</button>
      <button type="button" className={quiet} disabled={busy} onClick={() => void openBackupDirectory()}>فتح المجلد</button>
      {onExport && <button type="button" className={quiet} disabled={busy} onClick={onExport}><Download className="ms-1 inline size-4" /> تصدير JSON</button>}
      {onImport && <label className={`${quiet} cursor-pointer`}><Upload className="ms-1 inline size-4" /> استيراد JSON<input type="file" accept=".json,application/json" className="hidden" onChange={onImport} /></label>}
    </div>
    {error && <p className="text-xs text-red-700 dark:text-red-300" role="status">{error}</p>}
  </section>;
}
