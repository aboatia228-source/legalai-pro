/**
 * Embedded-server enforcement adapter (VPN / LAN sync).
 *
 * This is the second backend for the same permission module in `src/auth`.
 * `firestore.rules` enforces the matrix in the cloud; this adapter enforces the
 * same matrix on the office PC, where the phone app talks over the VPN with a
 * device token instead of a Firebase session.
 *
 * It is deliberately thin: it resolves *who is asking*, then delegates every
 * decision to `decideAccess` / `filterPayloadForProfile`. Swapping the role
 * source (local JSON store, Firestore, SQLite, an identity provider) means
 * implementing `RoleDirectory` and nothing else.
 *
 * Modes (LEGALAI_ACCESS_MODE):
 *   off      resolve the actor, never deny (rollback switch)
 *   warn     log what would be denied, still answer (default while device
 *            tokens are not yet mapped to roles)
 *   enforce  deny and filter
 */
import type { NextFunction, Request, Response } from 'express';
import {
  decideAccess,
  decideFinanceRecord,
  filterPayloadForProfile,
  type AccessOperation,
  type OfficePayload,
} from '../auth/access';
import {
  ALL_MODULES,
  DEFAULT_BRANCH_ID,
  canAccessModule,
  isActiveProfile,
  isManager,
  roleDefaultModules,
  type ModuleKey,
  type RoleProfile,
} from '../auth/roles';
import { SYNC_ENTITY_MODULES } from '../auth/syncScope';

export type AccessMode = 'off' | 'warn' | 'enforce';

export interface RoleDirectory {
  getProfileByUid(uid: string): Promise<RoleProfile | null> | RoleProfile | null;
  getProfileByDeviceId(deviceId: string): Promise<RoleProfile | null> | RoleProfile | null;
}

export interface AccessControllerOptions {
  directory: RoleDirectory;
  mode?: AccessMode;
  /** Trust `x-legalai-uid` without a device token. Only for a single trusted PC. */
  trustUidHeader?: boolean;
  /**
   * Is this request coming from the office machine itself?
   *
   * The office is the authority and it is not a person: it must keep working with
   * no account, no session and no role cache, and removing a device must never
   * sign it out. The caller decides what "the office machine" means (loopback or
   * the machine's own address, and never a request carrying a device token).
   */
  isOfficeRequest?: (req: Request) => boolean;
  /** A device id is a public identifier, never proof of identity. */
  verifyDeviceRequest?: (req: Request, deviceId: string) => Promise<boolean> | boolean;
  logger?: (message: string, detail?: any) => void;
}

/**
 * The office machine acting as itself. It is not a row in the users table and it
 * is not a device: nothing can revoke it, and no account has to exist for it.
 */
export const OFFICE_AUTHORITY_PROFILE: RoleProfile = {
  uid: 'office',
  email: '',
  displayName: 'جهاز المكتب',
  role: 'office',
  branchId: 'main',
};

/** أسباب رفض السجلات عند المصدر — كل سبب بعدّده ومسمّى. */
export interface PushRefusals {
  module: number;
  /** المحامي المساعد ما بيكتبش على بيانات الموكلين خالص. */
  clientData?: number;
  /** تغيير في بيانات القضية الأساسية (رقم، محكمة، نوع، خصم). */
  caseCore?: number;
  /** تعديل سجل مش هو اللي دخلّه. */
  notOwner?: number;
  /** المحامي ما بيحذفش. */
  delete?: number;
  /** مصروف ميداني مصدره جهاز المكتب: الإدخال من التليفون بس. */
  fieldFromOffice?: number;
  fieldFromOfficeIds?: string[];
  branch: number;
  managerOnly: number;
  finance: number;
  financeIds: string[];
}

export interface ResolvedActor {
  profile: RoleProfile | null;
  source: 'office' | 'device' | 'uid' | 'none';
  deviceId: string;
  uid: string;
}

