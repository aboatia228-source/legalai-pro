/**
 * Session + role loading for the hub-only build (no Firebase).
 *
 * Authority: the office PC hub answers `/api/access/whoami` for this device.
 * The answer is cached in localStorage so every install keeps working offline
 * and re-checks on the next sync. The cache only decides what the UI shows;
 * every read and write is still checked by the hub.
 */
import { useCallback, useEffect, useState } from 'react';
import { DEFAULT_BRANCH_ID, normalizeRole, type RoleProfile, type UserRole } from './roles';
import { clearHubIdentityToken, hubBindLocalOwner, hubClaimOwner, hubHealth, hubWhoami } from './hubClient';
import { isNativeShell } from '../lib/hubEndpoint';
import { isDemoMode, demoProfile } from '../demo/demoMode';
import { STORAGE_KEYS } from '../lib/storageKeys';
// موديول افتراضي: في نسخة الإصدار بيرجع null، فالمسار بيتشال من الحزمة.
import { roleEntry } from 'virtual:legalai-test-role-entry';
import { isOfficeHostEdition } from '../lib/hubEndpoint';

export type SessionStatus =
  | 'loading'
  | 'signed_out'
  | 'provisioning'
  | 'ready'
  | 'disabled'
  | 'revoked'
  | 'hub_outdated'
  /** جهاز غير مربوط: يعمل بقاعدة بياناته المحلية كجهاز مستقل. */
  | 'local'
  | 'error';

export interface AuthUserSummary {
  uid: string;
  email: string | null;
  displayName: string | null;
  photoURL: string | null;
}

export interface PendingInvite {
  email: string;
  role: UserRole;
  branchId: string;
  displayName?: string;
}

export interface SessionState {
  status: SessionStatus;
  profile: RoleProfile | null;
  authUser: AuthUserSummary | null;
  hubAvailable: boolean;
  hubClaimed: boolean;
  bootstrapAvailable: boolean;
  pendingInvite: PendingInvite | null;
  error: string | null;
  offline: boolean;
  /** The manager revoked this device from the office screen. */
  revoked: boolean;
  /** Routes this hub build actually has (from /api/health). */
  hubCapabilities: string[];
  /** Last concrete server message, shown to the user instead of a generic one. */
  detail: string | null;
  /** يعمل محلياً بلا ربط: لا مزامنة ولا بانرات خطأ. */
  localOnly?: boolean;
}

const PROFILE_CACHE_KEY = 'app_role_profile_cache';

const EMPTY_STATE: SessionState = {
  status: 'loading',
  profile: null,
  authUser: null,
  hubAvailable: false,
  hubClaimed: false,
  bootstrapAvailable: false,
  pendingInvite: null,
  error: null,
  offline: false,
  revoked: false,
  hubCapabilities: [],
  detail: null,
};

/**
 * جهاز يعمل لوحده: الموبايل ممكن يكون جهازاً رئيسياً بقاعدة بياناته المحلية،
 * فالملف المحلي يمنحه كل الوحدات محلياً. أول ما يتربط يبقى الدور والصلاحيات
 * من جهاز المكتب، وهذا الملف يُستبدل فوراً.
 */
function buildLocalProfile(): RoleProfile {
  let deviceId = '';
  try {
    deviceId = localStorage.getItem(STORAGE_KEYS.deviceId) || '';
  } catch {
    /* storage is best-effort */
  }
  return {
    uid: `local_${deviceId || 'device'}`,
    email: '',
    displayName: 'جهاز محلي',
    // الدور الافتراضي أقل صلاحية، مش مدير عام: جهاز لسه المكتب ما قالش هو مين
    // مايشوفش أزرار الإدارة. المكتب نفسه هو الوحيد اللي بيبدأ مدير عام.
    role: isOfficeHostEdition() ? 'general_manager' : 'assistant_lawyer',
    branchId: DEFAULT_BRANCH_ID,
  };
}

