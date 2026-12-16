import React from 'react';
import { Link2, Loader2, QrCode } from 'lucide-react';
import { hubPairDevice } from '../auth/hubClient';
import { setHubBaseUrl } from '../lib/hubEndpoint';
import { pairingFieldsFromScan } from '../lib/pairingFill';
import { scanPairingCode } from '../lib/pairingScan';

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

  /**
   * الربط بيجرّب عناوين المكتب واحد ورا التاني (اللي جوه الـQR)، وأول عنوان
   * بيرد هو اللي بيتحفظ. العنوان اللي مش متاح على شبكة التليفون بيترمي بدل
   * ما الربط كله يفشل عشانه، والفشل النهائي بيسمّي كل عنوان جرّبناه.
   */
  const pairWithCandidates = async (candidates: string[], pairingCode: string) => {
    setBusy(true);
    const tried: string[] = [];
    try {
      for (const hub of candidates) {
        const target = /^https?:\/\//i.test(hub) ? hub : `http://${hub}`;
        tried.push(target.replace(/^https?:\/\//i, ''));
        setHubBaseUrl(target);
        const result = await hubPairDevice({ hubUrl: target, code: pairingCode, deviceName: '' });
        if (result.ok) {
          onPaired();
          return;
        }
        // رفض من المكتب نفسه (كود غلط/منتهي/جهاز محظور) مش مشكلة شبكة:
        // بنوقف ونقول السبب بدل ما نجرّب عنوان تاني بلا معنى.
        if (result.status && result.status !== 0) {
          setError(result.message || 'تعذر ربط الجهاز. اطلب كوداً جديداً من جهاز المكتب.');
          return;
        }
      }
      setError(`مفيش عنوان من عناوين المكتب رد على التليفون ده. جرّبنا: ${tried.join(' — ')}. اتأكد إن التليفون والمكتب على نفس الشبكة أو على Tailscale، وإن جدار حماية ويندوز سامح للبرنامج.`);
    } catch (err) {
      setError(String((err as Error)?.message || err));
    } finally {
      setBusy(false);
    }
  };

  const scan = async () => {
    setError(null);
    const scanned = await scanPairingCode();
    if (!scanned.ok) {
      setError(scanned.message);
      return;
    }
    const parsed = pairingFieldsFromScan(scanned.text);
    if (!parsed.ok) {
      setError(parsed.message);
      return;
    }
    setAddress(parsed.fields.address);
    setCode(parsed.fields.code);
    setScanned(`اتقرا: ${parsed.fields.address} — ${parsed.fields.code}`);
    await pairWithCandidates(parsed.fields.candidates, parsed.fields.code);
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
      <button
        type="button"
        onClick={() => void scan()}
        disabled={busy}
        className="flex w-full items-center justify-center gap-2 rounded-xl bg-amber-500 px-3 py-2.5 text-sm font-bold text-slate-950 disabled:opacity-60"
      >
        <QrCode className="h-4 w-4" />
        امسح كود الربط من شاشة المكتب
      </button>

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
      {error ? <p className="text-[11px] text-rose-400">{error}</p> : null}
    </form>
  );
};