export interface AccessController {
  mode: AccessMode;
  resolveActor(req: Request): Promise<ResolvedActor>;
  attachActor: (req: Request, res: Response, next: NextFunction) => void;
  requireModule: (
    module: ModuleKey,
    operation?: AccessOperation
  ) => (req: Request, res: Response, next: NextFunction) => void;
  /** Strip a sync snapshot down to what the caller may see (enforce mode only). */
  filterSnapshot: (req: Request, body: any) => any;
  /** Drop records the caller may not write before they reach the hub store. */
  sanitizePush: (req: Request, data: any) => { data: any; dropped: number; refused?: PushRefusals };
  describeActor: (req: Request) => {
    authenticated: boolean;
    disabled: boolean;
    source: string;
    uid: string;
    email: string;
    displayName: string;
    role: string;
    branchId: string;
    modules: ModuleKey[];
  };
}

function readHeader(req: Request, name: string): string {
  const value = req.headers[name];
  if (Array.isArray(value)) return String(value[0] || '').trim();
  return String(value || '').trim();
}

function actorFromReq(req: Request): { deviceId: string; uid: string } {
  return {
    deviceId: readHeader(req, 'x-legalai-device-id') || readHeader(req, 'x-device-id'),
    uid: readHeader(req, 'x-legalai-uid'),
  };
}

