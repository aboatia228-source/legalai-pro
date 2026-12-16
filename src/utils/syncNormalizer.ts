/**
 * ==============================================================================
 * LegalAI Pro - Unified Android <-> Desktop Data Normalizer & Sorting Engine
 * ==============================================================================
 * Shared by the React renderer and Express server (server.ts).
 * Translates Android snake_case fields & numeric epoch timestamps seamlessly into
 * Desktop CaseItem / Session / Client models (while retaining Android compatibility)
 * and enforces deterministic sorting (الفرز التلقائي).
 * ==============================================================================
 */

import {
  Client,
  CaseItem,
  Session,
  DocumentItem,
  ExecutionItem,
  BorrowItem,
  NoteItem,
  AudioNoteItem,
  FinanceTransaction,
  ReviewCaseItem,
  DEFAULT_CLIENTS_BASE_PATH,
} from '../types';

export function toEpochMs(val: unknown, fallback = 0): number {
  if (val === null || val === undefined || val === '') return fallback;
  if (typeof val === 'number' && Number.isFinite(val)) return val;
  const str = String(val).trim();
  if (/^\d+$/.test(str)) {
    const num = Number(str);
    if (Number.isFinite(num)) return num;
  }
  const parsed = Date.parse(str);
  return Number.isFinite(parsed) ? parsed : fallback;
}

export function toIsoTimestamp(val: unknown): string {
  const ms = toEpochMs(val, Date.now());
  return new Date(ms).toISOString();
}

export function deterministicId(prefix: string, parts: Array<unknown> = []): string {
  const raw = parts.map((p) => String(p ?? '').trim().toLowerCase()).join('|');
  if (!raw.replace(/\|/g, '')) {
    return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  }
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < raw.length; i++) {
    const ch = raw.charCodeAt(i);
    h1 ^= ch;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= ch + ((i + 1) << 1);
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  return `${prefix}_${(h1 >>> 0).toString(36)}${(h2 >>> 0).toString(36)}`;
}

export function firstNonEmpty(...values: unknown[]): string {
  for (const v of values) {
    if (v !== undefined && v !== null) {
      const s = String(v).trim();
      if (s !== '') return s;
    }
  }
  return '';
}

export function expandSyncExtraFields(raw: any): any {
  if (!raw || typeof raw !== 'object') return raw;
  let extra = raw.extra_fields ?? raw.extraFields;
  if (typeof extra === 'string' && extra.trim().startsWith('{')) {
    try {
      extra = JSON.parse(extra);
    } catch {
      extra = null;
    }
  }
  if (!extra || typeof extra !== 'object' || Array.isArray(extra)) return raw;
  const merged: Record<string, any> = { ...raw };
  for (const [k, v] of Object.entries(extra)) {
    if (merged[k] === undefined || merged[k] === null || merged[k] === '') {
      merged[k] = v;
    }
  }
  return merged;
}

export function recordFingerprint(entityType: string, rec: any): string {
  if (!rec || typeof rec !== 'object') return '';
  if (entityType === 'client') {
    return JSON.stringify([
      String(rec.name || rec.client_name || '').trim(),
      String(rec.phone || '').trim(),
      String(rec.national || rec.national_id || '').trim(),
      String(rec.opponent_name || rec.opp || '').trim(),
      String(rec.address || '').trim(),
      String(rec.poa || '').trim(),
      String(rec.email || '').trim(),
      String(rec.status || 'active').trim(),
      String(rec.notes || '').trim(),
    ]);
  }
  if (entityType === 'case') {
    return JSON.stringify([
      String(rec.case_number || rec.no || '').trim(),
      String(rec.appealNo || rec.appeal_no || '').trim(),
      String(rec.appealCourt || rec.appeal_court || '').trim(),
      String(rec.appealChamber || rec.appeal_chamber || '').trim(),
      String(rec.appealDate || rec.appeal_date || '').trim(),
      String(rec.appealClientRole || rec.appeal_client_role || '').trim(),
      String(rec.appealOpponentRole || rec.appeal_opponent_role || '').trim(),
      String(rec.year || '').trim(),
      String(rec.client || rec.client_name || '').trim(),
      String(rec.opp || rec.opponent_name || '').trim(),
      String(rec.court || rec.court_name || '').trim(),
      String(rec.chamber || rec.circle || '').trim(),
      String(rec.sub || rec.subject || '').trim(),
      String(rec.status || 'متداولة').trim(),
      String(rec.next_session_date || '').trim(),
      String(rec.notes || '').trim(),
    ]);
  }
  if (entityType === 'session') {
    return JSON.stringify([
      String(rec.no || rec.case_number || '').trim(),
      String(rec.caseId || rec.case_id || '').trim(),
      String(rec.litigationDegree || rec.litigation_degree || '').trim(),
      String(rec.date || rec.session_date || '').trim(),
      String(rec.court || rec.court_name || '').trim(),
      String(rec.chamber || rec.circuit_name || '').trim(),
      String(rec.caseType || rec.case_type || '').trim(),
      String(rec.action || rec.requirements || '').trim(),
      String(rec.decision || rec.decision_text || '').trim(),
      String(rec.notes || '').trim(),
      String(rec.status || 'متداولة').trim(),
    ]);
  }
  if (entityType === 'document') {
    return JSON.stringify([
      String(rec.title || '').trim(),
      String(rec.file_type || '').trim(),
      String(rec.client_name || '').trim(),
      String(rec.case_no || rec.case_number || '').trim(),
      String(rec.file_url || rec.file_path || '').trim(),
    ]);
  }
  if (entityType === 'archive') {
    return JSON.stringify([
      String(rec.title || '').trim(),
      String(rec.notes || '').trim(),
      String(rec.case_number || rec.case_no || '').trim(),
    ]);
  }
  if (entityType === 'execution') {
    return JSON.stringify([
      String(rec.type || rec.category || '').trim(),
      String(rec.caseNo || rec.case_number || '').trim(),
      String(rec.client || rec.client_name || '').trim(),
      String(rec.date || rec.due_date || '').trim(),
      String(rec.court || rec.authority_name || '').trim(),
      String(rec.action || rec.status || '').trim(),
    ]);
  }
  if (entityType === 'borrow') {
    return JSON.stringify([
      String(rec.doc || rec.item_title || '').trim(),
      String(rec.person || rec.borrower_name || '').trim(),
      String(rec.date || rec.loan_date || '').trim(),
      String(rec.loan_status || rec.status || '').trim(),
    ]);
  }
  if (entityType === 'note') {
    return JSON.stringify([
      String(rec.title || '').trim(),
      String(rec.content || '').trim(),
      String(rec.caseNo || rec.case_number || '').trim(),
      Boolean(rec.isPinned ?? rec.is_pinned),
    ]);
  }
  if (entityType === 'audio_note') {
    return JSON.stringify([
      String(rec.title || '').trim(),
      String(rec.caseNumber || rec.case_number || '').trim(),
      Number(rec.durationSeconds ?? rec.duration_seconds) || 0,
      String(rec.filePath || rec.file_path || '').trim(),
    ]);
  }
  if (entityType === 'field_expense') {
    return JSON.stringify([
      String(rec.category || '').trim(),
      Number(rec.amount) || 0,
      String(rec.date || '').trim(),
      String(rec.description || '').trim(),
      String(rec.receiptNo || rec.receipt_no || '').trim(),
    ]);
  }
  return JSON.stringify(rec);
}

export function isFromAndroidPayload(raw: any, sourceHint?: 'mobile' | 'desktop'): boolean {
  if (sourceHint === 'mobile') return true;
  if (!raw || typeof raw !== 'object') return false;
  if (raw.device_type === 'mobile') return true;
  return Boolean(
    raw.office_id !== undefined ||
      raw.case_number !== undefined ||
      raw.session_date !== undefined ||
      raw.national_id !== undefined ||
      raw.circuit_name !== undefined
  );
}

