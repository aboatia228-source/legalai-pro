import React from 'react';
import { Scale, ShieldCheck, LogOut, AlertTriangle, Loader2, Copy, Check, Monitor, RefreshCw, RotateCcw } from 'lucide-react';
import type { SessionController } from '../auth/session';
import { ensureDeviceId } from '../auth/hubClient';
import { getHubBaseUrl, isNativeShell } from '../lib/hubEndpoint';
import { APP_VERSION } from '../lib/appVersion';
import { DevicePairingScreen } from './DevicePairingScreen';
import { PairingForm } from './PairingForm';

interface Props {
  session: SessionController;
}

/**
 * بوابة الدخول. لا حساب بريد ولا جوجل ولا Firebase:
 * - الهاتف أو جهاز الفرع: يمسح رمز الربط من جهاز المكتب (أو يكتب الكود) فيدخل مباشرة.
 * - جهاز المكتب نفسه: يربط متصفحه المحلي بالمدير العام بضغطة واحدة من نفس الجهاز.
 */
export const SessionGate: React.FC<Props> = ({ session }) => {
  const { state, busy } = session;
  const [copied, setCopied] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [showPairing, setShowPairing] = React.useState(false);

  const run = async (action: () => Promise<void>) => {
    setError(null);
    try {
      await action();
    } catch (err: any) {
      setError(err?.message || 'تعذر إتمام العملية.');
    }
  };

  const deviceId = ensureDeviceId();
  // شجرة المكتب: مفيش نسخة تانية ومفيش ربط بجهاز مكتب — الجهاز ده هو المكتب.
  // المكتب هو نفسه السلطة، فمافيش «دخول جهاز» ولا «أول مرة» بحساب.
  const isOfficePc = !isNativeShell() && !getHubBaseUrl();

  /** Clears a stale service worker + caches, then reloads: the usual fix for a
   *  browser that is still showing an older shell than the hub it talks to. */
  const repairAndReload = async () => {
    try {
      if ('serviceWorker' in navigator) {
        const regs = await navigator.serviceWorker.getRegistrations();
        await Promise.all(regs.map((reg) => reg.unregister()));
      }
      if (typeof caches !== 'undefined') {
        const keys = await caches.keys();
        await Promise.all(keys.map((key) => caches.delete(key)));
      }
    } catch {
      /* best effort */
    }
    window.location.reload();
  };

  // مفيش إنشاء حساب تلقائي. المكتب بيتكلم باسم نفسه من غير أي حساب، وأي حساب
  // مدير عام بيتعمل لازم يكون طلب من إنسان وباسم واضح على الشاشة.

  const copyDeviceId = async () => {
    try {
      await navigator.clipboard.writeText(deviceId || '');
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      /* clipboard is optional */
    }
  };

  // قاعدة صلبة: نسخة المكتب ما بتعرضش شاشة ربط عميل أبداً — مهما كانت حالة
  // الجلسة. هي المكتب، فبتجهّز نفسها مديراً عاماً.
  const card = (children: React.ReactNode) => (
    <div className="min-h-screen w-full flex items-center justify-center p-4 bg-[#030712] text-slate-100" dir="rtl">
      <div className="w-full max-w-lg liquid-glass rounded-2xl border border-slate-200/70 dark:border-white/10 shadow-2xl p-6 space-y-5">
        <div className="flex items-center gap-3">
          <div className="w-11 h-11 rounded-xl flex items-center justify-center bg-amber-500/15 border border-amber-400/30 text-amber-400">
            <Scale className="w-6 h-6" />
          </div>
          <div>
            <h1 className="text-base font-black text-slate-100">LegalAI Pro — دخول الأجهزة</h1>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              {isOfficePc ? 'جهاز المكتب — سلطة الصلاحيات' : 'الدخول بمسح رمز الربط من جهاز المكتب'}
              <span className="text-slate-600 dark:text-slate-400" dir="ltr"> · v{APP_VERSION}</span>
            </p>
          </div>
        </div>
        {children}
        {error && (
          <div className="flex items-start gap-2 text-[11px] text-rose-300 bg-rose-500/10 border border-rose-500/30 rounded-xl p-3">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{error}</span>
          </div>
        )}
      </div>
    </div>
  );

  if (state.status === 'loading') {
    return card(
      <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-300">
        <Loader2 className="w-4 h-4 animate-spin text-amber-400" />
        <span>جارٍ التحقق من صلاحيات هذا الجهاز…</span>
      </div>
    );
  }

  if (state.status === 'hub_outdated') {
    return card(
      <div className="space-y-4">
        <div className="flex items-start gap-2 text-xs text-amber-200 bg-amber-500/10 border border-amber-500/30 rounded-xl p-3">
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>
            جهاز المكتب يعمل لكن نسخته أقدم من نسخة هذه الواجهة، فلا يعرف مسارات الربط. شغّل نسخة المكتب
            الجديدة على الجهاز، ثم اضغط تحديث الصفحة.
          </span>
        </div>
        {state.detail && (
          <p className="text-[10px] text-slate-600 dark:text-slate-400" dir="ltr">
            {state.detail}
          </p>
        )}
        <button
          onClick={() => void repairAndReload()}
          className="w-full flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-amber-500 text-slate-950 text-xs font-bold hover:bg-amber-400"
        >
          <RotateCcw className="w-4 h-4" />
          <span>مسح الكاش وتحديث الصفحة</span>
        </button>
        <button
          onClick={() => run(session.refresh)}
          className="w-full flex items-center justify-center gap-2 px-4 py-2 rounded-xl border border-slate-200/70 dark:border-white/10 text-slate-500 dark:text-slate-400 text-[11px] font-bold hover:bg-white/5"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          <span>إعادة المحاولة</span>
        </button>
      </div>
    );
  }

  if (state.status === 'ready') {
    // App shows the workspace; this is only a safety net.
    return card(<p className="text-xs text-slate-500 dark:text-slate-300">جارٍ فتح البرنامج…</p>);
  }

  // جهاز تم إلغاء ربطه من المكتب: الرسالة الصح هي سبب الإيقاف، مش «مش قادر
  // يقرا نفسه». من غير كده المستخدم بيدوّر في المشكلة الغلط.
  if (state.status === 'revoked' || state.revoked) {
    return card(
      <div className="space-y-4">
        <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-3 text-[11px] text-rose-100 leading-relaxed">
          {state.error || 'تم إيقاف صلاحية هذا الجهاز من الإدارة. لا يمكنه الاتصال أو المزامنة. اطلب رمز ربط جديد من جهاز المكتب.'}
        </div>
        <button
          onClick={() => run(session.refresh)}
          disabled={busy}
          className="w-full flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-gradient-to-r from-amber-500 to-amber-600 text-slate-950 text-xs font-bold hover:from-amber-400 hover:to-amber-500 disabled:opacity-60"
        >
          {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <ShieldCheck className="w-4 h-4" />}
          <span>إعادة المحاولة</span>
        </button>
        <button
          onClick={copyDeviceId}
          className="w-full flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-slate-950/60 border border-slate-200/70 dark:border-white/10 text-[11px] text-slate-300 font-mono hover:border-amber-400/40"
        >
          <span className="truncate">{deviceId}</span>
          {copied ? <Check className="w-4 h-4 text-emerald-400" /> : <Copy className="w-4 h-4" />}
        </button>
      </div>
    );
  }

  // Office PC: no scanning needed, the machine itself is the authority.
  if (isOfficePc) {
    return card(
      <div className="space-y-4">
        <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-[11px] text-amber-100 leading-relaxed">
          جهاز المكتب هو الأساس، وبيشتغل من غير أي حساب. الشاشة دي معناها إن البرنامج مش قادر
          يقرا نفسه من المكتب — جرّب «إعادة المحاولة»، ولو فضلت، شغّل نسخة المكتب من جديد.
        </div>
        <button
          onClick={() => run(session.refresh)}
          disabled={busy}
          className="w-full flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-gradient-to-r from-amber-500 to-amber-600 text-slate-950 text-xs font-bold hover:from-amber-400 hover:to-amber-500 disabled:opacity-60"
        >
          {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <ShieldCheck className="w-4 h-4" />}
          <span>إعادة المحاولة</span>
        </button>
        <button
          onClick={copyDeviceId}
          className="w-full flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-slate-950/60 border border-slate-200/70 dark:border-white/10 text-[11px] text-slate-300 font-mono hover:border-amber-400/40"
        >
          <span className="truncate">{deviceId}</span>
          {copied ? <Check className="w-4 h-4 text-emerald-400" /> : <Copy className="w-4 h-4" />}
        </button>
        {!state.hubAvailable && (
          <button
            onClick={() => void repairAndReload()}
            className="w-full flex items-center justify-center gap-2 px-4 py-2 rounded-xl border border-rose-500/30 text-rose-200 text-[11px] font-bold hover:bg-rose-500/10"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>المكتب غير متاح — مسح الكاش وإعادة المحاولة</span>
          </button>
        )}
      </div>
    );
  }

  // جهاز (موبايل): الربط بالمكتب هو الدخول. من غيره مفيش أي صلاحية.
  if (isNativeShell()) {
    return card(<DevicePairingScreen onLinked={() => void run(session.refresh)} />);
  }

  // جهاز كمبيوتر مش مربوط: البوابة نفسها لازم تحمل نموذج الربط. قبل كده كان
  // النموذج موجود في الإعدادات بس، والإعدادات جوه البرنامج، والبرنامج مقفول
  // بالبوابة — حلقة مقفولة مالهاش مخرج. دلوقتي العنوان والكود والربط هنا،
  // والسبب وإعادة المحاولة معاهم. زرار الكاميرا مش هنا (ده تليفون بس).
  return card(
    <div className="space-y-4">
      {state.error && <p className="text-[11px] text-amber-200 leading-relaxed">{state.error}</p>}
      <PairingForm onPaired={() => void run(session.refresh)} />
      <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
        لو المكتب شغّال والاتصال سليم، الربط بيفتح البرنامج على طول. لو لسه مش واصل، جرّب «إعادة المحاولة» بعد ما تتأكد من العنوان.
      </p>
      <button
        onClick={() => run(session.refresh)}
        className="w-full flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl border border-slate-200/70 dark:border-white/10 text-slate-300 text-xs font-bold hover:bg-white/5"
      >
        <RefreshCw className="w-4 h-4" />
        <span>إعادة المحاولة</span>
      </button>
    </div>
  );
};
