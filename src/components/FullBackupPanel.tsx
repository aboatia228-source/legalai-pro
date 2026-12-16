import { useEffect, useState } from 'react';
import { withCeiling } from '../lib/withCeiling';
import { formatDateTime, formatNumber } from '../lib/format';
import { Archive, FolderOpen, HardDriveDownload, ShieldAlert } from 'lucide-react';

export type BackupCounts = { clients: number; cases: number; sessions: number; finance: number };
type CopyStatus = { lastOkAt: string; lastRunAt: string; sizeBytes: number; counts: BackupCounts | null; error: string };
export type BackupState = {
  config: { localFolder: string; offsiteFolder: string; offsiteEnabled: boolean; passphraseSet: boolean; passphraseWarningSeen: boolean };
  status: { local: CopyStatus; offsite: CopyStatus; portable: CopyStatus & { documents?: number } };
  busy: boolean; driveSuggestion: string; sameVolume: boolean;
  localUnavailable: boolean; offsiteUnavailable: boolean; oldLocalCopy: boolean; oldExternalCopy: boolean;
  restore: null | { ok: boolean; setAside?: string; message?: string };
};
type RestorePreview = { ticket: string; createdAt: string; file: string; sealed?: boolean; documents?: number; editions: { name: string; counts: BackupCounts | null }[] };
export type FullBackupAPI = {
  state(): Promise<BackupState>;
  chooseFolder(payload: { kind: 'local' | 'offsite'; suggested?: boolean }): Promise<BackupState>;
  externalEnabled(enabled: boolean): Promise<BackupState>;
  passphrase(payload: { passphrase: string; acknowledge: boolean }): Promise<BackupState>;
  runNow(): Promise<BackupState>;
  runPortable(payload: { passphrase: string }): Promise<BackupState>;
  inspect(payload?: { passphrase?: string; retry?: boolean }): Promise<RestorePreview | null>;
  restore(payload: { ticket: string }): Promise<{ queued: boolean }>;
};

