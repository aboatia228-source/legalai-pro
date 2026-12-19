/**
 * Hub merge rules for the spoke devices (Tailscale VPN, hub-and-spoke).
 *
 * Every install pushes its changed records to the office PC. The hub is the
 * only place that decides a conflict:
 *
 *   - each record carries a per-record `version` and a timestamp;
 *   - the newer version wins (higher `version`; on a tie, the newer
 *     `updatedAt`/`updated_at`; on a full tie the hub keeps what it has);
 *   - the losing copy is NOT dropped silently: it goes to the hub audit log
 *     with both versions, so nothing is lost and the decision can be reviewed;
 *   - the winner comes back out with `version = previous + 1`, so the next
 *     push from any device carries a version the hub can order.
 *
 * Pure functions only: no Express, no Firebase, no filesystem.
 */
import { toEpochMs } from '../utils/syncNormalizer';

export interface VersionedRecord {
  id: string;
  version?: number;
  updatedAt?: number | string;
  updated_at?: string;
  isDeleted?: boolean;
  is_deleted?: boolean;
  [key: string]: any;
}

/** Money movements always go to the manager before they are applied. */
export const SENSITIVE_COLLECTIONS: string[] = ['financeTransactions'];

export interface PendingConflict {
  id: string;
  collection: string;
  recordId: string;
  createdAt: string;
  deviceId: string;
  reason: 'concurrent-edit' | 'stale-edit' | 'sensitive-record';
  /** What the hub holds now (kept in place until the manager decides). */
  existing: VersionedRecord;
  /** What the device sent. */
  incoming: VersionedRecord;
  /** حقل واحد متعارض: المراجعة بتعرض قيمتين على نفس الحقل، مش سجلين كاملين. */
  field?: string;
  baseValue?: unknown;
  existingValue?: unknown;
  incomingValue?: unknown;
}

export interface SupersededEntry {
  collection: string;
  id: string;
  at: string;
  deviceId: string;
  /** Which copy the hub kept. */
  winner: { version: number; updatedAt: number };
  /** The copy that lost, kept whole. */
  loser: VersionedRecord;
  /** 'incoming-older' = device sent an older copy; 'incoming-newer' = hub had an older copy. */
  reason: 'incoming-older' | 'incoming-newer';
}

export const MERGED_COLLECTIONS = [
  'clients',
  'cases',
  'sessions',
  'hearings',
  'documents',
  'notes',
  'executions',
  'borrowings',
  'financeTransactions',
  'archive',
] as const;

export function recordVersion(record: VersionedRecord | null | undefined): number {
  if (!record) return 0;
  const raw = Number(record.version);
  return Number.isFinite(raw) && raw > 0 ? Math.floor(raw) : 0;
}

export function recordTime(record: VersionedRecord | null | undefined): number {
  if (!record) return 0;
  return toEpochMs(record.updatedAt ?? record.updated_at, 0);
}

/** True when `incoming` should replace `existing`. */
export function incomingWins(incoming: VersionedRecord, existing: VersionedRecord): boolean {
  const incomingVersion = recordVersion(incoming);
  const existingVersion = recordVersion(existing);
  if (incomingVersion !== existingVersion) return incomingVersion > existingVersion;
  const incomingTime = recordTime(incoming);
  const existingTime = recordTime(existing);
  if (incomingTime !== existingTime) return incomingTime > existingTime;
  return false;
}

export interface VersionGuardResult {
  data: Record<string, any>;
  accepted: number;
  superseded: SupersededEntry[];
  /** Changes that need the office manager's decision; not applied. */
  conflicts: PendingConflict[];
}

/**
 * Routine change vs conflict:
 *   - a new record, or a copy the device edited on top of the hub's current
 *     version (higher version) → routine, applied automatically;
 *   - two copies of the same version, or a copy older than the hub's → the
 *     manager decides, with both versions shown;
 *   - any change to a sensitive record (money) → the manager decides.
 */
