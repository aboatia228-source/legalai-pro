import { CATEGORY_EXPERT_FEES } from '../../types';
/**
 * The one merge. Pure functions, no I/O, no clock, no store knowledge.
 *
 * Every rule that used to live in three or four places lives here and nowhere else:
 * which row wins, what a row's direction is, what a deletion means, what a repeat
 * of unchanged content means. The office calls this on every write; a device calls
 * it on its own cache; nothing else is allowed to decide these things.
 */

export type Row = Record<string, any>;
export type Collection = 'clients' | 'cases' | 'sessions' | 'financeTransactions' | 'notes' | 'documents' | 'executions' | 'borrowings' | 'archive' | 'audio_notes' | 'reviewCases' | 'hearings';

export interface Conflict {
  collection: Collection | 'deletions';
  id: string;
  reason: 'older-version' | 'deleted-elsewhere' | 'two-edits-one-base' | 'office-is-master';
  kept: Row | null;
  rejected: Row | null;
}

export interface MergeReport {
  applied: Array<{ collection: Collection | 'deletions'; id: string; change: 'added' | 'updated' | 'deleted' }>;
  unchanged: number;
  conflicts: Conflict[];
  /** edits that are waiting for the general manager, per device, so a device is never left believing it saved */
  underReview: Array<{ collection: Collection; id: string; deviceId: string }>;
}

export interface ReviewCandidate {
  deviceId: string;
  row: Row;
  channel?: string;
  /** مين عمل التعديل: معرّف المستخدم واسمه زي ما الجهاز بعتهم */
  authorUid?: string;
  authorName?: string;
  /** وقت وصول التعديل — للعرض والترتيب بس، مش للفصل بين التعديلات */
  submittedAt?: string;
  /** الفرق مقابل النسخة المكتبية وقت فتح البند: الحقل والقيمة القديمة والجديدة */
  fields?: Array<{ field: string; oldValue: unknown; newValue: unknown }>;
}

/**
 * Two devices editing the same record from the same base is not a tie to break.
 * Neither edit is applied; both are shown to the general manager against the office's
 * own record, and he approves one or rejects both. Nothing is resolved automatically.
 */
export interface ReviewItem {
  collection: Collection;
  id: string;
  baseVersion: number;
  baseRow: Row | null;
  candidates: ReviewCandidate[];
  status: 'open' | 'approved' | 'rejected' | 'superseded-by-office';
  decidedDeviceId?: string;
  openedAt: string;
  changeKind?: 'update' | 'add' | 'delete';
  decidedAt?: string;
  decidedByUid?: string;
  decisionNote?: string;
}

/**
 * فرق الحقول بين النسخة المكتبية والنسخة اللي الجهاز بعتها. بيتحسب وقت
 * الوصول، عشان شاشة الاعتماد تعرض «الحقل: القديم ← الجديد» مش الصف كله.
 * الحقول الإدارية (الإصدار ووقت التحديث) مش تعديل بيعرض للمستخدم.
 */
export function diffRowFields(baseRow: Row | null, row: Row): Array<{ field: string; oldValue: unknown; newValue: unknown }> {
  const skip = new Set(['version', 'updatedAt', 'updated_at', 'syncedAt', 'lastSyncedAt', 'serverTime']);
  const keys = new Set([...Object.keys(baseRow || {}), ...Object.keys(row || {})]);
  const out: Array<{ field: string; oldValue: unknown; newValue: unknown }> = [];
  for (const key of keys) {
    if (skip.has(key)) continue;
    const before = (baseRow as Row | null)?.[key];
    const after = (row as Row)?.[key];
    if (JSON.stringify(before ?? null) !== JSON.stringify(after ?? null)) {
      out.push({ field: key, oldValue: before ?? null, newValue: after ?? null });
    }
  }
  return out;
}

