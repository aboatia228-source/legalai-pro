import React from 'react';
import { Link2, Loader2, QrCode } from 'lucide-react';
import { hubPairDevice } from '../auth/hubClient';
import { setHubBaseUrl } from '../lib/hubEndpoint';
import { parsePairingQr } from '../lib/pairingQr';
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

  const pairWith = async (hub: string, pairingCode: string) => {
    setBusy(true);
    try {
      setHubBaseUrl(hub);
      const result = await hubPairDevice({ hubUrl: hub, code: pairingCode, deviceName: '' });
      if (!result.ok) {
        setError(result.message || 'تعذر ربط الجهاز. اطلب كوداً جديداً من جهاز المكتب.');
        return;
      }
      onPaired();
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
    const parsed = parsePairingQr(scanned.text);
    if (!parsed.ok) {
      setError(parsed.message);
      return;
    }
    setAddress(parsed.data.hub);
    setCode(parsed.data.code);
    await pairWith(parsed.data.hub, parsed.data.code);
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
    await pairWith(hub, pairingCode);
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

      {error ? <p className="text-[11px] text-rose-400">{error}</p> : null}
    </form>
  );
};
