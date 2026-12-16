import React from 'react';
import { Link2, Loader2, RefreshCw, ShieldCheck } from 'lucide-react';
import { hubPairDevice } from '../auth/hubClient';
import { setHubBaseUrl } from '../lib/hubEndpoint';

/**
 * شاشة ربط الجهاز بالمكتب — للموبايل فقط.
 *
 * الجهاز ما بيعملش أي حاجة لوحده: بياخد عنوان المكتب وكود الربط اللي المكتب
 * بيطلعه، والمكتب هو اللي بيرجّع الدور والصلاحيات والتوكن. الفشل بيطلع باسمه
 * (كود غلط، منتهي، مستخدم قبل كده، أو المكتب مش متاح) — مفيش فشل صامت.
 */
interface Props {
  onLinked: () => void;
}

export const DevicePairingScreen: React.FC<Props> = ({ onLinked }) => {
  const [address, setAddress] = React.useState('');
  const [code, setCode] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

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
    setBusy(true);
    try {
      setHubBaseUrl(hub);
      const result = await hubPairDevice({ hubUrl: hub, code: pairingCode, deviceName: '' });
      if (!result.ok) {
        setError(result.message || 'تعذر ربط الجهاز. اطلب كوداً جديداً من جهاز المكتب.');
        return;
      }
      onLinked();
    } catch (err) {
      setError(String((err as Error)?.message || err));
    } finally {
      setBusy(false);
    }
  };

  const field =
    'w-full rounded-xl border border-slate-200/70 bg-slate-950/60 px-3 py-2.5 text-sm text-slate-100 placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-amber-400/40';

  return (
    <form onSubmit={submit} className="space-y-4" dir="rtl">
      <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-[11px] leading-relaxed text-amber-100">
        الجهاز ده تابع للمكتب الرئيسي. اطلب من المكتب كود ربط من شاشة «المستخدمون والمزامنة»،
        واكتبه هنا مع عنوان جهاز المكتب. المكتب هو اللي بيحدد دورك وصلاحياتك.
      </div>

      <label className="block space-y-1.5">
        <span className="text-xs font-bold text-slate-300">عنوان جهاز المكتب</span>
        <input
          className={field}
          dir="ltr"
          inputMode="url"
          autoComplete="off"
          placeholder="192.168.1.10:3000"
          value={address}
          onChange={(event) => setAddress(event.target.value)}
        />
      </label>

      <label className="block space-y-1.5">
        <span className="text-xs font-bold text-slate-300">كود الربط</span>
        <input
          className={`${field} text-center font-mono tracking-[0.3em]`}
          dir="ltr"
          autoComplete="off"
          autoCapitalize="characters"
          placeholder="ABC123"
          value={code}
          onChange={(event) => setCode(event.target.value.toUpperCase())}
        />
      </label>

      {error && (
        <p className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-[11px] leading-relaxed text-rose-200">
          {error}
        </p>
      )}

      <button
        type="submit"
        disabled={busy}
        className="w-full flex items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-amber-500 to-amber-600 px-4 py-2.5 text-xs font-bold text-slate-950 hover:from-amber-400 hover:to-amber-500 disabled:opacity-60"
      >
        {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Link2 className="w-4 h-4" />}
        <span>اربط الجهاز بالمكتب</span>
      </button>

      <div className="flex items-center justify-between gap-2 text-[10px] text-slate-500">
        <span className="inline-flex items-center gap-1">
          <ShieldCheck className="w-3.5 h-3.5" />
          الربط بيتحكم فيه المكتب
        </span>
        <button
          type="button"
          onClick={() => onLinked()}
          className="inline-flex items-center gap-1 rounded-lg border border-slate-200/70 px-2 py-1 font-bold text-slate-400 hover:bg-white/5"
        >
          <RefreshCw className="w-3 h-3" />
          تحقق تاني
        </button>
      </div>
    </form>
  );
};
