import { UI } from '../lib/uiText';
import React, { useEffect, useMemo, useState } from 'react';
import { formatDateTime, formatNumber } from '../lib/format';
import {
  Users,
  UserPlus,
  ShieldCheck,
  Building2,
  Loader2,
  AlertTriangle,
  CheckCircle2,
  Power,
  Lock,
  RefreshCw,
  QrCode,
  Trash2,
  SlidersHorizontal,
  RotateCcw,
  Copy,
  Download,
  Share2,
  MessageCircle,
  Clock,
  Smartphone,
} from 'lucide-react';
import {
  ALL_MODULES,
  PERMISSION_MATRIX,
  roleDefaultModules,
  ROLE_LABELS,
  ROLE_ORDER,
  OFFICE_AUTHORITY_LABEL,
  USER_ROLES,
  type RoleProfile,
  type UserRole,
} from '../auth/roles';
import {
  addUser,
  createBranch,
  listBranches,
  listUsers,
  updateUserAccess,
  type BranchRecord,
  type ManagedUser,
  USERNAME_PATTERN,
} from '../auth/usersRepo';
import {
  hubListConflicts,
  hubResolveConflict,
  hubBranchMigration,
  hubCreatePairingToken,
  hubMintOfficeIdentity,
  hubOfficeIdentityState,
  describePairingTokenFailure,
  hubListPairingTokens,
  hubRevokePairingToken,
  hubUnbindDevice,
  hubDeleteUser,
  hubSetUserModules,
  type BranchMigrationReport,
  type PairingOffer,
  type PendingConflictRecord,
} from '../auth/hubClient';

interface Props {
  actor: RoleProfile;
  onNotify: (message: string) => void;
}

const MODULE_LABELS: Record<string, string> = {
  dashboard: 'الرئيسية',
  clients: 'الموكلون',
  'calendar-sessions': 'التقويم والرول',
  cases: 'القضايا',
  'folder-tree': 'شجرة ملفات القضايا',
  'case-document-scanner': 'ماسح مستندات القضية',
  'review-cases': 'مراجعة القضايا',
  approvals: 'قائمة الاعتماد',
  finance: UI.t12,
  'field-expenses': 'المصروفات الميدانية',
  notes: 'المفكرة والملاحظات',
  'execution-notices': 'الإعلانات والتنفيذ',
  borrowing: 'إعارة المستندات',
  'ai-assistant': 'الذكاء الصناعي',
  'gov-browser': 'المتصفح الحكومي',
  encyclopedia: 'الموسوعة',
  'mesh-sync': 'الربط الشبكي',
  settings: 'الإعدادات',
  'users-permissions': 'المستخدمون والصلاحيات',
};

/**
 * Users & permissions screen (general manager only; the hub enforces it too).
 * Data lives on the office hub, so the screen works over Tailscale.
 */
