import { UI } from '../lib/uiText';
import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { formatTime } from '../lib/format';
import { readPreference } from '../renderer/core/officeCache';
import {
  BellRing,
  Clock,
  X,
  Volume2,
  VolumeX,
  Calendar,
  ClipboardCheck,
  CheckCircle2,
  XCircle,
  ArrowLeft,
} from 'lucide-react';
import { Session, PendingApprovalItem } from '../types';

const ENTITY_LABELS: Record<string, string> = {
  client: 'موكل',
  case: 'قضية',
  session: 'جلسة',
  document: 'مستند',
  archive: 'أرشيف',
  execution: UI.t05,
  borrow: 'إعارة مستند',
  note: 'ملاحظة',
  audio_note: 'تسجيل صوتي',
};

export interface ApproachingSessionInfo {
  session: Session;
  hoursLeft: number;
  isToday: boolean;
  isTomorrow: boolean;
  formattedTimeText: string;
}

interface PushNotificationSystemProps {
  sessions: Session[];
  onNavigateToSession: (date: string, sessionId?: string) => void;
  onNotifyToast?: (message: string) => void;
  // External control for simulation from TopNavbar or menus
  triggerSimulationRef?: React.MutableRefObject<(() => void) | null>;
  // Pending approvals detected by periodic sync
  pendingApprovals?: PendingApprovalItem[];
  onNavigateToApprovals?: () => void;
  onQuickApprove?: (item: PendingApprovalItem) => Promise<void> | void;
  onQuickReject?: (item: PendingApprovalItem) => Promise<void> | void;
}

// Gentle 2-tone chime using standard Web Audio API (offline, zero-asset, safe)
export const playNotificationChime = () => {
  try {
    const AudioContextClass = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioContextClass) return;
    const ctx = new AudioContextClass();
    if (ctx.state === 'suspended') {
      ctx.resume();
    }
    const now = ctx.currentTime;
    
    // Tone 1: 587.33 Hz (D5)
    const osc1 = ctx.createOscillator();
    const gain1 = ctx.createGain();
    osc1.type = 'sine';
    osc1.frequency.setValueAtTime(587.33, now);
    gain1.gain.setValueAtTime(0.12, now);
    gain1.gain.exponentialRampToValueAtTime(0.001, now + 0.22);
    osc1.connect(gain1);
    gain1.connect(ctx.destination);
    osc1.start(now);
    osc1.stop(now + 0.22);

    // Tone 2: 880 Hz (A5)
    const osc2 = ctx.createOscillator();
    const gain2 = ctx.createGain();
    osc2.type = 'sine';
    osc2.frequency.setValueAtTime(880, now + 0.12);
    gain2.gain.setValueAtTime(0.15, now + 0.12);
    gain2.gain.exponentialRampToValueAtTime(0.001, now + 0.50);
    osc2.connect(gain2);
    gain2.connect(ctx.destination);
    osc2.start(now + 0.12);
    osc2.stop(now + 0.50);
  } catch {
    // AudioContext can be blocked until first user interaction
  }
};

/**
 * Calculates if a session is approaching within the next 24 hours.
 * Assumes court convening time starts around 09:00 AM on the session day.
 */
export function evaluateSessionApproaching(session: Session, now: Date = new Date()): ApproachingSessionInfo | null {
  if (!session.date) return null;

  // Assume court session at 09:00 AM local time
  const [year, month, day] = session.date.split('-').map(Number);
  if (!year || !month || !day) return null;

  const sessionTime = new Date(year, month - 1, day, 9, 0, 0).getTime();
  const diffMs = sessionTime - now.getTime();
  const diffHours = diffMs / (1000 * 60 * 60);

  const todayStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  
  const tomorrow = new Date(now);
  tomorrow.setDate(tomorrow.getDate() + 1);
  const tomorrowStr = `${tomorrow.getFullYear()}-${String(tomorrow.getMonth() + 1).padStart(2, '0')}-${String(tomorrow.getDate()).padStart(2, '0')}`;

  const isToday = session.date === todayStr;
  const isTomorrow = session.date === tomorrowStr;

  // Within 24 hours ahead, or today morning (up to 5 hours after session start)
  const isApproaching = (diffHours >= -5 && diffHours <= 24) || isToday || (isTomorrow && diffHours <= 30);

  if (!isApproaching) return null;

  let formattedTimeText = '';
  if (isToday) {
    if (diffHours < 0) {
      formattedTimeText = 'اليوم • الجلسة منعقدة الآن برول المحكمة';
    } else if (diffHours < 1) {
      formattedTimeText = 'اليوم • متبقي أقل من ساعة على بدء الرول';
    } else {
      formattedTimeText = `اليوم • متبقي قرابة ${Math.max(1, Math.round(diffHours))} ساعات`;
    }
  } else if (isTomorrow) {
    formattedTimeText = `غداً صباحاً • متبقي قرابة ${Math.max(1, Math.round(diffHours))} ساعة`;
  } else {
    formattedTimeText = `خلال ${Math.max(1, Math.round(diffHours))} ساعة`;
  }

  return {
    session,
    hoursLeft: Math.round(diffHours),
    isToday,
    isTomorrow,
    formattedTimeText,
  };
}

