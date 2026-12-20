/**
 * Backend-agnostic enforcement core.
 *
 * The same decision function is used by:
 *   - the React app, to decide what to render,
 *   - `firestore.rules`, which mirrors the matrix in `roles.ts`,
 *   - the embedded server (`server.ts`) for VPN / LAN sync, where the phone app
 *     talks to the office PC with a device token instead of Firestore.
 *
 * Nothing here imports React, Firebase or Node, so the module can be reused by
 * a future sync backend (Firestore, embedded server, or anything else) without
 * rewriting the rules. To move enforcement to another backend, implement the
 * two adapters described in PERMISSIONS.md and keep calling `decideAccess`.
 */
import {
  ALL_MODULES,
  canAccessModule,
  canReachBranch,
  isActiveProfile,
  isManager,
  type ModuleKey,
  type RoleProfile,
} from './roles';

export type AccessOperation = 'read' | 'write';

export interface AccessRequest {
  profile: RoleProfile | null | undefined;
  module: ModuleKey;
  operation: AccessOperation;
  /** Branch of the record being touched, when the backend knows it. */
  recordBranchId?: string | null;
  /** Module that owns the write, when it differs from the read module. */
  writeModule?: ModuleKey;
}

export interface AccessDecision {
  allow: boolean;
  /** Machine-readable reason, also logged by the server adapter. */
  reason:
    | 'ok'
    | 'no-session'
    | 'account-disabled'
    | 'unknown-role'
    | 'module-denied'
    | 'branch-denied'
    | 'finance-denied';
}

export function decideAccess(request: AccessRequest): AccessDecision {
  const { profile, module, operation, recordBranchId, writeModule } = request;

  if (!profile) return { allow: false, reason: 'no-session' };
  if (profile.disabled) return { allow: false, reason: 'account-disabled' };
  if (!isActiveProfile(profile)) return { allow: false, reason: 'unknown-role' };

  const required = operation === 'write' ? writeModule || module : module;
  if (!canAccessModule(profile, required)) {
    return {
      allow: false,
      reason: required === 'finance' || required === 'field-expenses' ? 'finance-denied' : 'module-denied',
    };
  }

  if (recordBranchId !== undefined && recordBranchId !== null && recordBranchId !== '') {
    if (!canReachBranch(profile, recordBranchId)) {
      return { allow: false, reason: 'branch-denied' };
    }
  }

  return { allow: true, reason: 'ok' };
}

/** Collections the app syncs, and the module each one belongs to. */
export const COLLECTION_MODULES: Record<
  string,
  { read: ModuleKey; write: ModuleKey }
> = {
  clients: { read: 'clients', write: 'clients' },
  cases: { read: 'cases', write: 'cases' },
  case_sessions: { read: 'calendar-sessions', write: 'calendar-sessions' },
  documents_metadata: { read: 'cases', write: 'cases' },
  notes: { read: 'notes', write: 'notes' },
  finance_transactions: { read: 'finance', write: 'finance' },
  executions: { read: 'execution-notices', write: 'execution-notices' },
  borrowings: { read: 'borrowing', write: 'borrowing' },
  office_workspaces: { read: 'mesh-sync', write: 'mesh-sync' },
  google_drive_backups: { read: 'settings', write: 'settings' },
  users: { read: 'settings', write: 'users-permissions' },
  branches: { read: 'settings', write: 'users-permissions' },
  invites: { read: 'users-permissions', write: 'users-permissions' },
};

export function decideCollectionAccess(
  profile: RoleProfile | null | undefined,
  collectionName: string,
  operation: AccessOperation,
  recordBranchId?: string | null
): AccessDecision {
  const mapping = COLLECTION_MODULES[collectionName];
  if (!mapping) return { allow: false, reason: 'module-denied' };
  return decideAccess({
    profile,
    module: mapping.read,
    writeModule: mapping.write,
    operation,
    recordBranchId,
  });
}

/**
 * Field expenses: the assistant lawyer may record and read only their own
 * field expenses, never an income receipt, an office expense, an agreed fee or
 * a client settlement.
 */
export function decideFinanceRecord(
  profile: RoleProfile | null | undefined,
  operation: AccessOperation,
  record?: { scope?: string | null; created_by_uid?: string | null; branchId?: string | null } | null
): AccessDecision {
  if (!profile) return { allow: false, reason: 'no-session' };
  if (isManager(profile)) {
    return decideAccess({ profile, module: 'finance', operation, recordBranchId: record?.branchId });
  }
  if (!canAccessModule(profile, 'field-expenses')) {
    return { allow: false, reason: 'finance-denied' };
  }
  if (!record || record.scope !== 'field') {
    return { allow: false, reason: 'finance-denied' };
  }
  if (record.created_by_uid && record.created_by_uid !== profile.uid) {
    return { allow: false, reason: 'finance-denied' };
  }
  if (!canReachBranch(profile, record.branchId)) {
    return { allow: false, reason: 'branch-denied' };
  }
  return { allow: true, reason: 'ok' };
}

export interface OfficePayload {
  clients?: any[];
  cases?: any[];
  sessions?: any[];
  executions?: any[];
  borrowings?: any[];
  notes?: any[];
  documents?: any[];
  financeTransactions?: any[];
  clientAgreedFees?: Record<string, number>;
  clientSettlements?: Record<string, any>;
  deletedIds?: Record<string, string>;
  profile?: any;
  [key: string]: any;
}

const LIST_KEYS = [
  'clients',
  'cases',
  'sessions',
  'hearings',
  'archive',
  'documents',
  'executions',
  'borrowings',
  'notes',
  'audio_notes',
  'reviewCases',
  // أسماء الحقول التي يستخدمها تطبيق الأندرويد في نفس الحمولة
  'legal_actions',
  'document_loans',
  'notebook_notes',
] as const;