export function extractMeshMeta(raw: any = {}, defaultStatus: string = 'approved') {
  const approvalStatus = String(raw?.approval_status || raw?.approvalStatus || defaultStatus).trim();
  const submittedByLawyerId = String(
    raw?.submitted_by_lawyer_id || raw?.lawyer_id || raw?.lawyerId || ''
  ).trim();
  const submittedByLawyerName = String(
    raw?.submitted_by_lawyer_name || raw?.lawyer_name || raw?.lawyerName || ''
  ).trim();
  const submittedDeviceId = String(
    raw?.submitted_device_id || raw?.device_id || raw?.deviceId || ''
  ).trim();
  return {
    approval_status: approvalStatus,
    lawyer_id: submittedByLawyerId || undefined,
    submitted_by_lawyer_id: submittedByLawyerId || undefined,
    submitted_by_lawyer_name: submittedByLawyerName || undefined,
    submitted_device_id: submittedDeviceId || undefined,
    reviewed_at: raw?.reviewed_at || undefined,
    rejection_reason: raw?.rejection_reason || undefined,
  };
}

export function normalizeClientRecord(raw: any, sourceHint?: 'mobile' | 'desktop'): Client & Record<string, any> {
  raw = expandSyncExtraFields(raw);
  const name = String(raw?.name || raw?.client_name || raw?.full_name || 'موكل بدون اسم').trim();
  const fromMobile = isFromAndroidPayload(raw, sourceHint);
  const national = String(raw?.national ?? raw?.national_id ?? raw?.nationalId ?? '').trim();
  const phone = String(raw?.phone ?? raw?.mobile ?? raw?.telephone ?? '').trim();
  const email = String(raw?.email ?? '').trim();
  const notes = String(raw?.notes ?? '').trim();
  const address = String(raw?.address ?? '').trim();
  const poa = String(raw?.poa ?? raw?.poa_number ?? '').trim();
  const opp = String(raw?.opponent_name ?? raw?.opp ?? '').trim();
  const folderPath = String(raw?.folder_path || '').trim() || `${DEFAULT_CLIENTS_BASE_PATH}\\${name}`;
  const updatedMs = toEpochMs(raw?.updatedAt ?? raw?.updated_at, Date.now());
  const updatedIso = new Date(updatedMs).toISOString();
  const createdIso = raw?.created_at ? toIsoTimestamp(raw.created_at) : updatedIso;
  const deviceType: 'mobile' | 'desktop' =
    raw?.device_type === 'mobile' || raw?.device_type === 'desktop'
      ? raw.device_type
      : fromMobile
      ? 'mobile'
      : 'desktop';
  const meshMeta = extractMeshMeta(raw, 'approved');
  const isDeleted = Boolean(raw?.isDeleted ?? raw?.is_deleted ?? false);
  const id = String(raw?.id || raw?.uuid || deterministicId('cli', [name, national, phone]));

  return {
    ...raw,
    ...meshMeta,
    id,
    uuid: String(raw?.uuid || raw?.record_uuid || id),
    name,
    client_name: name,
    phone,
    email,
    notes,
    national,
    national_id: national,
    poa,
    opponent_name: opp,
    address,
    folder_path: folderPath,
    status: raw?.status || 'active',
    device_type: deviceType,
    isDeleted,
    created_by:
      raw?.created_by ||
      (deviceType === 'mobile' ? meshMeta.submitted_by_lawyer_name || raw?.device_name || 'تطبيق الأندرويد' : 'كمبيوتر المكتب الرئيسي'),
    created_at: createdIso,
    updated_at: updatedIso,
    updatedAt: updatedMs,
  };
}

export function normalizeCaseRecord(raw: any, sourceHint?: 'mobile' | 'desktop'): CaseItem & Record<string, any> {
  raw = expandSyncExtraFields(raw);
  const rawCaseNum = String(raw?.case_number ?? raw?.caseNumber ?? '').trim();
  const rawNo = String(raw?.no ?? '').trim();
  const year = String(raw?.year ?? '').trim();
  const fromMobile = isFromAndroidPayload(raw, sourceHint);

  const displayNo =
    rawNo || (year && rawCaseNum && !rawCaseNum.includes(year) ? `${rawCaseNum} لسنة ${year}` : rawCaseNum);
  const caseNumber = rawCaseNum || rawNo;

  const normalizedClients = Array.isArray(raw?.clients)
    ? raw.clients
        .map((p: any) => ({
          ...(p?.id ? { id: String(p.id) } : {}),
          name: String(p?.name || '').trim(),
          ...(p?.role ? { role: String(p.role).trim() } : {}),
        }))
        .filter((p: any) => p.name.length > 0)
    : undefined;
  const normalizedOpponents = Array.isArray(raw?.opponents)
    ? raw.opponents
        .map((p: any) => ({
          ...(p?.id ? { id: String(p.id) } : {}),
          name: String(p?.name || '').trim(),
          ...(p?.role ? { role: String(p.role).trim() } : {}),
        }))
        .filter((p: any) => p.name.length > 0)
    : undefined;

  const client =
    String(raw?.client ?? raw?.client_name ?? raw?.clientName ?? '').trim() ||
    (normalizedClients?.length ? normalizedClients.map((c: any) => c.name).join('، ') : '');
  const opp =
    String(raw?.opp ?? raw?.opponent_name ?? raw?.opponentName ?? '').trim() ||
    (normalizedOpponents?.length ? normalizedOpponents.map((o: any) => o.name).join('، ') : '');
  const clientRole =
    String(raw?.clientRole ?? raw?.client_role ?? normalizedClients?.[0]?.role ?? '').trim() || undefined;
  const opponentRole =
    String(raw?.opponentRole ?? raw?.opponent_role ?? normalizedOpponents?.[0]?.role ?? '').trim() || undefined;

  const sub = String(raw?.sub ?? raw?.subject ?? raw?.case_type ?? raw?.notes ?? '').trim();
  const court = String(raw?.court ?? raw?.court_name ?? raw?.courtName ?? '').trim();
  const chamber = String(raw?.chamber ?? raw?.circle ?? raw?.circuit_name ?? '').trim();
  const appealNo = String(raw?.appealNo ?? raw?.appeal_no ?? '').trim();
  const appealCourt = String(raw?.appealCourt ?? raw?.appeal_court ?? '').trim();
  const appealChamber = String(raw?.appealChamber ?? raw?.appeal_chamber ?? '').trim();
  const appealDate = String(raw?.appealDate ?? raw?.appeal_date ?? '').trim();
  const appealClientRole = String(raw?.appealClientRole ?? raw?.appeal_client_role ?? '').trim();
  const appealOpponentRole = String(raw?.appealOpponentRole ?? raw?.appeal_opponent_role ?? '').trim();
  const primaryClientForDir = (normalizedClients?.[0]?.name || client).trim();
  const primaryOppForDir = (normalizedOpponents?.[0]?.name || opp || 'ملف_الخصم').trim();
  const caseNoForDir = (displayNo || caseNumber).trim();
  const dir =
    String(raw?.dir || '').trim() ||
    (primaryClientForDir
      ? `${DEFAULT_CLIENTS_BASE_PATH}\\${primaryClientForDir}\\${primaryOppForDir}${caseNoForDir ? `\\دعوى_${caseNoForDir}` : ''}`
      : '');
  const updatedMs = toEpochMs(raw?.updatedAt ?? raw?.updated_at, Date.now());
  const updatedIso = new Date(updatedMs).toISOString();
  const createdIso = raw?.created_at ? toIsoTimestamp(raw.created_at) : updatedIso;
  const deviceType: 'mobile' | 'desktop' =
    raw?.device_type === 'mobile' || raw?.device_type === 'desktop'
      ? raw.device_type
      : fromMobile
      ? 'mobile'
      : 'desktop';
  const meshMeta = extractMeshMeta(raw, 'approved');
  const isDeleted = Boolean(raw?.isDeleted ?? raw?.is_deleted ?? false);
  const id = String(raw?.id || raw?.uuid || deterministicId('case', [caseNumber || displayNo, year, client, opp]));

  return {
    ...raw,
    ...meshMeta,
    id,
    uuid: String(raw?.uuid || raw?.record_uuid || id),
    no: displayNo || caseNumber || id,
    case_number: caseNumber || displayNo,
    ...(appealNo ? { appealNo, appeal_no: appealNo } : { appealNo: '', appeal_no: '' }),
    ...(appealCourt ? { appealCourt, appeal_court: appealCourt } : { appealCourt: '', appeal_court: '' }),
    ...(appealChamber ? { appealChamber, appeal_chamber: appealChamber } : { appealChamber: '', appeal_chamber: '' }),
    ...(appealDate ? { appealDate, appeal_date: appealDate } : { appealDate: '', appeal_date: '' }),
    ...(appealClientRole ? { appealClientRole, appeal_client_role: appealClientRole } : { appealClientRole: '', appeal_client_role: '' }),
    ...(appealOpponentRole ? { appealOpponentRole, appeal_opponent_role: appealOpponentRole } : { appealOpponentRole: '', appeal_opponent_role: '' }),
    year,
    client,
    client_name: client,
    ...(clientRole ? { clientRole } : {}),
    ...(normalizedClients && normalizedClients.length > 0 ? { clients: normalizedClients } : {}),
    opp,
    opponent_name: opp,
    ...(opponentRole ? { opponentRole } : {}),
    ...(normalizedOpponents && normalizedOpponents.length > 0 ? { opponents: normalizedOpponents } : {}),
    sub,
    subject: sub,
    court,
    court_name: court,
    chamber,
    circle: chamber,
    dir,
    status: raw?.status || 'متداولة',
    next_session_date: String(raw?.next_session_date ?? raw?.nextSessionDate ?? '').trim(),
    notes: String(raw?.notes ?? '').trim(),
    device_type: deviceType,
    device_name: raw?.device_name || (deviceType === 'mobile' ? 'تطبيق الأندرويد' : 'كمبيوتر المكتب الرئيسي'),
    isDeleted,
    created_by:
      raw?.created_by ||
      (deviceType === 'mobile' ? meshMeta.submitted_by_lawyer_name || raw?.device_name || 'تطبيق الأندرويد' : 'كمبيوتر المكتب الرئيسي'),
    created_at: createdIso,
    updated_at: updatedIso,
    updatedAt: updatedMs,
  };
}

