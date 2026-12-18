import React from 'react';
import { KeyRound, Server, ShieldCheck, Upload, Loader2, CheckCircle2, XCircle } from 'lucide-react';
import { hubPairDevice } from '../auth/hubClient';
import { normalizeHubUrl, setHubBaseUrl } from '../lib/hubEndpoint';

/**
 * ربط جهاز كمبيوتر (نسخة المساعد) بجهاز المكتب بثلاث قيم:
 *   1) عنوان جهاز المكتب (IP أو اسم Tailscale + المنفذ)
 *   2) التوكن
 *   3) كود التأكيد
 * أو باستيرادهم من الملف اللي بيصدّره جهاز المكتب. مفيش كاميرا ولا QR هنا —
 * مسح الكود يخص التليفون فقط.
 */
export interface DesktopPairingValues {
  hubUrl: string;
  token: string;
  code: string;
}

export function buildPairingFileContent(values: DesktopPairingValues, meta?: { officeName?: string; expiresAt?: string }): string {
  return JSON.stringify(
    {
      app: 'LegalAI Pro',
      kind: 'desktop-pairing',
      version: 1,
      hubUrl: values.hubUrl,
      token: values.token,
      code: values.code,
      officeName: meta?.officeName || '',
      expiresAt: meta?.expiresAt || '',
      exportedAt: new Date().toISOString(),
    },
    null,
    2
  );
}

export function parsePairingFile(text: string): DesktopPairingValues | null {
  try {
    const data = JSON.parse(text);
    if (!data || typeof data !== 'object') return null;
    let hubUrl = String(data.hubUrl || data.ip || data.address || '').trim();
    const token = String(data.token || '');
    const code = String(data.code || data.confirmationCode || '');
    // المنفذ بييجي من جهاز المكتب نفسه، فالمساعد بيستخدمه زي ما هو ومش بيفترض 3000.
    const port = String(data.port || '').trim();
    if (hubUrl && port && !/^https?:\/\/[^/]+:\d+$/i.test(hubUrl) && !/^[^/:]+:\d+$/.test(hubUrl.replace(/^https?:\/\//i, ''))) {
      hubUrl = `${hubUrl.replace(/\/+$/, '')}:${port}`;
    }
    if (!hubUrl && !token && !code) return null;
    return { hubUrl, token, code };
  } catch {
    return null;
  }
}

export const DesktopPairingForm: React.FC<{
  onPaired: () => void;
  initial?: Partial<DesktopPairingValues>;
}> = ({ onPaired, initial }) => {
  const [hubUrl, setHubUrl] = React.useState(initial?.hubUrl || '');
  const [token, setToken] = React.useState(initial?.token || '');
  const [code, setCode] = React.useState(initial?.code || '');
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [imported, setImported] = React.useState<string | null>(null);

  const importFile = async (file: File) => {
    const text = await file.text();
    const parsed = parsePairingFile(text);
    if (!parsed) {
      setError('الملف مش ملف ربط صالح. اطلب من جهاز المكتب يصدّر ملف ربط جديد.');
      return;
    }
    setHubUrl(parsed.hubUrl);
    setToken(parsed.token);
    setCode(parsed.code);
    setImported(file.name);
    setError(null);
  };

  const submit = async () => {
    setError(null);
    const hub = normalizeHubUrl(hubUrl.trim());
    if (!hub) {
      setError('اكتب عنوان جهاز المكتب مع المنفذ الظاهر عليه، مثال: http://192.168.1.10:3000');
      return;
    }
    if (!token.trim() && !code.trim()) {
      setError('اكتب التوكن أو كود التأكيد (أو استورد ملف الربط).');
      return;
    }
    setBusy(true);
    try {
      setHubBaseUrl(hub);
      const result = await hubPairDevice({
        hubUrl: hub,
        token: token.trim(),
        code: code.trim().toUpperCase(),
        deviceName: `مساعد — ${navigator.platform || 'Windows'}`,
      });
      if (result.ok) {
        onPaired();
        return;
      }
      setError(
        result.status === 0
          ? 'مفيش رد من العنوان ده. اتأكد إن جهاز المكتب شغال وإن العنوان صح (شبكة واحدة أو Tailscale).'
          : result.message || result.error || 'تعذر الربط. اطلب توكن وكود جديدين من جهاز المكتب.'
      );
    } catch (err: any) {
      setError(err?.message || 'تعذر إتمام الربط.');
    } finally {
      setBusy(false);
    }
  };

  const field = (
    label: string,
    icon: React.ReactNode,
    value: string,
    onChange: (v: string) => void,
    placeholder: string,
    mono = false,
    dir: 'rtl' | 'ltr' = 'ltr'
  ) => (
    <div>
      <label className="flex items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-300 font-semibold mb-1.5">
        {icon}
        <span>{label}</span>
      </label>
      <div className="flex items-center gap-1.5">
        <input
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={placeholder}
          dir={dir}
          className={`flex-1 liquid-glass-input rounded-xl px-3 py-2 text-slate-100 focus:outline-none ${mono ? 'font-mono text-[12px]' : 'text-xs'}`}
        />
        <button
          type="button"
          onClick={async () => {
            try {
              const text = await navigator.clipboard.readText();
              if (text) onChange(text.trim());
            } catch {
              /* المتصفح مش بيسمح بالقراءة */
            }
          }}
          className="shrink-0 px-2.5 py-2 rounded-xl bg-white/5 border border-slate-200/70 dark:border-white/10 text-slate-500 dark:text-slate-300 text-[11px] font-bold hover:bg-white/10"
          title="لصق"
        >
          لصق
        </button>
      </div>
    </div>
  );

  return (
    <div className="space-y-3">
      <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
        افتح جهاز المكتب → المستخدمون والصلاحيات → إضافة جهاز، وخد منه التلات قيم، أو استورد ملف الربط اللي صدّره.
      </p>

      <label className="flex items-center justify-center gap-2 w-full px-3 py-2 rounded-xl border border-dashed border-white/20 text-[11px] font-bold text-slate-500 dark:text-slate-300 hover:border-amber-400/40 cursor-pointer">
        <Upload className="w-3.5 h-3.5 text-amber-400" />
        <span>{imported ? `تم استيراد: ${imported}` : 'استيراد ملف الربط (JSON)'}</span>
        <input
          type="file"
          accept=".json,.txt,application/json,text/plain"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) void importFile(f);
          }}
        />
      </label>

      {field('عنوان جهاز المكتب (IP والمنفذ)', <Server className="w-3.5 h-3.5 text-sky-400" />, hubUrl, setHubUrl, 'http://192.168.1.10:المنفذ-من-جهاز-المكتب'.replace('-من-جهاز-المكتب',''))}
      {field('التوكن', <KeyRound className="w-3.5 h-3.5 text-amber-400" />, token, setToken, 'التوكن من جهاز المكتب', true)}
      {field('كود التأكيد', <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />, code, setCode, 'مثال: A1B2-C3D4', true)}

      {error && (
        <div className="flex items-start gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 p-2.5 text-[11px] text-rose-200">
          <XCircle className="w-3.5 h-3.5 mt-0.5 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      <button
        type="button"
        onClick={submit}
        disabled={busy}
        className="w-full flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-gradient-to-r from-amber-500 to-amber-600 text-slate-950 text-xs font-bold disabled:opacity-60"
      >
        {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <CheckCircle2 className="w-4 h-4" />}
        <span>{busy ? 'جاري الربط…' : 'ربط الجهاز بجهاز المكتب'}</span>
      </button>
    </div>
  );
};