function readCachedProfile(): RoleProfile | null {
  try {
    const raw = localStorage.getItem(PROFILE_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || !parsed.profile) return null;
    const role = normalizeRole(parsed.profile.role);
    if (!role) return null;
    return {
      uid: String(parsed.uid || parsed.profile.uid || ''),
      email: String(parsed.profile.email || ''),
      displayName: parsed.profile.displayName || undefined,
      role,
      branchId: String(parsed.profile.branchId || DEFAULT_BRANCH_ID),
      disabled: Boolean(parsed.profile.disabled),
      ...(Array.isArray(parsed.profile.modules) ? { modules: parsed.profile.modules.map(String) as any } : {}),
    };
  } catch {
    return null;
  }
}

/** الصلاحيات الحالية كما وصلت من المكتب آخر مرة (تُقرأ لحظياً عند كل فتح شاشة). */
export function readLiveProfile(): RoleProfile | null {
  return readCachedProfile();
}

function writeCachedProfile(profile: RoleProfile | null): void {
  try {
    if (!profile) {
      localStorage.removeItem(PROFILE_CACHE_KEY);
      return;
    }
    localStorage.setItem(PROFILE_CACHE_KEY, JSON.stringify({ uid: profile.uid, profile }));
  } catch {
    /* cache is best-effort */
  }
}

export interface SessionController {
  state: SessionState;
  busy: boolean;
  signIn: () => Promise<void>;
  signOutNow: () => Promise<void>;
  claimInvite: () => Promise<void>;
  claimGeneralManager: () => Promise<void>;
  bindLocalOwner: () => Promise<void>;
  refresh: () => Promise<void>;
}

