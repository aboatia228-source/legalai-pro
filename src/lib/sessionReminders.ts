/**
 * تنبيهات الجلسات — بتوصل والتطبيق مقفول.
 *
 * التليفون: تنبيهات محلية مجدولة على الجهاز نفسه (@capacitor/local-notifications)،
 * فبتضرب من غير إنترنت ومن غير ما التطبيق يكون شغال.
 * الكمبيوتر: تنبيه نظام من التطبيق (Electron/المتصفح) — بيحتاج التطبيق شغال.
 *
 * الإلغاء دائم: أي تنبيه المستخدم قفله بيتسجل بـid ثابت (الجلسة + نوع التذكير)،
 * فمهما جت دورات مزامنة تاني ما بيرجعش يظهر.
 */

export interface ReminderSettings {
  enabled: boolean;
  /** وقت تذكير الليلة اللي قبل الجلسة (HH:mm محلي). */
  nightBefore: string;
  /** وقت تذكير صباح يوم الجلسة (HH:mm محلي). */
  sameDay: string;
}

export const DEFAULT_REMINDER_SETTINGS: ReminderSettings = {
  enabled: true,
  nightBefore: '20:00',
  sameDay: '08:00',
};

const SETTINGS_KEY = 'legalai_reminder_settings';
const DISMISS_KEY = 'legalai_dismissed_reminders';
const CHANNEL_ID = 'sessions';

export type ReminderKind = 'night_before' | 'same_day';

export interface SessionReminder {
  /** id ثابت: الجلسة + نوع التذكير — ما بيتغيّرش بين الدورات. */
  reminderId: string;
  sessionId: string;
  kind: ReminderKind;
  at: Date;
  title: string;
  body: string;
}

export function readReminderSettings(): ReminderSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (!raw) return { ...DEFAULT_REMINDER_SETTINGS };
    const parsed = JSON.parse(raw);
    return {
      enabled: parsed?.enabled !== false,
      nightBefore: typeof parsed?.nightBefore === 'string' && /^\d{2}:\d{2}$/.test(parsed.nightBefore)
        ? parsed.nightBefore
        : DEFAULT_REMINDER_SETTINGS.nightBefore,
      sameDay: typeof parsed?.sameDay === 'string' && /^\d{2}:\d{2}$/.test(parsed.sameDay)
        ? parsed.sameDay
        : DEFAULT_REMINDER_SETTINGS.sameDay,
    };
  } catch {
    return { ...DEFAULT_REMINDER_SETTINGS };
  }
}

export function writeReminderSettings(next: Partial<ReminderSettings>): ReminderSettings {
  const merged = { ...readReminderSettings(), ...next };
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(merged));
  } catch {
    /* التخزين المحلي مش متاح */
  }
  return merged;
}

export type DismissedMap = Record<string, { dismissedAt: string; sessionId?: string; kind?: string }>;