export function createAccessController(options: AccessControllerOptions): AccessController {
  const mode: AccessMode = options.mode || 'warn';
  const log = options.logger || ((message: string, detail?: any) => console.warn(message, detail || ''));

  const resolveActor = async (req: Request): Promise<ResolvedActor> => {
    const { deviceId, uid } = actorFromReq(req);

    // واجهة المكتب نفسها (سر محلي أو كوكي) هي المكتب — حتى لو معاها معرّف جهاز.
    // من غير ده، تطبيق المكتب اللي عنده صف جهاز قديم بياخد نطاق الجهاز بدل المكتب،
    // فبيقرا صفر سجلات والمخزن فيه 141 صف. السر دليل هوية الواجهة، والجهاز لأ.
    if (options.isOfficeRequest && options.isOfficeRequest(req)) {
      return { profile: OFFICE_AUTHORITY_PROFILE, source: 'office', deviceId: '', uid: 'office' };
    }

    // جهاز مربوط بيقول هويته: هويته هي اللي تمشي، حتى لو الطلب جاي من نفس جهاز المكتب.
    // (المحاكي بتبان طلباته loopback، فكان بياخد هوية المكتب بدل هويته — والأخطر إن
    // أي عملية على جهاز المكتب كانت تقدر تاخد سلطة المكتب بمجرد ما تبعت device id.)
    if (deviceId) {
      try {
        const verified = options.verifyDeviceRequest
          ? await options.verifyDeviceRequest(req, deviceId)
          : false;
        if (!verified) return { profile: null, source: 'none', deviceId, uid };
        const profile = await options.directory.getProfileByDeviceId(deviceId);
        if (profile) return { profile, source: 'device', deviceId, uid };
      } catch (err) {
        log('[access] device lookup failed', { deviceId, err: String(err) });
      }
    }

    // مفيش جهاز معروف: لو الطلب من جهاز المكتب نفسه، دي هوية المكتب.
    if (options.isOfficeRequest && options.isOfficeRequest(req)) {
      return { profile: OFFICE_AUTHORITY_PROFILE, source: 'office', deviceId: '', uid: 'office' };
    }

    if (uid && options.trustUidHeader) {
      try {
        const profile = await options.directory.getProfileByUid(uid);
        if (profile) return { profile, source: 'uid', deviceId, uid };
      } catch (err) {
        log('[access] uid lookup failed', { uid, err: String(err) });
      }
    }

    return { profile: null, source: 'none', deviceId, uid };
  };

  const attachActor = (req: Request, _res: Response, next: NextFunction) => {
    resolveActor(req)
      .then((actor) => {
        (req as any).legalaiActor = actor;
        next();
      })
      .catch((err) => {
        log('[access] actor resolution error', { err: String(err) });
        (req as any).legalaiActor = { profile: null, source: 'none', deviceId: '', uid: '' };
        next();
      });
  };

  const requireModule = (module: ModuleKey, operation: AccessOperation = 'read') => {
    return (req: Request, res: Response, next: NextFunction) => {
      if (mode === 'off') return next();

      const actor: ResolvedActor = (req as any).legalaiActor || { profile: null, source: 'none', deviceId: '', uid: '' };
      const decision = decideAccess({ profile: actor.profile, module, operation });

      if (!decision.allow) {
        log('[access] denied', { path: req.path, module, operation, reason: decision.reason, source: actor.source });
        if (mode === 'warn') return next();
        return res.status(403).json({
          success: false,
          error: 'FORBIDDEN',
          reason: decision.reason,
          module,
          operation,
        });
      }
      return next();
    };
  };


/** نوع السجل في الـpayload ← الشاشة اللي صلاحيتها بتحكمه.
 * خريطة واحدة مع العميل (src/auth/syncScope.ts): لو اتعدّلت هناك بتمشي هنا،
 * وما ينفعش الجهاز يقرر حاجة والسيرفر يقرر عكسها. */
const MODULE_BY_PAYLOAD_KEY: Record<string, ModuleKey> = SYNC_ENTITY_MODULES as Record<string, ModuleKey>;

/**
 * صلاحيات الحساب الحيّة: أي نوع سجل شاشته مقفولة بيتشال من الـpayload
 * نهائياً — لا نزول للجهاز ولا تراكم في طابور المزامنة.
 */
function dropClosedModuleKeys(payload: any, profile: RoleProfile): any {
  if (!payload || typeof payload !== 'object') return payload;
  const out: any = { ...payload };
  for (const [key, module] of Object.entries(MODULE_BY_PAYLOAD_KEY)) {
    if (!(key in out)) continue;
    if (!canAccessModule(profile, module)) delete out[key];
  }
  return out;
}

  const filterSnapshot = (req: Request, body: any): any => {
    if (mode !== 'enforce') return body;
    const actor: ResolvedActor | undefined = (req as any).legalaiActor;
    const profile = actor?.profile;
    if (!isActiveProfile(profile)) return body;
    if (profile.role === 'general_manager' || profile.role === 'office') return body;

    let filtered: any = filterPayloadForProfile(body as OfficePayload, profile);
    if (body && typeof body === 'object') {
      if (body.payload) filtered.payload = filterPayloadForProfile(body.payload, profile);
      if (body.serverData) filtered.serverData = filterPayloadForProfile(body.serverData, profile);
    }
    // صلاحيات الحساب الحيّة: شاشة مقفولة = نوعها ما بينزلش الجهاز.
    filtered = dropClosedModuleKeys(filtered, profile);
    if (filtered?.payload) filtered.payload = dropClosedModuleKeys(filtered.payload, profile);
    if (filtered?.serverData) filtered.serverData = dropClosedModuleKeys(filtered.serverData, profile);
    if (filtered?.data) filtered.data = dropClosedModuleKeys(filtered.data, profile);
    return filtered;
  };

  const sanitizePush = (req: Request, data: any): { data: any; dropped: number; refused?: PushRefusals } => {
    if (mode !== 'enforce' || !data || typeof data !== 'object') return { data, dropped: 0 };
    const actor: ResolvedActor | undefined = (req as any).legalaiActor;
    const profile = actor?.profile || null;
    if (!isActiveProfile(profile)) return { data, dropped: 0 };
    // جهاز المكتب: كل حاجة مسموحة له إلا إدخال مصروف ميداني — القاعدة إن
    // المصروف الميداني بيتسجل من تليفون المحامي وبيطلع للمكتب، والمكتب
    // بيتابعه ويصرفه. الرفض هنا بالاسم، مش زر مخفي.
    if (String(actor?.source || '') === 'office') {
      const refusedOffice: PushRefusals = {
        module: 0,
        branch: 0,
        managerOnly: 0,
        finance: 0,
        financeIds: [],
        fieldFromOffice: 0,
        fieldFromOfficeIds: [],
      };
      let droppedOffice = 0;
      const out: any = { ...data };
      ['financeTransactions', 'fieldExpenses', 'field_expenses'].forEach((key) => {
        if (!Array.isArray((data as any)[key])) return;
        out[key] = (data as any)[key].filter((row: any) => {
          if (String(row?.scope || '') !== 'field') return true;
          refusedOffice.fieldFromOffice = (refusedOffice.fieldFromOffice || 0) + 1;
          droppedOffice += 1;
          if (row?.id) (refusedOffice.fieldFromOfficeIds as string[]).push(String(row.id));
          return false;
        });
      });
      if (droppedOffice === 0) return { data, dropped: 0 };
      return { data: out, dropped: droppedOffice, refused: refusedOffice };
    }
    if (profile.role === 'general_manager' || profile.role === 'office') return { data, dropped: 0 };

    let dropped = 0;
    // كل سبب لوحده: الرقم العام مش بيقول للمستخدم ليه سجله مرفوض.
    const refused: PushRefusals = { module: 0, branch: 0, managerOnly: 0, finance: 0, financeIds: [] };
    // financeTransactions مش "وحدة مقفولة" للمحامي: المالية مقفولة عليه، لكن
    // المصروف الميداني بيتبعت منها وبيتقبل بالفلترة اللي تحت. من غير الاستثناء
    // ده التليفون كان بيقول للمحامي «سجل في وحدة مش مفتوحة لدورك» وهو رافع
    // مصروفه بنجاح.
    const closedModuleKeys = Object.entries(MODULE_BY_PAYLOAD_KEY)
      .filter(([moduleKey, module]) => {
        if (!canAccessModule(profile, module)) {
          if (moduleKey === 'financeTransactions' && canAccessModule(profile, 'field-expenses')) return false;
          return true;
        }
        return false;
      })
      .map(([key]) => key);
    const out: any = { ...data };
    for (const key of closedModuleKeys) {
      if (Array.isArray(out[key])) {
        refused.module += out[key].length;
        dropped += out[key].length;
        delete out[key];
      }
    }
    // نفس قاعدة الشاشة (scopeToBranch): السجل اللي مالوش فرع بيتبع الفرع
    // الافتراضي. قبل كده كان المقارنة بـ'' على طول، فأي سجل من جهاز مالوش
    // فرع (أو سجل قديم مش متطبع) كان بيترمي عند المكتب بصمت — وده اللي كان
    // بيخلي اللي يتكتب على التليفون ما يوصلش.
    const branchOk = (row: any) => (row?.branchId || DEFAULT_BRANCH_ID) === (profile.branchId || DEFAULT_BRANCH_ID);

    const listKeys = [
      'clients',
      'cases',
      'sessions',
      'hearings',
      'archive',
      'documents',
      'notes',
      'audio_notes',
      'reviewCases',
      'executions',
      'borrowings',
      'legal_actions',
      'document_loans',
      'notebook_notes',
    ];
    const MANAGER_ONLY_KEYS = ['executions', 'borrowings', 'legal_actions', 'document_loans'];
    listKeys.forEach((key) => {
      if (!Array.isArray(data[key])) return;
      out[key] = data[key].filter((row: any) => {
        const managerOnly = MANAGER_ONLY_KEYS.includes(key);
        if (managerOnly && !isManager(profile)) {
          refused.managerOnly += 1;
          dropped += 1;
          return false;
        }
        if (!branchOk(row)) {
          refused.branch += 1;
          dropped += 1;
          return false;
        }
        return true;
      });
    });

    ['financeTransactions', 'fieldExpenses', 'field_expenses'].forEach((key) => {
      if (!Array.isArray(data[key])) return;
      out[key] = data[key].filter((row: any) => {
        const decision = decideFinanceRecord(profile, 'write', row);
        if (!decision.allow) {
          // المالية مقفولة على الدور ده: رفض بالاسم، مش سجل بيختفي.
          refused.finance += 1;
          dropped += 1;
          if (row?.id) refused.financeIds.push(String(row.id));
          return false;
        }
        if (!branchOk(row)) {
          refused.branch += 1;
          dropped += 1;
          return false;
        }
        return true;
      });
    });

    if (!isManager(profile)) {
      delete out.clientAgreedFees;
      delete out.clientSettlements;
    }

    return { data: out, dropped, refused };
  };

  const describeActor = (req: Request) => {
    const actor: ResolvedActor | undefined = (req as any).legalaiActor;
    const profile = actor?.profile || null;
    // القائمة بتُبنى من نفس مصفوفة الصلاحيات بدل قائمة مكتوبة بليد: القائمة القديمة
    // كانت ناقصة «قيد الاطلاع» وماسح المستندات، فكانت الشاشتين بتختفيا على أي جهاز
    // بياخد صلاحياته من المكتب (التليفون) مهما كان الدور.
    const modules: ModuleKey[] = isActiveProfile(profile)
      ? ALL_MODULES.filter((module) => canAccessModule(profile, module))
      : [];
    return {
      authenticated: isActiveProfile(profile),
      // الحساب الموقوف مش مجهول: التليفون لازم يقول «حسابك موقوف» مش «مش مربوط».
      disabled: Boolean(profile && profile.disabled),
      source: actor?.source || 'none',
      uid: profile?.uid || '',
      email: profile?.email || '',
      displayName: profile?.displayName || '',
      role: profile?.role || 'none',
      branchId: profile?.branchId || '',
      modules,
    };
  };

  return { mode, resolveActor, attachActor, requireModule, filterSnapshot, sanitizePush, describeActor };
}

