import { useCallback, useEffect, useRef, useState } from 'react';
import { registerPlugin, type PluginListenerHandle } from '@capacitor/core';
import { getHubBaseUrl, isNativeShell } from './hubEndpoint';
import { readHubIdentity } from '../auth/hubClient';
import { readReminderSettings } from './sessionReminders';

export type NoticeTarget = { kind: 'session'; sessionId: string; date: string } | { kind: 'approvals' };
export type OfficeNoticeItem = NoticeTarget & { id: string; title: string; count?: number };
type FeedResult = { state: string; items: OfficeNoticeItem[]; checkedAt: number; allowed: boolean };
type NoticePlugin = {
  configure(input: { hub: string; token: string; deviceId: string; reminders?: boolean; nightBefore?: string; sameDay?: string }): Promise<{ state: string }>;
  refresh(input: { post: boolean }): Promise<FeedResult>;
  permissionStatus(): Promise<{ allowed: boolean }>;
  askPermission(): Promise<{ allowed: boolean }>;
  openSettings(): Promise<void>;
  takeLaunchTarget(): Promise<NoticeTarget | Record<string, never>>;
  addListener(event: string, callback: () => void): Promise<PluginListenerHandle>;
};
const OfficeNotices = registerPlugin<NoticePlugin>('OfficeNotices');
const PROMPT = 'إشعارات أندرويد بتنبهك بالجلسات والاعتمادات اللي وصلت من المكتب، حتى لو التطبيق مش مفتوح.';
export const noticeStates: Record<string, string> = {
  connected: 'اتراجع من جهاز المكتب', checking: 'بنفحص جهاز المكتب…',
  'not-paired': 'اربط التليفون بجهاز المكتب الأول.', unauthorized: 'الربط مش مصرح بيه من المكتب دلوقتي.',
  unreachable: 'جهاز المكتب مش متاح دلوقتي. مفيش إشعارات جديدة من غير اتصال.',
  'upgrade-hub': 'حدّث نسخة جهاز المكتب عشان التليفون يقدر يقرأ الإشعارات.',
  'invalid-hub': 'عنوان المكتب مش مدعوم للإشعارات. استخدم عنوان الشبكة الداخلي أو رابط HTTPS.',
  unsupported: 'إصدار أندرويد ده مش بيدعم الحفظ الآمن لربط إشعارات المكتب.',
};

export function useOfficeNotices(ready: boolean, onTarget: (target: NoticeTarget) => void) {
  const enabled = isNativeShell();
  const [feed, setFeed] = useState<FeedResult>({ state: 'checking', items: [], checkedAt: 0, allowed: false });
  const [permissionExplainer, setPermissionExplainer] = useState(false);
  const [permissionAnswered, setPermissionAnswered] = useState(false);
  const targetHandler = useRef(onTarget);
  targetHandler.current = onTarget;
  const pending = useRef<Promise<void> | null>(null);
  const last = useRef(0);
  const sync = useCallback((force = false) => {
    if (!enabled || !ready) return Promise.resolve();
    if (pending.current) return pending.current;
    if (!force && Date.now() - last.current < 25_000) return Promise.resolve();
    last.current = Date.now();
    pending.current = (async () => {
      const identity = readHubIdentity();
      const settings = readReminderSettings();
      try {
        const configured = await OfficeNotices.configure({ hub: getHubBaseUrl(), token: identity?.token || '', deviceId: identity?.deviceId || '', reminders: settings.enabled, nightBefore: settings.nightBefore, sameDay: settings.sameDay });
        if (configured.state !== 'configured') {
          const p = await OfficeNotices.permissionStatus();
          setFeed({ state: configured.state, allowed: Boolean(p.allowed), checkedAt: 0, items: [] });
        } else {
          setFeed(await OfficeNotices.refresh({ post: true }));
        }
      } catch { setFeed((prev) => ({ ...prev, state: 'unreachable', items: [] })); }
      finally { pending.current = null; }
    })();
    return pending.current;
  }, [enabled, ready]);
  useEffect(() => {
    if (!enabled || !ready) return;
    let disposed = false;
    let remove: PluginListenerHandle | undefined;
    const target = () => void OfficeNotices.takeLaunchTarget().then((item) => {
      if (!disposed && (item.kind === 'session' || item.kind === 'approvals')) targetHandler.current(item as NoticeTarget);
    }).catch(() => {});
    const active = () => { if (!document.hidden) { void sync(); target(); } };
    const reconfigure = () => void sync(true);
    active();
    void OfficeNotices.addListener('officeNoticeTap', target).then((handle) => { if (disposed) void handle.remove(); else remove = handle; }).catch(() => {});
    document.addEventListener('visibilitychange', active);
    window.addEventListener('focus', active);
    window.addEventListener('legalai-reminders-updated', reconfigure);
    window.addEventListener('legalai-notice-identity-changed', reconfigure);
    return () => {
      disposed = true; void remove?.remove();
      document.removeEventListener('visibilitychange', active);
      window.removeEventListener('focus', active);
      window.removeEventListener('legalai-reminders-updated', reconfigure);
      window.removeEventListener('legalai-notice-identity-changed', reconfigure);
    };
  }, [enabled, ready, sync]);
  const ask = async () => {
    setPermissionExplainer(false);
    try {
      const granted = await OfficeNotices.askPermission();
      setPermissionAnswered(true);
      setFeed((prior) => ({ ...prior, allowed: Boolean(granted.allowed) }));
      if (granted.allowed) await sync(true);
    } catch { setPermissionAnswered(true); }
  };
  return enabled ? { feed, sync, permissionExplainer, setPermissionExplainer, permissionAnswered, ask,
    permissionCopy: PROMPT, openSettings: () => OfficeNotices.openSettings().catch(() => {}), open: onTarget } : undefined;
}

export type OfficeNoticesUI = NonNullable<ReturnType<typeof useOfficeNotices>>;

export async function clearNativeNoticeIdentity() {
  if (!isNativeShell()) return;
  try { await OfficeNotices.configure({ hub: '', token: '', deviceId: '' }); } catch { /* older APK */ }
}