export function classifyChange(
  collection: string,
  incoming: VersionedRecord,
  previous: VersionedRecord | undefined,
  officeLocal = false
): 'new' | 'auto' | 'conflict' | 'no-change' {
  if (!previous) return 'new';
  const incomingVersion = recordVersion(incoming);
  const previousVersion = recordVersion(previous);
  const incomingTime = recordTime(incoming);
  const previousTime = recordTime(previous);

  // Same version and the same body is just the device re-sending what the hub
  // already holds (its own timestamp differs after the hub stamped the record),
  // so it must not open a conflict every sync cycle.
  const VOLATILE_KEYS = new Set([
    'updatedAt',
    'updated_at',
    'updatedBy',
    'updated_by',
    'updated_by_uid',
    'updated_by_device',
    'created_at',
    'created_by_uid',
    'created_by_device',
    'version',
    'syncVersion',
    'lastSyncedAt',
    'history',
  ]);
  const sameBody = () => {
    const keys = new Set(
      [...Object.keys(incoming || {}), ...Object.keys(previous || {})].filter((k) => !VOLATILE_KEYS.has(k))
    );
    for (const key of keys) {
      if (JSON.stringify((incoming as any)[key]) !== JSON.stringify((previous as any)[key])) return false;
    }
    return true;
  };
  if (incomingVersion === previousVersion && (incomingTime === previousTime || sameBody())) {
    return 'no-change';
  }
  // A push that carries nothing but the id (and bookkeeping fields) is not an
  // edit: it must not open a conflict on the manager's queue.
  const meaningful = Object.keys(incoming || {}).filter(
    (k) => k !== 'id' && !VOLATILE_KEYS.has(k)
  );
  if (meaningful.length === 0) return 'no-change';

  // المكتب لما يبعت سجله لنفسه (الشاشة اللي على نفس الجهاز، من الـloopback):
  // دي مش نسخة واردة من جهاز خارجي، دي بيانات المكتب الأصلية. عمرها ما تبقى
  // تعارض مع نفسها، وسجلاتها القديمة اللي من غير رقم إصدار بتتختم وتتطبق.
  if (officeLocal) {
    if (sameBody()) return 'no-change';
    // تعديل المكتب لنفسه بيتعرف بوقته: السجل اللي اتغيّر على الجهاز بقى
    // وقت تحديثه أحدث من اللي في المخزن، وإعادة إرسال نفس السجل أقدم أو
    // مساوية — فمفيش تعديل جديد ومايتكتبش السجل كل دورة مزامنة.
    if (!incomingTime || !previousTime) return 'auto';
    return incomingTime > previousTime ? 'auto' : 'no-change';
  }

  // Records created by the app do not always carry a version number. Falling
  // back to the timestamps keeps a device that re-sends its own record from
  // opening a conflict on every sync cycle.
  // سجل المكتب بقى له رقم نسخة، والجهاز بعت نسخة من غير رقم: ده مش تعديل
  // مقصود، ده نسخة قديمة أو مقلوبة. بتتحفظ للمراجعة بدل ما تغلب المكتب.
  if (previousVersion > 0 && recordVersion(incoming) === 0) return 'conflict';
  const hasVersion = typeof (incoming as any).version === 'number';
  if (!hasVersion) {
    if (!incomingTime || !previousTime) return 'conflict';
    if (incomingTime === previousTime) return 'no-change';
    if (incomingTime > previousTime) return 'auto';
    return 'conflict';
  }

  if (SENSITIVE_COLLECTIONS.includes(collection)) return 'conflict';
  if (incomingVersion > previousVersion) return 'auto';
  return 'conflict';
}

/**
 * Applies the version rules to every collection in an incoming push.
 * Returns a copy of `data` whose collections hold only accepted records, plus
 * the superseded copies for the audit log.
 */
export interface RecordAuthor {
  uid: string;
  deviceId: string;
  at?: string;
}

export interface HistoryEntry {
  at: string;
  uid: string;
  deviceId: string;
  action: 'created' | 'updated' | 'approved-incoming' | 'approved-existing';
  version: number;
}

/**
 * Stamps every accepted record with who changed it, when and from which device,
 * and appends the entry to the record's own `history` (last 20 entries), so the
 * trail travels with the record and can be shown in the UI.
 */