const FINANCE_KEYS = ['financeTransactions', 'fieldExpenses', 'field_expenses'] as const;

/** Which module owns each synced collection: a module the account lost takes its data with it. */
const MODULE_OF_COLLECTION: Record<string, string> = {
  clients: 'clients',
  cases: 'cases',
  sessions: 'calendar-sessions',
  hearings: 'calendar-sessions',
  archive: 'cases',
  documents: 'cases',
  executions: 'execution-notices',
  legal_actions: 'execution-notices',
  borrowings: 'borrowing',
  document_loans: 'borrowing',
  notes: 'notes',
  notebook_notes: 'notes',
  audio_notes: 'notes',
  reviewCases: 'review-cases',
  financeTransactions: 'finance',
  fieldExpenses: 'field-expenses',
  field_expenses: 'field-expenses',
};

/**
 * Strip a whole-office payload down to what the role may see. Used by the
 * embedded server before it answers a VPN device, and by the client before it
 * renders. The general manager gets the payload untouched.
 */
export function filterPayloadForProfile<T extends OfficePayload>(
  payload: T,
  profile: RoleProfile | null | undefined
): T {
  if (!isActiveProfile(profile)) {
    return { ...payload } as T;
  }
  if (profile.role === 'general_manager') {
    return payload;
  }

  const scoped: any = { ...payload };

  // Per-account module permissions: a collection whose module is not allowed is
  // stripped on the hub before it is sent, and dropped again before it is stored.
  Object.keys(MODULE_OF_COLLECTION).forEach((key) => {
    const module = MODULE_OF_COLLECTION[key];
    if (!canAccessModule(profile, module)) {
      if (Array.isArray(scoped[key])) scoped[key] = [];
      else delete scoped[key];
    }
  });

  // التكليف: المحامي المساعد بيشوف القضايا المكلف بيها بس، والموكلين اللي
  // ليهم قضية من دول بس. مفيش حقل تكليف على الموكل، فالعلاقة بتتقرا من القضية.
  // (قاعدة صاحب المكتب، 20 ديسمبر: «كل واحد يشوف المتخصص ليه».)
  const readerUid = String((profile as any).uid || '');
  const assignedToReader = (row: any): boolean => {
    const assigned = Array.isArray(row?.assigned_to) ? row.assigned_to : [];
    if (assigned.some((a: any) => String((a && (a.uid || a.id)) || a || '') === readerUid)) return true;
    // الحقول القديمة اللي لسه ممكن تكون في بيانات المكتب
    const legacy = [row?.lawyerId, row?.lawyer_id, row?.assignedTo]
      .filter((v) => v !== undefined && v !== null && v !== '')
      .map((v) => String(v));
    return readerUid !== '' && legacy.includes(readerUid);
  };
  const assignedCases =
    profile.role === 'assistant_lawyer' && Array.isArray((payload as any).cases)
      ? ((payload as any).cases as any[]).filter(assignedToReader)
      : [];
  const assignedClientIds = new Set(
    assignedCases.map((c: any) => String(c?.clientId || c?.client || '')).filter(Boolean)
  );

  LIST_KEYS.forEach((key) => {
    // A module the account does not have takes its whole collection with it.
    const module = MODULE_OF_COLLECTION[key];
    if (module && !canAccessModule(profile, module)) {
      if (Array.isArray((payload as any)[key])) scoped[key] = [];
      else delete scoped[key];
      return;
    }
    const list = (payload as any)[key];
    if (Array.isArray(list)) {
      // مدير الفرع: الموكلين والقضايا كلها بتوصله، مش فرعه بس.
      const wholeOffice = profile.role === 'branch_manager' && (key === 'clients' || key === 'cases');
      if (wholeOffice) {
        scoped[key] = list;
        return;
      }
      // المحامي المساعد: القضايا المكلف بيها، والموكلين اللي ليهم قضية من دول.
      if (profile.role === 'assistant_lawyer' && key === 'cases') {
        scoped[key] = assignedCases;
        return;
      }
      if (profile.role === 'assistant_lawyer' && key === 'clients') {
        scoped[key] = list.filter((row: any) => assignedClientIds.has(String(row?.id || row?.clientId || '')));
        return;
      }
      scoped[key] = list.filter((row: any) => (row?.branchId || 'main') === (profile.branchId || 'main'));
    }
  });

  FINANCE_KEYS.forEach((key) => {
    const list = (payload as any)[key];
    if (!Array.isArray(list)) return;
    if (isManager(profile)) {
      scoped[key] = list.filter((row: any) => (row?.branchId || 'main') === (profile.branchId || 'main'));
    } else {
      scoped[key] = list.filter(
        (row: any) =>
          row?.scope === 'field' &&
          row?.created_by_uid === profile.uid &&
          (row?.branchId || 'main') === (profile.branchId || 'main')
      );
    }
  });

  if (!isManager(profile)) {
    delete scoped.clientAgreedFees;
    delete scoped.clientSettlements;
  }

  return scoped as T;
}

/** Names of the modules a role may read, for diagnostics and the server whoami. */
export function accessSummary(profile: RoleProfile | null | undefined): {
  role: string;
  branchId: string;
  modules: ModuleKey[];
} {
  if (!isActiveProfile(profile)) return { role: 'none', branchId: '', modules: [] };
  return {
    role: profile.role,
    branchId: profile.branchId,
    modules: ALL_MODULES.filter((module) => canAccessModule(profile, module)),
  };
}
