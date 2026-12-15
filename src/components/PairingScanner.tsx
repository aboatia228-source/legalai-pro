import React from 'react';
import jsQR from 'jsqr';
import { Camera, CameraOff, Loader2, QrCode, Keyboard, AlertTriangle, CheckCircle2 } from 'lucide-react';
import { ensureDeviceId, hubPairDevice, type PairingResult } from '../auth/hubClient';
import { getHubBaseUrl, normalizeHubUrl, setHubBaseUrl } from '../lib/hubEndpoint';
import { APP_VERSION, APP_VERSION_CODE } from '../lib/appVersion';

interface Props {
  /** Called once the hub accepted the device. The parent refreshes the session. */
  onPaired: (result: PairingResult) => void;
  /** Optional address already known on this device. */
  initialHubUrl?: string;
}

type Phase = 'idle' | 'starting' | 'scanning' | 'denied' | 'error';

const DEVICE_NAME = (() => {
  if (typeof navigator === 'undefined') return 'جهاز';
  const ua = navigator.userAgent || '';
  if (/Android/i.test(ua)) return 'هاتف أندرويد';
  if (/iPhone|iPad/i.test(ua)) return 'جهاز آيفون';
  if (/Windows/i.test(ua)) return 'جهاز ويندوز';
  return 'جهاز';
})();

/**
 * دخول الجهاز بمسح رمز الربط من جهاز المكتب.
 *
 * الرمز يحمل عنوان المكتب وتوكن ربط قصير العمر والدور والفرع. المسح هو تسجيل
 * الدخول: لا حساب بريد ولا جوجل. البديل اليدوي (عنوان المكتب + الكود المكتوب)
 * يبقى ظاهراً لو رفض المستخدم الكاميرا أو لم تعمل.
 */
