/**
 * Users, branches and access for the users & permissions screen.
 *
 * This build has no Firestore: the office hub is the only store. The screen
 * reads and writes through `/api/access/*`, and the hub enforces the rules
 * (general manager only, nobody changes their own role).
 */
import { hubCreateBranch, hubListBranches, hubListUsers, hubUpsertUser, hubUpsertUserResult } from './hubClient';
import {
  DEFAULT_BRANCH_ID,
  isFullAccessRole,
  isUserRole,
  normalizeRole,
  type RoleProfile,
  type UserRole,
} from './roles';

export interface ManagedUser {
  uid: string;
  /** هوية الحساب. الحسابات القديمة اللي اتسمّت ببريد لسه شغالة، والبريد بيظهر مكانها. */
  username: string;
  email: string;
  displayName?: string;
  role: UserRole;
  branchId: string;
  disabled: boolean;
  deviceIds?: string[];
  /** Per-account module override from the hub; null means "role defaults". */
  modules?: string[] | null;
  modulesCustom?: boolean;
}

export interface BranchRecord {
  id: string;
  name: string;
}

export interface InviteRecord {
  email: string;
  displayName?: string;
  role: UserRole;
  branchId: string;
  deviceId?: string;
}

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function assertCanManage(actor: RoleProfile | null | undefined): void {
  if (!isFullAccessRole(actor?.role)) {
    throw new Error('إدارة المستخدمين والصلاحيات من اختصاص المدير العام فقط.');
  }
}

export async function listUsers(): Promise<ManagedUser[]> {
  const rows = await hubListUsers();
  if (!rows) return [];
  return rows
    .map((row: any) => {
      const role = normalizeRole(row.role);
      if (!role) return null;
      return {
        uid: String(row.uid || ''),
        username: String(row.username || ''),
        email: String(row.email || ''),
        displayName: row.displayName || undefined,
        role,
        branchId: String(row.branchId || DEFAULT_BRANCH_ID),
        disabled: Boolean(row.disabled),
        deviceIds: Array.isArray(row.deviceIds) ? row.deviceIds : [],
      } as ManagedUser;
    })
    .filter(Boolean) as ManagedUser[];
}

export async function listBranches(): Promise<BranchRecord[]> {
  const rows = await hubListBranches();
  return rows || [];
}

/** Adds a user (or a pending grant) on the hub, optionally binding a device. */
/** هوية الحساب اسم مستخدم — بريد مش مطلوب في أي مكان. */
export const USERNAME_PATTERN = /^[a-z0-9._-]{3,32}$/;

export async function addUser(
  input: { username: string; displayName?: string; role: UserRole; branchId: string; deviceId?: string },
  actor: RoleProfile | null | undefined
): Promise<void> {
  assertCanManage(actor);
  const username = input.username.trim().toLowerCase();
  if (!USERNAME_PATTERN.test(username)) {
    throw new Error('اسم المستخدم لازم يكون من 3 إلى 32 حرفًا: حروف إنجليزية أو أرقام أو . _ - بدون مسافات. مثال: lawyer1');
  }
  if (!isUserRole(input.role)) throw new Error('الدور غير معروف.');
  if (!input.branchId) throw new Error('اختر فرع المستخدم.');
  const res = await hubUpsertUserResult({
    username,
    displayName: input.displayName?.trim() || '',
    role: input.role,
    branchId: input.branchId,
    deviceId: input.deviceId?.trim() || undefined,
  });
  if (!res.ok) throw new Error(res.message || 'تعذر إضافة المستخدم على جهاز المكتب.');
}

export async function updateUserAccess(
  target: ManagedUser,
  patch: { role?: UserRole; branchId?: string; disabled?: boolean; displayName?: string },
  actor: RoleProfile | null | undefined
): Promise<void> {
  assertCanManage(actor);
  if (!actor) throw new Error('لا توجد جلسة صالحة.');

  // A user can never change their own role, branch or account state.
  if (target.uid === actor.uid) {
    if (patch.role !== undefined && patch.role !== target.role) {
      throw new Error('لا يمكنك تغيير دورك بنفسك. اطلب من مدير عام آخر تعديله.');
    }
    if (patch.branchId !== undefined && patch.branchId !== target.branchId) {
      throw new Error('لا يمكنك تغيير فرع حسابك بنفسك.');
    }
    if (patch.disabled !== undefined && patch.disabled !== target.disabled) {
      throw new Error('لا يمكنك إيقاف حسابك أو إعادة تفعيله بنفسك.');
    }
  }

  if (patch.role !== undefined && !isUserRole(patch.role)) throw new Error('الدور غير معروف.');

  const ok = await hubUpsertUser({
    uid: target.uid,
    email: target.email,
    displayName: patch.displayName !== undefined ? patch.displayName : target.displayName,
    role: patch.role !== undefined ? patch.role : target.role,
    branchId: patch.branchId !== undefined ? patch.branchId : target.branchId,
    disabled: patch.disabled !== undefined ? patch.disabled : target.disabled,
  });
  if (!ok) throw new Error('تعذر تحديث الصلاحيات على جهاز المكتب.');
}

export async function createBranch(name: string, actor: RoleProfile | null | undefined): Promise<void> {
  assertCanManage(actor);
  const cleanName = name.trim();
  if (cleanName.length < 2) throw new Error('اكتب اسم فرع صحيح.');
  const ok = await hubCreateBranch(cleanName);
  if (!ok) throw new Error('تعذر إنشاء الفرع على جهاز المكتب.');
}

/** Every screen that writes a record stamps the branch it belongs to. */
export function branchFieldFor(actor: RoleProfile | null | undefined): string {
  return actor?.branchId || DEFAULT_BRANCH_ID;
}