export interface MergeOptions {
  /** who is writing: a device id, or 'office' for the office itself */
  deviceId?: string;
  /** the office's own edits never conflict with itself */
  isOffice?: boolean;
  /** the clock is passed in, never read here */
  at?: string;
  /** اسم الجهاز أو القناة اللي التعديل جه منها — بيتعرض في قائمة الاعتماد */
  deviceName?: string;
  /** مين عدّل: معرّف المستخدم واسمه، بيتخزنوا مع المرشح */
  authorUid?: string;
  authorName?: string;
  /**
   * دور اللي بيكتب. المدير العام هو اللي بيعتمد، فما يصحّش إن تعديله هو
   * نفسه يقف مستني اعتماده: تعديله بيتطبق فورًا وبيتسجّل في القائمة معتمد
   * باسمه ووقته — زي تعديل المكتب بالظبط.
   */
  authorRole?: string;
  /**
   * بوابة الصلاحية قبل ما التعديل يتحول لمرشح: نفس اللي بيتطبق على الكتابة
   * العادية (صف المحامي لنفسه، نطاق الفرع، المالية). لو رجّعت false، التعديل
   * بيترفض ومابيتحولش لمرشح — يعني مفيش تعديل غير مسموح بيوصل للقائمة.
   */
  canEdit?: (row: Row, previous: Row | null) => boolean;
}