/**
 * Builds a `RoleDirectory` from a plain JSON office store: `users[]` for the
 * account list and `lawyerDevices[]` for device tokens. Both are already part
 * of the embedded server's database, so no new dependency is needed.
 */
export function createStoreRoleDirectory(getStore: () => any): RoleDirectory {
  const findUser = (predicate: (row: any) => boolean): RoleProfile | null => {
    const store = getStore() || {};
    const users: any[] = Array.isArray(store.users) ? store.users : [];
    const row = users.find(predicate);
    if (!row) return null;
    const role = row.role;
    if (!['office', 'general_manager', 'assistant_lawyer'].includes(role)) return null;
    // Per-account override stored on the hub: a list of modules replaces the
    // role defaults for this account only. The general manager is never limited.
    const override = Array.isArray(row.modules) ? row.modules.map(String) : null;
    const modules =
      role === 'general_manager' || role === 'office'
        ? roleDefaultModules(role)
        : override && override.length >= 0 && row.modulesCustom
        ? (override as any)
        : roleDefaultModules(role);
    return {
      uid: String(row.uid || row.id || ''),
      email: String(row.email || ''),
      displayName: row.displayName || undefined,
      role,
      branchId: String(row.branchId || 'main'),
      disabled: Boolean(row.disabled),
      modules,
    };
  };

  return {
    getProfileByUid(uid: string) {
      if (!uid) return null;
      return findUser((row) => row.uid === uid || row.id === uid);
    },
    getProfileByDeviceId(deviceId: string) {
      if (!deviceId) return null;
      const store = getStore() || {};

      // A device bound directly to an account is the primary mapping.
      const bound = findUser(
        (row) => Array.isArray(row.deviceIds) && row.deviceIds.includes(deviceId)
      );
      if (bound) return bound;

      const devices: any[] = Array.isArray(store.lawyerDevices) ? store.lawyerDevices : [];
      const device = devices.find(
        (row) => row.deviceId === deviceId || row.device_id === deviceId || row.id === deviceId
      );
      if (!device) return null;
      if (device.disabled || device.access_status === 'blocked' || device.access_status === 'revoked') return null;
      // الربط بيخزّن حساب صاحب الجهاز في lawyerId، مش في uid — لازم نقراه هنا
      // وإلا الجهاز يفضل «مش عارفين صاحبه» والمالية تتقطع عنه.
      const uid = device.uid || device.user_uid || device.lawyerId || device.lawyer_id || device.ownerUid || '';
      const profile = uid ? findUser((row) => row.uid === uid || row.id === uid) : null;
      if (profile) return profile;
      // A device with a role but no linked account still maps to that role.
      const role = device.role;
      if (!['office', 'general_manager', 'assistant_lawyer'].includes(role)) {
        // جهاز مربوط من غير حساب ولا دور (زي ربط قديم): في مكتب فيه مدير عام
        // واحد بس، الجهاز ده بتاعه. ده بيمنع إن المالية تتقطع عن تليفون صاحب المكتب.
        const users: any[] = Array.isArray(store.users) ? store.users : [];
        const owners = users.filter((row) => row && (row.role === 'general_manager' || row.role === 'office') && !row.disabled);
        if (owners.length === 1) {
          const owner = findUser((row) => row === owners[0]);
          if (owner) return owner;
        }
        return null;
      }
      return {
        uid: String(device.ownerUid || device.uid || deviceId),
        email: String(device.email || ''),
        role,
        branchId: String(device.branchId || 'main'),
        disabled: false,
      };
    },
  };
}