export function normalizeSessionRecord(
  raw: any,
  casesList: Array<CaseItem & Record<string, any>> = [],
  sourceHint?: 'mobile' | 'desktop'
): Session & Record<string, any> {
  raw = expandSyncExtraFields(raw);
  const no = String(raw?.no ?? raw?.case_number ?? raw?.caseNo ?? raw?.case_id ?? '').trim();
  const resolvedDate =
    String(raw?.date ?? raw?.session_date ?? raw?.hearing_date ?? raw?.sessionDate ?? '').trim() ||
    new Date().toISOString().split('T')[0];
  const fromMobile = isFromAndroidPayload(raw, sourceHint);

  let matchedCase: (CaseItem & Record<string, any>) | undefined;
  const rawCaseId = String(raw?.caseId ?? raw?.case_id ?? '').trim();
  if (Array.isArray(casesList) && casesList.length > 0 && (no || rawCaseId)) {
    const cleanNo = no.toLowerCase();
    matchedCase = casesList.find((c) => {
      if (!c) return false;
      if (rawCaseId && String(c.id || '') === rawCaseId) return true;
      const cNo = String(c.no || '').trim().toLowerCase();
      const cNum = String(c.case_number || '').trim().toLowerCase();
      const cAppealNo = String(c.appealNo || c.appeal_no || '').trim().toLowerCase();
      return Boolean(
        cleanNo &&
          ((cNo && cNo === cleanNo) || (cNum && cNum === cleanNo) || (cAppealNo && cAppealNo === cleanNo))
      );
    });
  }

  const rawDegree = String(raw?.litigationDegree ?? raw?.litigation_degree ?? '').trim();
  const matchedAppealNo = String(matchedCase?.appealNo ?? matchedCase?.appeal_no ?? '').trim().toLowerCase();
  const resolvedDegree: 'first_instance' | 'appeal' =
    rawDegree === 'appeal' ||
    (rawDegree !== 'first_instance' && matchedAppealNo && no.toLowerCase() === matchedAppealNo)
      ? 'appeal'
      : 'first_instance';
  const resolvedCaseId = rawCaseId || (matchedCase?.id ? String(matchedCase.id) : '');

  const client = String(
    raw?.client ?? raw?.client_name ?? raw?.clientName ?? matchedCase?.client ?? matchedCase?.client_name ?? ''
  ).trim();
  const court = String(
    raw?.court ??
      raw?.court_name ??
      raw?.courtName ??
      (resolvedDegree === 'appeal' ? matchedCase?.appealCourt || matchedCase?.appeal_court : undefined) ??
      matchedCase?.court ??
      matchedCase?.court_name ??
      ''
  ).trim();
  const chamber = String(
    raw?.chamber ??
      raw?.circuit_name ??
      raw?.circuit ??
      (resolvedDegree === 'appeal' ? matchedCase?.appealChamber || matchedCase?.appeal_chamber : undefined) ??
      matchedCase?.chamber ??
      ''
  ).trim();
  const caseType = String(
    raw?.caseType ?? raw?.case_type ?? matchedCase?.sub ?? matchedCase?.subject ?? ''
  ).trim();
  const decision = String(raw?.decision ?? raw?.decision_text ?? raw?.decision_notes ?? '').trim();
  const action = String(
    raw?.action ?? raw?.requirements ?? raw?.req ?? raw?.decision_requirements ?? decision ?? ''
  ).trim();
  const updatedMs = toEpochMs(raw?.updatedAt ?? raw?.updated_at, Date.now());
  const updatedIso = new Date(updatedMs).toISOString();
  const createdIso = raw?.created_at ? toIsoTimestamp(raw.created_at) : updatedIso;
  const deviceType: 'mobile' | 'desktop' =
    raw?.device_type === 'mobile' || raw?.device_type === 'desktop'
      ? raw.device_type
      : fromMobile
      ? 'mobile'
      : 'desktop';
  const meshMeta = extractMeshMeta(raw, 'approved');
  const isDeleted = Boolean(raw?.isDeleted ?? raw?.is_deleted ?? false);
  const id = String(raw?.id || raw?.uuid || deterministicId('sess', [no, resolvedDate, court]));

  return {
    ...raw,
    ...meshMeta,
    id,
    uuid: String(raw?.uuid || raw?.record_uuid || id),
    date: resolvedDate,
    session_date: resolvedDate,
    hearing_date: resolvedDate,
    no: no || matchedCase?.no || 'غير محدد',
    case_number: String(raw?.case_number ?? no ?? ''),
    ...(resolvedCaseId ? { caseId: resolvedCaseId, case_id: resolvedCaseId } : {}),
    litigationDegree: resolvedDegree,
    litigation_degree: resolvedDegree,
    isArchived: Boolean(raw?.isArchived ?? raw?.is_archived ?? false),
    is_archived: Boolean(raw?.isArchived ?? raw?.is_archived ?? false),
    client,
    client_name: client,
    court,
    court_name: court,
    chamber,
    circuit_name: chamber,
    caseType,
    case_type: caseType,
    action,
    requirements: String(raw?.requirements ?? action),
    decision,
    decision_text: decision,
    notes: String(raw?.notes ?? '').trim(),
    status: raw?.status || 'متداولة',
    device_type: deviceType,
    device_name: raw?.device_name || (deviceType === 'mobile' ? 'تطبيق الأندرويد' : 'كمبيوتر المكتب الرئيسي'),
    isDeleted,
    created_by:
      raw?.created_by ||
      (deviceType === 'mobile' ? meshMeta.submitted_by_lawyer_name || raw?.device_name || 'تطبيق الأندرويد' : 'كمبيوتر المكتب الرئيسي'),
    created_at: createdIso,
    updated_at: updatedIso,
    updatedAt: updatedMs,
  };
}