export function withHistory(
  record: VersionedRecord,
  author: RecordAuthor,
  action: HistoryEntry['action'],
  version: number,
  previous?: VersionedRecord
): VersionedRecord {
  const at = author.at || new Date().toISOString();
  const entry: HistoryEntry = { at, uid: author.uid, deviceId: author.deviceId, action, version };
  const priorHistory = Array.isArray((previous as any)?.history)
    ? (previous as any).history
    : Array.isArray((record as any).history)
    ? (record as any).history
    : [];

  return {
    ...record,
    version,
    updated_by_uid: author.uid,
    updated_by_device: author.deviceId,
    updated_at: at,
    // الرقم كمان لازم يتحدّث: باقي الدمج بيقرا updatedAt الأول، ولو ساب
    // القيمة القديمة كان قرار الحماية بيتلغى في الدمج اللي بعده.
    updatedAt: Date.parse(at) || Date.now(),
    created_by_uid: (previous as any)?.created_by_uid || (record as any).created_by_uid || author.uid,
    created_by_device: (previous as any)?.created_by_device || (record as any).created_by_device || author.deviceId,
    created_at: (previous as any)?.created_at || (record as any).created_at || at,
    history: [...priorHistory, entry].slice(-20),
  };
}

export function applyVersionGuard(
  existing: Record<string, any>,
  data: Record<string, any>,
  deviceId = '',
  actorUid = '',
  options: { officeLocal?: boolean; shapeOnly?: boolean } = {}
): VersionGuardResult {
  const officeLocal = options.officeLocal === true;
  // وضع «الشكل بس»: بيعدّي كل الصفوف بعد ختمها، ومابيقررش قبول ولا رفض.
  // القرار في mergeStore؛ الاستدعاء ده كان بيفلتر الصفوف فيسقط تعديل صامت.
  const shapeOnly = options.shapeOnly === true;
  const out: Record<string, any> = { ...data };
  const superseded: SupersededEntry[] = [];
  const conflicts: PendingConflict[] = [];
  let accepted = 0;
  const at = new Date().toISOString();

  for (const collection of MERGED_COLLECTIONS) {
    const incomingList = data?.[collection];
    if (!Array.isArray(incomingList) || incomingList.length === 0) continue;

    const existingList = Array.isArray(existing?.[collection]) ? existing[collection] : [];
    const existingById = new Map<string, VersionedRecord>();
    existingList.forEach((row: VersionedRecord) => {
      if (row && row.id) existingById.set(String(row.id), row);
    });

    const kept: VersionedRecord[] = [];

    for (const raw of incomingList) {
      if (!raw || !raw.id) continue;
      const incoming = { ...raw, id: String(raw.id) } as VersionedRecord;
      const previous = existingById.get(incoming.id);

      // Deletions are handled by the tombstone pass in server.ts.
      if (incoming.isDeleted === true || incoming.is_deleted === true) {
        kept.push(incoming);
        accepted++;
        continue;
      }

      // دمج على مستوى الحقل لما الجهاز يبعت أساس التعديل: سجل اتغيّر من جهتين
      // في حقول مختلفة بيتطبق كله، والتعارض على الحقل اللي اتغيّر من الاتنين بس.
      const baseSnapshot = (incoming as any).__base || (incoming as any)._base;
      if (!shapeOnly && !officeLocal && previous && baseSnapshot && typeof baseSnapshot === 'object'
        && !SENSITIVE_COLLECTIONS.includes(collection)) {
        const fm = mergeByField(collection, incoming, previous, baseSnapshot, { uid: actorUid, deviceId, at });
        if (fm.usedBase) {
          conflicts.push(...fm.conflicts);
          if (fm.record) {
            kept.push(fm.record);
            accepted++;
          }
          continue;
        }
      }

      if (shapeOnly) {
        // الشكل بس: الصف بيعدّي زي ما هو. مفيش ختم ولا ملكية ولا ترقيم هنا —
        // القرار كله في mergeStore، والختم هنا كان بيغيّر مالك الصف.
        kept.push(incoming);
        accepted++;
        continue;
      }

      const kind = classifyChange(collection, incoming, previous, officeLocal);

      if (kind === 'no-change') {
        continue;
      }

      if (kind === 'conflict' && previous) {
        conflicts.push({
          id: `cf_${incoming.id}_${Date.now().toString(36)}_${conflicts.length}`,
          collection,
          recordId: incoming.id,
          createdAt: at,
          deviceId,
          reason:
            SENSITIVE_COLLECTIONS.includes(collection)
              ? 'sensitive-record'
              : recordVersion(incoming) < recordVersion(previous)
              ? 'stale-edit'
              : 'concurrent-edit',
          existing: previous,
          incoming,
        });
        continue;
      }

      const author: RecordAuthor = { uid: actorUid, deviceId, at };

      if (!previous) {
        kept.push(withHistory(incoming, author, 'created', recordVersion(incoming) || 1));
        accepted++;
        continue;
      }

      // بيانات المكتب عن نفسه بتتطبق دايماً: هو مصدر الحقيقة لسجله.
      if (officeLocal || incomingWins(incoming, previous)) {
        kept.push(withHistory(incoming, author, 'updated', recordVersion(previous) + 1, previous));
        accepted++;
        superseded.push({
          collection,
          id: incoming.id,
          at,
          deviceId,
          winner: { version: recordVersion(previous) + 1, updatedAt: recordTime(incoming) },
          loser: previous,
          reason: 'incoming-newer',
        });
      } else {
        // The hub keeps its copy; the device's copy is archived, not dropped.
        superseded.push({
          collection,
          id: incoming.id,
          at,
          deviceId,
          winner: { version: recordVersion(previous), updatedAt: recordTime(previous) },
          loser: incoming,
          reason: 'incoming-older',
        });
      }
    }

    out[collection] = kept;
  }

  return { data: out, accepted, superseded, conflicts };
}