/** التصنيف مطبّع: الهمزات والمسافات والألف المقصورة مش بتفرق. */
const normalizeCategory = (value: unknown): string =>
  String(value ?? '')
    .replace(/[\u064B-\u0652\u0640]/g, '')
    .replace(/[أإآ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/\s+/g, ' ')
    .trim();

/**
 * تصنيفات البرنامج نفسه (من فورم سند القبض والصرف). المجموعتين دول مش
 * تخمين: أي تصنيف تاني بيتقرر بالنوع اللي المكتب بعته، ولو مفيش نوع بيبقى
 * السجل «غير مصنّف» ومبيتحسبش، ومبيتحولش لمصروف.
 */
const INCOME_CATEGORY_WORDS = ['اتعاب', 'قبض', 'دخل', 'ايراد'];
const EXPENSE_CATEGORY_WORDS = ['مصاريف', 'مصروفات', 'رسوم', 'دمغات', 'تصوير', 'ضيافة', 'اداريات', 'مواصلات', 'انتقالات'];
const INCOME_CATEGORY_EXACT = new Set(
  ['اتعاب محاماه', 'دفعه مقدمه اتعاب', 'مؤخر اتعاب', 'اتعاب استشاره قانونيه', 'اتعاب محصله'].map(normalizeCategory)
);
const EXPENSE_CATEGORY_EXACT = new Set(
  [
    'مصاريف قضائيه ورسوم محكمه',
    CATEGORY_EXPERT_FEES,
    'انتقالات وبدل سفر',
    'اداريات ومصروفات مكتب',
    'مصروفات مكتب عموميه',
  ].map(normalizeCategory)
);

function categoryDirection(category: unknown): 'income' | 'expense' | '' {
  const normalized = normalizeCategory(category);
  if (!normalized) return '';
  if (INCOME_CATEGORY_EXACT.has(normalized)) return 'income';
  if (EXPENSE_CATEGORY_EXACT.has(normalized)) return 'expense';
  if (INCOME_CATEGORY_WORDS.some((word) => normalized.includes(word))) return 'income';
  if (EXPENSE_CATEGORY_WORDS.some((word) => normalized.includes(word))) return 'expense';
  return '';
}

/**
 * الاتجاه بيتقرر هنا ومالوش مكان تاني.
 *
 * 1) المصروف الميداني مصروف بتعريفه.
 * 2) النوع اللي المكتب بعته هو السلطة: لو السجل جاي بنوع صريح، بنحترمه.
 * 3) لو مفيش نوع، بنستنتج من التصنيف بكلمات البرنامج نفسه.
 * 4) ولو مفيش نوع ولا تصنيف معروف، ما بنخمّنش: السجل بيتعلّم «غير مصنّف»
 *    وبيتقال في تقرير المزامنة بمعرّفه وتصنيفه، بدل ما يتحول مصروف في السكوت.
 */
export function decideDirection(row: Row, previous?: Row | null): Row {
  if (!row || typeof row !== 'object') return row;
  const scope = String(row.scope ?? previous?.scope ?? '');
  if (scope === 'field') {
    return row.type === 'expense' && row.direction_unclassified !== true ? row : { ...row, type: 'expense', direction_unclassified: false };
  }
  const explicit = String(row.type ?? '').trim().toLowerCase();
  const category = row.category ?? previous?.category;
  const normalized = normalizeCategory(category);
  // تصنيف معروف بالحرف بيصحّح نوع غلط (سجل مكتوب مصروف وهو أتعاب، أو العكس).
  // غير كده النوع اللي المكتب بعته هو السلطة.
  if (INCOME_CATEGORY_EXACT.has(normalized)) {
    return row.type === 'income' && !row.direction_unclassified ? row : { ...row, type: 'income', direction_unclassified: false };
  }
  if (EXPENSE_CATEGORY_EXACT.has(normalized)) {
    return row.type === 'expense' && !row.direction_unclassified ? row : { ...row, type: 'expense', direction_unclassified: false };
  }
  if (explicit === 'income' || explicit === 'expense') {
    return row.direction_unclassified ? { ...row, direction_unclassified: false } : row;
  }
  const derived = categoryDirection(category);
  if (derived) return { ...row, type: derived, direction_unclassified: false };
  return { ...row, type: '', direction_unclassified: true };
}

const versionOf = (row: Row | null | undefined): number => {
  const n = Number(row?.version);
  return Number.isFinite(n) && n > 0 ? n : 1;
};

/**
 * A repeat of unchanged content is not a change. Two edits from the same base are
 * both kept and reported, because silently dropping one is losing a lawyer's work.
 */
export function mergeCollection(
  collection: Collection,
  previous: Row[],
  incoming: Row[],
  report: MergeReport,
): Row[] {
  const byId = new Map<string, Row>();
  for (const row of previous || []) {
    if (row && typeof row.id === 'string') byId.set(row.id, row);
  }
  for (const raw of incoming || []) {
    if (!raw || typeof raw.id !== 'string') continue;
    const id = raw.id;
    const candidate = decideDirection(raw, byId.get(id) ?? null);
    const current = byId.get(id);
    if (!current) {
      byId.set(id, { ...candidate, version: versionOf(candidate) });
      report.applied.push({ collection, id, change: 'added' });
      continue;
    }
    const incomingVersion = versionOf(candidate);
    const currentVersion = versionOf(current);
    if (incomingVersion < currentVersion) {
      report.conflicts.push({ collection, id, reason: 'older-version', kept: current, rejected: candidate });
      continue;
    }
    const changed = Object.keys(candidate).some((k) => k !== 'version' && JSON.stringify(candidate[k]) !== JSON.stringify((current as Row)[k]))
      || Object.keys(current).some((k) => k !== 'version' && !(k in candidate));
    if (!changed) {
      report.unchanged += 1;
      continue;
    }
    byId.set(id, { ...candidate, version: Math.max(incomingVersion, currentVersion) + 1 });
    report.applied.push({ collection, id, change: 'updated' });
  }
  return [...byId.values()];
}

/**
 * أي نسخة من صفين بتاخد مكانها. نفس القاعدة اللي الدمج الكامل بيستخدمها،
 * بس لصف واحد — عشان الجهاز مايبقاش عنده حكم تاني (وقت التحديث) غير حكم المكتب.
 */
export function decideRowWinner(
  current: Row | null | undefined,
  incoming: Row | null | undefined,
): { applyRemote: boolean; reason: 'new' | 'identical' | 'newer-version' | 'older-version' | 'same-version' } {
  if (!incoming || typeof incoming !== 'object') return { applyRemote: false, reason: 'identical' };
  if (!current) return { applyRemote: true, reason: 'new' };
  const incomingVersion = versionOf(incoming);
  const currentVersion = versionOf(current);
  const identical = Object.keys(incoming).every((k) => k === 'version' || JSON.stringify(incoming[k]) === JSON.stringify((current as Row)[k]))
    && Object.keys(current).every((k) => k === 'version' || k in incoming);
  if (identical) return { applyRemote: false, reason: 'identical' };
  if (incomingVersion > currentVersion) return { applyRemote: true, reason: 'newer-version' };
  if (incomingVersion < currentVersion) return { applyRemote: false, reason: 'older-version' };
  // نفس رقم النسخة ومحتوى مختلف = تعديلان من نفس القاعدة. المكتب بيحوّلها
  // لمراجعة؛ على الجهاز بناخد نسخة المكتب لأنه هو اللي حسمها.
  return { applyRemote: true, reason: 'same-version' };
}

/**
 * هل نستبدل صف الجهاز بنسخة المكتب؟
 *
 * القاعدة على جهاز: صف عدّله المستخدم ولسه المكتب مااعتمدوش مايتغطّاش بسحب
 * أحدث — وإلا تعديله في الميدان يختفي من الشاشة قبل ما المكتب يشوفه. الصف
 * بيتغطّى لما المكتب يرجّعه بنسخة أعلى (يعني حسمه)، أو لما المحتوى يبقى نفسه.
 */
export function decidePullApply(params: {
  local: Row | null | undefined;
  remote: Row | null | undefined;
  pendingIds?: Set<string> | string[];
}): { applyRemote: boolean; reason: 'new' | 'identical' | 'pending-local-edit' | 'newer-version' | 'older-version' | 'same-version' } {
  const pending = params.pendingIds instanceof Set ? params.pendingIds : new Set(params.pendingIds || []);
  const { local, remote } = params;
  if (!remote || typeof remote !== 'object') return { applyRemote: false, reason: 'identical' };
  const id = String((remote as Row).id || '');
  const base = decideRowWinner(local, remote);
  if (!local) return { applyRemote: true, reason: 'new' };
  if (base.reason === 'identical') return base;
  // تعديل محلي لسه مرفوع ومستني: مايتغطّاش بأي نسخة، لحد ما المكتب يحسمه
  // (والحسم بيشيل المعرّف من قائمة المنتظر في المحرّك).
  if (id && pending.has(id)) {
    return { applyRemote: false, reason: 'pending-local-edit' };
  }
  return base;
}

/** A deletion is a fact with a time; it wins over anything older and is never undone by a stale row. */
export function applyDeletions(
  tombstones: Record<string, any>,
  incomingDeletes: Record<string, any> | undefined,
  report: MergeReport,
  now: string = '1970-01-01T00:00:00.000Z',
): Record<string, any> {
  const next: Record<string, any> = { ...(tombstones || {}) };
  const isTimestamp = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(v);
  for (const [id, value] of Object.entries(incomingDeletes || {})) {
    if (!id) continue;
    // الحذف ممكن يوصل بثلاث أشكال: وقت، أو { deletedAt }, أو اسم نوع بس («client»)
    // — والتلاتة معناهم واحد: السجل ده اتحذف. اللي مالوش وقت بياخد وقت العملية.
    const at = isTimestamp(value) ? value
      : isTimestamp(value?.deletedAt) ? value.deletedAt
      : isTimestamp(value?.deleted_at) ? value.deleted_at
      : isTimestamp(value?.at) ? value.at
      : now;
    if (!at) continue;
    // بنحفظ الحذف بالشكل اللي وصل بيه لو كان كائن (فيه type/deletedAt)، عشان
    // اللي بيقرا الـtombstone يلاقي نفس اللي كان بيلاقيه قبل كده.
    const stored: any = value && typeof value === 'object' && !Array.isArray(value)
      ? { ...value, deletedAt: value.deletedAt || at }
      : typeof value === 'string' && !isTimestamp(value)
        ? { id, type: 'record', deletedAt: at, updatedAt: at }
        : at;
    const prevAt = typeof next[id] === 'object' ? (next[id] as any)?.deletedAt : next[id];
    if (!prevAt || prevAt < at) {
      next[id] = stored as any;
      report.applied.push({ collection: 'deletions', id, change: 'deleted' });
    }
  }
  return next;
}


const FIELD_META = new Set(['version', 'updatedAt', 'updated_at', 'updatedBy', 'updated_by', 'updated_by_uid',
  'updated_by_device', 'created_at', 'created_by_uid', 'created_by_device', 'syncedAt', 'lastSyncedAt',
  'serverTime', 'history', 'fieldAudit', '__base', '_base',
  // حقول بيكتبها البرنامج نفسه على الصف وقت الدفع/الشكل، مش تعديل من المستخدم.
  'device_type', 'device_name', 'device_id', 'created_by', 'created_by_name',
  'approval_status', 'approval_status_at', 'approved_by', 'approved_at',
  'is_deleted', 'isDeleted', 'deletedAt', 'source', 'is_local', 'local_only', 'syncWithMobile',
  'submitted_by', 'submitted_by_name', 'submitted_by_lawyer_id', 'submitted_by_lawyer_name', 'submitted_at',
  'sync_status', 'pending_review', 'review_status', 'office_note', 'server_stamp']);

/** الحقول اللي اتغيّرت فعلاً بين أساس التعديل والنسخة الجديدة. */
export function changedFieldsBetween(baseRow: Row | null | undefined, next: Row | null | undefined): string[] {
  if (!baseRow || !next) return [];
  const keys = new Set([...Object.keys(baseRow || {}), ...Object.keys(next || {})]);
  const out: string[] = [];
  for (const key of keys) {
    if (FIELD_META.has(key)) continue;
    if (JSON.stringify((baseRow as any)[key]) !== JSON.stringify((next as any)[key])) out.push(key);
  }
  return out;
}

export interface FieldMergeOutcome {
  merged: Row | null;
  applied: string[];
  conflicted: string[];
}

/**
 * دمج الحقول لتعديل جهاز: اللي الجهاز غيّره بس بيتطبق، واللي المكتب غيّره بس
 * بيفضل، ونفس الحقل من الاتنين بيتعارض لوحده. الأساس هو اللي الجهاز بعته (__base)،
 * ومن غيره مفيش دمج حقل بحقل.
 */
export function mergeFieldsForDevice(params: {
  baseRow: Row | null | undefined;
  incoming: Row;
  current: Row | null;
  at: string;
  deviceId: string;
  uid?: string;
}): FieldMergeOutcome {
  const { baseRow, incoming, current, at, deviceId, uid } = params;
  if (!baseRow || !current) return { merged: null, applied: [], conflicted: [] };
  const deviceFields = changedFieldsBetween(baseRow, incoming);
  const officeFields = new Set(changedFieldsBetween(baseRow, current));
  const applied: string[] = [];
  const conflicted: string[] = [];
  const merged: Row = { ...current };
  const audit: any[] = Array.isArray((current as any).fieldAudit) ? [...(current as any).fieldAudit] : [];
  for (const field of deviceFields) {
    const deviceValue = (incoming as any)[field];
    const officeValue = (current as any)[field];
    if (officeFields.has(field) && JSON.stringify(officeValue) !== JSON.stringify(deviceValue)) {
      conflicted.push(field);
      continue;
    }
    (merged as any)[field] = deviceValue;
    applied.push(field);
    audit.push({ field, from: (baseRow as any)[field], to: deviceValue, at, deviceId, uid: uid || '' });
  }
  if (applied.length === 0 && conflicted.length === 0) return { merged: null, applied, conflicted };
  (merged as any).fieldAudit = audit.slice(-200);
  // النسخة بتزيد عشان الدمج يعدّي من مقارنة الإصدارات في mergeCollection؛
  // الحقول نفسها هي اللي اتغيّرت، مش الصف كله.
  (merged as any).version = (Number((current as any)?.version) > 0 ? Number((current as any).version) : 1) + 1;
  (merged as any).updatedAt = new Date(at).getTime();
  (merged as any).updated_at = at;
  return { merged: applied.length > 0 ? merged : null, applied, conflicted };
}


/** سجل التغييرات على الصف: مين، من أي جهاز، وامتى، وأي نسخة. بيتقصّ على ٥٠. */
export function appendHistory(row: Row, entry: { at: string; uid?: string; deviceId?: string; action: 'created' | 'updated' | 'approved-incoming' | 'approved-existing'; version?: number }): Row {
  const previous = Array.isArray((row as any).history) ? (row as any).history : [];
  const next = [...previous, {
    at: entry.at,
    uid: entry.uid || '',
    deviceId: entry.deviceId || '',
    action: entry.action,
    version: Number(entry.version) || versionOf(row),
  }];
  return { ...row, history: next.slice(-50) } as Row;
}

export function mergeStore(
  previous: Record<string, any>,
  incoming: Record<string, any>,
  options: MergeOptions = {},
): { store: Record<string, any>; report: MergeReport } {
  const report: MergeReport = { applied: [], unchanged: 0, conflicts: [], underReview: [] };
  const at = options.at || '1970-01-01T00:00:00.000Z';
  let reviews: ReviewItem[] = Array.isArray(previous?.reviews) ? previous.reviews.map((r: ReviewItem) => ({ ...r, candidates: [...(r.candidates || [])] })) : [];
  const editBases: Record<string, { version: number; row: Row | null; deviceId: string }> =
    previous?.editBases && typeof previous.editBases === 'object' ? { ...previous.editBases } : {};
  const appliedBeforeDeletions = report.applied.length;
  const tombstones = applyDeletions(previous?.tombstones || {}, incoming?.deletedIds || incoming?.tombstones, report, at);
  // الحذف اللي دخل في النداء ده: بيتسجّل في قائمة الاعتماد كمان (أثره، مش قراره).
  const deletionIdsThisCall = report.applied.slice(appliedBeforeDeletions)
    .filter((entry) => entry.collection === 'deletions')
    .map((entry) => entry.id);
  const store: Record<string, any> = { ...previous };
  const deviceOutside = String(options.deviceId || '');
  const fromDeviceOutside = Boolean(deviceOutside) && !options.isOffice;
  const deviceNameOutside = String(options.deviceName || '');
  const authorUidOutside = String(options.authorUid || '');
  const authorNameOutside = String(options.authorName || '');
  const collections: Collection[] = ['clients', 'cases', 'sessions', 'financeTransactions', 'notes', 'documents', 'executions', 'borrowings', 'archive', 'audio_notes', 'reviewCases', 'hearings'];
  for (const collection of collections) {
    const prevRows = Array.isArray(previous?.[collection]) ? previous[collection] : [];
    const incomingRows = Array.isArray(incoming?.[collection]) ? incoming[collection] : [];
    const openReviewFor = (id: string) => reviews.find((r) => r.collection === collection && r.id === id && r.status === 'open');

    // تعديل الجهاز ما بيرجعش مرفوض ومش بيرجع لقاعدة: بيتحول لمرشح في بند
    // اعتماد مفتوح، والمكتب بيفضل بيخدم نسخته الحالية لحد ما المدير يقرر.
    // الوقت مش هو الحكم: حتى لو تعديل الجهاز أقدم، بيفضل ظاهر ومستني قرار.
    const device = String(options.deviceId || '');
    const fromDevice = Boolean(device) && !options.isOffice && String(options.authorRole || '') !== 'general_manager';
    const deviceName = String(options.deviceName || '');
    const authorUid = String(options.authorUid || '');
    const authorName = String(options.authorName || '');

    const ensureReview = (id: string, currentRow: Row | null): ReviewItem => {
      const open = openReviewFor(id);
      if (open) return open;
      const item: ReviewItem = {
        collection,
        id,
        baseVersion: versionOf(currentRow || {}) || 1,
        baseRow: currentRow,
        candidates: [],
        status: 'open',
        openedAt: at,
        changeKind: currentRow ? 'update' : 'add',
      };
      reviews.push(item);
      return item;
    };
    const addCandidate = (item: ReviewItem, raw: Row) => {
      const candidate: ReviewCandidate = {
        deviceId: device,
        channel: deviceName,
        authorUid: authorUid || String(raw.created_by_uid || ''),
        authorName: authorName || String(raw.created_by_name || raw.created_by || ''),
        submittedAt: at,
        row: raw,
        fields: diffRowFields(item.baseRow, raw),
      };
      const existing = item.candidates.findIndex((c) => c.deviceId === device);
      if (existing >= 0) item.candidates[existing] = candidate;
      else item.candidates.push(candidate);
    };

    const passable: Row[] = [];
    for (const raw of incomingRows) {
      if (!raw || typeof raw.id !== 'string') continue;
      if (!fromDevice) { passable.push(raw); continue; }
      const current = prevRows.find((r) => r.id === raw.id) || null;
      if (options.canEdit && !options.canEdit(raw, current)) {
        // مش مسموح له يعدّل الصف ده أصلاً: بيترفض عند الباب، ومابيدخلش القائمة.
        report.conflicts.push({ collection, id: raw.id, reason: 'older-version', kept: current, rejected: raw });
        continue;
      }
      // الحذف مش تعديل مستني قرار: لو التغيير الوحيد في الصف إنه اتحذف،
      // بيتطبق فورًا (تأجيل الحذف بيرجّع الصف المحذوف في السحب اللي بعده).
      const DELETION_FLAGS = new Set(['isDeleted', 'is_deleted', 'deletedAt', 'deleted_at']);
      if (current) {
        const changed = diffRowFields(current, raw).map((f) => f.field);
        if (changed.length > 0 && changed.every((field) => DELETION_FLAGS.has(field))) {
          passable.push(raw);
          continue;
        }
      }
      // كل تعديل من جهاز بيتحوّل لمرشح مستني قرار المكتب: ما بيتطبقش، وما
      // بيتغطّاش، وما بيختفيش. حتى الإضافة الجديدة من جهاز بتستنى اعتماد،
      // عشان المكتب يشوف كل اللي دخل قاعدته. الوقت مش الحكم.
      const item = ensureReview(raw.id, current);
      addCandidate(item, raw);
      const ownCandidate = item.candidates.find((c) => c.deviceId === device);
      const fieldSet = new Set<string>(Array.isArray((item as any).conflictFields) ? (item as any).conflictFields : []);
      for (const field of ownCandidate?.fields || []) fieldSet.add(field.field);
      (item as any).conflictFields = [...fieldSet];
      report.underReview.push({ collection, id: raw.id, deviceId: device });
    }

    const merged = mergeCollection(collection, prevRows, passable, report);
    // الحذف بيتسجّل على الصف نفسه (زي ما الواجهة بتقراه) وفي الـtombstone في نفس
    // الوقت: الصف بيفضل موجود ومعلَّم محذوف، فمفيش دفع قديم بيرجّعه.
    store[collection] = merged.map((row) => {
      const raw = tombstones[row.id];
      const at = typeof raw === 'object' && raw ? raw.deletedAt : raw;
      if (!at) return row;
      if (row.is_deleted === true && row.isDeleted === true && row.deletedAt === at) return row;
      return { ...row, is_deleted: true, isDeleted: true, deletedAt: at };
    });

    // تعديل المكتب بيتطبق فورًا (المكتب هو اللي بيعتمد)، وبيتسجّل في القائمة
    // كبند «اتعتمد» باسم صاحبه ووقته — عشان السجل يبقى كامل زي ما المستخدم طلب.
    if (!fromDevice) {
      const appliedHere = new Set(report.applied.filter((entry) => entry.collection === collection).map((entry) => entry.id));
      for (const raw of incomingRows) {
        if (!raw || typeof raw.id !== 'string' || !appliedHere.has(raw.id)) continue;
        const before = prevRows.find((r) => r.id === raw.id) || null;
        const after = (store[collection] as Row[]).find((r) => r.id === raw.id) || null;
        if (!after) continue;
        const fields = diffRowFields(before, after);
        if (fields.length === 0) continue;
        // سجل التغييرات على الصف نفسه: مين عدّل، من أي جهاز، وامتى.
        const stamped = appendHistory(after, {
          at,
          uid: authorUid || 'office',
          deviceId: 'office',
          action: before ? 'updated' : 'created',
          version: versionOf(after),
        });
        const rowsNow = store[collection] as Row[];
        const rowIndex = rowsNow.findIndex((r) => r.id === raw.id);
        if (rowIndex >= 0) {
          const copy = [...rowsNow];
          copy[rowIndex] = stamped;
          store[collection] = copy;
        }
        reviews.push({
          collection,
          id: raw.id,
          baseVersion: versionOf(before || {}) || 1,
          baseRow: before,
          candidates: [{
            deviceId: 'office',
            channel: 'المكتب',
            authorUid,
            authorName: authorName || 'المكتب',
            submittedAt: at,
            row: after,
            fields,
          }],
          status: 'approved',
          openedAt: at,
          changeKind: before ? 'update' : 'add',
          decidedAt: at,
          decidedByUid: authorUid || 'office',
          decidedDeviceId: 'office',
        });
      }
    }

    // remember the base each device edit started from, so a competing edit can be put back
    if (fromDevice) {
      for (const raw of passable) {
        if (!raw || typeof raw.id !== 'string') continue;
        const before = (previous?.[collection] || []).find((r: Row) => r.id === raw.id) || null;
        if (before) editBases[`${collection}:${raw.id}`] = { version: versionOf(before), row: before, deviceId: device };
      }
    }
    // تعديل المكتب بيتطبق فورًا، لكنه ما بيقفلش بند الاعتماد: تعديل الجهاز
    // بيفضل ظاهر ومستني قرار المدير — مفيش تعديل بيختفي في السكوت.
  }
  store.tombstones = tombstones;
  // deletedIds بيفضل خريطة id → وقت زي ما الواجهة بتقراه، والtombstones فيها التفاصيل.
  store.deletedIds = Object.fromEntries(
    Object.entries(tombstones).map(([id, v]: [string, any]) => [id, v && typeof v === 'object' ? v.deletedAt : v]),
  );
  // الحذف اللي جه من جهاز: بيتطبق فورًا (الحذف بيسبق أي صف قديم، وتأجيله
  // بيرجّع الصف المحذوف)، وبيسيب بند «اتعتمد» في القائمة باسم صاحبه.
  if (fromDeviceOutside && deletionIdsThisCall.length > 0) {
    for (const id of deletionIdsThisCall) {
      reviews.push({
        collection: 'deletions' as any,
        id,
        baseVersion: 1,
        baseRow: null,
        candidates: [{
          deviceId: deviceOutside,
          channel: deviceNameOutside,
          authorUid: authorUidOutside,
          authorName: authorNameOutside,
          submittedAt: at,
          row: { id },
          fields: [{ field: 'deleted', oldValue: false, newValue: true }],
        }],
        status: 'approved',
        openedAt: at,
        changeKind: 'delete',
        decidedAt: at,
        decidedByUid: authorUidOutside,
        decidedDeviceId: deviceOutside,
      });
    }
  }
  // القائمة بتكبر مع كل تعديل؛ بنسيب آخر ٢٠٠ بند محسوم وبنشيل الأقدم.
  const decidedItems = reviews.filter((r) => r.status !== 'open');
  if (decidedItems.length > 200) {
    const drop = new Set(decidedItems.slice(0, decidedItems.length - 200));
    reviews = reviews.filter((r) => !drop.has(r));
  }
  store.reviews = reviews;
  store.editBases = editBases;
  return { store, report };
}

/** The general manager's decision. One of the candidates is applied exactly as it was, or neither is. */
export function decideReview(
  store: Record<string, any>,
  collection: Collection,
  id: string,
  decision: { approveDeviceId: string } | { rejectBoth: true },
): { store: Record<string, any>; item: ReviewItem | null } {
  const next = { ...store, reviews: (store.reviews || []).map((r: ReviewItem) => ({ ...r, candidates: [...(r.candidates || [])] })) };
  const item: ReviewItem | undefined = next.reviews.find((r: ReviewItem) => r.collection === collection && r.id === id && r.status === 'open');
  if (!item) return { store, item: null };
  const rows: Row[] = Array.isArray(next[collection]) ? [...next[collection]] : [];
  const idx = rows.findIndex((r) => r.id === id);
  if ('approveDeviceId' in decision) {
    const chosen = item.candidates.find((c) => c.deviceId === decision.approveDeviceId);
    if (!chosen) return { store, item: null };
    const applied = appendHistory(
      { ...chosen.row, version: item.baseVersion + 1 },
      {
        at: (item as any).decidedAt || item.openedAt,
        uid: chosen.authorUid || chosen.deviceId,
        deviceId: chosen.deviceId,
        action: 'approved-incoming',
        version: item.baseVersion + 1,
      },
    );
    if (idx >= 0) rows[idx] = applied; else rows.push(applied);
    item.status = 'approved';
    item.decidedDeviceId = decision.approveDeviceId;
  } else {
    // الرفض معناه: المكتب بيفضل بنسخته الحالية زي ما هي (حتى لو عدّلها بعد ما
    // البند اتفتح)، والجهاز بيمسح تعديله وياخد نسخة المكتب. مفيش رجوع لقاعدة.
    item.status = 'rejected';
  }
  next[collection] = rows;
  return { store: next, item };
}