export function normalizeArchiveRecord(
  raw: any,
  sourceHint?: 'mobile' | 'desktop'
): ({ id: string; updated_at?: string; updatedAt?: number | string; isDeleted?: boolean } & Record<string, any>) | null {
  raw = expandSyncExtraFields(raw);
  if (!raw || typeof raw !== 'object') return null;
  if (!raw.id && !raw.uuid && !raw.title) return null;
  const fromMobile = isFromAndroidPayload(raw, sourceHint);
  const updatedMs = toEpochMs(raw.updatedAt ?? raw.updated_at ?? raw.uploaded_at, Date.now());
  const updatedIso = toIsoTimestamp(updatedMs);
  const isDeleted = Boolean(raw.isDeleted ?? raw.is_deleted ?? raw.deleted ?? false);
  const meshMeta = extractMeshMeta(raw, 'approved');
  const mobileFilePath = String(raw.file_path ?? raw.filePath ?? raw.uri_string ?? raw.uriString ?? '');
  const rawFileUrl = String(raw.file_url ?? raw.fileUrl ?? '');
  const dataUrlMatch = /^data:([^;,]+);base64,([\s\S]*)$/i.exec(rawFileUrl);
  const rawMimeType = String(raw.mime_type ?? raw.mimeType ?? dataUrlMatch?.[1] ?? '').toLowerCase();
  const pdfPayload = /\.pdf(?:$|[?#])/i.test(mobileFilePath) || rawMimeType === 'application/pdf';
  const fileMimeType = rawMimeType || (pdfPayload ? 'application/pdf' : 'image/jpeg');
  const compressedPayload = String(raw.compressed_base64 ?? raw.compressedBase64 ?? dataUrlMatch?.[2] ?? '');
  const previewUrl = compressedPayload ? `data:${fileMimeType};base64,${compressedPayload}` : '';
  const resolvedId = String(raw.id || raw.uuid || deterministicId('arch', [raw.title || raw.name, raw.notes]));
  return {
    ...raw,
    ...meshMeta,
    id: resolvedId,
    uuid: String(raw.uuid || raw.record_uuid || resolvedId),
    title: String(raw.title || raw.name || 'ملف مؤرشف'),
    notes: String(raw.notes || raw.description || ''),
    doc_type: String(raw.doc_type || raw.docType || 'أرشيف قضائي'),
    mime_type: fileMimeType,
    compressed_base64: compressedPayload,
    file_url: String(previewUrl || rawFileUrl || mobileFilePath || ''),
    file_path: String(mobileFilePath || rawFileUrl || ''),
    file_size_bytes: Number(raw.file_size_bytes) || Number(raw.size_bytes) || 0,
    size_bytes: Number(raw.size_bytes) || Number(raw.file_size_bytes) || 0,
    file_sha256: String(raw.file_sha256 || raw.fileSha256 || ''),
    case_id: String(raw.case_id ?? raw.caseId ?? ''),
    case_number: String(raw.case_number ?? raw.caseNumber ?? raw.case_no ?? raw.caseNo ?? ''),
    client_id: String(raw.client_id ?? raw.clientId ?? ''),
    client_name: String(raw.client_name ?? raw.clientName ?? ''),
    opponent_name: String(raw.opponent_name ?? raw.opponentName ?? ''),
    document_scope: String(raw.document_scope ?? raw.documentScope ?? raw.scope ?? 'case'),
    date_added: String(raw.date_added ?? raw.dateAdded ?? updatedIso.slice(0, 10)),
    device_type: raw.device_type || (fromMobile ? 'mobile' : 'desktop'),
    created_at: raw.created_at ? toIsoTimestamp(raw.created_at) : updatedIso,
    updated_at: updatedIso,
    updatedAt: updatedMs,
    isDeleted,
  };
}

export function normalizeDocumentRecord(raw: any, sourceHint?: 'mobile' | 'desktop'): (DocumentItem & Record<string, any>) | null {
  raw = expandSyncExtraFields(raw);
  if (!raw || typeof raw !== 'object') return null;
  if (!raw.id && !raw.uuid && !raw.title) return null;
  const fromMobile = isFromAndroidPayload(raw, sourceHint);
  const updatedMs = toEpochMs(raw.updatedAt ?? raw.updated_at ?? raw.uploaded_at, Date.now());
  const updatedIso = toIsoTimestamp(updatedMs);
  const isDeleted = Boolean(raw.isDeleted ?? raw.is_deleted ?? raw.deleted ?? false);
  const meshMeta = extractMeshMeta(raw, 'approved');
  const mobileFilePath = String(raw.file_path || raw.filePath || raw.uri_string || raw.uriString || '');
  const rawFileUrl = String(raw.file_url || raw.fileUrl || '');
  const dataUrlMatch = /^data:([^;,]+);base64,([\s\S]*)$/i.exec(rawFileUrl);
  const rawMimeType = String(raw.mime_type || raw.mimeType || dataUrlMatch?.[1] || '').toLowerCase();
  const pdfPayload = /\.pdf(?:$|[?#])/i.test(mobileFilePath) || rawMimeType === 'application/pdf';
  const fileMimeType = rawMimeType || (pdfPayload ? 'application/pdf' : 'image/jpeg');
  const compressedPayload = String(raw.compressed_base64 || raw.compressedBase64 || dataUrlMatch?.[2] || '');
  const previewUrl = compressedPayload ? `data:${fileMimeType};base64,${compressedPayload}` : '';
  const clientName = String(raw.client_name || raw.clientName || '');
  const caseNo = String(raw.case_no ?? raw.case_number ?? raw.caseNumber ?? '');
  const documentScope = (String(raw.document_scope || raw.documentScope || raw.scope || (caseNo || raw.case_id || raw.caseId ? 'case' : 'client')) === 'client'
    ? 'client'
    : 'case') as 'case' | 'client';
  const resolvedId = String(raw.id || raw.uuid || deterministicId('doc', [raw.title, caseNo, clientName]));
  const docType = String(raw.doc_type || raw.docType || (pdfPayload ? 'مستند PDF' : 'أرشيف قضائي'));
  return {
    ...raw,
    ...meshMeta,
    id: resolvedId,
    uuid: String(raw.uuid || raw.record_uuid || resolvedId),
    title: String(raw.title || raw.file_name || raw.fileName || 'مستند'),
    doc_type: docType,
    docType,
    file_type: String(raw.file_type || raw.fileType || (pdfPayload ? 'pdf' : 'image')),
    mime_type: fileMimeType,
    compressed_base64: compressedPayload,
    client_id: String(raw.client_id ?? raw.clientId ?? ''),
    clientId: String(raw.clientId ?? raw.client_id ?? ''),
    client_name: clientName,
    clientName,
    opponent_name: String(raw.opponent_name ?? raw.opponentName ?? ''),
    opponentName: String(raw.opponentName ?? raw.opponent_name ?? ''),
    document_scope: documentScope,
    documentScope,
    document_category: String(raw.document_category ?? raw.documentCategory ?? ''),
    scanner_source: String(raw.scanner_source ?? raw.scannerSource ?? ''),
    extracted_text: String(raw.extracted_text ?? raw.extractedText ?? ''),
    uploaded_by: String(raw.uploaded_by ?? raw.uploadedBy ?? ''),
    drive_file_id: String(raw.drive_file_id ?? raw.driveFileId ?? ''),
    file_sha256: String(raw.file_sha256 ?? raw.fileSha256 ?? ''),
    file_name: String(raw.file_name ?? raw.fileName ?? ''),
    date_added: String(raw.date_added ?? raw.dateAdded ?? updatedIso.slice(0, 10)),
    notes: String(raw.notes ?? ''),
    case_id: String(raw.case_id ?? raw.caseId ?? ''),
    caseId: String(raw.caseId ?? raw.case_id ?? ''),
    case_no: caseNo,
    case_number: caseNo,
    file_url: String(previewUrl || rawFileUrl || mobileFilePath || ''),
    file_path: String(mobileFilePath || rawFileUrl || ''),
    size_bytes: Number(raw.size_bytes) || Number(raw.file_size_bytes) || 0,
    file_size_bytes: Number(raw.file_size_bytes) || Number(raw.size_bytes) || 0,
    syncWithMobile: raw.syncWithMobile !== false,
    device_type: raw.device_type === 'mobile' || raw.device_type === 'desktop' ? raw.device_type : (fromMobile ? 'mobile' : 'desktop'),
    created_at: raw.created_at ? toIsoTimestamp(raw.created_at) : updatedIso,
    updated_at: updatedIso,
    updatedAt: updatedMs,
    isDeleted,
  };
}

const EXEC_TYPE_NOTICE = 'إعلان قضائي';
const EXEC_TYPE_EXECUTION = 'صيغة تنفيذية / توكيل';
const EXEC_TYPE_EXPERT = 'جلسة خبراء';
const EXEC_TYPE_SALE = 'جلسة بيوع عقارية';
const EXEC_TYPES = [EXEC_TYPE_NOTICE, EXEC_TYPE_EXECUTION, EXEC_TYPE_EXPERT, EXEC_TYPE_SALE];
const ANDROID_CAT_NOTICE = 'إعلان';
const ANDROID_CAT_EXECUTION = 'تنفيذ';
const ANDROID_CAT_EXPERT = 'خبراء';
const ANDROID_DEFAULT_SUBTYPE: Record<string, string> = {
  [ANDROID_CAT_NOTICE]: 'صحيفة دعوى',
  [ANDROID_CAT_EXECUTION]: 'تنفيذ حكم',
  [ANDROID_CAT_EXPERT]: 'مأمورية خبير',
};
const ANDROID_DEFAULT_STATUS_FOR: Record<string, string> = {
  [ANDROID_CAT_NOTICE]: 'قيد القيد',
  [ANDROID_CAT_EXECUTION]: 'استلام صيغة',
  [ANDROID_CAT_EXPERT]: 'قيد المأمورية',
};

function commonSyncMeta(raw: any, sourceHint?: 'mobile' | 'desktop', extraAndroidKeys: string[] = []) {
  const androidShaped =
    sourceHint === 'mobile' ||
    raw.device_type === 'mobile' ||
    raw.office_id !== undefined ||
    extraAndroidKeys.some((k) => raw[k] !== undefined);
  const deviceType: 'mobile' | 'desktop' =
    raw.device_type === 'mobile' || raw.device_type === 'desktop'
      ? raw.device_type
      : androidShaped
      ? 'mobile'
      : 'desktop';
  const meshMeta = extractMeshMeta(raw, 'approved');
  const updatedMs = toEpochMs(raw.updatedAt ?? raw.updated_at, Date.now());
  const updatedIso = toIsoTimestamp(updatedMs);
  const isDeleted = Boolean(raw.isDeleted ?? raw.is_deleted ?? (raw.deleted === true));
  const deviceName = raw.device_name || (deviceType === 'mobile' ? 'تطبيق الأندرويد' : 'كمبيوتر المكتب الرئيسي');
  const createdBy =
    raw.created_by ||
    (deviceType === 'mobile'
      ? meshMeta.submitted_by_lawyer_name || raw.device_name || 'تطبيق الأندرويد'
      : 'كمبيوتر المكتب الرئيسي');
  return { deviceType, meshMeta, updatedMs, updatedIso, isDeleted, deviceName, createdBy };
}

export function normalizeExecutionRecord(raw: any, sourceHint?: 'mobile' | 'desktop'): (ExecutionItem & Record<string, any>) | null {
  raw = expandSyncExtraFields(raw);
  if (!raw || typeof raw !== 'object') return null;
  const caseNo = firstNonEmpty(raw.caseNo, raw.case_number, raw.caseNumber);
  const client = firstNonEmpty(raw.client, raw.client_name, raw.clientName);
  const date = firstNonEmpty(raw.date, raw.due_date, raw.dueDate);
  if (!raw.id && !caseNo && !client && !date) return null;

  const m = commonSyncMeta(raw, sourceHint, ['category', 'sub_type', 'authority_name', 'assignee_name']);
  const rawType = String(raw.type || '').trim();
  const rawCategory = firstNonEmpty(raw.category);
  const rawSub = firstNonEmpty(raw.subType, raw.sub_type, raw.caseType);
  const type = (EXEC_TYPES.includes(rawType)
    ? rawType
    : rawCategory === ANDROID_CAT_EXPERT
    ? EXEC_TYPE_EXPERT
    : rawCategory === ANDROID_CAT_EXECUTION
    ? rawSub.includes('بيوع')
      ? EXEC_TYPE_SALE
      : EXEC_TYPE_EXECUTION
    : EXEC_TYPE_NOTICE) as ExecutionItem['type'];
  const category =
    rawCategory ||
    (type === EXEC_TYPE_EXPERT
      ? ANDROID_CAT_EXPERT
      : type === EXEC_TYPE_EXECUTION || type === EXEC_TYPE_SALE
      ? ANDROID_CAT_EXECUTION
      : ANDROID_CAT_NOTICE);
  const subType = rawSub || ANDROID_DEFAULT_SUBTYPE[category] || 'إجراء قضائي';

  const authority = firstNonEmpty(raw.court, raw.authorityName, raw.authority_name);
  const assignee = firstNonEmpty(raw.expertName, raw.assigneeName, raw.assignee_name, raw.authority_name);
  const action = firstNonEmpty(raw.action, raw.status);
  const opponentName = firstNonEmpty(raw.opponentName, raw.opponent_name);
  const referenceNumber = firstNonEmpty(raw.referenceNumber, raw.reference_number);
  const amountText = firstNonEmpty(raw.amountText, raw.amount_text);
  const id = String(raw.id || raw.uuid || deterministicId('exec', [type, caseNo, date, client]));

  return {
    ...raw,
    ...m.meshMeta,
    id,
    uuid: String(raw.uuid || raw.record_uuid || id),
    type,
    caseNo,
    client,
    expertName: assignee,
    caseType: subType,
    subType,
    sub_type: subType,
    date,
    court: authority,
    action,
    category,
    case_number: caseNo,
    client_name: client,
    opponentName,
    opponent_name: opponentName,
    authorityName: authority,
    authority_name: authority,
    assigneeName: assignee,
    assignee_name: assignee,
    referenceNumber,
    reference_number: referenceNumber,
    amountText,
    amount_text: amountText,
    due_date: date,
    status: action || ANDROID_DEFAULT_STATUS_FOR[category] || '',
    notes: String(raw.notes ?? ''),
    device_type: m.deviceType,
    device_name: m.deviceName,
    created_by: m.createdBy,
    created_at: raw.created_at ? toIsoTimestamp(raw.created_at) : m.updatedIso,
    updated_at: m.updatedIso,
    updatedAt: m.updatedMs,
    isDeleted: m.isDeleted,
  };
}

const BORROW_ACTIVE = 'قيد الإعارة';
const BORROW_RETURNED = 'تم الاسترداد';
const ANDROID_LOANED = 'معار حالياً';

export function normalizeBorrowRecord(raw: any, sourceHint?: 'mobile' | 'desktop'): (BorrowItem & Record<string, any>) | null {
  raw = expandSyncExtraFields(raw);
  if (!raw || typeof raw !== 'object') return null;
  const itemType = firstNonEmpty(raw.item_type, raw.itemType) || 'توكيل رسمي';
  const poaNumber = firstNonEmpty(raw.poa_number, raw.poaNumber);
  const doc =
    firstNonEmpty(raw.doc, raw.item_title, raw.itemTitle) ||
    (raw.item_type || raw.itemType ? `${itemType}${poaNumber ? ` ${poaNumber}` : ''}` : '');
  const client = firstNonEmpty(raw.client, raw.client_name, raw.clientName);
  const person = firstNonEmpty(raw.person, raw.borrower_name, raw.borrowerName);
  if (!raw.id && !doc && !person && !client) return null;

  const m = commonSyncMeta(raw, sourceHint, ['borrower_name', 'item_type', 'item_title', 'loan_date']);
  const phone = firstNonEmpty(raw.phone, raw.borrower_phone, raw.borrowerPhone);
  const date = firstNonEmpty(raw.date, raw.loan_date, raw.loanDate);
  const returnDate = firstNonEmpty(raw.returnDate, raw.expected_return_date, raw.expectedReturnDate);
  let returnedDate = firstNonEmpty(raw.returned_date, raw.returnedDate);

  const rawStatus = String(raw.status || '').trim();
  let loanStatus = firstNonEmpty(raw.loan_status, raw.loanStatus);
  let returned = false;
  if (rawStatus === BORROW_ACTIVE) {
    returned = false;
    if (!loanStatus || loanStatus === BORROW_RETURNED) loanStatus = ANDROID_LOANED;
  } else if (rawStatus === BORROW_RETURNED) {
    returned = true;
    loanStatus = BORROW_RETURNED;
  } else if (rawStatus) {
    returned = false;
    loanStatus = rawStatus;
  } else {
    returned = loanStatus === BORROW_RETURNED || Boolean(returnedDate);
    if (!loanStatus) loanStatus = returned ? BORROW_RETURNED : ANDROID_LOANED;
  }
  if (returned && !returnedDate) returnedDate = m.updatedIso.slice(0, 10);
  if (!returned) returnedDate = '';

  const id = String(raw.id || raw.uuid || deterministicId('borrow', [doc, person, date]));
  return {
    ...raw,
    ...m.meshMeta,
    id,
    uuid: String(raw.uuid || raw.record_uuid || id),
    doc,
    client,
    person,
    phone,
    date,
    returnDate,
    status: returned ? BORROW_RETURNED : loanStatus || BORROW_ACTIVE,
    loan_status: loanStatus,
    notes: String(raw.notes ?? ''),
    item_type: itemType,
    itemType,
    item_title: doc,
    itemTitle: doc,
    poa_number: poaNumber,
    poaNumber,
    client_name: client,
    borrower_name: person,
    borrower_phone: phone,
    loan_date: date,
    expected_return_date: returnDate,
    returned_date: returnedDate,
    returnedDate,
    device_type: m.deviceType,
    device_name: m.deviceName,
    created_by: m.createdBy,
    created_at: raw.created_at ? toIsoTimestamp(raw.created_at) : m.updatedIso,
    updated_at: m.updatedIso,
    updatedAt: m.updatedMs,
    isDeleted: m.isDeleted,
  };
}

const NOTE_CATEGORIES = ['ملاحظة عامة', 'مذكرة دفاع', 'تكليف إجرائي', 'استفسار موكل', 'جلسة تحقيق', 'مستند مطلوب'];

export function normalizeNoteRecord(raw: any, sourceHint?: 'mobile' | 'desktop'): (NoteItem & Record<string, any>) | null {
  raw = expandSyncExtraFields(raw);
  if (!raw || typeof raw !== 'object') return null;
  const title = String(raw.title ?? '').trim();
  const content = String(raw.content ?? raw.body ?? raw.text ?? (typeof raw.notes === 'string' ? raw.notes : '') ?? '');
  if (!raw.id && !title && !content.trim()) return null;

  const m = commonSyncMeta(raw, sourceHint, ['source_section', 'attach_to_desktop_notebook', 'notebook_target', 'is_pinned']);
  const caseId = firstNonEmpty(raw.caseId, raw.case_id);
  const caseNo = firstNonEmpty(raw.caseNo, raw.case_number, raw.caseNumber);
  const clientName = firstNonEmpty(raw.clientName, raw.client_name);
  const isPinned = Boolean(raw.isPinned ?? raw.is_pinned ?? false);
  const attachToDesktopNotebook = raw.attachToDesktopNotebook ?? raw.attach_to_desktop_notebook ?? true;
  const sourceSection = firstNonEmpty(raw.source_section, raw.sourceSection) || 'مفكرة حرة';
  const sourceRecordId = firstNonEmpty(raw.source_record_id, raw.sourceRecordId);
  const createdRaw = raw.created_at || raw.created_date || raw.createdDate;
  const createdIso = createdRaw ? toIsoTimestamp(createdRaw) : m.updatedIso;
  const id = String(raw.id || raw.uuid || deterministicId('note', [title, content.slice(0, 40), caseNo]));

  const out: any = {
    ...raw,
    ...m.meshMeta,
    id,
    uuid: String(raw.uuid || raw.record_uuid || id),
    title: title || content.trim().slice(0, 40) || 'ملاحظة',
    content,
    caseId,
    caseNo,
    clientName,
    court: String(raw.court ?? ''),
    category: NOTE_CATEGORIES.includes(raw.category) ? raw.category : 'ملاحظة عامة',
    color: raw.color || 'amber',
    isPinned,
    case_id: caseId,
    case_number: caseNo,
    client_name: clientName,
    is_pinned: isPinned,
    source_section: sourceSection,
    sourceSection,
    source_record_id: sourceRecordId,
    sourceRecordId,
    attach_to_desktop_notebook: Boolean(attachToDesktopNotebook),
    attachToDesktopNotebook: Boolean(attachToDesktopNotebook),
    notebook_target: attachToDesktopNotebook ? 'desktop_notebook' : '',
    created_date: firstNonEmpty(raw.created_date, raw.createdDate) || createdIso.slice(0, 10),
    device_type: m.deviceType,
    device_name: m.deviceName,
    created_by: m.createdBy,
    created_at: createdIso,
    updated_at: m.updatedIso,
    updatedAt: m.updatedMs,
    isDeleted: m.isDeleted,
  };
  if (typeof out.notes === 'string') delete out.notes;
  return out;
}

export function normalizeAudioNoteRecord(raw: any, sourceHint?: 'mobile' | 'desktop'): (AudioNoteItem & Record<string, any>) | null {
  raw = expandSyncExtraFields(raw);
  if (!raw || typeof raw !== 'object') return null;
  if (!raw.id && !raw.uuid && !raw.title && !raw.file_path && !raw.filePath) return null;
  const m = commonSyncMeta(raw, sourceHint, ['note_type', 'duration_seconds', 'recorded_at']);
  const id = String(raw.id || raw.uuid || deterministicId('audio', [raw.title, raw.recorded_at, raw.file_path || raw.filePath]));
  const rawFileUrl = String(raw.file_url || raw.fileUrl || '');
  const dataUrlMatch = /^data:([^;,]+);base64,([\s\S]*)$/i.exec(rawFileUrl);
  const filePath = String(raw.file_path ?? raw.filePath ?? rawFileUrl ?? '');
  const compressed = String(raw.compressed_base64 ?? raw.compressedBase64 ?? dataUrlMatch?.[2] ?? '');
  const mimeType = String(
    raw.mime_type ||
      raw.mimeType ||
      dataUrlMatch?.[1] ||
      (filePath.endsWith('.mp3') ? 'audio/mpeg' : filePath.endsWith('.wav') ? 'audio/wav' : 'audio/mp4')
  );
  const previewUrl = compressed ? `data:${mimeType};base64,${compressed}` : rawFileUrl;
  const caseId = firstNonEmpty(raw.caseId, raw.case_id);
  const caseNumber = firstNonEmpty(raw.caseNumber, raw.case_number, raw.caseNo, raw.case_no);
  const noteType = firstNonEmpty(raw.noteType, raw.note_type) || 'أقوال شاهد';
  const durationSeconds = Number(raw.durationSeconds ?? raw.duration_seconds) || 0;
  const fileSizeBytes = Number(raw.fileSizeBytes ?? raw.file_size_bytes) || 0;
  const recordedAt = firstNonEmpty(raw.recordedAt, raw.recorded_at) || m.updatedIso;

  return {
    ...raw,
    ...m.meshMeta,
    id,
    uuid: String(raw.uuid || raw.record_uuid || id),
    caseId,
    case_id: caseId,
    caseNumber,
    case_number: caseNumber,
    title: String(raw.title || 'تسجيل صوتي'),
    noteType,
    note_type: noteType,
    filePath,
    file_path: filePath,
    file_url: previewUrl || filePath,
    mime_type: mimeType,
    compressed_base64: compressed,
    durationSeconds,
    duration_seconds: durationSeconds,
    fileSizeBytes,
    file_size_bytes: fileSizeBytes,
    recordedAt,
    recorded_at: recordedAt,
    notes: String(raw.notes ?? ''),
    device_type: m.deviceType,
    device_name: m.deviceName,
    created_by: m.createdBy,
    created_at: raw.created_at ? toIsoTimestamp(raw.created_at) : m.updatedIso,
    updated_at: m.updatedIso,
    updatedAt: m.updatedMs,
    isDeleted: m.isDeleted,
  };
}

export function normalizeFieldExpenseRecord(
  raw: any,
  sourceHint?: 'mobile' | 'desktop',
  options: { forceExpense?: boolean } = {}
): (FinanceTransaction & Record<string, any>) | null {
  raw = expandSyncExtraFields(raw);
  if (!raw || typeof raw !== 'object') return null;
  const fromMobile =
    sourceHint === 'mobile' || raw.device_type === 'mobile' || raw.receipt_no !== undefined || raw.is_settled !== undefined;
  const id = String(raw.id || raw.uuid || '').trim() || deterministicId('exp', [raw.description, raw.amount, raw.date, raw.category]);
  const updatedMs = toEpochMs(raw.updatedAt ?? raw.updated_at, Date.now());
  const updatedIso = toIsoTimestamp(updatedMs);
  const isDeleted = Boolean(raw.isDeleted ?? raw.is_deleted ?? raw.deleted ?? false);
  const category = String(raw.category || 'أخرى').trim() || 'أخرى';
  const amountNum = Number(raw.amount);
  const amount = Number.isFinite(amountNum) ? amountNum : 0;
  const date = String(raw.date || updatedIso.slice(0, 10)).slice(0, 10);
  const description = String(raw.description || '').trim();
  const notes = String(raw.notes || '').trim();
  const receiptNo = firstNonEmpty(raw.receiptNo, raw.receipt_no);
  const paymentMethod = (firstNonEmpty(raw.paymentMethod, raw.payment_method) || 'نقداً') as FinanceTransaction['paymentMethod'];
  const isSettled = Boolean(raw.isSettled ?? raw.is_settled ?? false);
  const meshMeta = extractMeshMeta(raw, 'approved');
  const clientId = firstNonEmpty(raw.clientId, raw.client_id) || undefined;
  const clientName = String(firstNonEmpty(raw.clientName, raw.client_name) || '');
  const caseId = firstNonEmpty(raw.caseId, raw.case_id) || undefined;
  const caseNo = String(firstNonEmpty(raw.caseNo, raw.case_no, raw.caseNumber, raw.case_number) || '');

  return {
    ...raw,
    ...meshMeta,
    id,
    uuid: String(raw.uuid || raw.record_uuid || id),
    office_id: String(raw.office_id || raw.officeId || 'office_main'),
    lawyer_id: String(raw.lawyer_id || raw.lawyerId || meshMeta.lawyer_id || ''),
    device_id: String(raw.device_id || raw.deviceId || meshMeta.submitted_device_id || ''),
    // النوع مايتفرضش على صف مالية جاي من المكتب: المكتب هو السلطة وهو بيبعت
    // النوع بنفسه. الفرض بيحصل بس للمصروف الميداني، لأنه مصروف بتعريفه.
    // ولو مفيش نوع أصلاً، بنسيبه فاضي عشان الاتجاه يعلّمه «غير مصنّف» ويتقال
    // في تقرير المزامنة — بدل ما يتحول مصروف في السكوت.
    type: options.forceExpense ? 'expense' : (raw.type === 'income' || raw.type === 'expense' ? raw.type : ''),
    // المصروف الميداني بيتعلّم scope=field، وده اللي بيخلي الاتجاه مصروف دايمًا
    // حتى لو جاله تصنيف أتعاب بالغلط.
    scope: options.forceExpense ? 'field' : (raw.scope || undefined),
    category,
    amount,
    date,
    description,
    notes,
    receiptNo,
    receipt_no: receiptNo,
    paymentMethod,
    payment_method: paymentMethod,
    isSettled,
    is_settled: isSettled,
    clientId: clientId || '',
    client_id: clientId || null,
    clientName,
    client_name: clientName,
    caseId: caseId || '',
    case_id: caseId || null,
    caseNo,
    case_no: caseNo,
    device_type: raw.device_type === 'mobile' || raw.device_type === 'desktop' ? raw.device_type : (fromMobile ? 'mobile' : 'desktop'),
    device_name: raw.device_name || (fromMobile ? (meshMeta.submitted_by_lawyer_name || 'تطبيق الأندرويد') : 'كمبيوتر المكتب الرئيسي'),
    created_by:
      raw.created_by ||
      (fromMobile ? meshMeta.submitted_by_lawyer_name || raw.device_name || 'تطبيق الأندرويد' : 'كمبيوتر المكتب الرئيسي'),
    created_at: raw.created_at ? toIsoTimestamp(raw.created_at) : updatedIso,
    updated_at: updatedIso,
    updatedAt: updatedMs,
    isDeleted,
  };
}

export function normalizeReviewCaseRecord(raw: any, sourceHint?: 'mobile' | 'desktop'): (ReviewCaseItem & Record<string, any>) | null {
  if (!raw || typeof raw !== 'object') return null;
  const caseNo = String(firstNonEmpty(raw.caseNo, raw.case_number, raw.no) || '').trim();
  const clientName = String(firstNonEmpty(raw.clientName, raw.client_name, raw.client) || '').trim();
  const caseId = String(firstNonEmpty(raw.caseId, raw.case_id) || '').trim();
  if (!raw.id && !caseNo && !caseId) return null;
  const m = commonSyncMeta(raw, sourceHint, []);
  const id = String(raw.id || deterministicId('rev', [caseId || caseNo, clientName]));
  return {
    ...raw,
    ...m.meshMeta,
    id,
    caseId,
    caseNo: caseNo || 'غير محدد',
    clientName: clientName || 'غير محدد',
    court: String(raw.court || ''),
    caseType: String(raw.caseType || ''),
    requiredAction: String(raw.requiredAction ?? raw.required_action ?? ''),
    decision: String(raw.decision ?? ''),
    device_type: m.deviceType,
    device_name: m.deviceName,
    created_at: raw.created_at ? toIsoTimestamp(raw.created_at) : m.updatedIso,
    updated_at: m.updatedIso,
    updatedAt: m.updatedMs,
    isDeleted: m.isDeleted,
  };
}

const ANDROID_WIRE_FIELDS = new Set([
  'id', 'uuid', 'record_uuid', 'office_id', 'lawyer_id', 'device_id', 'updated_at', 'updated_at_iso', 'updatedAt',
  'created_at', 'createdAt', 'created_date', 'is_deleted', 'isDeleted', 'deleted', 'deleted_at', 'sync_status',
  'case_id', 'caseId', 'case_number', 'caseNumber', 'case_no', 'caseNo', 'client_id', 'clientId', 'client_name', 'clientName',
  'name', 'phone', 'email', 'national_id', 'nationalId', 'power_of_attorney', 'powerOfAttorney', 'opponent_name', 'opponentName',
  'address', 'status', 'notes', 'year', 'court_name', 'courtName', 'circuit_name', 'circuitName', 'client_capacity',
  'opponent_capacity', 'subject', 'next_session_date', 'session_date', 'sessionDate', 'requirements', 'decision_text',
  'appealNo', 'appealCourt', 'appealChamber', 'appealDate', 'appealClientRole', 'appealOpponentRole', 'dir', 'clients', 'opponents',
  'finalRuling', 'final_ruling', 'isArchived', 'is_archived', 'litigationDegree', 'litigation_degree', 'caseType', 'case_type',
  'action', 'decision', 'type', 'category', 'amount', 'date', 'description', 'receiptNo', 'receipt_no', 'paymentMethod', 'payment_method',
  'is_settled', 'isSettled', 'expertName', 'expert_name',
  'title', 'content', 'source_section', 'sourceSection', 'source_record_id', 'sourceRecordId', 'color',
  'court', 'is_pinned', 'isPinned', 'attach_to_desktop_notebook', 'attachToDesktopNotebook', 'notebook_target',
  'doc_type', 'docType', 'document_scope', 'documentScope', 'document_category', 'documentCategory', 'scanner_source', 'scannerSource',
  'extracted_text', 'extractedText', 'uploaded_by', 'uploadedBy', 'drive_file_id', 'driveFileId', 'conflict_copy_of', 'conflictCopyOf',
  'mime_type', 'mimeType', 'file_path', 'filePath', 'uri_string', 'uriString', 'file_url', 'fileUrl', 'compressed_base64', 'compressedBase64',
  'file_size_bytes', 'fileSizeBytes', 'date_added', 'dateAdded', 'note_type', 'noteType', 'duration_seconds', 'durationSeconds',
  'recorded_at', 'recordedAt', 'sub_type', 'subType', 'authority_name', 'authorityName', 'reference_number', 'referenceNumber',
  'assignee_name', 'assigneeName', 'due_date', 'dueDate', 'amount_text', 'amountText', 'item_type', 'itemType', 'item_title',
  'itemTitle', 'poa_number', 'poaNumber', 'borrower_name', 'borrowerName', 'borrower_phone', 'borrowerPhone',
  'loan_date', 'loanDate', 'expected_return_date', 'expectedReturnDate', 'returned_date', 'returnedDate',
  'file_transfer_id', 'file_sha256', 'file_chunk_size', 'file_chunk_count', 'file_name',
]);

export function toAndroidWire(entity: string, rec: any): any {
  if (!rec || typeof rec !== 'object') return rec;
  const extraFields: Record<string, any> = {
    ...(rec.extra_fields && typeof rec.extra_fields === 'object' ? rec.extra_fields : {}),
  };
  for (const key of ANDROID_WIRE_FIELDS) delete extraFields[key];
  delete extraFields._pending_transfer_base64;
  delete extraFields.syncWithMobile;
  for (const [key, value] of Object.entries(rec)) {
    if (key !== 'extra_fields' && key !== '_pending_transfer_base64' && key !== 'syncWithMobile' && !ANDROID_WIRE_FIELDS.has(key)) {
      extraFields[key] = value;
    }
  }
  const out: Record<string, any> = {
    ...rec,
    uuid: rec.uuid || rec.record_uuid || rec.id,
    extra_fields: extraFields,
  };
  if (entity === 'borrow') {
    out.status = rec.loan_status || (rec.status === BORROW_RETURNED ? BORROW_RETURNED : ANDROID_LOANED);
  }
  if (entity === 'field_expense') {
    out.type = 'expense';
    out.clientId = rec.clientId || null;
    out.clientName = rec.clientName || '';
    out.caseId = rec.caseId || null;
    out.caseNo = rec.caseNo || '';
    out.receiptNo = rec.receiptNo || rec.receipt_no || '';
    out.paymentMethod = rec.paymentMethod || rec.payment_method || 'نقداً';
    out.is_settled = Boolean(rec.isSettled ?? rec.is_settled ?? false);
  }
  return out;
}

export function sortByUpdatedDesc<T extends { updated_at?: string; updatedAt?: number | string }>(list: T[]): T[] {
  return [...list].sort(
    (a, b) => toEpochMs(b?.updatedAt ?? b?.updated_at, 0) - toEpochMs(a?.updatedAt ?? a?.updated_at, 0)
  );
}

export function sortSessionsByDateDesc<T extends { date?: string; updated_at?: string; updatedAt?: number | string }>(list: T[]): T[] {
  return [...list].sort((a, b) => {
    const dA = String(a?.date || '');
    const dB = String(b?.date || '');
    if (dA !== dB) return dB.localeCompare(dA);
    return toEpochMs(b?.updatedAt ?? b?.updated_at, 0) - toEpochMs(a?.updatedAt ?? a?.updated_at, 0);
  });
}

export function mergeSortedLists<T extends { id: string; updated_at?: string; updatedAt?: number | string; isDeleted?: boolean }>(
  existing: T[],
  incoming: any[],
  normalizer: (raw: any) => T | null,
  sorter: (list: T[]) => T[] = sortByUpdatedDesc
): { merged: T[]; addedCount: number; updatedCount: number; hasChanges: boolean } {
  const map = new Map<string, T>();
  existing.forEach((item) => {
    if (item && item.id) {
      map.set(item.id, item);
    }
  });

  let addedCount = 0;
  let updatedCount = 0;

  if (Array.isArray(incoming)) {
    for (const raw of incoming) {
      const normalized = normalizer(raw);
      if (!normalized || !normalized.id) continue;

      const prev = map.get(normalized.id);
      if (normalized.isDeleted) {
        if (prev) {
          const prevMs = toEpochMs(prev.updatedAt ?? prev.updated_at, 0);
          const nextMs = toEpochMs(normalized.updatedAt ?? normalized.updated_at, 0);
          if (nextMs >= prevMs) {
            map.delete(normalized.id);
            updatedCount++;
          }
        }
        continue;
      }

      if (!prev) {
        map.set(normalized.id, normalized);
        addedCount++;
      } else {
        const prevMs = toEpochMs(prev.updatedAt ?? prev.updated_at, 0);
        const nextMs = toEpochMs(normalized.updatedAt ?? normalized.updated_at, 0);
        if (nextMs > prevMs) {
          map.set(normalized.id, { ...prev, ...normalized });
          updatedCount++;
        }
      }
    }
  }

  return {
    merged: sorter(Array.from(map.values())),
    addedCount,
    updatedCount,
    hasChanges: addedCount > 0 || updatedCount > 0,
  };
}
