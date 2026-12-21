/**
 * ضوء حالة المكتب: «متصل» لما الإنترنت وشبكة Tailscale شغالين، و«غير متصل» لحظة
 * ما أي واحد فيهم يقف. الحالة دي بتتقري من الجهاز نفسه (واجهة الشبكة + Tailscale
 * من قراءة محلية على السيرفر المحلي) — مفيش فحص خارجي، مفيش انتظار، مفيش وصلة.
 */
import { useEffect, useState } from 'react';

export type OfficeSelfStatus = 'active' | 'offline';

export function useOfficeSelfStatus(enabled: boolean): OfficeSelfStatus {
  const [status, setStatus] = useState<OfficeSelfStatus>('active');
  useEffect(() => {
    if (!enabled) return;
    let alive = true;
    let timer: ReturnType<typeof setInterval> | null = null;
    const read = async () => {
      let tailscale = true;
      try {
        const res = await fetch('/api/office/self-status', { headers: { Accept: 'application/json' } });
        const body = await res.json();
        tailscale = Boolean(body && body.tailscale);
      } catch {
        tailscale = true; // قراءة محلية فشلت: مش معنى إن المكتب مش واصل
      }
      const online = typeof navigator === 'undefined' ? true : navigator.onLine !== false;
      if (alive) setStatus(online && tailscale ? 'active' : 'offline');
    };
    const onOnline = () => { void read(); };
    const onOffline = () => { if (alive) setStatus('offline'); };
    void read();
    timer = setInterval(() => { void read(); }, 2000);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      alive = false;
      if (timer) clearInterval(timer);
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, [enabled]);
  return status;
}
