import React from 'react';
import { AlertTriangle } from 'lucide-react';
import { isNativeShell } from '../lib/hubEndpoint';

/**
 * بانر حفظ البيانات: لو المكتب مش قادر يكتب على القرص، الواجهة بتقوله بصوت
 * عالي — المسار والسبب — بدل ما الحفظ يفشل في صمت والبيانات تختفي بعد ما
 * يقفل البرنامج ويفتحه. بيقرأ من /api/health كل نص دقيقة.
 */
export const StorageHealthBanner: React.FC = () => {
  const [failure, setFailure] = React.useState<{ error: string; path: string } | null>(null);

  React.useEffect(() => {
    if (isNativeShell()) return; // التليفون مش بيكتب على قرص المكتب
    let alive = true;
    const read = async () => {
      try {
        const res = await fetch('/api/health', { headers: { 'Cache-Control': 'no-store' } });
        if (!res.ok) return;
        const body = await res.json();
        const store = body?.store;
        if (!alive || !store) return;
        setFailure(store.error ? { error: String(store.error), path: String(store.path || '') } : null);
      } catch {
        /* لو المكتب نفسه مش متاح، ده مش موضوع البانر ده */
      }
    };
    void read();
    const timer = window.setInterval(() => void read(), 60000);
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, []);

  if (!failure) return null;
  return (
    <div className="fixed top-0 inset-x-0 z-[70] bg-rose-600 text-white px-3 py-2 text-[12px] font-bold flex items-start gap-2 shadow-lg" dir="rtl">
      <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
      <span className="leading-5">
        البيانات مااتحفظتش على القرص: {failure.error}
        {failure.path ? (
          <>
            {' — '}
            <bdi className="font-mono text-[11px]" dir="ltr">{failure.path}</bdi>
          </>
        ) : null}
        <br />
        <span className="font-normal">أي حاجة تدخلها دلوقتي هتضيع لما تقفل البرنامج. راجع صلاحيات المجلد أو برنامج الحماية، وبعدها أعد الإدخال.</span>
      </span>
    </div>
  );
};

export default StorageHealthBanner;
