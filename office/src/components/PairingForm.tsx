import React from 'react';
import { Link2, Loader2, QrCode } from 'lucide-react';
import { hubPairDeviceAt, type PairAttemptResult } from '../auth/hubClient';
import { setHubBaseUrl } from '../lib/hubEndpoint';
import { pairingFieldsFromScan } from '../lib/pairingFill';
import { scanPairingCode, hasPairingCamera } from '../lib/pairingScan';

/**
 * نموذج الربط الوحيد: زر المسح في الأول، وبعده العنوان والكود، وبعدهم الربط.
 * شاشة الربط المستقلة (قبل الربط) وقسم الربط جوّه «المستخدمون والمزامنة»
 * بيرسموا المكوّن ده نفسه — مكان واحد للنموذج، وسلوك واحد في الحالتين.
 */
interface Props {
  onPaired: () => void;
  intro?: React.ReactNode;
}

export const PairingForm: React.FC<Props> = ({ onPaired, intro }) => {
  const [address, setAddress] = React.useState('');
  const [code, setCode] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [scanned, setScanned] = React.useState<string | null>(null);
  const [scanning, setScanning] = React.useState(false);
  const [attempts, setAttempts] = React.useState<PairAttemptResult[]>([]);
  // الكاميرا على تليفون أندرويد بس. على الكمبيوتر الزرار مش موجود خلاص.
  const cameraAvailable = React.useMemo(() => hasPairingCamera(), []);

  /**
   * الربط بيجرّب عناوين المكتب واحد ورا التاني (اللي جوه الـQR)، وأول عنوان
   * بيرد هو اللي بيتحفظ. العنوان اللي مش متاح على شبكة التليفون بيترمي بدل
   * ما الربط كله يفشل عشانه، والفشل النهائي بيسمّي كل عنوان جرّبناه.
   */
  const pairWithCandidates = async (candidates: string[], pairingCode: string) => {
    setBusy(true);
    setAttempts([]);
    const lines: PairAttemptResult[] = [];
    try {
      for (const hub of candidates) {
        const target = /^https?:\/\//i.test(hub) ? hub : `http://${hub}`;
        setHubBaseUrl(target);
        const result = await hubPairDeviceAt(target, { code: pairingCode, deviceName: '' });
        lines.push(result);
        setAttempts([...lines]);
        if (result.kind === 'ok') {
          onPaired();
          return;
        }
        // المكتب رد ورفض الكود (كود غلط/منتهي/جهاز محظور): مفيش فايدة من عنوان
        // تاني — الرفض مش مشكلة شبكة، فبنوقف ونقول السبب.
        if (result.kind === 'rejected') {
          setError(result.message);
          return;
        }
      }
      setError('مفيش عنوان من عناوين المكتب رد. كل عنوان ونتيجته تحت — لو كلهم «انتهت المهلة» فالتليفون مش واصل للمكتب، ولو «اترفض» فالبورت مقفول.');
    } catch (err) {
      setError(String((err as Error)?.message || err));
    } finally {
      setBusy(false);
    }
  };

  /**
   * المسح: كل نهاية بتظهر على الشاشة. النص الخام اللي الكاميرا قرأته بيتطبع
   * قبل أي تفسير — حتى لو التفسير رفضه — عشان نشوف الكاميرا شافت إيه بالحرف.
   */
  const scan = async () => {
    setError(null);
    setScanned(null);
    setScanning(true);
    try {
      const result = await scanPairingCode();
      if (!result.ok) {
        const rawText = 'raw' in result ? result.raw : undefined;
        if (rawText) setScanned(`اتقرا: ${rawText}`);
        setError(result.message);
        return;
      }
      const raw = result.text;
      // السطر الخام الأول: قبل أي تفسير.
      setScanned(`اتقرا: ${raw}`);
      const parsed = pairingFieldsFromScan(raw);
      if (!parsed.ok) {
        setError(`${parsed.message} (اللي اتقرا: ${raw.length > 120 ? `${raw.slice(0, 120)}…` : raw})`);
        return;
      }
      setAddress(parsed.fields.address);
      setCode(parsed.fields.code);
      setScanned(`اتقرا: ${raw} — المكتب ${parsed.fields.address} — الكود ${parsed.fields.code}`);
      await pairWithCandidates(parsed.fields.candidates, parsed.fields.code);
    } catch (err) {
      setError(`المسح اتوقف بخطأ: ${String((err as Error)?.message || err)}`);
    } finally {
      setScanning(false);
    }
  };

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);
    const hub = address.trim();
    const pairingCode = code.trim().toUpperCase();
    if (!hub) {
      setError('اكتب عنوان جهاز المكتب أولاً (مثال: 192.168.1.10:3000).');
      return;
    }
    if (!pairingCode) {
      setError('اكتب كود الربط اللي ظاهر على جهاز المكتب.');
      return;
    }
    await pairWithCandidates([hub], pairingCode);
  };

  const field =
    'w-full rounded-xl border border-slate-200/70 bg-slate-950/60 px-3 py-2.5 text-sm text-slate-100 placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-amber-400/40';

  return (
    <form onSubmit={submit} className="space-y-3" dir="rtl">
      {cameraAvailable && (
        <button
          type="button"
          onClick={() => void scan()}
          disabled={busy || scanning}
          className="flex w-full items-center justify-center gap-2 rounded-xl bg-amber-500 px-3 py-2.5 text-sm font-bold text-slate-950 disabled:opacity-60"
        >
          {scanning ? <Loader2 className="h-4 w-4 animate-spin" /> : <QrCode className="h-4 w-4" />}
          {scanning ? 'الكاميرا مفتوحة — امسح كود الربط' : 'امسح كود الربط من شاشة المكتب'}
        </button>
      )}

      {intro}

      <label className="block space-y-1">
        <span className="text-[11px] font-bold text-slate-300">عنوان جهاز المكتب</span>
        <input
          className={field}
          value={address}
          onChange={(event) => setAddress(event.target.value)}
          placeholder="192.168.1.10:3000"
          dir="ltr"
          inputMode="url"
        />
      </label>

      <label className="block space-y-1">
        <span className="text-[11px] font-bold text-slate-300">كود الربط</span>
        <input
          className={field}
          value={code}
          onChange={(event) => setCode(event.target.value)}
          placeholder="ABC123"
          dir="ltr"
          autoCapitalize="characters"
        />
      </label>

      <button
        type="submit"
        disabled={busy}
        className="flex w-full items-center justify-center gap-2 rounded-xl bg-amber-500 px-3 py-2.5 text-sm font-bold text-slate-950 disabled:opacity-60"
      >
        {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Link2 className="h-4 w-4" />}
        اربط الجهاز بالمكتب
      </button>

      {scanned ? <p className="text-[11px] text-emerald-400" dir="ltr">{scanned}</p> : null}
      {attempts.length ? (
        <ul className="space-y-1 rounded-lg border border-slate-200/70 dark:border-white/10 p-2">
          {attempts.map((a, i) => (
            <li key={`${a.hubUrl}-${i}`} className="text-[11px] leading-4 flex flex-wrap items-center gap-1">
              <span className="font-mono text-slate-300" dir="ltr">{a.hubUrl}</span>
              <span className="text-slate-500">—</span>
              <span className={a.kind === 'ok' ? 'text-emerald-400' : a.kind === 'rejected' ? 'text-amber-300' : 'text-rose-300'}>
                {a.message}
              </span>
            </li>
          ))}
        </ul>
      ) : null}
      {error ? <p className="text-[11px] text-rose-400">{error}</p> : null}
    </form>
  );
};