export const UsersPermissionsTab: React.FC<Props> = ({ actor, onNotify }) => {
  const [users, setUsers] = useState<ManagedUser[]>([]);
  const [branches, setBranches] = useState<BranchRecord[]>([]);
  const [conflicts, setConflicts] = useState<PendingConflictRecord[] | null>(null);
  const [migration, setMigration] = useState<BranchMigrationReport | null>(null);
  const [pairingTokens, setPairingTokens] = useState<PairingOffer[]>([]);
  const [pairingOffer, setPairingOffer] = useState<{
    pairing: PairingOffer;
    qrDataUrl: string;
    uid: string;
    label: string;
  } | null>(null);
  const [pairingUid, setPairingUid] = useState<string | null>(null);
  const [justAddedUid, setJustAddedUid] = useState<string | null>(null);
  const [pairCopied, setPairCopied] = useState(false);
  const [nowTick, setNowTick] = useState(() => Date.now());
  const [confirmDelete, setConfirmDelete] = useState<ManagedUser | null>(null);
  const [editingModulesUid, setEditingModulesUid] = useState<string | null>(null);
  const [moduleDraft, setModuleDraft] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  // هوية المكتب ناقصة: بنعرض طريق إصلاح صريح بدل رسالة عامة.
  const [identityMissing, setIdentityMissing] = useState(false);
  const [mintingIdentity, setMintingIdentity] = useState(false);
  const [showMatrix, setShowMatrix] = useState(false);

  const [newUsername, setNewUsername] = useState('');
  const [newName, setNewName] = useState('');
  const [newRole, setNewRole] = useState<UserRole>('assistant_lawyer');
  const [newBranch, setNewBranch] = useState(actor.branchId || 'main');
  const [branchName, setBranchName] = useState('');

  const loadAll = async () => {
    setLoading(true);
    const [userRows, branchRows, conflictRows, migrationReport, tokenRows, identityState] = await Promise.all([
      listUsers(),
      listBranches(),
      hubListConflicts(),
      hubBranchMigration(),
      hubListPairingTokens(),
      hubOfficeIdentityState(),
    ]);
    // من أول تحميل: لو هوية المكتب ناقصة، الشريط وزر الإصلاح بيظهروا فورًا.
    setIdentityMissing(identityState.missing);
    setUsers(userRows);
    setBranches(branchRows);
    setConflicts(conflictRows);
    setMigration(migrationReport);
    setPairingTokens(tokenRows || []);
    setLoading(false);
  };

  // Keeps the pairing countdown honest without a re-render storm.
  useEffect(() => {
    const timer = window.setInterval(() => setNowTick(Date.now()), 15000);
    return () => window.clearInterval(timer);
  }, []);

  const justAddedUser = justAddedUid ? users.find((u) => u.uid === justAddedUid) || null : null;

  useEffect(() => {
    void loadAll();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const branchOptions = useMemo(() => {
    const map = new Map<string, string>();
    branches.forEach((b) => map.set(b.id, b.name));
    users.forEach((u) => {
      if (u.branchId && !map.has(u.branchId)) map.set(u.branchId, u.branchId);
    });
    if (actor.branchId && !map.has(actor.branchId)) map.set(actor.branchId, actor.branchId);
    if (!map.has('main')) map.set('main', 'الفرع الرئيسي');
    return Array.from(map.entries()).map(([id, name]) => ({ id, name }));
  }, [branches, users, actor.branchId]);

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusyKey('add');
    const username = newUsername.trim().toLowerCase();
    if (!USERNAME_PATTERN.test(username)) {
      onNotify('⚠️ اسم المستخدم لازم يكون من 3 إلى 32 حرفًا: حروف إنجليزية أو أرقام أو . _ - بدون مسافات. مثال: lawyer1');
      setBusyKey(null);
      return;
    }
    try {
      await addUser({ username, displayName: newName, role: newRole, branchId: newBranch }, actor);
      setNewUsername('');
      setNewName('');
      onNotify('✅ تم إضافة المستخدم. جهّزت رمز ربط جهازه على طول.');
      await loadAll();
      const rows = await listUsers();
      const created = rows.find((u) => String(u.username || '').toLowerCase() === username);
      if (created) {
        setJustAddedUid(created.uid);
        await issuePairingFor(created);
      } else {
        onNotify('⚠️ الحساب اتضاف بس تعذر تجهيز رمز الربط. اضغط «ربط جهاز» على صف الحساب.');
      }
    } catch (err: any) {
      onNotify(`⚠️ ${err?.message || 'تعذر إضافة المستخدم.'}`);
    } finally {
      setBusyKey(null);
    }
  };

  const handleUpdate = async (
    target: ManagedUser,
    patch: { role?: UserRole; branchId?: string; disabled?: boolean }
  ) => {
    setBusyKey(target.uid);
    try {
      await updateUserAccess(target, patch, actor);
      onNotify('✅ تم تحديث صلاحيات المستخدم.');
      await loadAll();
    } catch (err: any) {
      onNotify(`⚠️ ${err?.message || 'تعذر تحديث الصلاحيات.'}`);
    } finally {
      setBusyKey(null);
    }
  };

  const handleCreateBranch = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusyKey('branch');
    try {
      await createBranch(branchName, actor);
      setBranchName('');
      onNotify('✅ تم إنشاء الفرع.');
      await loadAll();
    } catch (err: any) {
      onNotify(`⚠️ ${err?.message || 'تعذر إنشاء الفرع.'}`);
    } finally {
      setBusyKey(null);
    }
  };

  const handleResolve = async (id: string, decision: 'incoming' | 'existing') => {
    setBusyKey(id);
    try {
      const ok = await hubResolveConflict(id, decision);
      onNotify(ok ? '✅ تم حسم التعارض وتسجيله في سجل التدقيق.' : '⚠️ تعذر حسم التعارض.');
      await loadAll();
    } finally {
      setBusyKey(null);
    }
  };

  const issuePairingFor = async (target: ManagedUser) => {
    setBusyKey(`pair-${target.uid}`);
    try {
      const offer = await hubCreatePairingToken({
        uid: target.uid,
        role: target.role,
        branchId: target.branchId,
        displayName: target.displayName || undefined,
        email: target.email || undefined,
      });
      if (!offer.ok || !offer.pairing) {
        setIdentityMissing(offer.error === 'OFFICE_IDENTITY_MISSING');
        onNotify(`⚠️ ${describePairingTokenFailure(offer)}`);
        return;
      }
      setIdentityMissing(false);
      setPairingOffer({
        pairing: offer.pairing,
        qrDataUrl: offer.qrDataUrl,
        uid: target.uid,
        label: target.displayName || target.username || target.email || target.uid,
      });
      setPairingUid(target.uid);
      setPairCopied(false);
      setNowTick(Date.now());
      setPairingTokens((prev) => [offer.pairing, ...prev.filter((t) => t.code !== offer.pairing.code)]);
    } finally {
      setBusyKey(null);
    }
  };

  const handleIssuePairing = (uid: string) => {
    const target = users.find((u) => u.uid === uid);
    if (!target) {
      onNotify('⚠️ الحساب غير موجود في القائمة الحالية. حدّث الصفحة وجرب تاني.');
      return;
    }
    void issuePairingFor(target);
  };

  const pairShareText = (offer: PairingOffer) => {
    const until = new Date(offer.expiresAt);
    return [
      'LegalAI Pro — ربط جهاز بالمكتب',
      `الكود: ${offer.code}`,
      `عنوان المكتب: ${offer.hubUrl}`,
      `صالح حتى: ${formatNumber(until)}`,
      'افتح التطبيق على الجهاز ثم «ربط جهاز جديد»، وامسح الرمز أو اكتب الكود.',
    ].join('\n');
  };

  const copyPairText = async (offer: PairingOffer) => {
    try {
      await navigator.clipboard.writeText(pairShareText(offer));
      setPairCopied(true);
      onNotify('✅ تم نسخ الكود والعنوان.');
      window.setTimeout(() => setPairCopied(false), 2500);
    } catch {
      onNotify('⚠️ المتصفح منع النسخ. اكتب الكود يدوياً من الشاشة.');
    }
  };

  /** عنوان المكتب مقسوم: IP والمنفذ الحقيقي اللي سيرفر المكتب شغال عليه. */
  const splitHubUrl = (hubUrl: string): { ip: string; port: string } => {
    const raw = String(hubUrl || '').trim().replace(/^https?:\/\//i, '').replace(/\/.*$/, '');
    const idx = raw.lastIndexOf(':');
    if (idx > 0 && /^\d+$/.test(raw.slice(idx + 1))) {
      return { ip: raw.slice(0, idx), port: raw.slice(idx + 1) };
    }
    return { ip: raw, port: '' };
  };

  const copyValue = async (value: string, label: string) => {
    try {
      await navigator.clipboard.writeText(value);
      onNotify(`✅ تم نسخ ${label}.`);
    } catch {
      onNotify('⚠️ المتصفح منع النسخ. اكتب القيمة يدوياً من الشاشة.');
    }
  };

  /** تصدير ملف ربط للكمبيوتر: العنوان + الكود + الصلاحية، ينقله بفلاشة أو شبكة. */

  const sharePairWhatsApp = (offer: PairingOffer) => {
    const url = `https://wa.me/?text=${encodeURIComponent(pairShareText(offer))}`;
    window.open(url, '_blank', 'noopener,noreferrer');
  };

  const sharePairSystem = async (offer: PairingOffer) => {
    const nav = navigator as Navigator & { share?: (data: ShareData) => Promise<void> };
    if (typeof nav.share !== 'function') return;
    try {
      await nav.share({ title: 'ربط جهاز LegalAI Pro', text: pairShareText(offer) });
    } catch {
      /* the user dismissed the share sheet */
    }
  };

  /**
   * تثبيت هوية المكتب: بيشتغل بس لو المخزن مفيهوش هوية، ومن جهاز المكتب.
   * مفيش اختراع تلقائي — المستخدم بيضغط، والبرنامج بيسجّل العملية في اللوج.
   */
  const mintOfficeIdentity = async () => {
    setMintingIdentity(true);
    try {
      const res = await hubMintOfficeIdentity();
      if (!res.ok) {
        onNotify(`⚠️ تعذر تثبيت هوية المكتب${res.status ? ` (HTTP ${res.status})` : ''}${res.message ? `: ${res.message}` : ''}`);
        return;
      }
      setIdentityMissing(false);
      onNotify(`✅ اتثبتت هوية المكتب: ${res.officeId}`);
      await loadAll();
    } finally {
      setMintingIdentity(false);
    }
  };

  const handleRevokePairing = async (code: string) => {
    setBusyKey(`pair-${code}`);
    try {
      await hubRevokePairingToken(code);
      setPairingTokens((prev) => prev.filter((t) => t.code !== code));
      if (pairingOffer?.pairing.code === code) setPairingOffer(null);
    } finally {
      setBusyKey(null);
    }
  };

  const renderPairingPanel = (offer: { pairing: PairingOffer; qrDataUrl: string; label: string; uid: string }) => {
    const until = new Date(offer.pairing.expiresAt);
    const expired = until.getTime() <= nowTick;
    const minutesLeft = Math.max(0, Math.ceil((until.getTime() - nowTick) / 60000));
    const canShare = typeof navigator !== 'undefined' && typeof (navigator as any).share === 'function';
    return (
      <div className="mt-2 rounded-xl border border-amber-400/30 bg-amber-500/5 p-3 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-[11px] font-bold text-amber-200">
            <QrCode className="w-4 h-4" />
            <span>رمز ربط جهاز {offer.label}</span>
          </div>
          <span
            className={`text-[10px] px-2 py-0.5 rounded border font-bold ${
              expired
                ? 'border-rose-500/40 bg-rose-500/10 text-rose-300'
                : 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300'
            }`}
          >
            {expired
              ? 'انتهت صلاحية الرمز — أصدر رمزاً جديداً'
              : `صالح ${minutesLeft} دقيقة (حتى ${formatNumber(until)})`}
          </span>
        </div>
        <p className="text-[10px] text-slate-500 dark:text-slate-300 leading-relaxed">
          الربط بيدّي الجهاز توكن مزامنة خاص به، وبعد كده يفتح المكتب من أي مكان بدون إنترنت. إلغاء الربط من
          صف الحساب بيوقف الجهاز فوراً. الكود لمستخدم واحد ولمرة واحدة.
        </p>
        <div className="flex flex-col sm:flex-row items-center gap-4">
          {offer.qrDataUrl ? (
            <img src={offer.qrDataUrl} alt="رمز ربط الجهاز" className="w-72 h-72 shrink-0 rounded-xl bg-white p-1" />
          ) : (
            <div className="w-40 h-40 rounded-xl border border-slate-200/70 dark:border-white/10 flex items-center justify-center text-[10px] text-slate-500 dark:text-slate-400">
              تعذر رسم الرمز
            </div>
          )}
          <div className="space-y-1 text-[11px] text-slate-200 min-w-0">
            <p className="text-[10px] text-slate-500 dark:text-slate-400">الكود اليدوي (لو تعذر المسح):</p>
            <p className="text-2xl font-black tracking-[0.3em] font-mono text-amber-300" dir="ltr">
              {offer.pairing.code}
            </p>
            <p className="text-[10px] text-slate-500 dark:text-slate-400">عنوان IP والمنفذ (المنفذ الحقيقي للسيرفر):</p>
            <div className="flex items-center gap-1.5" dir="ltr">
              <span className="text-[11px] font-mono text-sky-300">{splitHubUrl(offer.pairing.hubUrl).ip}</span>
              <button
                type="button"
                onClick={() => void copyValue(splitHubUrl(offer.pairing.hubUrl).ip, 'عنوان IP')}
                className="p-1 rounded border border-white/15 text-slate-500 dark:text-slate-300 hover:text-white hover:bg-white/10"
                title="نسخ عنوان IP"
              >
                <Copy className="w-3 h-3" />
              </button>
              <span className="text-slate-600 dark:text-slate-400">:</span>
              <span className="text-[11px] font-mono text-emerald-300">{splitHubUrl(offer.pairing.hubUrl).port || '—'}</span>
              <button
                type="button"
                onClick={() => void copyValue(splitHubUrl(offer.pairing.hubUrl).port, 'المنفذ')}
                className="p-1 rounded border border-white/15 text-slate-500 dark:text-slate-300 hover:text-white hover:bg-white/10"
                title="نسخ المنفذ"
              >
                <Copy className="w-3 h-3" />
              </button>
            </div>
            <p className="text-[10px] text-slate-600 dark:text-slate-400">
              الدور: {ROLE_LABELS[offer.pairing.role] || offer.pairing.role}
            </p>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            disabled={expired}
            onClick={() => void copyPairText(offer.pairing)}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-500 text-slate-950 text-[11px] font-bold hover:bg-amber-400 disabled:opacity-40"
          >
            <Copy className="w-3.5 h-3.5" />
            <span>{pairCopied ? 'تم النسخ' : 'نسخ الكود والعنوان'}</span>
          </button>
          <a
            href={offer.qrDataUrl || undefined}
            download={`legalai-pair-${offer.pairing.code}.png`}
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-white/15 text-slate-200 text-[11px] font-bold hover:bg-white/10 ${
              expired ? 'pointer-events-none opacity-40' : ''
            }`}
          >
            <Download className="w-3.5 h-3.5" />
            <span>تنزيل الصورة</span>
          </a>
          <button
            type="button"
            disabled={expired}
            onClick={() => sharePairWhatsApp(offer.pairing)}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-emerald-500/40 text-emerald-300 text-[11px] font-bold hover:bg-emerald-500/10 disabled:opacity-40"
          >
            <MessageCircle className="w-3.5 h-3.5" />
            <span>واتساب</span>
          </button>
          {canShare && (
            <button
              type="button"
              disabled={expired}
              onClick={() => void sharePairSystem(offer.pairing)}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-white/15 text-slate-200 text-[11px] font-bold hover:bg-white/10 disabled:opacity-40"
            >
              <Share2 className="w-3.5 h-3.5" />
              <span>مشاركة</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => handleIssuePairing(offer.uid)}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-amber-400/40 text-amber-200 text-[11px] font-bold hover:bg-amber-500/10"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>{expired ? 'إصدار رمز جديد' : 'رمز جديد بدل ده'}</span>
          </button>
          <button
            type="button"
            onClick={() => void handleRevokePairing(offer.pairing.code)}
            className="px-3 py-1.5 rounded-lg border border-slate-200/70 dark:border-white/10 text-slate-500 dark:text-slate-400 text-[11px] font-bold hover:bg-white/5"
          >
            إلغاء الرمز
          </button>
        </div>
      </div>
    );
  };

  const openModuleEditor = (user: ManagedUser) => {
    const base = user.modulesCustom && Array.isArray(user.modules)
      ? user.modules
      : roleDefaultModules(user.role);
    setEditingModulesUid(user.uid);
    setModuleDraft([...base]);
  };

  const toggleModule = (module: string) => {
    setModuleDraft((prev) => (prev.includes(module) ? prev.filter((m) => m !== module) : [...prev, module]));
  };

  const saveModules = async (user: ManagedUser) => {
    setBusyKey(`mod-${user.uid}`);
    try {
      const result = await hubSetUserModules(user.uid, moduleDraft);
      if (!result.ok) {
        onNotify(`⚠️ ${result.message || 'تعذر حفظ الصلاحيات.'}`);
        return;
      }
      onNotify(`✅ تم حفظ صلاحيات ${user.displayName || user.username || user.email || user.uid}.`);
      setEditingModulesUid(null);
      await loadAll();
    } finally {
      setBusyKey(null);
    }
  };

  const resetModules = async (user: ManagedUser) => {
    setBusyKey(`mod-${user.uid}`);
    try {
      const result = await hubSetUserModules(user.uid, null);
      if (!result.ok) {
        onNotify(`⚠️ ${result.message || 'تعذر إعادة الصلاحيات.'}`);
        return;
      }
      onNotify('✅ رجعت صلاحيات الحساب لافتراضيات دوره.');
      setEditingModulesUid(null);
      await loadAll();
    } finally {
      setBusyKey(null);
    }
  };

  const handleDeleteUser = async (target: ManagedUser) => {
    setBusyKey(`del-${target.uid}`);
    try {
      const result = await hubDeleteUser(target.uid);
      if (!result.ok) {
        onNotify(`⚠️ ${result.message || 'تعذر حذف الحساب.'}`);
        return;
      }
      setConfirmDelete(null);
      onNotify(
        `✅ تم حذف حساب ${target.displayName || target.username || target.email || target.uid}` +
          (result.revokedDevices ? ` وإلغاء ${result.revokedDevices} جهاز مرتبط به.` : '.')
      );
      await loadAll();
    } finally {
      setBusyKey(null);
    }
  };

  const handleUnbindDevice = async (deviceId: string) => {
    setBusyKey(`dev-${deviceId}`);
    try {
      const ok = await hubUnbindDevice(deviceId);
      onNotify(ok ? '✅ تم إلغاء ربط الجهاز وإيقاف توكنه.' : '⚠️ تعذر إلغاء ربط الجهاز.');
      await loadAll();
    } finally {
      setBusyKey(null);
    }
  };

  const selectClass =
    'bg-slate-900/70 border border-white/15 rounded-lg px-2 py-1.5 text-[11px] text-slate-200 focus:outline-none focus:border-amber-400/60 disabled:opacity-50';
  const inputClass =
    'bg-slate-900/70 border border-white/15 rounded-xl px-3 py-2 text-xs text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-amber-400/60';

  return (
    <div className="space-y-5 animate-fadeIn flex-1 flex flex-col min-h-0" dir="rtl">
      {identityMissing && (
        <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-[12px] text-amber-200 space-y-2">
          <div className="font-bold">هوية المكتب مش موجودة في مخزن المكتب، فمفيش رمز ربط يتصدر.</div>
          <div className="text-amber-100/80 leading-relaxed">
            البيانات نفسها سليمة. الضغط على الزر بيثبّت هوية واحدة للمكتب ده، وبيتسجل في hub.log. اعملها مرة واحدة بس.
          </div>
          <button
            type="button"
            onClick={() => void mintOfficeIdentity()}
            disabled={mintingIdentity}
            className="rounded-lg bg-amber-500 px-3 py-2 text-[11px] font-bold text-slate-950 disabled:opacity-60"
          >
            {mintingIdentity ? 'جارٍ التثبيت…' : 'ثبّت هوية المكتب الآن'}
          </button>
        </div>
      )}
      <div className="p-6 liquid-glass liquid-glass-card rounded-2xl flex flex-col md:flex-row items-start md:items-center justify-between gap-4 border border-slate-200/70 dark:border-white/10 shadow-xl">
        <div className="space-y-1">
          <div className="flex items-center gap-2 text-amber-400">
            <ShieldCheck className="w-5 h-5" />
            <span className="text-xs font-bold tracking-wide uppercase">المستخدمون والصلاحيات</span>
          </div>
          <h2 className="text-xl font-black text-slate-100 drop-shadow-sm">إدارة حسابات المكتب والأدوار</h2>
          <p className="text-xs text-slate-500 dark:text-slate-300/80 max-w-2xl leading-relaxed">
            من هنا تضيف المستخدم وتحدد دوره وفرعه وتوقف حسابه. الدور محفوظ على جهاز المكتب ومحمي هناك،
            ولا يستطيع أي مستخدم تغيير دوره بنفسه — ولا أنت من هذه الشاشة.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={() => void loadAll()}
            className="flex items-center gap-2 px-3 py-2 rounded-xl border border-white/15 text-slate-200 text-[11px] font-bold hover:bg-white/5"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>تحديث</span>
          </button>
          <button
            onClick={() => setShowMatrix((v) => !v)}
            className="flex items-center gap-2 px-4 py-2 rounded-xl border border-white/15 text-slate-200 text-[11px] font-bold hover:bg-white/5"
          >
            <Lock className="w-4 h-4" />
            <span>{showMatrix ? 'إخفاء المصفوفة' : 'عرض المصفوفة'}</span>
          </button>
        </div>
      </div>

      {showMatrix && (
        <div className="liquid-glass rounded-2xl border border-slate-200/70 dark:border-white/10 p-4 overflow-x-auto">
          <table className="w-full text-[11px] text-slate-200">
            <thead>
              <tr className="text-slate-500 dark:text-slate-400">
                <th className="text-right font-bold py-1.5">القسم</th>
                {USER_ROLES.map((role) => (
                  <th key={role} className="text-center font-bold py-1.5 px-2">
                    {ROLE_LABELS[role]}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {ALL_MODULES.map((module) => (
                <tr key={module} className="border-t border-white/5">
                  <td className="py-1.5 text-right">{MODULE_LABELS[module] || module}</td>
                  {USER_ROLES.map((role) => (
                    <td key={role} className="text-center py-1.5 px-2">
                      {PERMISSION_MATRIX[module].includes(role) ? (
                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 inline" />
                      ) : (
                        <span className="text-slate-600">—</span>
                      )}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {migration && (
        <div className="liquid-glass rounded-2xl border border-slate-200/70 dark:border-white/10 p-4 space-y-2">
          <div className="text-xs font-bold text-slate-200">ترحيل الفروع (مرة واحدة)</div>
          <p className="text-[10px] text-slate-500 dark:text-slate-400 leading-relaxed">
            السجلات التي أُنشئت قبل ربط الفروع نُسبت إلى الفرع الرئيسي ({migration.targetBranch}).
            عدد السجلات المرحّلة: {migration.total} — بتاريخ {formatDateTime(new Date(migration.at))}.
          </p>
          {migration.total > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {Object.entries(migration.counts).map(([key, count]) => (
                <span key={key} className="rounded-lg bg-white/5 px-2 py-1 text-[10px] text-slate-500 dark:text-slate-300">
                  {MODULE_LABELS[key] || key}: {count}
                </span>
              ))}
            </div>
          )}
        </div>
      )}

      {conflicts && conflicts.length > 0 && (
        <div className="liquid-glass rounded-2xl border border-rose-500/30 p-4 space-y-3">
          <div className="flex items-center gap-2 text-xs font-bold text-rose-200">
            <AlertTriangle className="w-4 h-4" />
            <span>تعارضات في انتظار قرارك ({conflicts.length})</span>
          </div>
          <p className="text-[10px] text-slate-500 dark:text-slate-400 leading-relaxed">
            التعديلات العادية تُطبَّق وتُوزَّع تلقائياً. هذه السجلات لها نسختان (من المكتب ومن جهاز)،
            أو أنها سجلات مالية. اختر النسخة التي تبقى، وقرارك يُسجَّل باسمك ووقته.
          </p>
          <div className="space-y-2">
            {conflicts.map((conflict) => (
              <div key={conflict.id} className="rounded-xl border border-slate-200/70 dark:border-white/10 bg-white/[0.02] p-3 space-y-2">
                <div className="flex items-center justify-between gap-2 text-[11px]">
                  <span className="font-bold text-slate-100">
                    {MODULE_LABELS[conflict.collection] || conflict.collection} — {conflict.recordId}
                  </span>
                  <span className="text-[10px] text-slate-500 dark:text-slate-400">
                    {conflict.reason === 'sensitive-record'
                      ? 'سجل مالي'
                      : conflict.reason === 'stale-edit'
                      ? 'نسخة أقدم من المكتب'
                      : 'تعديل متزامن'}{' '}
                    — جهاز {conflict.deviceId || 'غير معروف'}
                  </span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <div className="rounded-lg border border-slate-200/70 dark:border-white/10 bg-slate-950/40 p-2">
                    <p className="text-[10px] font-bold text-sky-300 mb-1">نسخة المكتب</p>
                    <pre className="text-[9px] text-slate-500 dark:text-slate-400 whitespace-pre-wrap break-all max-h-24 overflow-y-auto" dir="ltr">
                      {JSON.stringify(conflict.existing, null, 1).slice(0, 500)}
                    </pre>
                  </div>
                  <div className="rounded-lg border border-slate-200/70 dark:border-white/10 bg-slate-950/40 p-2">
                    <p className="text-[10px] font-bold text-amber-300 mb-1">نسخة الجهاز</p>
                    <pre className="text-[9px] text-slate-500 dark:text-slate-400 whitespace-pre-wrap break-all max-h-24 overflow-y-auto" dir="ltr">
                      {JSON.stringify(conflict.incoming, null, 1).slice(0, 500)}
                    </pre>
                  </div>
                </div>
                <div className="flex gap-2">
                  <button
                    type="button"
                    disabled={busyKey === conflict.id}
                    onClick={() => handleResolve(conflict.id, 'incoming')}
                    className="px-3 py-1.5 rounded-lg bg-amber-500 text-slate-950 text-[11px] font-bold hover:bg-amber-400 disabled:opacity-50"
                  >
                    اعتماد نسخة الجهاز
                  </button>
                  <button
                    type="button"
                    disabled={busyKey === conflict.id}
                    onClick={() => handleResolve(conflict.id, 'existing')}
                    className="px-3 py-1.5 rounded-lg border border-white/20 text-slate-200 text-[11px] font-bold hover:bg-white/5 disabled:opacity-50"
                  >
                    الإبقاء على نسخة المكتب
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {confirmDelete && (
        <div className="fixed inset-0 z-[120] flex items-center justify-center bg-black/70 p-4" dir="rtl" onClick={() => setConfirmDelete(null)}>
          <div onClick={(e) => e.stopPropagation()} className="w-full max-w-md rounded-2xl border border-rose-500/40 bg-[#0b1220] p-4 space-y-3 shadow-2xl">
            <div className="flex items-center gap-2 text-rose-300 text-xs font-bold">
              <Trash2 className="w-4 h-4" />
              <span>حذف الحساب نهائياً</span>
            </div>
            <p className="text-[11px] text-slate-200 leading-relaxed">
              سيتم حذف حساب{' '}
              <strong className="text-rose-200">
                {confirmDelete.displayName || confirmDelete.username || confirmDelete.email || confirmDelete.uid}
              </strong>{' '}
              ({ROLE_LABELS[confirmDelete.role] || confirmDelete.role} — فرع {confirmDelete.branchId}).
            </p>
            <ul className="text-[11px] text-slate-500 dark:text-slate-300 space-y-1 list-disc pr-4">
              <li>تُلغى أجهزته المرتبطة ({confirmDelete.deviceIds?.length || 0}) ويتوقف وصوله فوراً.</li>
              <li>يختفي الحساب من قائمة المستخدمين ولا يستطيع الدخول بعد ذلك.</li>
              <li>يُسجَّل في سجل التدقيق: من حذفه ومتى.</li>
              <li>لا يمكن التراجع؛ لإعادته لاحقاً يجب ربط جهازه من جديد برمز QR.</li>
            </ul>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => void handleDeleteUser(confirmDelete)}
                disabled={busyKey === `del-${confirmDelete.uid}`}
                className="flex-1 flex items-center justify-center gap-2 px-4 py-2 rounded-xl bg-rose-600 text-white text-xs font-bold hover:bg-rose-500 disabled:opacity-60"
              >
                {busyKey === `del-${confirmDelete.uid}` ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Trash2 className="w-4 h-4" />
                )}
                <span>حذف نهائي</span>
              </button>
              <button
                type="button"
                onClick={() => setConfirmDelete(null)}
                className="px-4 py-2 rounded-xl border border-white/15 text-slate-500 dark:text-slate-300 text-xs font-bold hover:bg-white/5"
              >
                إلغاء
              </button>
            </div>
          </div>
        </div>
      )}


      {justAddedUser && pairingOffer && pairingOffer.uid === justAddedUser.uid ? (
        <div className="liquid-glass rounded-2xl border border-slate-200/70 dark:border-white/10 p-4 space-y-3">
          <div className="flex items-center gap-2 text-amber-300 text-xs font-bold">
            <QrCode className="w-4 h-4" />
            <span>اربط جهاز المستخدم الآن</span>
          </div>
          <p className="text-[10px] text-slate-500 dark:text-slate-400 leading-relaxed">
            الحساب «{justAddedUser.displayName || justAddedUser.username || justAddedUser.email}» اتضاف. امسح الرمز من جهازه، أو ابعتله
            الكود والعنوان، أو اربط جهاز تاني لنفس الحساب.
          </p>
          {renderPairingPanel(pairingOffer)}
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => void issuePairingFor(justAddedUser)}
              disabled={busyKey === `pair-${justAddedUser.uid}`}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-amber-400/40 text-amber-200 text-[11px] font-bold hover:bg-amber-500/10 disabled:opacity-60"
            >
              <Smartphone className="w-3.5 h-3.5" />
              <span>ربط جهاز تاني</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setJustAddedUid(null);
                setPairingOffer(null);
                setPairingUid(null);
              }}
              className="px-3 py-1.5 rounded-lg border border-slate-200/70 dark:border-white/10 text-slate-500 dark:text-slate-300 text-[11px] font-bold hover:bg-white/5"
            >
              بعدين
            </button>
          </div>
        </div>
      ) : (
      <form onSubmit={handleAdd} className="liquid-glass rounded-2xl border border-slate-200/70 dark:border-white/10 p-4 space-y-3">
        <div className="flex items-center gap-2 text-amber-300 text-xs font-bold">
          <UserPlus className="w-4 h-4" />
          <span>إضافة مستخدم جديد</span>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
          <input
            type="text"
            required
            autoComplete="off"
            spellCheck={false}
            value={newUsername}
            onChange={(e) => setNewUsername(e.target.value)}
            placeholder="اسم المستخدم (مثال: lawyer1)"
            className={inputClass}
            dir="ltr"
          />
          <input
            type="text"
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            placeholder="الاسم (اختياري)"
            className={inputClass}
          />
          <select value={newRole} onChange={(e) => setNewRole(e.target.value as UserRole)} className={inputClass}>
            {USER_ROLES.map((role) => (
              <option key={role} value={role}>
                {ROLE_LABELS[role]}
              </option>
            ))}
          </select>
          <select value={newBranch} onChange={(e) => setNewBranch(e.target.value)} className={inputClass}>
            {branchOptions.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </select>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="submit"
            disabled={busyKey === 'add'}
            className="flex items-center gap-2 px-4 py-2 rounded-xl bg-gradient-to-r from-amber-500 to-amber-600 text-slate-950 text-xs font-bold hover:from-amber-400 hover:to-amber-500 disabled:opacity-60"
          >
            {busyKey === 'add' ? <Loader2 className="w-4 h-4 animate-spin" /> : <UserPlus className="w-4 h-4" />}
            <span>إضافة المستخدم</span>
          </button>
          <span className="text-[10px] text-slate-500 dark:text-slate-400">
            بعد الإضافة يظهر رمز ربط جهازه على طول: الربط بيدّي الجهاز توكن مزامنة خاص به، وإلغاء الربط من صف
            الحساب بيوقف الجهاز فوراً.
          </span>
        </div>
      </form>
      )}

      <div className="liquid-glass rounded-2xl border border-slate-200/70 dark:border-white/10 p-4 space-y-3">
        {/* المكتب الرئيسي فوق كل الحسابات: مش حساب ومش جهاز، وهو السلطة العليا. */}
        <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-3">
          <div className="flex items-center gap-2 text-xs font-bold text-amber-200">
            <ShieldCheck className="w-4 h-4" />
            <span>{OFFICE_AUTHORITY_LABEL}</span>
            <span className="text-[10px] font-normal text-amber-200/80">السلطة الأعلى — مش حساب ولا جهاز</span>
          </div>
          <p className="mt-1 text-[10.5px] leading-relaxed text-amber-200/80">
            المكتب الرئيسي فوق كل الحسابات: بيحذف أي حساب مرتبط بيه، ويغيّر صلاحياته، ويوقفه ويرجّعه، من غير إذن حد.
            الترتيب: المكتب الرئيسي ← المدير العام ← مدير الفرع ← المحامي المساعد.
          </p>
        </div>
        <div className="flex items-center gap-2 text-xs font-bold text-slate-200">
          <Users className="w-4 h-4 text-amber-400" />
          <span>حسابات المكتب ({users.length})</span>
        </div>

        {loading ? (
          <div className="flex items-center gap-2 text-[11px] text-slate-500 dark:text-slate-400">
            <Loader2 className="w-4 h-4 animate-spin" /> جارٍ التحميل…
          </div>
        ) : users.length === 0 ? (
          <p className="text-[11px] text-slate-500 dark:text-slate-400">لا توجد حسابات بعد.</p>
        ) : (
          <div className="space-y-2">
            {[...users]
              .sort((a, b) => ROLE_ORDER.indexOf(a.role) - ROLE_ORDER.indexOf(b.role))
              .map((user) => {
              const isSelf = user.uid === actor.uid;
              const rowBusy = busyKey === user.uid;
              return (
                <div
                  key={user.uid}
                  onClick={(event) => {
                    // A click on the row itself opens/closes this account's permissions;
                    // clicks on the controls inside the row keep their own behaviour.
                    const target = event.target as HTMLElement;
                    if (target.closest('button, select, input, label, a')) return;
                    if (isSelf) {
                      onNotify('حساب المدير العام غير مقيد، لا توجد صلاحيات تُعدَّل له.');
                      return;
                    }
                    if (editingModulesUid === user.uid) setEditingModulesUid(null);
                    else openModuleEditor(user);
                  }}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(event) => {
                    if (event.key !== 'Enter' && event.key !== ' ') return;
                    if (isSelf) return;
                    event.preventDefault();
                    if (editingModulesUid === user.uid) setEditingModulesUid(null);
                    else openModuleEditor(user);
                  }}
                  title={isSelf ? 'حساب المدير العام غير مقيد' : 'اضغط على الحساب لتعديل صلاحياته'}
                  className={`flex flex-col lg:flex-row lg:items-center justify-between gap-2 rounded-xl border p-3 cursor-pointer transition-colors ${
                    isSelf
                      ? 'border-amber-400/30 bg-amber-500/5'
                      : editingModulesUid === user.uid
                      ? 'border-sky-500/40 bg-sky-500/5'
                      : 'border-slate-200/70 dark:border-white/10 bg-white/[0.02] hover:border-sky-500/30 hover:bg-white/[0.04]'
                  }`}
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-xs font-bold text-slate-100 truncate">
                        {user.displayName || user.username || user.email || user.uid}
                      </span>
                      {isSelf && (
                        <span className="text-[10px] px-1.5 py-0.5 rounded bg-amber-400/20 text-amber-300 border border-amber-400/30">
                          حسابك
                        </span>
                      )}
                      {user.disabled && (
                        <span className="text-[10px] px-1.5 py-0.5 rounded bg-rose-500/20 text-rose-300 border border-rose-500/30">
                          موقوف
                        </span>
                      )}
                      {user.modulesCustom && (
                        <span className="text-[10px] px-1.5 py-0.5 rounded bg-sky-500/20 text-sky-300 border border-sky-500/30">
                          صلاحيات مخصصة
                        </span>
                      )}
                    </div>
                    {!isSelf && (
                      <p className="text-[10px] text-sky-300/80">
                        {editingModulesUid === user.uid ? 'إخفاء الصلاحيات ▲' : 'اضغط لتعديل صلاحيات هذا الحساب ▾'}
                      </p>
                    )}
                    <p className="text-[10px] text-slate-500 dark:text-slate-400 truncate">
                      {user.username ? (
                        <bdi className="font-mono">{user.username}</bdi>
                      ) : user.email ? (
                        <>
                          <bdi className="font-mono">{user.email}</bdi>
                          <span className="ms-1 rounded bg-slate-500/20 px-1 text-[9.5px] text-slate-300">
                            اسم قديم (بريد)
                          </span>
                        </>
                      ) : (
                        <span className="text-slate-500">بدون اسم مستخدم</span>
                      )}
                    </p>
                    {user.deviceIds && user.deviceIds.length > 0 && (
                      <div className="flex flex-wrap items-center gap-1.5 mt-1">
                        <span className="text-[10px] text-slate-600 dark:text-slate-400">أجهزة:</span>
                        {user.deviceIds.map((dev) => (
                          <span
                            key={dev}
                            className="flex items-center gap-1 rounded bg-white/5 px-1.5 py-0.5 text-[10px] text-slate-500 dark:text-slate-300 font-mono"
                            dir="ltr"
                          >
                            {dev}
                            <button
                              type="button"
                              disabled={busyKey === `dev-${dev}`}
                              onClick={() => void handleUnbindDevice(dev)}
                              className="text-rose-300 hover:text-rose-200 disabled:opacity-40"
                              title="إلغاء ربط الجهاز وإيقاف توكنه"
                            >
                              ✕
                            </button>
                          </span>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="flex items-center gap-2 flex-wrap">
                    <select
                      value={user.role}
                      disabled={isSelf || rowBusy}
                      onChange={(e) => handleUpdate(user, { role: e.target.value as UserRole })}
                      className={selectClass}
                      title={isSelf ? 'لا يمكنك تغيير دورك بنفسك' : 'الدور'}
                    >
                      {USER_ROLES.map((role) => (
                        <option key={role} value={role}>
                          {ROLE_LABELS[role]}
                        </option>
                      ))}
                    </select>

                    <select
                      value={user.branchId}
                      disabled={isSelf || rowBusy}
                      onChange={(e) => handleUpdate(user, { branchId: e.target.value })}
                      className={selectClass}
                      title={isSelf ? 'لا يمكنك تغيير فرعك بنفسك' : 'الفرع'}
                    >
                      {branchOptions.map((b) => (
                        <option key={b.id} value={b.id}>
                          {b.name}
                        </option>
                      ))}
                      {!branchOptions.some((b) => b.id === user.branchId) && (
                        <option value={user.branchId}>{user.branchId}</option>
                      )}
                    </select>

                    <button
                      type="button"
                      disabled={isSelf || rowBusy}
                      onClick={() => handleUpdate(user, { disabled: !user.disabled })}
                      className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[11px] font-bold border transition-colors disabled:opacity-40 ${
                        user.disabled
                          ? 'border-emerald-500/40 text-emerald-300 hover:bg-emerald-500/10'
                          : 'border-rose-500/40 text-rose-300 hover:bg-rose-500/10'
                      }`}
                    >
                      {rowBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Power className="w-3.5 h-3.5" />}
                      <span>{user.disabled ? 'إعادة التفعيل' : 'إيقاف الحساب'}</span>
                    </button>

                    <button
                      type="button"
                      disabled={rowBusy || busyKey === `pair-${user.uid}`}
                      onClick={() => handleIssuePairing(user.uid)}
                      title="إصدار رمز ربط لجهاز هذا الحساب"
                      className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-amber-400/40 text-amber-200 text-[11px] font-bold hover:bg-amber-500/10 disabled:opacity-40"
                    >
                      <QrCode className="w-3.5 h-3.5" />
                      <span>ربط جهاز</span>
                    </button>
                    <button
                      type="button"
                      disabled={isSelf || rowBusy}
                      onClick={() => setConfirmDelete(user)}
                      title={isSelf ? 'لا يمكنك حذف حسابك' : 'حذف الحساب نهائياً'}
                      className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-rose-500/40 text-rose-300 text-[11px] font-bold hover:bg-rose-500/10 disabled:opacity-40"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>حذف</span>
                    </button>
                  </div>

                  {editingModulesUid === user.uid && (
                    <div className="mt-2 rounded-xl border border-sky-500/30 bg-sky-500/5 p-3 space-y-2">
                      <p className="text-[10px] text-sky-200 leading-relaxed">
                        صلاحيات هذا الحساب فوق دوره ({ROLE_LABELS[user.role] || user.role}). أي قسم تزيله هنا
                        يتوقف في الواجهة وفي المكتب نفسه (الدفع والقراءة).
                      </p>
                      <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5">
                        {ALL_MODULES.map((module) => {
                          const checked = moduleDraft.includes(module);
                          return (
                            <label
                              key={module}
                              className={`flex items-center gap-1.5 rounded-lg border px-2 py-1.5 text-[10px] cursor-pointer ${
                                checked
                                  ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-200'
                                  : 'border-slate-200/70 dark:border-white/10 bg-white/[0.02] text-slate-500 dark:text-slate-400'
                              }`}
                            >
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() => toggleModule(module)}
                                className="accent-emerald-500"
                              />
                              <span className="truncate">{MODULE_LABELS[module] || module}</span>
                            </label>
                          );
                        })}
                      </div>
                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          disabled={busyKey === `mod-${user.uid}`}
                          onClick={() => void saveModules(user)}
                          className="px-3 py-1.5 rounded-lg bg-sky-500 text-slate-950 text-[11px] font-bold hover:bg-sky-400 disabled:opacity-60"
                        >
                          حفظ الصلاحيات
                        </button>
                        <button
                          type="button"
                          disabled={busyKey === `mod-${user.uid}`}
                          onClick={() => void resetModules(user)}
                          className="flex items-center gap-1 px-3 py-1.5 rounded-lg border border-white/15 text-slate-500 dark:text-slate-300 text-[11px] font-bold hover:bg-white/5 disabled:opacity-60"
                        >
                          <RotateCcw className="w-3 h-3" />
                          <span>رجوع لافتراضيات الدور</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditingModulesUid(null)}
                          className="px-3 py-1.5 rounded-lg border border-slate-200/70 dark:border-white/10 text-slate-500 dark:text-slate-400 text-[11px] font-bold hover:bg-white/5"
                        >
                          إلغاء
                        </button>
                      </div>
                    </div>
                  )}

                  {pairingOffer &&
                    pairingUid === user.uid &&
                    pairingOffer.uid === user.uid &&
                    justAddedUid !== user.uid &&
                    renderPairingPanel(pairingOffer)}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {pairingTokens.length > 0 && (
        <div className="liquid-glass rounded-2xl border border-slate-200/70 dark:border-white/10 p-4 space-y-2">
          <div className="flex items-center gap-2 text-xs font-bold text-slate-200">
            <Clock className="w-4 h-4 text-amber-400" />
            <span>رموز ربط فعّالة ({pairingTokens.length})</span>
          </div>
          <p className="text-[10px] text-slate-500 dark:text-slate-400">
            كل رمز لمستخدم واحد ولمرة واحدة. اقفل أي رمز مش محتاجه من هنا.
          </p>
          <div className="flex flex-wrap gap-1.5">
            {pairingTokens.map((t) => (
              <span
                key={t.code}
                className="flex items-center gap-1.5 rounded-lg bg-white/5 px-2 py-1 text-[10px] text-slate-500 dark:text-slate-300"
              >
                <span className="font-mono" dir="ltr">
                  {t.code}
                </span>
                <span className="text-slate-600 dark:text-slate-400">{t.displayName || t.username || t.email || ROLE_LABELS[t.role] || t.role}</span>
                <button
                  type="button"
                  onClick={() => void handleRevokePairing(t.code)}
                  className="text-rose-300 hover:text-rose-200"
                  title="إلغاء الرمز"
                >
                  ✕
                </button>
              </span>
            ))}
          </div>
        </div>
      )}

      <form onSubmit={handleCreateBranch} className="liquid-glass rounded-2xl border border-slate-200/70 dark:border-white/10 p-4 space-y-3">
        <div className="flex items-center gap-2 text-xs font-bold text-slate-200">
          <Building2 className="w-4 h-4 text-emerald-400" />
          <span>الفروع ({branchOptions.length})</span>
        </div>
        <div className="flex flex-wrap gap-2">
          {branchOptions.map((b) => (
            <span
              key={b.id}
              className="text-[11px] px-2.5 py-1 rounded-lg border border-slate-200/70 dark:border-white/10 bg-white/[0.03] text-slate-500 dark:text-slate-300"
            >
              {b.name}
            </span>
          ))}
        </div>
        <div className="flex gap-2">
          <input
            type="text"
            value={branchName}
            onChange={(e) => setBranchName(e.target.value)}
            placeholder="اسم فرع جديد"
            className={`flex-1 ${inputClass}`}
          />
          <button
            type="submit"
            disabled={busyKey === 'branch'}
            className="px-4 py-2 rounded-xl border border-emerald-500/40 text-emerald-300 text-xs font-bold hover:bg-emerald-500/10 disabled:opacity-60"
          >
            إضافة فرع
          </button>
        </div>
      </form>
    </div>
  );
};