export function readDismissedReminders(): DismissedMap {
  try {
    const raw = localStorage.getItem(DISMISS_KEY);
    const parsed = raw ? JSON.parse(raw) : {};
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

/** قفل تنبيه بشكل دائم (بيتنادى عند الضغط على التنبيه أو قفله). */
export function dismissReminder(reminderId: string, meta?: { sessionId?: string; kind?: string }): void {
  if (!reminderId) return;
  try {
    const map = readDismissedReminders();
    map[reminderId] = { dismissedAt: new Date().toISOString(), ...(meta || {}) };
    localStorage.setItem(DISMISS_KEY, JSON.stringify(map));
  } catch {
    /* ignore */
  }
}

export function isReminderDismissed(reminderId: string, dismissed = readDismissedReminders()): boolean {
  return Boolean(dismissed[reminderId]);
}

/** id رقمي ثابت للتنبيه المحلي (Capacitor بيطلب رقم). */
function numericId(reminderId: string): number {
  let hash = 0;
  for (let i = 0; i < reminderId.length; i += 1) {
    hash = (hash * 31 + reminderId.charCodeAt(i)) | 0;
  }
  return Math.abs(hash) % 2147483000;
}

function atTime(dateISO: string, hhmm: string): Date | null {
  if (!/^\d{4}-\d{2}-\d{2}/.test(String(dateISO || ''))) return null;
  const [h, m] = hhmm.split(':').map((x) => parseInt(x, 10));
  if (!Number.isFinite(h) || !Number.isFinite(m)) return null;
  const d = new Date(`${String(dateISO).slice(0, 10)}T00:00:00`);
  if (Number.isNaN(d.getTime())) return null;
  d.setHours(h, m, 0, 0);
  return d;
}

/** يبني تذكيرات الجلسات القادمة (اللي لسه في المستقبل وغير مقفولة). */
export function buildSessionReminders(
  sessions: any[],
  settings: ReminderSettings = readReminderSettings(),
  dismissed: DismissedMap = readDismissedReminders(),
  now: Date = new Date()
): SessionReminder[] {
  if (!settings.enabled) return [];
  const out: SessionReminder[] = [];
  for (const s of Array.isArray(sessions) ? sessions : []) {
    if (!s || s.isDeleted || s.isArchived) continue;
    const dateISO = String(s.date || '').slice(0, 10);
    if (!dateISO) continue;
    const label = `${s.no ? `قضية ${s.no}` : 'جلسة'}${s.client ? ` — ${s.client}` : ''}`;
    const where = s.court ? ` في ${s.court}` : '';

    const night = atTime(dateISO, settings.nightBefore);
    if (night) {
      night.setDate(night.getDate() - 1);
      const reminderId = `sess-${s.id}-night_before`;
      if (night.getTime() > now.getTime() && !isReminderDismissed(reminderId, dismissed)) {
        out.push({
          reminderId,
          sessionId: String(s.id),
          kind: 'night_before',
          at: night,
          title: 'جلسة بكرة',
          body: `${label}${where} — ${dateISO}`,
        });
      }
    }

    const same = atTime(dateISO, settings.sameDay);
    if (same) {
      const reminderId = `sess-${s.id}-same_day`;
      if (same.getTime() > now.getTime() && !isReminderDismissed(reminderId, dismissed)) {
        out.push({
          reminderId,
          sessionId: String(s.id),
          kind: 'same_day',
          at: same,
          title: 'عندك جلسة النهارده',
          body: `${label}${where} — ${dateISO}`,
        });
      }
    }
  }
  return out.sort((a, b) => a.at.getTime() - b.at.getTime());
}

type Platform = 'android' | 'desktop' | 'web';

function currentPlatform(): Platform {
  if (typeof window === 'undefined') return 'web';
  const cap = (window as any).Capacitor;
  if (cap?.isNativePlatform?.()) return 'android';
  if ((window as any).electronAPI?.isElectron || (window as any).electronAPI?.getAllData) return 'desktop';
  return 'web';
}

async function localNotifications(): Promise<{ LN: any } | null> {
  try {
    const mod = await import('@capacitor/local-notifications');
    const plugin = mod.LocalNotifications;
    // ما ينفعش نعمل await للـplugin نفسه: الـproxy بتاع Capacitor عنده then بيرمي خطأ.
    return plugin ? { LN: plugin } : null;
  } catch {
    return null;
  }
}

let tapHandlerAttached = false;

/** الضغط على التنبيه = قفل دائم + إلغاء الجدولة. */
export async function attachReminderTapHandler(onDismissed?: (reminderId: string) => void): Promise<void> {
  if (tapHandlerAttached) return;
  const platform = currentPlatform();
  if (platform !== 'android') return;
  const resolved = await localNotifications();
  if (!resolved) return;
  const { LN } = resolved;
  tapHandlerAttached = true;
  // ملاحظة: addListener في نسخة الويب بترجّع الكائن نفسه مش Promise، فما بنعملوش await.
  try {
    LN.addListener('localNotificationActionPerformed', async (event: any) => {
      const extra = event?.notification?.extra || {};
      const reminderId = String(extra.reminderId || '');
      if (!reminderId) return;
      dismissReminder(reminderId, { sessionId: extra.sessionId, kind: extra.kind });
      try {
        await LN.cancel({ notifications: [{ id: Number(event?.notification?.id || numericId(reminderId)) }] });
      } catch {
        /* التنبيه اتشال خلاص */
      }
      onDismissed?.(reminderId);
    });
  } catch {
    /* تسجيل المستمع مش متاح على المنصة دي */
  }
}

/** يزامن جدول التنبيهات مع الجلسات الحالية. */
export async function syncSessionReminders(
  sessions: any[],
  options?: { settings?: ReminderSettings; onDismissed?: (reminderId: string) => void }
): Promise<{ platform: Platform; scheduled: number; skippedDismissed: number; reminders: SessionReminder[] }> {
  const settings = options?.settings || readReminderSettings();
  const dismissed = readDismissedReminders();
  const reminders = buildSessionReminders(sessions, settings, dismissed);
  const platform = currentPlatform();
  const totalUpcoming = (Array.isArray(sessions) ? sessions : []).filter(
    (s) => s && !s.isDeleted && !s.isArchived && String(s.date || '').slice(0, 10)
  ).length;
  const skippedDismissed = Math.max(0, totalUpcoming * 2 - reminders.length);

  if (platform === 'android') {
    const resolved = await localNotifications();
    if (!resolved) return { platform, scheduled: 0, skippedDismissed, reminders };
    const { LN } = resolved;
    try {
      const perm = await LN.checkPermissions();
      if (perm?.display !== 'granted') await LN.requestPermissions();
    } catch {
      /* لو رفض الإذن: مفيش جدولة */
    }
    // نلغي كل تنبيهات الجلسات القديمة قبل ما نجدول من جديد
    try {
      const pending = await LN.getPending();
      const ours = (pending?.notifications || [])
        .filter((n: any) => n?.extra?.reminderId)
        .map((n: any) => ({ id: n.id }));
      if (ours.length) await LN.cancel({ notifications: ours });
    } catch {
      /* ignore */
    }
    if (!reminders.length) return { platform, scheduled: 0, skippedDismissed, reminders };
    try {
      await LN.schedule({
        notifications: reminders.map((r) => ({
          id: numericId(r.reminderId),
          title: r.title,
          body: r.body,
          schedule: { at: r.at, allowWhileIdle: true },
          channelId: CHANNEL_ID,
          smallIcon: 'ic_stat_icon_config_sample',
          extra: { reminderId: r.reminderId, sessionId: r.sessionId, kind: r.kind },
        })),
      });
      try {
        await attachReminderTapHandler(options?.onDismissed);
      } catch {
        /* ignore */
      }
      return { platform, scheduled: reminders.length, skippedDismissed, reminders };
    } catch {
      return { platform, scheduled: 0, skippedDismissed, reminders };
    }
  }

  // الكمبيوتر: تنبيه نظام من التطبيق نفسه (بيحتاج التطبيق شغال).
  if (platform === 'desktop' || platform === 'web') {
    if (typeof window === 'undefined' || typeof (window as any).Notification === 'undefined') {
      return { platform, scheduled: 0, skippedDismissed, reminders };
    }
    const timers = ((window as any).__legalaiReminderTimers ||= [] as any[]);
    timers.forEach((t: any) => clearTimeout(t));
    timers.length = 0;
    if ((window as any).Notification.permission === 'default') {
      try {
        await (window as any).Notification.requestPermission();
      } catch {
        /* ignore */
      }
    }
    const electronApi = (window as any).electronAPI;
    // على الكمبيوتر: تنبيه نظام من العملية الرئيسية (بيظهر حتى لو النافذة في الـTray).
    if (electronApi?.notify && !(window as any).__legalaiElectronDismissHook) {
      (window as any).__legalaiElectronDismissHook = true;
      try {
        electronApi.onReminderDismissed?.((payload: any) => {
          const reminderId = String(payload?.reminderId || '');
          if (reminderId) dismissReminder(reminderId);
        });
      } catch {
        /* ignore */
      }
    }
    let scheduled = 0;
    for (const r of reminders) {
      const delay = r.at.getTime() - Date.now();
      if (delay <= 0 || delay > 2147483000) continue;
      const timer = setTimeout(() => {
        try {
          if (electronApi?.notify) {
            void electronApi.notify({ title: r.title, body: r.body, reminderId: r.reminderId });
            return;
          }
          const n = new (window as any).Notification(r.title, { body: r.body, tag: r.reminderId });
          n.onclick = () => {
            dismissReminder(r.reminderId, { sessionId: r.sessionId, kind: r.kind });
            try { n.close(); } catch { /* ignore */ }
            options?.onDismissed?.(r.reminderId);
          };
        } catch {
          /* ignore */
        }
      }, delay);
      timers.push(timer);
      scheduled += 1;
    }
    return { platform, scheduled, skippedDismissed, reminders };
  }

  return { platform, scheduled: 0, skippedDismissed, reminders };
}
