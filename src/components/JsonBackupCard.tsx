import { useEffect, useState, type ChangeEvent } from 'react';
import { Download, HardDriveDownload, FolderOpen, Upload } from 'lucide-react';
import { formatDateTime, formatNumber } from '../lib/format';
import {
  chooseBackupDirectory, chooseBackupFile, createLocalBackup, fetchMeshConfig,
  inspectBackupFile, listLocalBackups, openBackupDirectory, restoreLocalBackupFromPath,
} from '../lib/meshLinkClient';
import type { LocalBackupInfo } from '../types';

/**
 * النسخة السريعة (JSON) على شاشة النسخ الاحتياطي نفسها.
 *
 * دي النسخة اللي بتتعمل في ثانية وبتشتغل من زمان: فيها بيانات المكتب كلها
 * (الموكلين، القضايا، الجلسات، المالية) ومستندات السكانر مش جوّاها. النسخة
 * الكاملة المشفرة اللي تحت هي اللي بتحمل المستندات.
 */
const box = 'rounded-xl border border-slate-200 bg-white/70 p-4 space-y-3 dark:border-white/10 dark:bg-slate-900/70';
const cta = 'rounded-lg border border-amber-400/60 bg-amber-100 px-3 py-2 text-xs font-bold text-amber-950 hover:bg-amber-200 disabled:opacity-50 dark:bg-amber-500/15 dark:text-amber-100';
const detail = 'text-xs text-slate-600 dark:text-slate-300';

function size(bytes: number) {
  if (!bytes) return '';
  // الأرقام جوّه جملة عربية بتتقلب بصريًا، فبنحطها بين علامتي عزل LTR (U+2066/U+2069)
  // عشان «112.5 ميجابايت · 118,000,000 بايت» تتقرا صح.
  const mb = `\u2066${formatNumber(bytes / 1048576, 1)}\u2069`;
  const raw = `\u2066${formatNumber(bytes)}\u2069`;
  return `${mb} ميجابايت · ${raw} بايت`;
}
// التاريخ بيتنسّق بـ formatDateTime، مش formatNumber: formatNumber بياخد رقم،
// ولو ادّيته Date بيقرا أرقام نص التاريخ ويطلع رقم ملخبط.
function when(iso?: string) {
  const time = Date.parse(iso || '');
  return Number.isFinite(time) ? formatDateTime(new Date(time)) : 'لسه مفيش';
}

export function JsonBackupCard({ onBeforeCreateBackup, onExport, onImport, onNotify }: {
  onBeforeCreateBackup?: () => Promise<unknown> | unknown;
  onExport?: () => void;
  onImport?: (event: ChangeEvent<HTMLInputElement>) => void;
  onNotify?: (message: string) => void;
}) {
  const [backups, setBackups] = useState<LocalBackupInfo[]>([]);
  const [folder, setFolder] = useState('');
  const [busy, setBusy] = useState(false);
  const [confirmRestore, setConfirmRestore] = useState<{ path: string; text: string } | null>(null);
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
    } catch (e) { setError(String((e as Error).message)); }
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
  const pickRestore = async () => {
    setBusy(true); setError('');
    try {
      const chosen = await chooseBackupFile(folder || undefined);
      if (!chosen) return;
      const inspection = await inspectBackupFile(chosen);
      if (!inspection.success) throw new Error(inspection.error || 'الملف مش نسخة سليمة.');
      const counts = inspection.counts;
      const text = `${inspection.fileName} · ${when(inspection.createdAt)} · ${size(inspection.sizeBytes || 0)}${counts ? ` · ${formatNumber(counts.clients)} موكل، ${formatNumber(counts.cases)} قضية، ${formatNumber(counts.sessions)} جلسة` : ''}`;
      setConfirmRestore({ path: chosen, text });
    } catch (e) { setError(String((e as Error).message)); }
    finally { setBusy(false); }
  };
  const restore = async () => {
    if (!confirmRestore) return;
    setBusy(true); setError('');
    try {
      const result = await restoreLocalBackupFromPath(confirmRestore.path);
      if (!result.success) throw new Error(result.error || 'الاستعادة ما كملتش.');
      onNotify?.('تمت الاستعادة من النسخة السريعة.');
      setConfirmRestore(null);
      refresh();
    } catch (e) { setError(String((e as Error).message)); }
    finally { setBusy(false); }
  };

  return <section className={box} dir="rtl">
    <header className="space-y-1">
      <h4 className="flex items-center gap-2 font-bold"><HardDriveDownload className="size-4 text-emerald-600" />النسخة السريعة (JSON)</h4>
      <p className={detail}>بتتعمل في ثانية، وبتشمل بيانات المكتب: الموكلين والقضايا والجلسات والحركات المالية وإعدادات المكتب. مستندات السكانر مش جوّاها؛ دي بتيجي من النسخة الكاملة المشفرة تحت.</p>
    </header>
    <p className="break-all text-xs" dir={folder ? 'ltr' : 'rtl'}>{folder || 'المجلد الافتراضي جوّا البرنامج. تقدر تختار مجلد تاني.'}</p>
    <p className={detail}>آخر نسخة سريعة: {when(latest?.createdAt)}{latest?.sizeBytes ? ` · ${size(latest.sizeBytes)}` : ''}</p>
    {latest?.counts && <p className={detail}>{formatNumber(latest.counts.clients)} موكل · {formatNumber(latest.counts.cases)} قضية · {formatNumber(latest.counts.sessions)} جلسة</p>}
    <p className={detail}>بنحتفظ بآخر نسختين، والأقدم بيتحذف تلقائيًا.</p>
    <div className="flex flex-wrap gap-2">
      <button type="button" className={cta} disabled={busy} onClick={() => void create()}>اعمل نسخة سريعة دلوقتي</button>
      <button type="button" className={cta} disabled={busy} onClick={() => void pickFolder()}><FolderOpen className="ms-1 inline size-4" /> اختيار مجلد</button>
      <button type="button" className={cta} disabled={busy} onClick={() => void openBackupDirectory()}>فتح المجلد</button>
      <button type="button" className={cta} disabled={busy} onClick={() => void pickRestore()}>استعادة من ملف</button>
      {onExport && <button type="button" className={cta} disabled={busy} onClick={onExport}><Download className="ms-1 inline size-4" /> تصدير JSON</button>}
      {onImport && <label className={`${cta} cursor-pointer`}><Upload className="ms-1 inline size-4" /> استيراد JSON<input type="file" accept=".json,application/json" className="hidden" onChange={onImport} /></label>}
    </div>
    {confirmRestore && <div className="space-y-2 rounded-lg border border-amber-300 p-3">
      <p className="text-xs">هتستعيد النسخة دي؟ <bdi>{confirmRestore.text}</bdi></p>
      <p className={detail}>البيانات الحالية بتتركن في مجلد منفصل قبل الاستعادة، مش بتتمسح.</p>
      <div className="flex gap-2"><button type="button" className={cta} disabled={busy} onClick={() => void restore()}>استعادة</button><button type="button" className={cta} disabled={busy} onClick={() => setConfirmRestore(null)}>إلغاء</button></div>
    </div>}
    {error && <p className="text-xs text-red-700 dark:text-red-300" role="status">{error}</p>}
  </section>;
}