export function useSession(): SessionController {
  // Offline-first: a paired device opens from its cached profile right away and
  // only asks the hub in the background. The gate never blocks a paired device.
  const [state, setState] = useState<SessionState>(() => {
    // مسار الاختبار: بناء مخصص للاختبار بس (LEGALAI_TEST_ROLE_ENTRY=1).
    if (roleEntry) {
      return {
        ...EMPTY_STATE,
        status: 'ready',
        profile: {
          uid: roleEntry.uid,
          email: '',
          displayName: roleEntry.name,
          role: normalizeRole(roleEntry.role) || 'assistant_lawyer',
          branchId: roleEntry.branchId,
        },
        authUser: { uid: roleEntry.uid, email: null, displayName: roleEntry.name, photoURL: null },
        hubAvailable: false,
        hubClaimed: true,
        offline: true,
        localOnly: true,
        error: null,
      };
    }
    if (isDemoMode()) {
      const profile = demoProfile();
      return {
        ...EMPTY_STATE,
        status: 'ready',
        profile,
        authUser: { uid: profile.uid, email: profile.email, displayName: profile.displayName, photoURL: null },
        hubAvailable: false,
        hubClaimed: true,
        offline: true,
      };
    }
    const cached = readCachedProfile();
    if (cached && !cached.disabled) {
      return {
        ...EMPTY_STATE,
        status: 'ready',
        profile: cached,
        authUser: {
          uid: cached.uid,
          email: cached.email || null,
          displayName: cached.displayName || null,
          photoURL: null,
        },
        hubAvailable: false,
        hubClaimed: true,
        offline: true,
      };
    }
    if (isNativeShell()) {
      // تليفون لسه ما اتربطش: شاشة الربط. مفيش «مكتب محلي» بصلاحية مدير عام —
      // ده كان بيخلي التليفون مخزن تاني بيشبه البرنامج وبياخد بيانات ما توصلش المكتب.
      return {
        ...EMPTY_STATE,
        status: 'signed_out',
        profile: null,
        localOnly: false,
        offline: true,
        error: null,
      };
    }
    return EMPTY_STATE;
  });
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(async () => {
    // مسار الاختبار: الدور متثبت من البناء، ومفيش whoami يعمل عليه Refresh.
    if (roleEntry) return;
    // وضع العرض: مفيش مكتب ومفيش ربط، الحالة التجريبية بتفضل زي ما هي.
    if (isDemoMode()) return;
    const cachedBefore = readCachedProfile();
    const health = await hubHealth();
    const who = await hubWhoami();

    // Hub unreachable but this device was paired before: stay in the app.
    if (!health.available && !who.available && cachedBefore && !cachedBefore.disabled) {
      setState({
        status: 'ready',
        profile: cachedBefore,
        authUser: {
          uid: cachedBefore.uid,
          email: cachedBefore.email || null,
          displayName: cachedBefore.displayName || null,
          photoURL: null,
        },
        hubAvailable: false,
        hubClaimed: true,
        bootstrapAvailable: false,
        pendingInvite: null,
        error: null,
        offline: true,
        revoked: false,
        hubCapabilities: [],
        detail: null,
      });
      return;
    }

    if (!who.available) {
      const cached = readCachedProfile();
      if (cached && !cached.disabled) {
        setState({
          status: 'ready',
          profile: cached,
          authUser: { uid: cached.uid, email: cached.email || null, displayName: cached.displayName || null, photoURL: null },
          hubAvailable: false,
          hubClaimed: true,
          bootstrapAvailable: false,
          pendingInvite: null,
          error: null,
          offline: true,
        });
        return;
      }
      if (isNativeShell()) {
        // غير مربوط: شاشة الربط، مش «مكتب محلي» بصلاحية مدير عام.
        setState({
          ...EMPTY_STATE,
          status: 'signed_out',
          profile: null,
          localOnly: false,
          hubAvailable: false,
          offline: true,
          error: 'الجهاز لسه مش مربوط بالمكتب. امسح رمز الربط من جهاز المكتب واربطه.',
        });
        return;
      }
      setState({
        ...EMPTY_STATE,
        status: 'signed_out',
        error: 'تعذر الوصول إلى جهاز المكتب. تحقق من تشغيل المكتب ومن اتصال Tailscale.',
      });
      return;
    }

    // المكتب يرد لكنه لا يعرف مسارات الربط (أو لا يعرف /api/health أصلاً):
    // نسخة قديمة على الجهاز، والرسالة الصحيحة هي «حدّث المكتب» لا «اربط الجهاز».
    const hubReachable = who.available || health.available;
    const hubSupportsBinding =
      health.capabilities.includes('bind-local-owner') || health.capabilities.includes('pair-device');
    const hubTooOld = hubReachable && !hubSupportsBinding;
    if (hubTooOld && !(who.profile && !who.profile.disabled)) {
      if (isNativeShell()) {
        // غير مربوط: شاشة الربط، مش «مكتب محلي» بصلاحية مدير عام.
        setState({
          ...EMPTY_STATE,
          status: 'signed_out',
          profile: null,
          localOnly: false,
          hubAvailable: false,
          offline: true,
          error: 'الجهاز لسه مش مربوط بالمكتب. امسح رمز الربط من جهاز المكتب واربطه.',
        });
        return;
      }
      setState({
        ...EMPTY_STATE,
        status: 'hub_outdated',
        hubAvailable: true,
        hubClaimed: health.claimed,
        hubCapabilities: health.capabilities,
        error: 'نسخة جهاز المكتب أقدم من نسخة الواجهة. شغّل نسخة المكتب الجديدة ثم أعد تحميل الصفحة.',
        detail: `apiVersion=${health.apiVersion}`,
      });
      return;
    }

    if (who.profile && who.profile.disabled) {
      // الحساب نفسه موقوف: الشاشة تقول كده، والجهاز ما يفضلش عالق على «غير مربوط».
      writeCachedProfile(null);
      setState({
        ...EMPTY_STATE,
        status: 'disabled',
        profile: who.profile,
        hubAvailable: true,
        hubClaimed: who.claimed,
        error: 'تم إيقاف هذا الحساب من المكتب. راجع المكتب الرئيسي.',
        offline: false,
      });
      return;
    }

    if (who.revoked) {
      // الحساب اتشال من المكتب؟ بنوقف المزامنة ونقول الحقيقة — والمسح قرار اللي
      // ماسك الجهاز، مش نتيجة 401. قبل كده كان بيتمسح كل حاجة تلقائيًا، فضاع
      // شغل اتسجل على التليفون (جلسات ومذكرات) لمجرد إن المكتب حذف الحساب.
      if (who.deleted) {
        try {
          localStorage.setItem('legalai_account_deleted', '1');
          // علامة للواجهة إن فيه بيانات محلية ممكن تتمسح بطلب صريح من صاحب الجهاز.
          localStorage.setItem('legalai_wipe_offered', '1');
        } catch { /* التخزين مش متاح */ }
      }
      writeCachedProfile(null);
      setState({
        ...EMPTY_STATE,
        status: 'revoked',
        hubAvailable: true,
        hubClaimed: who.claimed,
        error: who.deleted
          ? 'الحساب ده اتشال من المكتب، فالمزامنة وقفت. بياناتك اللي على الجهاز ده لسه موجودة زي ما هي — امسحها من الإعدادات لو مش محتاجها، أو اربط الجهاز بحساب تاني.'
          : 'أُلغي ربط هذا الجهاز من شاشة المستخدمين على جهاز المكتب. امسح رمز ربط جديد للدخول.',
      });
      return;
    }

    if (who.profile && !who.profile.disabled) {
      writeCachedProfile(who.profile);
      setState({
        status: 'ready',
        profile: who.profile,
        authUser: {
          uid: who.profile.uid,
          email: who.profile.email || null,
          displayName: who.profile.displayName || null,
          photoURL: null,
        },
        hubAvailable: true,
        hubClaimed: who.claimed,
        bootstrapAvailable: !who.claimed,
        pendingInvite: null,
        error: null,
        offline: false,
      });
      return;
    }

    if (isNativeShell()) {
      // المكتب متاح والجهاز مش مربوط: شاشة الربط، مش مكتب محلي بصلاحية مدير عام.
      setState({
        ...EMPTY_STATE,
        status: 'signed_out',
        profile: null,
        localOnly: false,
        hubAvailable: true,
        hubClaimed: who.claimed,
        offline: false,
        error: 'الجهاز مش مربوط بالمكتب. امسح رمز الربط من شاشة المستخدمين على جهاز المكتب واربطه.',
      });
      return;
    }

    setState({
      status: 'provisioning',
      profile: null,
      authUser: null,
      hubAvailable: true,
      hubClaimed: who.claimed,
      bootstrapAvailable: !who.claimed,
      pendingInvite: null,
      error: who.claimed ? 'هذا الجهاز غير مربوط بأي حساب بعد. اربطه من شاشة المستخدمين على جهاز المكتب.' : null,
      offline: false,
    });
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  // تغيير الصلاحيات أو الدور من المكتب يبان على الجهاز من غير إغلاق التطبيق:
  // إعادة قراءة الهوية كل 25 ثانية في كل الحالات (متصلاً أو لا).
  useEffect(() => {
    const timer = setInterval(() => {
      void refresh();
    }, 25000);
    return () => clearInterval(timer);
  }, [refresh]);

  // While the hub is unreachable, retry quietly so the app reconnects (and syncs)
  // by itself as soon as the office PC or Tailscale is back.
  useEffect(() => {
    if (!state.offline) return;
    const timer = setInterval(() => {
      void refresh();
    }, 20000);
    return () => clearInterval(timer);
  }, [state.offline, refresh]);

  const claimGeneralManager = useCallback(async () => {
    setBusy(true);
    try {
      const result = await hubClaimOwner({ displayName: 'المدير العام' });
      if (!result.ok) throw new Error(result.message || 'تعذر تعيين المدير العام على جهاز المكتب.');
      await refresh();
    } finally {
      setBusy(false);
    }
  }, [refresh]);

  const bindLocalOwner = useCallback(async () => {
    setBusy(true);
    try {
      const result = await hubBindLocalOwner();
      if (!result.ok) throw new Error(result.message || 'تعذر ربط جهاز المكتب بالمدير العام.');
      await refresh();
    } finally {
      setBusy(false);
    }
  }, [refresh]);

  const signOutNow = useCallback(async () => {
    writeCachedProfile(null);
    setState({ ...EMPTY_STATE, status: 'provisioning' });
    await refresh();
  }, [refresh]);

  const signIn = useCallback(async () => {
    await refresh();
  }, [refresh]);

  const claimInvite = useCallback(async () => {
    await refresh();
  }, [refresh]);

  return { state, busy, signIn, signOutNow, claimInvite, claimGeneralManager, bindLocalOwner, refresh };
}