/**
 * الدمج على مستوى الحقل، مش السجل.
 *
 * القاعدة اللي محمد قالها: اللي عدّل الجلسة مالوش علاقة باللي عدّل الموضوع،
 * فده مش تعارض. التعارض بس لما نفس الحقل يتغيّر من الجهتين.
 *
 * الطريقة: الجهاز بيبعت مع السجل نسخة الأساس اللي عدّل منها (__base). المكتب
 * بيحسب الحقول اللي الجهاز غيّرها فعلاً (base→incoming) والحقول اللي المكتب
 * غيّرها (base→stored). اللي غيّره الجهاز بس بيتطبق، اللي غيّره المكتب بس
 * بيفضل، واللي اتغيّر من الجهتين لقيمتين مختلفتين بيتعارض على الحقل ده وحده.
 * من غير أساس مفيش دمج حقل بحقل — بنرجع لقاعدة السجل (تعارض كامل).
 */
const FIELD_VOLATILE = new Set([
  'updatedAt', 'updated_at', 'updatedBy', 'updated_by', 'updated_by_uid', 'updated_by_device',
  'created_at', 'created_by_uid', 'created_by_device', 'version', 'syncVersion', 'lastSyncedAt',
  'history', 'fieldAudit', '__base', '_base',
]);

function changedFields(base: Record<string, any>, next: Record<string, any>): string[] {
  const keys = new Set([...Object.keys(base || {}), ...Object.keys(next || {})]);
  const out: string[] = [];
  for (const key of keys) {
    if (FIELD_VOLATILE.has(key)) continue;
    if (JSON.stringify((base as any)?.[key]) !== JSON.stringify((next as any)?.[key])) out.push(key);
  }
  return out;
}

export interface FieldMergeResult {
  record: VersionedRecord | null;
  conflicts: PendingConflict[];
  appliedFields: string[];
  keptOfficeFields: string[];
  audit: { field: string; from: unknown; to: unknown; at: string; deviceId: string; uid: string }[];
  usedBase: boolean;
}

