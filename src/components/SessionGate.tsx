import React from 'react';
import { Scale, ShieldCheck, LogOut, AlertTriangle, Loader2, Copy, Check, Monitor, RefreshCw, RotateCcw } from 'lucide-react';
import type { SessionController } from '../auth/session';
import { ensureDeviceId } from '../auth/hubClient';
import { getHubBaseUrl, isNativeShell } from '../lib/hubEndpoint';
import { APP_VERSION } from '../lib/appVersion';
import { PairingScanner } from './PairingScanner';
import { DesktopPairingForm } from './DesktopPairingForm';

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
  // A desktop install can be started as a branch (no local hub). The desktop shell
  // marks that with legalai_branch_mode, so the pairing screen opens instead of the
  // "this browser is the office" claim screen.
  const branchMode =
    typeof localStorage !== 'undefined' && localStorage.getItem('legalai_branch_mode') === '1';
  const edition = (() => {
    if (typeof window === 'undefined') return 'main';
    const api = (window as any).electronAPI;
    if (!api?.isElectron) return isNativeShell() ? 'phone' : 'main';
    return String(api.edition || 'main') === 'assistant' ? 'assistant' : 'main';
  })();
  const isAssistantEdition = edition === 'assistant';
  // نسخة المساعد عميل دايماً: مبتطالبش بأي دور مكتب، ومبتشوفش شاشة «أول مرة».
  const isOfficePc = edition === 'main' && !isNativeShell() && !branchMode && !getHubBaseUrl();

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

  // نسخة المكتب الرئيسي: مفيش سؤال «هل هذا مكتب أم فرع؟» — بتبني نفسها مديراً عاماً
  // تلقائياً أول مرة، والمساعد ما بيشوفش الشاشة دي أصلاً.
  const autoBootstrappedRef = React.useRef(false);
  React.useEffect(() => {
    if (edition !== 'main') return;
    if (!state.bootstrapAvailable) return;
    if (autoBootstrappedRef.current) return;
    autoBootstrappedRef.current = true;
    void run(session.claimGeneralManager);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [edition, state.bootstrapAvailable]);

  const copyDeviceId = async () => {
    try {
      await navigator.clipboard.writeText(deviceId || '');
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      /* clipboard is optional */
    }
  };

  // على الكمبيوتر (نسخة المساعد): ربط بالتلات قيم أو ملف — مفيش كاميرا ولا QR.
  // قاعدة صلبة: نسخة المكتب الرئيسي ما بتعرضش شاشة ربط عميل أبداً — مهما كانت
  // حالة الجلسة. هي المكتب، فبتجهّز نفسها مديراً عاماً.
  const isMainEdition = edition === 'main';
  const pairingBlock = (onDone?: () => void) =>
    isAssistantEdition ? (
      <DesktopPairingForm
        onPaired={() => {
          void session.refresh();
          onDone?.();
        }}
      />
    ) : (
      <PairingScanner
        onPaired={() => {
          void session.refresh();
          onDone?.();
        }}
      />
    );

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

  if (state.status === 'revoked' && !isMainEdition) {
    return card(
      <div className="space-y-4">
        <div className="flex items-start gap-2 text-xs text-rose-300 bg-rose-500/10 border border-rose-500/30 rounded-xl p-3">
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>أُلغي ربط هذا الجهاز من شاشة المستخدمين على جهاز المكتب. للدخول مرة أخرى امسح رمز ربط جديد.</span>
        </div>
        {pairingBlock()}
      </div>
    );
  }

  if (state.status === 'disabled' && !isMainEdition) {
    return card(
      <div className="space-y-4">
        <div className="flex items-start gap-2 text-xs text-rose-300 bg-rose-500/10 border border-rose-500/30 rounded-xl p-3">
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>تم إيقاف حساب {state.profile?.displayName || state.profile?.email || ''}. راجع المدير العام.</span>
        </div>
        <button
          onClick={() => run(session.refresh)}
          className="w-full flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl border border-white/15 text-slate-500 dark:text-slate-300 text-xs font-bold hover:bg-white/5"
        >
          <RefreshCw className="w-4 h-4" />
          <span>إعادة المحاولة</span>
        </button>
      </div>
    );
  }

  if (state.status === 'ready') {
    // App shows the workspace; this is only a safety net.
    return card(<p className="text-xs text-slate-500 dark:text-slate-300">جارٍ فتح البرنامج…</p>);
  }

  // Office PC: no scanning needed, the machine itself is the authority.
  if (isOfficePc && (!showPairing || isMainEdition)) {
    return card(
      <div className="space-y-4">
        <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-[11px] text-amber-100 leading-relaxed">
          {state.bootstrapAvailable
            ? 'جاري تجهيز هذا الجهاز كجهاز المكتب الرئيسي… مش محتاج تختار أي حاجة.'
            : 'هذا المتصفح غير مربوط بحساب على جهاز المكتب. اضغط الزر لربطه بالمدير العام (متاح من جهاز المكتب نفسه فقط).'}
        </div>
        <button
          onClick={() => run(state.bootstrapAvailable ? session.claimGeneralManager : session.bindLocalOwner)}
          disabled={busy}
          className={`w-full flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-gradient-to-r from-amber-500 to-amber-600 text-slate-950 text-xs font-bold hover:from-amber-400 hover:to-amber-500 disabled:opacity-60 ${state.bootstrapAvailable ? 'hidden' : ''}`}
        >
          {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <ShieldCheck className="w-4 h-4" />}
          <span>{state.bootstrapAvailable ? 'تعيين جهاز المكتب مديراً عاماً' : 'ربط هذا المتصفح بالمدير العام'}</span>
        </button>
        <button
          onClick={copyDeviceId}
          className="w-full flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-slate-950/60 border border-slate-200/70 dark:border-white/10 text-[11px] text-slate-300 font-mono hover:border-amber-400/40"
        >
          <span className="truncate">{deviceId}</span>
          {copied ? <Check className="w-4 h-4 text-emerald-400" /> : <Copy className="w-4 h-4" />}
        </button>
        <button
          onClick={() => setShowPairing(true)}
          className="w-full flex items-center justify-center gap-2 px-4 py-2 rounded-xl border border-slate-200/70 dark:border-white/10 text-slate-500 dark:text-slate-400 text-[11px] font-bold hover:bg-white/5"
        >
          <Monitor className="w-3.5 h-3.5" />
          <span>دخول جهاز آخر من هذا المتصفح</span>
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

  // التليفون: مسح الكود. الكمبيوتر (مساعد): التلات قيم أو ملف — مفيش كاميرا.
  return card(
    <div className="space-y-4">
      {state.error && <p className="text-[11px] text-amber-200 leading-relaxed">{state.error}</p>}
      {isAssistantEdition ? (
        <DesktopPairingForm
          initial={{ hubUrl: getHubBaseUrl() }}
          onPaired={() => {
            void session.refresh();
          }}
        />
      ) : (
        <PairingScanner
          initialHubUrl={getHubBaseUrl()}
          onPaired={() => {
            void session.refresh();
          }}
        />
      )}
      {isOfficePc && (
        <button
          onClick={() => setShowPairing(false)}
          className="w-full flex items-center justify-center gap-2 px-4 py-2 rounded-xl border border-slate-200/70 dark:border-white/10 text-slate-500 dark:text-slate-400 text-[11px] font-bold hover:bg-white/5"
        >
          <LogOut className="w-3.5 h-3.5" />
          <span>رجوع إلى شاشة جهاز المكتب</span>
        </button>
      )}
    </div>
  );
};