export const PushNotificationSystem: React.FC<PushNotificationSystemProps> = ({
  sessions,
  onNavigateToSession,
  onNotifyToast,
  triggerSimulationRef,
  pendingApprovals = [],
  onNavigateToApprovals,
  onQuickApprove,
  onQuickReject,
}) => {
  // Active banner alert that floats on top of the app across any view
  const [activeAlert, setActiveAlert] = useState<ApproachingSessionInfo | null>(null);

  // Active floating banner for pending approvals detected via periodic sync
  const [isApprovalBannerVisible, setIsApprovalBannerVisible] = useState<boolean>(false);
  const [snoozedApprovalsUntil, setSnoozedApprovalsUntil] = useState<number | null>(null);
  const [busyApprovalId, setBusyApprovalId] = useState<string | null>(null);
  const alertedApprovalKeysRef = React.useRef<Set<string>>(new Set());

  // Sound preference state
  const [soundEnabled, setSoundEnabled] = useState<boolean>(() => {
    try {
      return readPreference('pro_push_sound') !== 'disabled';
    } catch {
      return true;
    }
  });

  // Snoozed session IDs (id -> snooze until timestamp)
  const [snoozedSessions, setSnoozedSessions] = useState<Record<string, number>>({});

  // History of alerted session IDs in this session to prevent spamming every second
  const [alertedSessionIds, setAlertedSessionIds] = useState<Set<string>>(() => new Set());

  // Browser Web Push notification permission status
  const [browserPermission, setBrowserPermission] = useState<NotificationPermission>(() => {
    if (typeof window !== 'undefined' && 'Notification' in window) {
      return Notification.permission;
    }
    return 'default';
  });

  // Calculate all currently approaching sessions within 24 hours
  const approachingList = useMemo(() => {
    const now = new Date();
    const results: ApproachingSessionInfo[] = [];
    sessions.forEach((s) => {
      const info = evaluateSessionApproaching(s, now);
      if (info) results.push(info);
    });
    // Sort by earliest session
    return results.sort((a, b) => a.hoursLeft - b.hoursLeft);
  }, [sessions]);

  // Request native browser notification permission
  const requestBrowserPermission = async () => {
    if (typeof window !== 'undefined' && 'Notification' in window) {
      try {
        const res = await Notification.requestPermission();
        setBrowserPermission(res);
        if (res === 'granted') {
          onNotifyToast?.('✅ تم تفعيل إشعارات سطح المكتب بنجاح');
        } else {
          onNotifyToast?.('تم رفض إذن إشعارات المتصفح، سيعمل نظام الإشعارات الداخلي كالمعتاد');
        }
      } catch {
        // Ignored
      }
    }
  };

  // أول مرة الإشعارات تبقى محتاجة فعلاً (فيه جلسة قريبة) ولسه الإذن مش متحدد:
  // بنطلبه. الإذن المتحدد (مقبول/مرفوض) مش بنسأل عليه تاني.
  useEffect(() => {
    if (browserPermission !== 'default') return;
    if (approachingList.length === 0) return;
    void requestBrowserPermission();
  }, [browserPermission, approachingList.length]);

  // Helper to trigger the actual notification (sound + toast + OS notification + floating banner)
  const firePushNotification = useCallback((info: ApproachingSessionInfo, isManualSim: boolean = false) => {
    setActiveAlert(info);

    // 1. Play sound chime
    if (soundEnabled) {
      playNotificationChime();
    }

    // 2. Trigger global toast message
    const urgencyLabel = info.isToday ? 'اليوم' : 'غداً';
    onNotifyToast?.(
      `🔔 [إشعار دفع] اقتراب موعد جلسة قضية ${info.session.no} (${urgencyLabel}) - الموكل: ${info.session.client || 'غير محدد'}`
    );

    // 3. Trigger native browser Notification if permitted
    if (typeof window !== 'undefined' && 'Notification' in window && Notification.permission === 'granted') {
      try {
        new Notification(`⚖️ موعد جلسة قضائية قادم (${urgencyLabel})`, {
          body: `قضية رقم: ${info.session.no}\nالموكل: ${info.session.client}\nالمحكمة: ${info.session.court}\n${info.formattedTimeText}`,
          icon: '/favicon.ico',
          tag: `session-${info.session.id}`,
        });
      } catch {
        // Notification failed or blocked in iframe
      }
    }

    // Mark as alerted
    if (!isManualSim) {
      setAlertedSessionIds((prev) => new Set(prev).add(info.session.id));
    }
  }, [soundEnabled, onNotifyToast]);

  // Public manual simulation trigger (allows testing anytime with 1 click)
  const simulateApproachingAlert = useCallback(() => {
    const now = new Date();
    // If there's an existing upcoming session, use it
    if (approachingList.length > 0) {
      firePushNotification(approachingList[0], true);
      return;
    }

    // Otherwise create a realistic simulation session for tomorrow morning
    const tomorrow = new Date(now);
    tomorrow.setDate(tomorrow.getDate() + 1);
    const tomorrowStr = `${tomorrow.getFullYear()}-${String(tomorrow.getMonth() + 1).padStart(2, '0')}-${String(tomorrow.getDate()).padStart(2, '0')}`;

    const simSession: Session = {
      id: `sim-push-${Date.now()}`,
      date: tomorrowStr,
      no: '1428 لسنة 2026 مدني كلي',
      client: 'م/ أحمد عبد الرحمن الشريف',
      court: 'محكمة جنوب القاهرة الابتدائية - الدائرة 4 مدني',
      action: 'تقديم أصل المستندات والمذكرات الختامية بجلسة المرافعة',
      status: 'متداولة',
    };

    const simInfo: ApproachingSessionInfo = {
      session: simSession,
      hoursLeft: 18,
      isToday: false,
      isTomorrow: true,
      formattedTimeText: 'غداً صباحاً • متبقي قرابة 18 ساعة على انعقاد الرول',
    };

    firePushNotification(simInfo, true);
  }, [approachingList, firePushNotification]);

  // Expose simulation trigger to parent ref if provided
  useEffect(() => {
    if (triggerSimulationRef) {
      triggerSimulationRef.current = simulateApproachingAlert;
    }
  }, [triggerSimulationRef, simulateApproachingAlert]);

  // Background ticker: checks sessions periodically (every 30 seconds)
  useEffect(() => {
    const checkInterval = setInterval(() => {
      const now = new Date();
      const currentTime = now.getTime();

      for (const s of sessions) {
        const info = evaluateSessionApproaching(s, now);
        if (!info) continue;

        // Check if snoozed
        const snoozeUntil = snoozedSessions[s.id];
        if (snoozeUntil && currentTime < snoozeUntil) {
          continue;
        }

        // Check if already alerted in this session
        if (alertedSessionIds.has(s.id)) {
          continue;
        }

        // Trigger push notification!
        firePushNotification(info);
        break; // Alert one at a time
      }
    }, 30000);

    return () => clearInterval(checkInterval);
  }, [sessions, snoozedSessions, alertedSessionIds, firePushNotification]);

  // Initial check on mount or when sessions first load
  useEffect(() => {
    if (sessions.length > 0 && alertedSessionIds.size === 0) {
      const now = new Date();
      for (const s of sessions) {
        const info = evaluateSessionApproaching(s, now);
        if (info && !snoozedSessions[s.id]) {
          firePushNotification(info);
          break;
        }
      }
    }
  }, [sessions, alertedSessionIds.size, snoozedSessions, firePushNotification]);

  useEffect(() => {
    const handleSoundSync = (event: Event) => {
      const detail = (event as CustomEvent<{ enabled?: boolean }>).detail;
      if (typeof detail?.enabled === 'boolean') {
        setSoundEnabled(detail.enabled);
      } else {
        try {
          setSoundEnabled(readPreference('pro_push_sound') !== 'disabled');
        } catch {}
      }
    };
    window.addEventListener('legalai:push-sound-sync', handleSoundSync);
    return () => window.removeEventListener('legalai:push-sound-sync', handleSoundSync);
  }, []);

  // Toggle sound
  const toggleSound = () => {
    setSoundEnabled((prev) => {
      const next = !prev;
      try {
        localStorage.setItem('pro_push_sound', next ? 'enabled' : 'disabled');
        window.dispatchEvent(new CustomEvent('legalai:push-sound-changed', { detail: { enabled: next } }));
      } catch {
        // Ignored
      }
      onNotifyToast?.(next ? '🔔 تم تفعيل صوت تنبيهات الدفع' : '🔕 تم كتم صوت التنبيهات');
      return next;
    });
  };

  // Snooze alert for 15 minutes
  const handleSnooze = (sessionId: string) => {
    const fifteenMinutes = Date.now() + 15 * 60 * 1000;
    setSnoozedSessions((prev) => ({ ...prev, [sessionId]: fifteenMinutes }));
    setActiveAlert(null);
    onNotifyToast?.('⏱️ تم تأجيل التنبيه لمدة 15 دقيقة');
  };

  // Automatic notification trigger whenever periodic sync detects new pending approvals
  const firePendingApprovalAlert = useCallback(
    (items: PendingApprovalItem[]) => {
      if (!items || items.length === 0) return;
      setIsApprovalBannerVisible(true);

      if (soundEnabled) {
        playNotificationChime();
      }

      const first = items[0];
      const typeLabel = ENTITY_LABELS[first.entityType] || first.entityType;
      const msg =
        items.length === 1
          ? `📥 تنبيه اعتماد تلقائي: (${typeLabel}) "${first.summary}" من ${first.lawyerName || 'الميدان'} بانتظار اعتمادك`
          : `📥 تنبيه اعتماد تلقائي: يوجد ${items.length} سجلات واردة من المزامنة بانتظار مراجعتك واعتمادك`;
      onNotifyToast?.(msg);

      if (typeof window !== 'undefined' && 'Notification' in window && Notification.permission === 'granted') {
        try {
          new Notification('📋 بيانات واردة تحتاج إلى اعتماد', {
            body:
              items.length === 1
                ? `${typeLabel}: ${first.summary}\nالمرسل: ${first.lawyerName || 'أحد المحامين'}`
                : `يوجد ${items.length} تعديلات واردة بانتظار المراجعة والاعتماد في طابور المزامنة.`,
            icon: '/favicon.ico',
            tag: 'mesh-pending-approvals',
          });
        } catch {
          // Ignored
        }
      }
    },
    [soundEnabled, onNotifyToast]
  );

  useEffect(() => {
    if (!pendingApprovals || pendingApprovals.length === 0) {
      setIsApprovalBannerVisible(false);
      setSnoozedApprovalsUntil(null);
      return;
    }

    const activeIds = new Set<string>(pendingApprovals.map((item) => `${item.id}:${item.submittedAt || ''}`));
    Array.from<string>(alertedApprovalKeysRef.current).forEach((key) => {
      if (!activeIds.has(key)) {
        alertedApprovalKeysRef.current.delete(key);
      }
    });

    const hasUnseen = pendingApprovals.some(
      (item) => !alertedApprovalKeysRef.current.has(`${item.id}:${item.submittedAt || ''}`)
    );

    if (hasUnseen) {
      pendingApprovals.forEach((item) => {
        alertedApprovalKeysRef.current.add(`${item.id}:${item.submittedAt || ''}`);
      });
      setSnoozedApprovalsUntil(null);
      firePendingApprovalAlert(pendingApprovals);
    }
  }, [pendingApprovals, firePendingApprovalAlert]);

  // Re-notify automatically if user snoozed and snooze period elapsed while items are still pending
  useEffect(() => {
    if (!snoozedApprovalsUntil || pendingApprovals.length === 0) return;
    const checkSnooze = setInterval(() => {
      if (Date.now() >= snoozedApprovalsUntil) {
        setSnoozedApprovalsUntil(null);
        firePendingApprovalAlert(pendingApprovals);
      }
    }, 15000);
    return () => clearInterval(checkSnooze);
  }, [snoozedApprovalsUntil, pendingApprovals, firePendingApprovalAlert]);

  const handleSnoozeApprovals = () => {
    setSnoozedApprovalsUntil(Date.now() + 5 * 60 * 1000);
    setIsApprovalBannerVisible(false);
    onNotifyToast?.('⏱️ تم تأجيل تذكير الاعتماد لمدة 5 دقائق');
  };

  const handleGoToApprovals = () => {
    setIsApprovalBannerVisible(false);
    onNavigateToApprovals?.();
  };

  // Navigate to session on calendar
  const handleGoToSession = (info: ApproachingSessionInfo) => {
    setActiveAlert(null);
    onNavigateToSession(info.session.date, info.session.id);
    onNotifyToast?.(`📅 جاري الانتقال لرول جلسة قضية: ${info.session.no}`);
  };

  return (
    <>
      {/* إشعارات سطح المكتب مقفولة من المتصفح: بنقولها بالنص بدل ما تفشل بصمت. */}
      {browserPermission === 'denied' && (
        <div
          className="fixed bottom-4 left-1/2 -translate-x-1/2 z-[9998] w-[calc(100%-2rem)] max-w-md rounded-xl border border-amber-500/40 bg-amber-50/95 px-4 py-2.5 text-center text-xs font-bold text-amber-900 shadow-lg backdrop-blur"
          dir="rtl"
          role="status"
        >
          إشعارات سطح المكتب مقفولة من إعدادات المتصفح — إشعارات البرنامج الداخلية شغالة زي ما هي.
        </div>
      )}
      {/* Global Floating Push Notification Stack (Top-Right / Top-Center) */}
      {(activeAlert || (isApprovalBannerVisible && pendingApprovals.length > 0)) && (
        <div
          className="fixed top-4 right-4 sm:right-6 max-w-md w-[calc(100%-2rem)] z-[9999] flex flex-col gap-3 pointer-events-none"
          dir="rtl"
        >
          {/* Pending Approvals Auto-Notification Card */}
          {isApprovalBannerVisible && pendingApprovals.length > 0 && (
            <div className="animate-fade-in transition-all duration-300 pointer-events-auto shadow-[0_20px_50px_rgba(0,0,0,0.35)] rounded-2xl overflow-hidden border border-emerald-500/45 bg-white/95 dark:bg-slate-950/95 backdrop-blur-2xl text-slate-900 dark:text-slate-100">
              <div className="h-1.5 w-full bg-gradient-to-r from-emerald-500 via-amber-400 to-emerald-500 animate-pulse" />

              <div className="p-4 sm:p-5">
                <div className="flex items-start justify-between gap-3 mb-2.5">
                  <div className="flex items-center gap-2.5">
                    <div className="relative p-2 rounded-xl bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border border-emerald-500/30">
                      <ClipboardCheck className="w-5 h-5" />
                      <span className="absolute -top-1 -right-1 w-2.5 h-2.5 bg-amber-500 rounded-full animate-ping" />
                    </div>
                    <div>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-xs font-black tracking-wide text-emerald-700 dark:text-emerald-400">
                          إشعار مزامنة • بيانات تحتاج إلى اعتماد
                        </span>
                        <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-amber-500/20 text-amber-700 dark:text-amber-300 border border-amber-500/35">
                          {pendingApprovals.length} بانتظار المراجعة
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                        تم رصد تعديلات واردة أثناء المزامنة الدورية التلقائية
                      </p>
                    </div>
                  </div>

                  <button
                    onClick={() => setIsApprovalBannerVisible(false)}
                    className="p-1 rounded-lg text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-white/10 transition cursor-pointer"
                    title="إغلاق التنبيه"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>

                <div className="bg-slate-100/80 dark:bg-white/[0.04] rounded-xl p-2.5 border border-slate-200/80 dark:border-white/10 space-y-2 mb-3 max-h-44 overflow-y-auto">
                  {pendingApprovals.slice(0, 3).map((item) => (
                    <div
                      key={item.id}
                      className="p-2 rounded-lg bg-white/80 dark:bg-black/25 border border-slate-200/70 dark:border-white/5 text-xs space-y-1"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span className="px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-500/30 text-[10px] font-bold shrink-0">
                            {ENTITY_LABELS[item.entityType] || item.entityType}
                          </span>
                          {item.operation === 'delete' && (
                            <span className="px-1.5 py-0.5 rounded bg-rose-500/15 text-rose-700 dark:text-rose-300 border border-rose-500/30 text-[10px] font-bold shrink-0">
                              طلب حذف
                            </span>
                          )}
                          <span className="font-bold text-slate-900 dark:text-slate-100 truncate">
                            {item.summary}
                          </span>
                        </div>
                      </div>
                      <div className="flex items-center justify-between text-[10px] text-slate-500 dark:text-slate-400">
                        <span>المرسل: {item.lawyerName || 'أحد المحامين'}</span>
                        <span>
                          {item.submittedAt
                            ? formatTime(item.submittedAt)
                            : 'الآن'}
                        </span>
                      </div>
                    </div>
                  ))}
                  {pendingApprovals.length > 3 && (
                    <div className="text-center text-[11px] font-semibold text-amber-700 dark:text-amber-300 pt-0.5">
                      + {pendingApprovals.length - 3} سجلات أخرى بانتظار الاعتماد
                    </div>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    onClick={handleGoToApprovals}
                    className="flex-1 flex items-center justify-center gap-1.5 py-2 px-3 bg-gradient-to-r from-emerald-500 to-emerald-600 hover:from-emerald-400 hover:to-emerald-500 text-white font-black rounded-xl text-xs transition shadow-[0_0_15px_rgba(16,185,129,0.25)] cursor-pointer"
                  >
                    <ClipboardCheck className="w-3.5 h-3.5" />
                    <span>مراجعة واعتماد الآن</span>
                    <ArrowLeft className="w-3.5 h-3.5" />
                  </button>

                  {pendingApprovals.length === 1 && onQuickApprove && (
                    <button
                      disabled={busyApprovalId === pendingApprovals[0].id}
                      onClick={async () => {
                        const target = pendingApprovals[0];
                        setBusyApprovalId(target.id);
                        try {
                          await onQuickApprove(target);
                        } finally {
                          setBusyApprovalId(null);
                        }
                      }}
                      className="flex items-center gap-1 py-2 px-3 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold text-xs transition cursor-pointer disabled:opacity-50"
                      title="اعتماد السجل مباشرة"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      <span>اعتماد</span>
                    </button>
                  )}

                  {pendingApprovals.length === 1 && onQuickReject && (
                    <button
                      disabled={busyApprovalId === pendingApprovals[0].id}
                      onClick={async () => {
                        const target = pendingApprovals[0];
                        setBusyApprovalId(target.id);
                        try {
                          await onQuickReject(target);
                        } finally {
                          setBusyApprovalId(null);
                        }
                      }}
                      className="p-2 rounded-xl bg-rose-500/15 hover:bg-rose-500/25 text-rose-700 dark:text-rose-300 border border-rose-500/30 transition cursor-pointer disabled:opacity-50"
                      title="رفض التعديل"
                    >
                      <XCircle className="w-4 h-4" />
                    </button>
                  )}

                  <button
                    onClick={handleSnoozeApprovals}
                    className="py-2 px-2.5 rounded-xl bg-slate-100 dark:bg-white/[0.08] hover:bg-slate-200 dark:hover:bg-white/[0.15] text-slate-700 dark:text-slate-300 text-xs font-bold transition border border-slate-200 dark:border-white/10 cursor-pointer"
                    title="تذكيري بعد 5 دقائق"
                  >
                    <span>تذكير 5د</span>
                  </button>

                  <button
                    onClick={toggleSound}
                    className="p-2 rounded-xl bg-slate-100 dark:bg-white/[0.05] hover:bg-slate-200 dark:hover:bg-white/[0.1] text-slate-500 dark:text-slate-400 hover:text-amber-500 transition cursor-pointer"
                    title={soundEnabled ? 'كتم صوت الإشعار' : 'تفعيل صوت الإشعار'}
                  >
                    {soundEnabled ? <Volume2 className="w-4 h-4 text-emerald-500" /> : <VolumeX className="w-4 h-4 text-slate-600 dark:text-slate-400" />}
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* Floating Push Notification Banner for Approaching Session */}
          {activeAlert && (
            <div className="animate-fade-in transition-all duration-300 pointer-events-auto shadow-[0_20px_50px_rgba(0,0,0,0.5)] rounded-2xl overflow-hidden border border-amber-400/40 bg-slate-950/95 dark:bg-slate-950/95 backdrop-blur-2xl text-slate-100">
          {/* Top urgency strip */}
          <div className="h-1.5 w-full bg-gradient-to-r from-amber-500 via-rose-500 to-amber-400 animate-pulse" />

          <div className="p-4 sm:p-5">
            {/* Header row with Icon, Badge & Close */}
            <div className="flex items-start justify-between gap-3 mb-2.5">
              <div className="flex items-center gap-2.5">
                <div className="relative p-2 rounded-xl bg-amber-500/20 text-amber-400 border border-amber-500/30">
                  <BellRing className="w-5 h-5 animate-bounce" />
                  <span className="absolute -top-1 -right-1 w-2.5 h-2.5 bg-rose-500 rounded-full animate-ping" />
                </div>
                <div>
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-black tracking-wide text-amber-400 uppercase">
                      إشعار دفع • تنبيه جلسة قضائية
                    </span>
                    <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-rose-500/20 text-rose-300 border border-rose-500/30">
                      خلال 24 ساعة
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 flex items-center gap-1 mt-0.5">
                    <Clock className="w-3 h-3 text-amber-400" />
                    <span>{activeAlert.formattedTimeText}</span>
                  </p>
                </div>
              </div>

              <button
                onClick={() => setActiveAlert(null)}
                className="p-1 rounded-lg text-slate-500 dark:text-slate-400 hover:text-slate-950 dark:hover:text-white hover:bg-white/10 transition cursor-pointer"
                title="إغلاق التنبيه"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Session Information Card */}
            <div className="bg-white/[0.04] rounded-xl p-3 border border-slate-200/70 dark:border-white/10 space-y-2 mb-3">
              <div className="flex items-center justify-between text-xs">
                <span className="text-slate-500 dark:text-slate-400">رقم القضية / الرول:</span>
                <span className="font-extrabold text-amber-300 font-mono">{activeAlert.session.no}</span>
              </div>

              <div className="flex items-center justify-between text-xs">
                <span className="text-slate-500 dark:text-slate-400">الموكل:</span>
                <span className="font-bold text-slate-100">{activeAlert.session.client || 'غير محدد'}</span>
              </div>

              <div className="flex items-start justify-between text-xs gap-2">
                <span className="text-slate-500 dark:text-slate-400 whitespace-nowrap">المحكمة:</span>
                <span className="font-medium text-slate-200 text-left line-clamp-1">{activeAlert.session.court}</span>
              </div>

              {activeAlert.session.action && (
                <div className="text-xs pt-1 border-t border-white/5">
                  <span className="text-amber-400 font-semibold block mb-0.5">المطلوب بالجلسة:</span>
                  <p className="text-slate-300 text-[11px] leading-relaxed line-clamp-2 bg-black/20 p-1.5 rounded-lg">
                    {activeAlert.session.action}
                  </p>
                </div>
              )}
            </div>

            {/* Action buttons */}
            <div className="flex items-center gap-2">
              <button
                onClick={() => handleGoToSession(activeAlert)}
                className="flex-1 flex items-center justify-center gap-1.5 py-2 px-3 bg-gradient-to-r from-amber-500 to-amber-600 hover:from-amber-400 hover:to-amber-500 text-slate-950 font-black rounded-xl text-xs transition shadow-[0_0_15px_var(--accent-glow)] cursor-pointer"
              >
                <Calendar className="w-3.5 h-3.5" />
                <span>الانتقال للجلسة في الرول</span>
              </button>

              <button
                onClick={() => handleSnooze(activeAlert.session.id)}
                className="py-2 px-3 rounded-xl bg-white/[0.08] hover:bg-white/[0.15] text-slate-500 dark:text-slate-300 text-xs font-bold transition border border-slate-200/70 dark:border-white/10 cursor-pointer"
                title="تأجيل التنبيه 15 دقيقة"
              >
                <span>تأجيل 15د</span>
              </button>

              <button
                onClick={toggleSound}
                className="p-2 rounded-xl bg-white/[0.05] hover:bg-white/[0.1] text-slate-500 dark:text-slate-400 hover:text-amber-400 transition cursor-pointer"
                title={soundEnabled ? 'كتم صوت الإشعار' : 'تفعيل صوت الإشعار'}
              >
                {soundEnabled ? <Volume2 className="w-4 h-4 text-emerald-400" /> : <VolumeX className="w-4 h-4 text-slate-600 dark:text-slate-400" />}
              </button>
            </div>
          </div>
        </div>
          )}
        </div>
      )}
    </>
  );
};