export function mergeByField(
  collection: string,
  incoming: VersionedRecord,
  previous: VersionedRecord,
  base: Record<string, any> | undefined,
  author: RecordAuthor,
): FieldMergeResult {
  const at = new Date().toISOString();
  const audit: FieldMergeResult['audit'] = [];
  if (!base || typeof base !== 'object') {
    // من غير أساس، بنسيب القرار لقاعدة السجل (بترجع تعارض أو تطبيق).
    return { record: null, conflicts: [], appliedFields: [], keptOfficeFields: [], audit, usedBase: false };
  }
  const deviceChanged = changedFields(base, incoming);
  const officeChanged = new Set(changedFields(base, previous));
  const applied: string[] = [];
  const kept: string[] = [];
  const conflicts: PendingConflict[] = [];
  const merged: VersionedRecord = { ...previous };

  for (const field of deviceChanged) {
    const deviceValue = (incoming as any)[field];
    const officeValue = (previous as any)[field];
    if (officeChanged.has(field) && JSON.stringify(officeValue) !== JSON.stringify(deviceValue)) {
      // نفس الحقل اتغيّر من الجهتين لقيمتين مختلفتين: الحقل ده بس بيتحفظ للمراجعة.
      conflicts.push({
        id: `cf_${incoming.id}_${field}_${Date.now().toString(36)}_${conflicts.length}`,
        collection,
        recordId: incoming.id,
        createdAt: at,
        deviceId: author.deviceId,
        reason: 'concurrent-edit',
        existing: previous,
        incoming,
        field,
        baseValue: (base as any)[field],
        existingValue: officeValue,
        incomingValue: deviceValue,
      });
      kept.push(field);
      continue;
    }
    (merged as any)[field] = deviceValue;
    applied.push(field);
    audit.push({ field, from: (base as any)[field], to: deviceValue, at, deviceId: author.deviceId, uid: author.uid });
  }
  // الحقول اللي المكتب غيّرها والجهاز مالمسهاش بتفضل زي ما هي (merged مبني على previous).
  if (applied.length === 0 && conflicts.length === 0) {
    return { record: null, conflicts: [], appliedFields: [], keptOfficeFields: kept, audit, usedBase: true };
  }
  const withAudit = {
    ...merged,
    fieldAudit: [
      ...(Array.isArray((previous as any).fieldAudit) ? (previous as any).fieldAudit : []),
      ...audit,
    ].slice(-200),
  };
  return {
    record: withHistory(withAudit, author, 'updated', recordVersion(previous) + 1, previous),
    conflicts,
    appliedFields: applied,
    keptOfficeFields: kept,
    audit,
    usedBase: true,
  };
}

/** Applies a manager's decision on a pending conflict. */
export function resolveConflict(
  conflict: PendingConflict,
  decision: 'incoming' | 'existing',
  approver: RecordAuthor = { uid: '', deviceId: '' }
): { winner: VersionedRecord; loser: VersionedRecord } {
  const nextVersion = recordVersion(conflict.existing) + 1;
  if (decision === 'incoming') {
    return {
      winner: withHistory(conflict.incoming, approver, 'approved-incoming', nextVersion, conflict.existing),
      loser: conflict.existing,
    };
  }
  return {
    winner: withHistory(conflict.existing, approver, 'approved-existing', nextVersion, conflict.existing),
    loser: conflict.incoming,
  };
}

/** Keeps the pending-conflict queue bounded. */
export function appendConflicts(
  current: PendingConflict[] | undefined,
  entries: PendingConflict[],
  limit = 200
): PendingConflict[] {
  if (entries.length === 0) return Array.isArray(current) ? current : [];
  const merged = [...(Array.isArray(current) ? current : []), ...entries];
  return merged.slice(Math.max(0, merged.length - limit));
}

/** Keeps the audit log bounded so the office JSON store cannot grow forever. */
export function appendAuditLog(
  log: SupersededEntry[] | undefined,
  entries: SupersededEntry[],
  limit = 500
): SupersededEntry[] {
  const merged = [...(Array.isArray(log) ? log : []), ...entries];
  return merged.slice(Math.max(0, merged.length - limit));
}