const cta = 'rounded-lg border border-amber-400/60 bg-amber-100 px-3 py-2 text-xs font-bold text-amber-950 hover:bg-amber-200 disabled:opacity-50 dark:bg-amber-500/15 dark:text-amber-100';
const targetBox = 'rounded-xl border border-slate-200 bg-white/70 p-4 space-y-3 dark:border-white/10 dark:bg-slate-900/70';
const field = 'w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm dark:border-white/20 dark:bg-slate-950';
const detail = 'text-xs text-slate-600 dark:text-slate-300';
// التاريخ بيتنسّق بـ formatDateTime، مش formatNumber: formatNumber بياخد رقم،
// ولو ادّيته Date بيقرا أرقام نص التاريخ ويطلع رقم ملخبط.
function when(iso: string) {
  const time = Date.parse(iso);
  return Number.isFinite(time) ? formatDateTime(new Date(time)) : 'لسه مفيش';
}
// الأرقام جوّه جملة عربية بتتقلب بصريًا مع الأقواس، فبنعزلها في bdi باتجاه LTR
// عشان «112.5 ميجابايت · 118,000,000 بايت» تتقرا صح.
function size(bytes: number) {
  if (!bytes) return '';
  // الأرقام جوّه جملة عربية بتتقلب بصريًا، فبنحطها بين علامتي عزل LTR (U+2066/U+2069)
  // عشان «112.5 ميجابايت · 118,000,000 بايت» تتقرا صح.
  const mb = `\u2066${formatNumber(bytes / 1048576, 1)}\u2069`;
  const raw = `\u2066${formatNumber(bytes)}\u2069`;
  return `${mb} ميجابايت · ${raw} بايت`;
}
function Counts({ counts }: { counts: BackupCounts }) {
  const items = [['الموكلين', counts.clients], ['القضايا', counts.cases], ['الجلسات', counts.sessions], ['الحركات المالية', counts.finance]] as const;
  return <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4">{items.map(([label, count]) => <div key={label} className="rounded-md bg-slate-100 p-2 text-xs dark:bg-slate-800"><dt>{label}</dt><dd className="mt-1 font-semibold">{formatNumber(count)}</dd></div>)}</dl>;
}
export function useBackupState(api?: FullBackupAPI) {
  const [state, setState] = useState<BackupState | null>(null);
  useEffect(() => {
    if (!api) return;
    let disposed = false;
    const refresh = () => void api.state().then((result) => { if (!disposed) setState(result); }).catch(() => {});
    refresh();
    const interval = window.setInterval(refresh, 60_000);
    window.addEventListener('legalai-backup-state-changed', refresh);
    return () => { disposed = true; window.clearInterval(interval); window.removeEventListener('legalai-backup-state-changed', refresh); };
  }, [api]);
  return { state, setState };
}
const notifyBackupChange = () => window.dispatchEvent(new Event('legalai-backup-state-changed'));
export function BackupBanner({ state, onSettings }: { state: BackupState | null; onSettings: () => void }) {
  if (!state || !(state.oldLocalCopy || state.localUnavailable || state.offsiteUnavailable || state.oldExternalCopy)) return null;
  const reason = state.localUnavailable ? 'مجلد النسخة المحلية مش متاح. مفيش نسخة بتتكتب في مكان بديل.' :
    state.oldLocalCopy ? (state.config.localFolder ? 'مفيش نسخة محلية سليمة في آخر ٤٨ ساعة.' : 'النسخ الاحتياطي مش شغّال لحد ما تختار مجلد للنسخة المحلية.') :
    state.offsiteUnavailable ? 'مجلد Google Drive المختار مش متاح.' : 'مفيش نسخة خارجية مشفرة اتكتبت في آخر ٤٨ ساعة.';
  return <aside aria-label="حالة النسخ الاحتياطي" className="mx-2 mt-2 flex flex-wrap items-center gap-2 rounded-lg border border-amber-400/60 bg-amber-50 p-2.5 text-xs text-amber-950 dark:bg-amber-950/40 dark:text-amber-100"><ShieldAlert className="size-4" aria-hidden="true" /><span className="flex-1">{reason}</span><button type="button" onClick={onSettings} className="font-semibold underline">إعدادات النسخ</button></aside>;
}
export function FullBackupPanel({ api, initialState }: { api: FullBackupAPI; initialState?: BackupState }) {
  const { state: fetched, setState } = useBackupState(api);
  const state = fetched || initialState;
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState('');
  const [showPassphrase, setShowPassphrase] = useState(false);
  const [ack, setAck] = useState(false);
  const [phrase, setPhrase] = useState('');
  const [again, setAgain] = useState('');
  const [restorePass, setRestorePass] = useState('');
  const [archivePass, setArchivePass] = useState('');
  const [archiveAgain, setArchiveAgain] = useState('');
  const [archiveAck, setArchiveAck] = useState(false);
  const [preview, setPreview] = useState<RestorePreview | null>(null);
  const enabled = !(busy || state?.busy);
  // سقف لكل عملية: لو النسخة اتأخرت، الشاشة تفك وحدها وتقول إنها لسه شغالة،
  // بدل ما تفضل معلقة زي ما حصل. العملية نفسها بتكمل في البرنامج.
  const run = async (fn: () => Promise<BackupState>) => {
    setBusy(true); setFeedback('');
    try { setState(await withCeiling(fn(), 45000, 'عملية النسخ الاحتياطي')); notifyBackupChange(); return true; }
    catch (e) { setFeedback(String((e as Error).message).replace(/^Error invoking remote method [^:]*: (Error: )?/, '')); return false; }
    finally { setBusy(false); }
  };
  const inspect = async (retry = false) => {
    setBusy(true); setFeedback(''); setPreview(null);
    try { setPreview(await api.inspect(retry ? { retry, passphrase: restorePass } : {})); }
    catch (e) { setFeedback(String((e as Error).message).replace(/^Error invoking remote method [^:]*: (Error: )?/, '')); }
    finally { setRestorePass(''); setBusy(false); }
  };
  if (!state) return <section className={targetBox}><h3 className="font-bold">النسخ الاحتياطي الكامل</h3><p className={detail}>بنقرأ حالة النسخ من ويندوز…</p></section>;
  const { config, status } = state;
  return <section id="full-backup-settings" className="rounded-2xl border border-slate-200 bg-slate-50 p-4 text-slate-900 shadow-sm dark:border-white/10 dark:bg-slate-950 dark:text-slate-100" dir="rtl">
    <header className="mb-4 space-y-1"><h3 className="flex items-center gap-2 text-base font-bold"><Archive className="size-5 text-amber-600" />النسخ الاحتياطي الكامل</h3><p className={detail}>ملف واحد في اليوم لكل بيانات التطبيقين وقاعدة المكتب، مش التغييرات بس. النسخ التلقائي يشتغل والبرنامج مفتوح.</p></header>
    {feedback && <p role="status" className="mb-3 rounded-lg bg-amber-100 p-2 text-xs text-amber-950">{feedback}</p>}
    <div className="grid gap-3 lg:grid-cols-2">
      <div className={targetBox}><h4 className="font-bold">النسخة المحلية</h4>
        <p className="break-all text-xs" dir={config.localFolder ? 'ltr' : 'rtl'}>{config.localFolder || 'لسه ما اخترتش مجلد.'}</p>
        <button type="button" className={cta} disabled={!enabled} onClick={() => void run(() => api.chooseFolder({ kind: 'local' }))}><FolderOpen className="ms-1 inline size-4" /> اختيار المجلد</button>
        {state.sameVolume && <p className="text-xs text-amber-800 dark:text-amber-300">المجلد على نفس قرص بيانات البرنامج. ده مش هيحميك لو القرص نفسه تعطل.</p>}
        {state.localUnavailable && <p className="text-xs text-red-700 dark:text-red-300">المجلد مش متاح. مفيش حفظ في أي مكان بديل.</p>}
        <p className={detail}>آخر نسخة سليمة: {when(status.local.lastOkAt)}{status.local.sizeBytes > 0 ? ` · ${size(status.local.sizeBytes)}` : ''}</p>
        {status.local.error && <p className="text-xs text-red-700 dark:text-red-300">{status.local.error}</p>}
        {status.local.counts && <Counts counts={status.local.counts} />}
        <p className={detail}>الاحتفاظ بآخر ٣ نسخ محلية سليمة.</p>
      </div>
      <div className={targetBox}><h4 className="font-bold">نسخة مشفرة في Google Drive</h4>
        <p className="break-all text-xs" dir={config.offsiteFolder ? 'ltr' : 'rtl'}>{config.offsiteFolder || 'لسه ما اخترتش مجلد.'}</p>
        <div className="flex flex-wrap gap-2"><button type="button" className={cta} disabled={!enabled} onClick={() => void run(() => api.chooseFolder({ kind: 'offsite' }))}>اختيار مجلد Drive</button>
          {!config.offsiteFolder && state.driveSuggestion && <button type="button" className={cta} disabled={!enabled} onClick={() => void run(() => api.chooseFolder({ kind: 'offsite', suggested: true }))}>استخدم مجلد Drive اللي لقيناه</button>}
          {config.offsiteFolder && <button type="button" className={cta} disabled={!enabled} onClick={() => void run(() => api.externalEnabled(!config.offsiteEnabled))}>{config.offsiteEnabled ? 'إيقاف النسخ الخارجي' : 'تشغيل النسخ الخارجي'}</button>}
        </div>
        {state.offsiteUnavailable && <p className="text-xs text-red-700 dark:text-red-300">المجلد الخارجي مش متاح. تأكد إن Google Drive للكمبيوتر شغّال.</p>}
        <p className={detail}>آخر كتابة سليمة في مجلد Drive: {when(status.offsite.lastOkAt)}{status.offsite.sizeBytes > 0 ? ` · ${size(status.offsite.sizeBytes)}` : ''}</p>
        {status.offsite.error && <p className="text-xs text-red-700 dark:text-red-300">{status.offsite.error}</p>}
        <p className={detail}>الاحتفاظ بآخر ٧ ملفات مشفرة. Google Drive هو اللي بيرفع الملف؛ البرنامج بيتأكد من الكتابة في المجلد بس.</p>
        <button className={cta} type="button" onClick={() => setShowPassphrase((value) => !value)}>{config.passphraseSet ? 'تغيير عبارة المرور' : 'عبارة مرور للنسخة الخارجية (اختياري)'}</button>
        {showPassphrase && <div className="space-y-2 rounded-lg border border-amber-300 p-3"><p className={detail}>من غير عبارة مرور: فك النسخة مربوط بحساب ويندوز الحالي. مع عبارة مرور تقدر تستعيد قاعدة المكتب على جهاز تاني، وممكن تحتاج تعيد ربط الأجهزة والحسابات.</p>
          {!config.passphraseWarningSeen && <label className="flex gap-2 text-xs"><input type="checkbox" checked={ack} onChange={(e) => setAck(e.target.checked)} /> فاهم إن لو نسيت العبارة، النسخ المشفرة بيها مش هترجع.</label>}
          <label className="block text-xs">عبارة المرور<input className={field} type="password" autoComplete="new-password" value={phrase} onChange={(e) => setPhrase(e.target.value)} /></label>
          <label className="block text-xs">كرر العبارة<input className={field} type="password" autoComplete="new-password" value={again} onChange={(e) => setAgain(e.target.value)} /></label>
          <button type="button" className={cta} disabled={!enabled || phrase.length < 12 || phrase !== again || (!config.passphraseWarningSeen && !ack)} onClick={async () => { if (await run(() => api.passphrase({ passphrase: phrase, acknowledge: ack }))) setShowPassphrase(false); setPhrase(''); setAgain(''); }}>حفظ عبارة المرور</button>
        </div>}
      </div>
    </div>
    <div className={`${targetBox} mt-3`}>
      <h4 className="font-bold">نسخة كاملة مشفرة: بيانات + مستندات السكانر</h4>
      <p className={detail}>بتروح لمجلد Google Drive اللي اخترته فوق (أو المجلد المحلي لو مفيش مجلد Drive). المجلد ده هو اللي بتخلّي Google Drive يزامنه، والملف اللي بيتحفظ فيه مشفر بعبارة المرور، فآمن إنه يترفع زي ما هو. البرنامج ما بيرفعش بنفسه؛ Drive للكمبيوتر هو اللي بيرفع.</p>
      <p className={detail}>النسخة دي هي اللي بتفتح على جهاز تاني أو حساب ويندوز تاني بعبارة المرور وحدها، لأنها فيها المستندات ومفاتيح الاستعادة. عبارة المرور ما بتتخزنش في البرنامج بأي صورة تقدر تفتح بيها النسخة، فلو ضاعت مفيش حد يقدر يفتح الملف، ولا إحنا.</p>
      <label className="block text-xs">عبارة المرور للنسخة الكاملة<input className={field} type="password" autoComplete="new-password" value={archivePass} onChange={(e) => setArchivePass(e.target.value)} /></label>
      <label className="block text-xs">كرر عبارة المرور<input className={field} type="password" autoComplete="new-password" value={archiveAgain} onChange={(e) => setArchiveAgain(e.target.value)} /></label>
      <label className="flex gap-2 text-xs"><input type="checkbox" checked={archiveAck} onChange={(e) => setArchiveAck(e.target.checked)} /> فاهم إن النسخة دي لو ضاعت عبارتها مش هتفتح، لا عندي ولا عند أي حد.</label>
      <button type="button" className={cta} disabled={!enabled || !(config.localFolder || config.offsiteFolder) || archivePass.length < 12 || archivePass !== archiveAgain || !archiveAck}
        onClick={async () => { if (await run(() => api.runPortable({ passphrase: archivePass }))) { setArchivePass(''); setArchiveAgain(''); setArchiveAck(false); } }}>اعمل النسخة الكاملة دلوقتي</button>
      <p className={detail}>آخر نسخة كاملة: {when(status.portable?.lastOkAt || '')}{status.portable?.sizeBytes ? ` · ${size(status.portable.sizeBytes)}` : ''}{status.portable?.documents ? ` · ${formatNumber(status.portable.documents)} ملف مستندات` : ''}</p>
      {status.portable?.counts && <Counts counts={status.portable.counts} />}
      {status.portable?.lastOkAt && Date.now() - Date.parse(status.portable.lastOkAt) >= 48 * 3600000 && <p className="text-xs text-amber-800 dark:text-amber-300">آخر نسخة كاملة بقالها أكتر من ٤٨ ساعة. لو المجلد اتغير أو Drive وقف، ده بيبان من التاريخ ده.</p>}
      {status.portable?.error && <p className="text-xs text-red-700 dark:text-red-300">{status.portable.error}</p>}
      <p className={detail}>بنحتفظ بآخر ٣ نسخ كاملة في المجلد، والأقدم بيتحذف تلقائيًا عشان المجلد ما يتكومش.</p>
    </div>
    <div className="mt-4 flex flex-wrap gap-2"><button type="button" className={cta} disabled={!enabled || !config.localFolder || state.localUnavailable} onClick={() => void run(() => api.runNow())}><HardDriveDownload className="ms-1 inline size-4" /> {busy || state.busy ? 'جاري التشغيل…' : 'اعمل نسخة دلوقتي'}</button><button type="button" className={cta} disabled={!enabled} onClick={() => void inspect()}>اختار نسخة للاستعادة</button></div>
    {state.restore && <p className="mt-3 text-xs" role="status">{state.restore.ok ? <>تمت الاستعادة. البيانات السابقة موجودة في: <bdi>{state.restore.setAside}</bdi></> : state.restore.message}</p>}
    {feedback && !preview && <div className="mt-3 max-w-sm"><label className="block text-xs">عبارة المرور لو الملف مشفر بيها<input className={field} type="password" autoComplete="off" value={restorePass} onChange={(e) => setRestorePass(e.target.value)} /></label><button type="button" className={`${cta} mt-2`} disabled={!enabled || !restorePass} onClick={() => void inspect(true)}>افتح نفس النسخة بالعبارة</button></div>}
    {preview && <div className={`${targetBox} mt-4`}><h4 className="font-bold">معاينة قبل الاستعادة</h4><p className="break-all text-xs"><bdi>{preview.file}</bdi> · {when(preview.createdAt)}</p>
      <p className={detail}>{preview.sealed ? 'دي نسخة كاملة مشفرة: فيها البيانات والمستندات، ومحتاجة عبارة المرور اللي عملتها بيها.' : 'دي النسخة اليومية: فيها البيانات، ومستندات السكانر مش جوّاها.'}</p>
      {preview.editions.map((item) => <div key={item.name}><p className={detail}>{item.name === 'LegalAIPro_MasterStorage' ? 'قاعدة المكتب' : item.name.endsWith('Main') ? 'بيانات نسخة المكتب' : 'بيانات نسخة المساعد'}</p>{item.counts && <Counts counts={item.counts} />}</div>)}
      <p className={detail}>اقفل النسخة التانية الأول. البرنامج هيركن البيانات الحالية في مجلد منفصل، وبعدها يستعيد النسخة ويعيد التشغيل.</p>
      <button type="button" className={cta} disabled={!enabled} onClick={async () => { setBusy(true); try { await api.restore({ ticket: preview.ticket }); } catch (e) { setFeedback(String((e as Error).message).replace(/^Error invoking remote method [^:]*: (Error: )?/, '')); } finally { setBusy(false); } }}>استعادة النسخة دي</button>
    </div>}
  </section>;
}