export const PairingScanner: React.FC<Props> = ({ onPaired, initialHubUrl }) => {
  const videoRef = React.useRef<HTMLVideoElement | null>(null);
  const canvasRef = React.useRef<HTMLCanvasElement | null>(null);
  const streamRef = React.useRef<MediaStream | null>(null);
  const rafRef = React.useRef<number | null>(null);
  const handledRef = React.useRef(false);

  const [phase, setPhase] = React.useState<Phase>('idle');
  const [message, setMessage] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);
  // الإدخال اليدوي مفتوح من الأول: الجهاز اللي مش لاقي مكان يكتب فيه الكود
  // بيبقى مستحيل يعاد ربطه. الكاميرا فوقه زي ما هي.
  const [showManual, setShowManual] = React.useState(true);
  const [manualHub, setManualHub] = React.useState(initialHubUrl || '');
  const [manualCode, setManualCode] = React.useState('');
  const [deviceId] = React.useState(() => ensureDeviceId());
  const [attempts, setAttempts] = React.useState<Array<{ url: string; detail: string; ok: boolean }>>([]);

  const stopCamera = React.useCallback(() => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    const stream = streamRef.current;
    if (stream) {
      stream.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
    const video = videoRef.current;
    if (video) {
      try {
        video.srcObject = null;
      } catch {
        /* ignore */
      }
    }
  }, []);

  React.useEffect(() => () => stopCamera(), [stopCamera]);

  const pair = React.useCallback(
    async (input: { hubUrl?: string; hubCandidates?: string[]; token?: string; code?: string }) => {
      setBusy(true);
      setMessage(null);
      try {
        const typed = normalizeHubUrl(input.hubUrl || manualHub || '');
        // The QR carries every address the hub answers on (LAN + Tailscale): try
        // each one until the hub replies, so the phone works on either network.
        const candidates: string[] = [];
        const addCandidate = (value?: string | null) => {
          const hub = normalizeHubUrl(value || '');
          if (hub && !candidates.includes(hub)) candidates.push(hub);
        };
        addCandidate(typed);
        (input.hubCandidates || []).forEach(addCandidate);
        if (candidates.length === 0) {
          setMessage('اكتب عنوان جهاز المكتب أولاً (مثال: http://100.101.102.103:3001).');
          setShowManual(true);
          return;
        }

        let lastMessage: string | null = null;
        setAttempts([]);
        // Only a hub address that actually answered is kept on this device, so a
        // typo never becomes the address we prefill next launch.
        const previousHub = getHubBaseUrl();
        let pairedHub = '';
        for (const hub of candidates) {
          setHubBaseUrl(hub);
          const result = await hubPairDevice({
            hubUrl: hub,
            token: input.token,
            code: input.code,
            deviceName: DEVICE_NAME,
          });
          const detail = result.ok
            ? 'تم الربط'
            : `${result.status === 0 ? 'لا يوجد رد من العنوان' : `رمز ${result.status}`} — ${
                result.message || result.error || 'خطأ غير معروف'
              }`;
          setAttempts((prev) => [...prev, { url: hub, detail, ok: result.ok }]);
          if (result.ok) {
            pairedHub = hub;
            setHubBaseUrl(hub);
            onPaired(result);
            return;
          }
          lastMessage = result.message || 'تعذر ربط الجهاز. اطلب رمزاً جديداً من جهاز المكتب.';
          // status 0 = the address did not answer at all; try the next one.
          if (result.status !== 0) break;
        }
        // Nothing answered: put back the last known-good address (if any).
        if (!pairedHub) setHubBaseUrl(previousHub);
        setMessage(lastMessage || 'تعذر الوصول إلى جهاز المكتب من أي عنوان. تأكد من Tailscale أو نفس الشبكة.');
        setShowManual(true);
      } finally {
        setBusy(false);
      }
    },
    [manualHub, onPaired]
  );

  const handleScanText = React.useCallback(
    (raw: string) => {
      if (handledRef.current) return;
      handledRef.current = true;
      stopCamera();
      let payload: any = null;
      try {
        payload = JSON.parse(raw);
      } catch {
        payload = null;
      }
      if (!payload || payload.proto !== 'legalai-pair-v1' || (!payload.token && !payload.code)) {
        setPhase('error');
        setMessage(
          'هذا الرمز ليس رمز ربط من جهاز المكتب. امسح الرمز الظاهر في شاشة «المستخدمون والصلاحيات» ← «ربط جهاز جديد».'
        );
        handledRef.current = false;
        return;
      }
      setPhase('idle');
      void pair({
        hubUrl: payload.hub,
        hubCandidates: Array.isArray(payload.hubCandidates) ? payload.hubCandidates.map(String) : [],
        token: payload.token,
        code: payload.code,
      });
    },
    [pair, stopCamera]
  );

  const scanFrame = React.useCallback(() => {
    const video = videoRef.current;
    const canvas = canvasRef.current;
    if (!video || !canvas || !streamRef.current) return;
    if (video.readyState >= 2 && video.videoWidth > 0) {
      const width = Math.min(520, video.videoWidth);
      const height = Math.round((video.videoHeight / video.videoWidth) * width);
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (ctx) {
        ctx.drawImage(video, 0, 0, width, height);
        const image = ctx.getImageData(0, 0, width, height);
        const found = jsQR(image.data, image.width, image.height, { inversionAttempts: 'dontInvert' });
        if (found && found.data) {
          handleScanText(found.data);
          return;
        }
      }
    }
    rafRef.current = requestAnimationFrame(scanFrame);
  }, [handleScanText]);

  const startCamera = React.useCallback(async () => {
    setMessage(null);
    setPhase('starting');
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      setPhase('error');
      setMessage('هذا الجهاز لا يفتح الكاميرا من داخل التطبيق. استخدم الكود المكتوب من جهاز المكتب.');
      setShowManual(true);
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: 'environment' } },
        audio: false,
      });
      streamRef.current = stream;
      const video = videoRef.current;
      if (!video) return;
      video.srcObject = stream;
      video.muted = true;
      try {
        await video.play();
      } catch {
        /* autoplay is best-effort; the frames still arrive */
      }
      setPhase('scanning');
      handledRef.current = false;
      rafRef.current = requestAnimationFrame(scanFrame);
    } catch (err: any) {
      const name = String(err?.name || '');
      const denied = name === 'NotAllowedError' || name === 'SecurityError' || name === 'PermissionDeniedError';
      setPhase(denied ? 'denied' : 'error');
      setMessage(
        denied
          ? 'تم رفض إذن الكاميرا. فعّل الكاميرا للتطبيق من إعدادات الهاتف ثم أعد المحاولة، أو استخدم الكود المكتوب من جهاز المكتب.'
          : 'تعذر تشغيل الكاميرا. استخدم الكود المكتوب من جهاز المكتب.'
      );
      setShowManual(true);
    }
  }, [scanFrame]);

  /** Still-image fallback: photograph the QR and decode the photo. */
  const decodePhoto = React.useCallback(
    (file: File | null) => {
      if (!file) return;
      setMessage(null);
      const reader = new FileReader();
      reader.onload = () => {
        const img = new Image();
        img.onload = () => {
          try {
            const canvas = document.createElement('canvas');
            const scale = Math.min(1, 1200 / Math.max(img.width, img.height));
            canvas.width = Math.max(1, Math.round(img.width * scale));
            canvas.height = Math.max(1, Math.round(img.height * scale));
            const ctx = canvas.getContext('2d');
            if (!ctx) throw new Error('no canvas');
            ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
            const image = ctx.getImageData(0, 0, canvas.width, canvas.height);
            const found = jsQR(image.data, image.width, image.height, { inversionAttempts: 'attemptBoth' });
            if (found && found.data) {
              handleScanText(found.data);
            } else {
              setMessage('لم نتعرف على رمز في الصورة. قرّب الكاميرا من الرمز أو استخدم الكود المكتوب.');
              setShowManual(true);
            }
          } catch {
            setMessage('تعذر قراءة الصورة. استخدم الكود المكتوب من جهاز المكتب.');
            setShowManual(true);
          }
        };
        img.onerror = () => {
          setMessage('تعذر فتح الصورة. استخدم الكود المكتوب من جهاز المكتب.');
          setShowManual(true);
        };
        img.src = String(reader.result || '');
      };
      reader.readAsDataURL(file);
    },
    [handleScanText]
  );

  const submitManual = (e: React.FormEvent) => {
    e.preventDefault();
    const code = manualCode.trim().toUpperCase();
    if (!code) {
      setMessage('اكتب الكود المكتوب على شاشة جهاز المكتب.');
      return;
    }
    void pair({ hubUrl: manualHub, code });
  };

  return (
    <div className="space-y-3">
      <div className="rounded-2xl border border-slate-200/70 dark:border-white/10 bg-slate-950/60 p-3 space-y-3">
        <div className="flex items-center gap-2 text-[11px] font-bold text-amber-300">
          <QrCode className="w-4 h-4" />
          <span>امسح رمز الربط من جهاز المكتب</span>
        </div>

        <div className="relative rounded-xl overflow-hidden bg-black/60 border border-slate-200/70 dark:border-white/10 aspect-[4/3] flex items-center justify-center">
          <video
            ref={videoRef}
            playsInline
            muted
            className={`w-full h-full object-cover ${phase === 'scanning' ? '' : 'hidden'}`}
          />
          <canvas ref={canvasRef} className="hidden" />
          {phase !== 'scanning' && (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 p-4 text-center">
              {phase === 'starting' ? (
                <>
                  <Loader2 className="w-6 h-6 animate-spin text-amber-400" />
                  <p className="text-[11px] text-slate-500 dark:text-slate-300">جارٍ تشغيل الكاميرا…</p>
                </>
              ) : phase === 'denied' ? (
                <>
                  <CameraOff className="w-7 h-7 text-amber-300" />
                  <p className="text-[11px] text-amber-200 leading-relaxed">{message}</p>
                </>
              ) : (
                <>
                  <Camera className="w-7 h-7 text-slate-500 dark:text-slate-300" />
                  <p className="text-[11px] text-slate-500 dark:text-slate-300 leading-relaxed">
                    سيطلب الهاتف إذن الكاميرا مرة واحدة. المسح هو تسجيل الدخول.
                  </p>
                  <button
                    type="button"
                    onClick={() => void startCamera()}
                    className="px-4 py-2 rounded-xl bg-amber-500 text-slate-950 text-[11px] font-bold hover:bg-amber-400"
                  >
                    بدء المسح بالكاميرا
                  </button>
                </>
              )}
            </div>
          )}
          {phase === 'scanning' && (
            <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
              <div className="w-40 h-40 border-2 border-amber-400/80 rounded-2xl shadow-[0_0_0_9999px_rgba(0,0,0,0.35)]" />
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {phase === 'scanning' ? (
            <button
              type="button"
              onClick={() => {
                stopCamera();
                setPhase('idle');
              }}
              className="px-3 py-1.5 rounded-lg border border-white/15 text-slate-500 dark:text-slate-300 text-[11px] font-bold hover:bg-white/5"
            >
              إيقاف الكاميرا
            </button>
          ) : (
            <button
              type="button"
              onClick={() => void startCamera()}
              className="px-3 py-1.5 rounded-lg border border-white/15 text-slate-500 dark:text-slate-300 text-[11px] font-bold hover:bg-white/5"
            >
              <span className="flex items-center gap-1.5">
                <Camera className="w-3.5 h-3.5" />
                <span>تشغيل الكاميرا</span>
              </span>
            </button>
          )}

          <label className="px-3 py-1.5 rounded-lg border border-white/15 text-slate-500 dark:text-slate-300 text-[11px] font-bold hover:bg-white/5 cursor-pointer">
            <span>تصوير الرمز بدل المسح</span>
            <input
              type="file"
              accept="image/*"
              capture="environment"
              className="hidden"
              onChange={(e) => decodePhoto(e.target.files?.[0] || null)}
            />
          </label>

          {(phase === 'error' || phase === 'denied' || attempts.some((a) => !a.ok)) && (
            <button
              type="button"
              onClick={() => setShowManual((v) => !v)}
              className="px-3 py-1.5 rounded-lg border border-white/15 text-slate-500 dark:text-slate-300 text-[11px] font-bold hover:bg-white/5"
            >
              <span className="flex items-center gap-1.5">
                <Keyboard className="w-3.5 h-3.5" />
                <span>{showManual ? 'إخفاء الإدخال اليدوي' : 'إدخال الكود يدوياً'}</span>
              </span>
            </button>
          )}
        </div>
      </div>

      {showManual && (
        <form onSubmit={submitManual} className="rounded-2xl border border-sky-500/30 bg-sky-500/10 p-3 space-y-2">
          <p className="text-[11px] text-sky-100 leading-relaxed">
            من جهاز المكتب: «المستخدمون والصلاحيات» ← «ربط جهاز جديد» ← اكتب الكود كما هو ظاهر.
          </p>
          {!initialHubUrl && <label className="block text-[10px] text-sky-200">عنوان جهاز المكتب</label>}
          {!initialHubUrl && <input
            type="text"
            dir="ltr"
            value={manualHub}
            onChange={(e) => setManualHub(e.target.value)}
            placeholder="اكتب العنوان هنا — مثال: http://100.101.102.103:3000"
            className="w-full bg-slate-900/70 border border-white/15 rounded-lg px-2 py-1.5 text-[11px] text-slate-100 placeholder:text-slate-500 placeholder:italic placeholder:text-[10px] focus:outline-none focus:border-sky-400/60"
          />}
          <label className="block text-[10px] text-sky-200">كود الربط</label>
          <input
            type="text"
            dir="ltr"
            value={manualCode}
            onChange={(e) => setManualCode(e.target.value.toUpperCase())}
            placeholder="اكتب الكود — مثال: ABC-DEF"
            className="w-full bg-slate-900/70 border border-white/15 rounded-lg px-2 py-1.5 text-[13px] tracking-widest text-center font-mono text-slate-100 placeholder:text-slate-500 placeholder:italic placeholder:text-[10px] placeholder:tracking-normal focus:outline-none focus:border-sky-400/60"
          />
          {/* العنوان اللي الجهاز بيستخدمه فعلاً، وآخر مرة نجحت المزامنة — مش مثال. */}
          <div className="rounded-xl bg-slate-950/40 border border-white/10 px-2.5 py-2 space-y-1">
            <p className="text-[10px] text-sky-200">
              العنوان المحفوظ على الجهاز:{' '}
              <span dir="ltr" className="font-mono text-[10px] text-slate-100">
                {initialHubUrl || getHubBaseUrl() || 'مفيش — لسه متربطش'}
              </span>
            </p>
            <p className="text-[10px] text-sky-200">
              آخر مزامنة ناجحة:{' '}
              <span className="font-mono text-[10px] text-slate-100">
                {(() => {
                  try {
                    return localStorage.getItem('legalai_last_sync_time') || 'لسه مفيش';
                  } catch {
                    return 'لسه مفيش';
                  }
                })()}
              </span>
            </p>
          </div>
          <button
            type="submit"
            disabled={busy}
            className="w-full flex items-center justify-center gap-2 px-4 py-2 rounded-xl bg-sky-500 text-slate-950 text-[11px] font-bold hover:bg-sky-400 disabled:opacity-60"
          >
            {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <CheckCircle2 className="w-4 h-4" />}
            <span>ربط الجهاز</span>
          </button>
        </form>
      )}

      {message && !(phase === 'denied') && (
        <div className="flex items-start gap-2 text-[11px] text-amber-200 bg-amber-500/10 border border-amber-500/30 rounded-xl p-3">
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{message}</span>
        </div>
      )}

      {busy && (
        <div className="flex items-center gap-2 text-[11px] text-slate-500 dark:text-slate-300">
          <Loader2 className="w-4 h-4 animate-spin text-amber-400" />
          <span>جارٍ ربط الجهاز بجهاز المكتب…</span>
        </div>
      )}

      {attempts.length > 0 && (
        <details className="rounded-xl border border-slate-200/70 dark:border-white/10 bg-slate-950/50 p-2" open={attempts.every((a) => !a.ok)}>
          <summary className="text-[10px] font-bold text-slate-500 dark:text-slate-300 cursor-pointer">
            تفاصيل محاولة الاتصال بجهاز المكتب
          </summary>
          <div className="mt-1.5 space-y-1" dir="ltr">
            {attempts.map((attempt, idx) => (
              <p key={`${attempt.url}-${idx}`} className={`text-[9px] font-mono ${attempt.ok ? 'text-emerald-300' : 'text-slate-500 dark:text-slate-400'}`}>
                {attempt.url} — {attempt.detail}
              </p>
            ))}
          </div>
        </details>
      )}

      <p className="text-[10px] text-slate-600 dark:text-slate-400" dir="ltr">
        v{APP_VERSION} · build {APP_VERSION_CODE} · device: {deviceId}
      </p>
    </div>
  );
};
