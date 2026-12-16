import React from 'react';
import { AlertTriangle } from 'lucide-react';

/**
 * بيانات نسخة قديمة على نفس الجهاز: البرنامج مش بيقراها، ولازم يقول كده.
 * من غير السطر ده، صاحب المكتب يفتكر إن الريانستول رجّع بياناته القديمة.
 */
export const LegacyDataNotice: React.FC = () => {
  const [paths, setPaths] = React.useState<string[]>([]);
  React.useEffect(() => {
    let cancelled = false;
    fetch('/api/health', { headers: { 'Cache-Control': 'no-store' } })
      .then((r) => (r.ok ? r.json() : null))
      .then((body) => {
        if (cancelled) return;
        const list = Array.isArray(body?.legacyData) ? body.legacyData.filter((p: unknown) => typeof p === 'string') : [];
        setPaths(list);
      })
      .catch(() => {
        /* الشاشة دي إضافة، وفشلها مش مشكلة */
      });
    return () => {
      cancelled = true;
    };
  }, []);

  if (paths.length === 0) return null;
  return (
    <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-[11px] leading-relaxed text-amber-100">
      <div className="mb-1 flex items-center gap-1.5 font-bold">
        <AlertTriangle className="h-3.5 w-3.5" />
        فيه بيانات من نسخة قديمة على الجهاز — البرنامج مش بيقراها
      </div>
      <ul className="space-y-0.5 font-mono text-[10.5px] text-amber-200/90">
        {paths.map((p) => (
          <li key={p} className="break-all">
            <bdi>{p}</bdi>
          </li>
        ))}
      </ul>
      <p className="mt-1 text-amber-200/80">لو مش محتاجها امسحها يدوي، أو من إلغاء التثبيت.</p>
    </div>
  );
};

export default LegacyDataNotice;
