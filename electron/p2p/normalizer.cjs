/**
 * ==============================================================================
 * LegalAI Pro - Unified Android <-> Desktop Data Normalizer & Sorting Engine (CJS)
 * ==============================================================================
 * Ensures records received from Android companion app (snake_case & epoch ms)
 * and Desktop Electron/React (camelCase/short keys & ISO timestamps) are cleanly
 * normalized, deduplicated, enriched, merged (Last-Write-Wins), and sorted.
 * ==============================================================================
 */

const DEFAULT_CLIENTS_BASE = 'C:\\المكتب القانوني\\الموكلين';

function toEpochMs(val, fallback = 0) {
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

function toIsoTimestamp(val) {
  const ms = toEpochMs(val, Date.now());
  return new Date(ms).toISOString();
}

function deterministicId(prefix, parts = []) {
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

function recordFingerprint(entityType, rec) {
  if (!rec || typeof rec !== 'object') return '';
  if (entityType === 'client') {
    return JSON.stringify([
      String(rec.name || rec.client_name || '').trim(),
      String(rec.phone || '').trim(),
      String(rec.national || rec.national_id || '').trim(),
      String(rec.opponent_name || rec.opp || '').trim(),
      String(rec.address || '').trim(),
      String(rec.poa || '').trim(),
      String(rec.status || 'active').trim(),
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
    ]);
  }
  if (entityType === 'session') {
    return JSON.stringify([
      String(rec.no || rec.case_number || '').trim(),
      String(rec.date || rec.session_date || '').trim(),
      String(rec.court || rec.court_name || '').trim(),
      String(rec.chamber || rec.circuit_name || '').trim(),
      String(rec.caseType || rec.case_type || '').trim(),
      String(rec.action || rec.requirements || '').trim(),
      String(rec.decision || rec.decision_text || '').trim(),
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
    ]);
  }
  if (entityType === 'execution') {
    return JSON.stringify([
      String(rec.type || rec.category || '').trim(),
      String(rec.caseNo || rec.case_number || '').trim(),
      String(rec.client || rec.client_name || '').trim(),
      String(rec.expertName || rec.assignee_name || '').trim(),
      String(rec.caseType || rec.sub_type || '').trim(),
      String(rec.date || rec.due_date || '').trim(),
      String(rec.court || rec.authority_name || '').trim(),
      String(rec.action || rec.status || '').trim(),
      String(rec.reference_number || '').trim(),
      String(rec.amount_text || '').trim(),
      String(rec.notes || '').trim(),
    ]);
  }
  if (entityType === 'borrow') {
    return JSON.stringify([
      String(rec.doc || rec.item_title || '').trim(),
      String(rec.client || rec.client_name || '').trim(),
      String(rec.person || rec.borrower_name || '').trim(),
      String(rec.phone || rec.borrower_phone || '').trim(),
      String(rec.date || rec.loan_date || '').trim(),
      String(rec.returnDate || rec.expected_return_date || '').trim(),
      String(rec.loan_status || rec.status || '').trim(),
      String(rec.notes || '').trim(),
    ]);
  }
  if (entityType === 'note') {
    return JSON.stringify([
      String(rec.title || '').trim(),
      String(rec.content ?? '').trim(),
      String(rec.caseNo || rec.case_number || '').trim(),
      String(rec.clientName || rec.client_name || '').trim(),
      Boolean(rec.isPinned ?? rec.is_pinned),
    ]);
  }
  if (entityType === 'audio_note') {
    return JSON.stringify([
      String(rec.title || '').trim(),
      String(rec.case_number || rec.caseNumber || '').trim(),
      String(rec.note_type || rec.noteType || '').trim(),
      String(rec.file_path || '').trim(),
      String(rec.notes || '').trim(),
    ]);
  }
  if (entityType === 'field_expense' || entityType === 'expense') {
    return JSON.stringify([
      String(rec.category || '').trim(),
      Number(rec.amount) || 0,
      String(rec.date || '').trim(),
      String(rec.description || '').trim(),
      String(rec.receiptNo || rec.receipt_no || '').trim(),
      String(rec.paymentMethod || rec.payment_method || '').trim(),
      Boolean(rec.isSettled ?? rec.is_settled),
    ]);
  }
  return JSON.stringify(rec);
}

function isFromAndroidPayload(raw, sourceHint) {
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

function extractMeshMeta(raw = {}, defaultStatus = 'approved') {
  const approvalStatus = String(raw.approval_status || raw.approvalStatus || defaultStatus).trim();
  const submittedByLawyerId = String(
    raw.submitted_by_lawyer_id || raw.lawyer_id || raw.lawyerId || ''
  ).trim();
  const submittedByLawyerName = String(
    raw.submitted_by_lawyer_name || raw.lawyer_name || raw.lawyerName || ''
  ).trim();
  const submittedDeviceId = String(
    raw.submitted_device_id || raw.device_id || raw.deviceId || ''
  ).trim();
  return {
    approval_status: approvalStatus,
    lawyer_id: submittedByLawyerId || undefined,
    submitted_by_lawyer_id: submittedByLawyerId || undefined,
    submitted_by_lawyer_name: submittedByLawyerName || undefined,
    submitted_device_id: submittedDeviceId || undefined,
    reviewed_at: raw.reviewed_at || undefined,
    rejection_reason: raw.rejection_reason || undefined,
  };
}

function firstNonEmpty(...vals) {
  for (const v of vals) {
    if (v === null || v === undefined) continue;
    const t = String(v).trim();
    if (t) return t;
  }
  return '';
}

function expandSyncExtraFields(raw) {
  if (!raw || typeof raw !== 'object' || !raw.extra_fields || typeof raw.extra_fields !== 'object') return raw;
  const expanded = { ...raw.extra_fields, ...raw };
  delete expanded.extra_fields;
  return expanded;
}

function normalizeClientRecord(raw, sourceHint) {
  raw = expandSyncExtraFields(raw);
  if (!raw || typeof raw !== 'object') return null;
  const name = String(raw.name || raw.client_name || raw.full_name || '').trim();
  if (!name && !raw.id) return null;

  const fromMobile = isFromAndroidPayload(raw, sourceHint);
  const resolvedName = name || 'موكل بدون اسم';
  const national = String(raw.national ?? raw.national_id ?? raw.nationalId ?? '').trim();
  const phone = String(raw.phone ?? raw.mobile ?? raw.telephone ?? '').trim();
  const address = String(raw.address ?? '').trim();
  const poa = firstNonEmpty(raw.poa, raw.poa_number, raw.power_of_attorney, raw.powerOfAttorney);
  const opp = String(raw.opponent_name ?? raw.opp ?? '').trim();
  const folderPath = String(raw.folder_path || '').trim() || `${DEFAULT_CLIENTS_BASE}\\${resolvedName}`;
  const updatedMs = toEpochMs(raw.updatedAt ?? raw.updated_at, Date.now());
  const updatedIso = toIsoTimestamp(updatedMs);
  const createdIso = raw.created_at ? toIsoTimestamp(raw.created_at) : updatedIso;
  const isDeleted = Boolean(raw.isDeleted ?? raw.is_deleted ?? false);
  const deviceType = raw.device_type === 'mobile' || raw.device_type === 'desktop'
    ? raw.device_type
    : (fromMobile ? 'mobile' : 'desktop');
  const meshMeta = extractMeshMeta(raw, 'approved');

  const resolvedEmail = String(raw.email ?? '').trim();
  const resolvedNotes = String(raw.notes ?? '').trim();
  const resolvedStatus = String(raw.status ?? '').trim() || 'نشط';

  return {
    ...raw,
    ...meshMeta,
    id: String(raw.id || raw.uuid || deterministicId('cli', [resolvedName, national, phone])),
    uuid: String(raw.uuid || raw.record_uuid || raw.id || deterministicId('cli', [resolvedName, national, phone])),
    name: resolvedName,
    client_name: resolvedName,
    phone,
    national,
    national_id: national,
    poa,
    power_of_attorney: poa,
    opponent_name: opp,
    address,
    email: resolvedEmail,
    notes: resolvedNotes,
    folder_path: folderPath,
    status: resolvedStatus,
    device_type: deviceType,
    created_by: raw.created_by || (deviceType === 'mobile' ? (meshMeta.submitted_by_lawyer_name || raw.device_name || 'تطبيق الأندرويد') : 'كمبيوتر المكتب الرئيسي'),
    created_at: createdIso,
    updated_at: updatedIso,
    updatedAt: updatedMs,
    isDeleted,
  };
}

function normalizeCaseRecord(raw, sourceHint) {
  raw = expandSyncExtraFields(raw);
  if (!raw || typeof raw !== 'object') return null;
  const rawCaseNum = String(raw.case_number ?? raw.caseNumber ?? '').trim();
  const rawNo = String(raw.no ?? '').trim();
  const year = String(raw.year ?? '').trim();

  if (!rawNo && !rawCaseNum && !raw.id) return null;

  const fromMobile = isFromAndroidPayload(raw, sourceHint);
  const displayNo = rawNo || (year && rawCaseNum && !rawCaseNum.includes(year) ? `${rawCaseNum} لسنة ${year}` : rawCaseNum);
  const caseNumber = rawCaseNum || rawNo;

  const normalizedClients = Array.isArray(raw.clients)
    ? raw.clients
        .map((p) => ({
          ...(p && p.id ? { id: String(p.id) } : {}),
          name: String((p && p.name) || '').trim(),
          ...(p && p.role ? { role: String(p.role).trim() } : {}),
        }))
        .filter((p) => p.name.length > 0)
    : undefined;
  const normalizedOpponents = Array.isArray(raw.opponents)
    ? raw.opponents
        .map((p) => ({
          ...(p && p.id ? { id: String(p.id) } : {}),
          name: String((p && p.name) || '').trim(),
          ...(p && p.role ? { role: String(p.role).trim() } : {}),
        }))
        .filter((p) => p.name.length > 0)
    : undefined;

  const client =
    String(raw.client ?? raw.client_name ?? raw.clientName ?? '').trim() ||
    (normalizedClients && normalizedClients.length ? normalizedClients.map((c) => c.name).join('، ') : '');
  const opp =
    String(raw.opp ?? raw.opponent_name ?? raw.opponentName ?? '').trim() ||
    (normalizedOpponents && normalizedOpponents.length ? normalizedOpponents.map((o) => o.name).join('، ') : '');
  const clientRole =
    String(raw.clientRole ?? raw.client_role ?? (normalizedClients && normalizedClients[0] && normalizedClients[0].role) ?? '').trim() || undefined;
  const opponentRole =
    String(raw.opponentRole ?? raw.opponent_role ?? (normalizedOpponents && normalizedOpponents[0] && normalizedOpponents[0].role) ?? '').trim() || undefined;

  const sub = String(raw.sub ?? raw.subject ?? raw.case_type ?? raw.notes ?? '').trim();
  const court = String(raw.court ?? raw.court_name ?? raw.courtName ?? '').trim();
  const chamber = String(raw.chamber ?? raw.circle ?? raw.circuit_name ?? '').trim();
  const appealNo = String(raw.appealNo ?? raw.appeal_no ?? '').trim();
  const appealCourt = String(raw.appealCourt ?? raw.appeal_court ?? '').trim();
  const appealChamber = String(raw.appealChamber ?? raw.appeal_chamber ?? '').trim();
  const appealDate = String(raw.appealDate ?? raw.appeal_date ?? '').trim();
  const appealClientRole = String(raw.appealClientRole ?? raw.appeal_client_role ?? '').trim();
  const appealOpponentRole = String(raw.appealOpponentRole ?? raw.appeal_opponent_role ?? '').trim();
  const primaryClientForDir = ((normalizedClients && normalizedClients[0] && normalizedClients[0].name) || client).trim();
  const primaryOppForDir = ((normalizedOpponents && normalizedOpponents[0] && normalizedOpponents[0].name) || opp || 'ملف_الخصم').trim();
  const caseNoForDir = (displayNo || caseNumber).trim();
  const dir =
    String(raw.dir || '').trim() ||
    (primaryClientForDir
      ? `${DEFAULT_CLIENTS_BASE}\\${primaryClientForDir}\\${primaryOppForDir}${caseNoForDir ? `\\دعوى_${caseNoForDir}` : ''}`
      : '');
  const updatedMs = toEpochMs(raw.updatedAt ?? raw.updated_at, Date.now());
  const updatedIso = toIsoTimestamp(updatedMs);
  const createdIso = raw.created_at ? toIsoTimestamp(raw.created_at) : updatedIso;
  const isDeleted = Boolean(raw.isDeleted ?? raw.is_deleted ?? false);
  const deviceType = raw.device_type === 'mobile' || raw.device_type === 'desktop'
    ? raw.device_type
    : (fromMobile ? 'mobile' : 'desktop');
  const meshMeta = extractMeshMeta(raw, 'approved');

  const resolvedId = String(raw.id || raw.uuid || deterministicId('case', [caseNumber || displayNo, year, client, opp]));
  const finalRuling = String(raw.finalRuling ?? raw.final_ruling ?? '').trim();
  const isArchived = Boolean(raw.isArchived ?? raw.is_archived ?? false);
  const caseNotes = String(raw.notes ?? '').trim();

  return {
    ...raw,
    ...meshMeta,
    id: resolvedId,
    uuid: String(raw.uuid || raw.record_uuid || resolvedId),
    no: displayNo || caseNumber || resolvedId,
    case_number: caseNumber || displayNo,
    appealNo,
    appeal_no: appealNo,
    appealCourt,
    appeal_court: appealCourt,
    appealChamber,
    appeal_chamber: appealChamber,
    appealDate,
    appeal_date: appealDate,
    appealClientRole,
    appeal_client_role: appealClientRole,
    appealOpponentRole,
    appeal_opponent_role: appealOpponentRole,
    year,
    client,
    client_name: client,
    ...(clientRole ? { clientRole, client_capacity: clientRole } : {}),
    ...(normalizedClients && normalizedClients.length > 0 ? { clients: normalizedClients } : {}),
    opp,
    opponent_name: opp,
    ...(opponentRole ? { opponentRole, opponent_capacity: opponentRole } : {}),
    ...(normalizedOpponents && normalizedOpponents.length > 0 ? { opponents: normalizedOpponents } : {}),
    sub,
    subject: sub,
    court,
    court_name: court,
    chamber,
    circle: chamber,
    circuit_name: chamber,
    dir,
    finalRuling,
    final_ruling: finalRuling,
    isArchived,
    is_archived: isArchived,
    notes: caseNotes,
    status: raw.status || 'متداولة',
    next_session_date: String(raw.next_session_date ?? raw.nextSessionDate ?? '').trim(),
    device_type: deviceType,
    device_name: raw.device_name || (deviceType === 'mobile' ? 'تطبيق الأندرويد' : 'كمبيوتر المكتب الرئيسي'),
    created_by: raw.created_by || (deviceType === 'mobile' ? (meshMeta.submitted_by_lawyer_name || raw.device_name || 'تطبيق الأندرويد') : 'كمبيوتر المكتب الرئيسي'),
    created_at: createdIso,
    updated_at: updatedIso,
    updatedAt: updatedMs,
    isDeleted,
  };
}

function normalizeSessionRecord(raw, casesList = [], sourceHint) {
  raw = expandSyncExtraFields(raw);
  if (!raw || typeof raw !== 'object') return null;
  const no = String(raw.no ?? raw.case_number ?? raw.caseNo ?? raw.case_id ?? '').trim();
  const date = String(raw.date ?? raw.session_date ?? raw.hearing_date ?? raw.sessionDate ?? '').trim();
  if (!no && !date && !raw.id) return null;

  const fromMobile = isFromAndroidPayload(raw, sourceHint);
  const resolvedDate = date || new Date().toISOString().split('T')[0];

  // Match parent case to automatically enrich missing client/court on mobile sessions
  let matchedCase = null;
  const rawCaseId = String(raw.caseId ?? raw.case_id ?? '').trim();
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

  const rawDegree = String(raw.litigationDegree ?? raw.litigation_degree ?? '').trim();
  const matchedAppealNo = String((matchedCase && (matchedCase.appealNo || matchedCase.appeal_no)) || '').trim().toLowerCase();
  const resolvedDegree =
    rawDegree === 'appeal' ||
    (rawDegree !== 'first_instance' && matchedAppealNo && no.toLowerCase() === matchedAppealNo)
      ? 'appeal'
      : 'first_instance';
  const resolvedCaseId = rawCaseId || (matchedCase && matchedCase.id ? String(matchedCase.id) : '');

  const client = String(
    raw.client ?? raw.client_name ?? raw.clientName ?? matchedCase?.client ?? matchedCase?.client_name ?? ''
  ).trim();
  const court = String(
    raw.court ??
      raw.court_name ??
      raw.courtName ??
      (resolvedDegree === 'appeal' ? matchedCase?.appealCourt || matchedCase?.appeal_court : undefined) ??
      matchedCase?.court ??
      matchedCase?.court_name ??
      ''
  ).trim();
  const chamber = String(
    raw.chamber ??
      raw.circuit_name ??
      raw.circuit ??
      (resolvedDegree === 'appeal' ? matchedCase?.appealChamber || matchedCase?.appeal_chamber : undefined) ??
      matchedCase?.chamber ??
      ''
  ).trim();
  const caseType = String(
    raw.caseType ?? raw.case_type ?? matchedCase?.sub ?? matchedCase?.subject ?? ''
  ).trim();
  const decision = String(raw.decision ?? raw.decision_text ?? raw.decision_notes ?? '').trim();
  const action = String(
    raw.action ?? raw.requirements ?? raw.req ?? raw.decision_requirements ?? decision ?? ''
  ).trim();
  const updatedMs = toEpochMs(raw.updatedAt ?? raw.updated_at, Date.now());
  const updatedIso = toIsoTimestamp(updatedMs);
  const createdIso = raw.created_at ? toIsoTimestamp(raw.created_at) : updatedIso;
  const isDeleted = Boolean(raw.isDeleted ?? raw.is_deleted ?? false);
  const deviceType = raw.device_type === 'mobile' || raw.device_type === 'desktop'
    ? raw.device_type
    : (fromMobile ? 'mobile' : 'desktop');
  const meshMeta = extractMeshMeta(raw, 'approved');

  const resolvedId = String(raw.id || raw.uuid || deterministicId('sess', [no, resolvedDate, court]));
  const isArchived = Boolean(raw.isArchived ?? raw.is_archived ?? false);
  const sessionNotes = String(raw.notes ?? '').trim();

  return {
    ...raw,
    ...meshMeta,
    id: resolvedId,
    uuid: String(raw.uuid || raw.record_uuid || resolvedId),
    date: resolvedDate,
    session_date: resolvedDate,
    hearing_date: resolvedDate,
    no: no || matchedCase?.no || 'غير محدد',
    case_number: String(raw.case_number ?? no ?? ''),
    ...(resolvedCaseId ? { caseId: resolvedCaseId, case_id: resolvedCaseId } : {}),
    litigationDegree: resolvedDegree,
    litigation_degree: resolvedDegree,
    isArchived,
    is_archived: isArchived,
    client,
    client_name: client,
    court,
    court_name: court,
    chamber,
    circuit_name: chamber,
    caseType,
    case_type: caseType,
    action,
    requirements: String(raw.requirements ?? action),
    decision,
    decision_text: decision,
    notes: sessionNotes,
    status: raw.status || 'متداولة',
    device_type: deviceType,
    device_name: raw.device_name || (deviceType === 'mobile' ? 'تطبيق الأندرويد' : 'كمبيوتر المكتب الرئيسي'),
    created_by: raw.created_by || (deviceType === 'mobile' ? (meshMeta.submitted_by_lawyer_name || raw.device_name || 'تطبيق الأندرويد') : 'كمبيوتر المكتب الرئيسي'),
    created_at: createdIso,
    updated_at: updatedIso,
    updatedAt: updatedMs,
    isDeleted,
  };
}

function normalizeArchiveRecord(raw, sourceHint) {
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

function normalizeDocumentRecord(raw, sourceHint) {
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
  const previewUrl = compressedPayload
    ? `data:${fileMimeType};base64,${compressedPayload}`
    : '';
  const clientName = String(raw.client_name || raw.clientName || '');
  const caseNo = String(raw.case_no ?? raw.case_number ?? raw.caseNumber ?? '');
  const documentScope = String(raw.document_scope || raw.documentScope || raw.scope || (caseNo || raw.case_id || raw.caseId ? 'case' : 'client'));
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
    device_type: raw.device_type || (fromMobile ? 'mobile' : 'desktop'),
    created_at: raw.created_at ? toIsoTimestamp(raw.created_at) : updatedIso,
    updated_at: updatedIso,
    updatedAt: updatedMs,
    isDeleted,
  };
}


// ============================================================================
// Android <-> Desktop: Execution / Notices / Experts, Document Loans, Notebook
// Notes and Audio Notes.
//
// Canonical stored shape = the Desktop React shape (src/types.ts) PLUS the
// Android snake_case keys, so a single record can be read by both apps.
// Desktop (short) keys win when present: the desktop UI edits those keys.
// ============================================================================

const EXEC_TYPE_NOTICE = 'إعلان قضائي';
const EXEC_TYPE_EXECUTION = 'صيغة تنفيذية / توكيل';
const EXEC_TYPE_EXPERT = 'جلسة خبراء';
const EXEC_TYPE_SALE = 'جلسة بيوع عقارية';
const EXEC_TYPES = [EXEC_TYPE_NOTICE, EXEC_TYPE_EXECUTION, EXEC_TYPE_EXPERT, EXEC_TYPE_SALE];

const ANDROID_CAT_NOTICE = 'إعلان';
const ANDROID_CAT_EXECUTION = 'تنفيذ';
const ANDROID_CAT_EXPERT = 'خبراء';

const ANDROID_DEFAULT_SUBTYPE = {
  [ANDROID_CAT_NOTICE]: 'صحيفة دعوى',
  [ANDROID_CAT_EXECUTION]: 'تنفيذ حكم',
  [ANDROID_CAT_EXPERT]: 'مأمورية خبير',
};

function androidCategoryToExecType(category, subType) {
  const cat = String(category || '').trim();
  const sub = String(subType || '').trim();
  if (cat === ANDROID_CAT_EXPERT) return EXEC_TYPE_EXPERT;
  if (cat === ANDROID_CAT_EXECUTION) return sub.includes('بيوع') ? EXEC_TYPE_SALE : EXEC_TYPE_EXECUTION;
  return EXEC_TYPE_NOTICE;
}

function execTypeToAndroidCategory(type) {
  if (type === EXEC_TYPE_EXPERT) return ANDROID_CAT_EXPERT;
  if (type === EXEC_TYPE_EXECUTION || type === EXEC_TYPE_SALE) return ANDROID_CAT_EXECUTION;
  return ANDROID_CAT_NOTICE;
}

function commonMeta(raw, sourceHint, extraAndroidKeys = []) {
  const androidShaped =
    sourceHint === 'mobile' ||
    raw.device_type === 'mobile' ||
    raw.office_id !== undefined ||
    extraAndroidKeys.some((k) => raw[k] !== undefined);
  const deviceType = raw.device_type === 'mobile' || raw.device_type === 'desktop'
    ? raw.device_type
    : (androidShaped ? 'mobile' : 'desktop');
  const meshMeta = extractMeshMeta(raw, 'approved');
  const updatedMs = toEpochMs(raw.updatedAt ?? raw.updated_at, Date.now());
  const updatedIso = toIsoTimestamp(updatedMs);
  const isDeleted = Boolean(
    raw.isDeleted ?? raw.is_deleted ?? (raw.deleted === true ? true : false)
  );
  const deviceName = raw.device_name || (deviceType === 'mobile' ? 'تطبيق الأندرويد' : 'كمبيوتر المكتب الرئيسي');
  const createdBy = raw.created_by || (deviceType === 'mobile'
    ? (meshMeta.submitted_by_lawyer_name || raw.device_name || 'تطبيق الأندرويد')
    : 'كمبيوتر المكتب الرئيسي');
  return { deviceType, meshMeta, updatedMs, updatedIso, isDeleted, deviceName, createdBy };
}

function normalizeExecutionRecord(raw, sourceHint) {
  raw = expandSyncExtraFields(raw);
  if (!raw || typeof raw !== 'object') return null;
  const caseNo = firstNonEmpty(raw.caseNo, raw.case_number, raw.caseNumber);
  const client = firstNonEmpty(raw.client, raw.client_name, raw.clientName);
  const date = firstNonEmpty(raw.date, raw.due_date, raw.dueDate);
  if (!raw.id && !caseNo && !client && !date) return null;

  const m = commonMeta(raw, sourceHint, ['category', 'sub_type', 'authority_name', 'assignee_name']);

  const rawType = String(raw.type || '').trim();
  const rawCategory = firstNonEmpty(raw.category);
  const rawSub = firstNonEmpty(raw.caseType, raw.sub_type, raw.subType);
  const type = EXEC_TYPES.includes(rawType) ? rawType : androidCategoryToExecType(rawCategory, rawSub);
  const category = execTypeToAndroidCategory(type);
  const subType = rawSub || ANDROID_DEFAULT_SUBTYPE[category] || 'إجراء قضائي';

  const authority = firstNonEmpty(raw.court, raw.authority_name, raw.authorityName);
  const assignee = firstNonEmpty(raw.expertName, raw.assignee_name, raw.assigneeName, raw.authority_name);
  const action = firstNonEmpty(raw.action, raw.status);
  const id = String(raw.id || deterministicId('exec', [type, caseNo, date, client]));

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
    date,
    court: authority,
    action,
    // Android-facing keys (status mirrors the desktop "action" text)
    category,
    sub_type: subType,
    case_number: caseNo,
    client_name: client,
    authority_name: authority,
    assignee_name: assignee,
    due_date: date,
    status: action || (ANDROID_DEFAULT_STATUS_FOR[category] || ''),
    device_type: m.deviceType,
    device_name: m.deviceName,
    created_by: m.createdBy,
    created_at: raw.created_at ? toIsoTimestamp(raw.created_at) : m.updatedIso,
    updated_at: m.updatedIso,
    updatedAt: m.updatedMs,
    isDeleted: m.isDeleted,
  };
}

const ANDROID_DEFAULT_STATUS_FOR = {
  [ANDROID_CAT_NOTICE]: 'قيد القيد',
  [ANDROID_CAT_EXECUTION]: 'استلام صيغة',
  [ANDROID_CAT_EXPERT]: 'قيد المأمورية',
};

const BORROW_ACTIVE = 'قيد الإعارة';
const BORROW_RETURNED = 'تم الاسترداد';
const ANDROID_LOANED = 'معار حالياً';

function normalizeBorrowRecord(raw, sourceHint) {
  raw = expandSyncExtraFields(raw);
  if (!raw || typeof raw !== 'object') return null;
  const itemType = firstNonEmpty(raw.item_type, raw.itemType) || 'توكيل رسمي';
  const poaNumber = firstNonEmpty(raw.poa_number, raw.poaNumber);
  const doc = firstNonEmpty(raw.doc, raw.item_title, raw.itemTitle) ||
    (raw.item_type || raw.itemType ? `${itemType}${poaNumber ? ` ${poaNumber}` : ''}` : '');
  const client = firstNonEmpty(raw.client, raw.client_name, raw.clientName);
  const person = firstNonEmpty(raw.person, raw.borrower_name, raw.borrowerName);
  if (!raw.id && !doc && !person && !client) return null;

  const m = commonMeta(raw, sourceHint, ['borrower_name', 'item_type', 'item_title', 'loan_date']);
  const phone = firstNonEmpty(raw.phone, raw.borrower_phone, raw.borrowerPhone);
  const date = firstNonEmpty(raw.date, raw.loan_date, raw.loanDate);
  const returnDate = firstNonEmpty(raw.returnDate, raw.expected_return_date, raw.expectedReturnDate);
  let returnedDate = firstNonEmpty(raw.returned_date, raw.returnedDate);

  // Two status vocabularies: desktop {قيد الإعارة, تم الاسترداد}; Android has
  // a finer set. `status` always carries the desktop value, `loan_status`
  // keeps the Android value so nothing is lost on the round trip.
  const rawStatus = String(raw.status || '').trim();
  let loanStatus = firstNonEmpty(raw.loan_status, raw.loanStatus);
  let returned;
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

  const id = String(raw.id || deterministicId('borrow', [doc, person, date]));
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
    status: returned ? BORROW_RETURNED : BORROW_ACTIVE,
    loan_status: loanStatus,
    notes: String(raw.notes ?? ''),
    // Android-facing keys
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

function normalizeNoteRecord(raw, sourceHint) {
  raw = expandSyncExtraFields(raw);
  if (!raw || typeof raw !== 'object') return null;
  const title = String(raw.title ?? '').trim();
  const content = String(raw.content ?? raw.body ?? raw.text ?? (typeof raw.notes === 'string' ? raw.notes : '') ?? '');
  if (!raw.id && !title && !content.trim()) return null;

  const m = commonMeta(raw, sourceHint, ['source_section', 'attach_to_desktop_notebook', 'notebook_target', 'is_pinned']);
  const caseId = firstNonEmpty(raw.caseId, raw.case_id);
  const caseNo = firstNonEmpty(raw.caseNo, raw.case_number, raw.caseNumber);
  const clientName = firstNonEmpty(raw.clientName, raw.client_name);
  const isPinned = Boolean(raw.isPinned ?? raw.is_pinned ?? false);
  const attachToDesktopNotebook = raw.attachToDesktopNotebook ?? raw.attach_to_desktop_notebook ?? true;
  const sourceSection = firstNonEmpty(raw.source_section, raw.sourceSection) || 'مفكرة حرة';
  const sourceRecordId = firstNonEmpty(raw.source_record_id, raw.sourceRecordId);
  const createdRaw = raw.created_at || raw.created_date || raw.createdDate;
  const createdIso = createdRaw ? toIsoTimestamp(createdRaw) : m.updatedIso;
  const id = String(raw.id || deterministicId('note', [title, content.slice(0, 40), caseNo]));

  const out = {
    ...raw,
    ...m.meshMeta,
    id,
    uuid: String(raw.uuid || raw.record_uuid || id),
    title: title || (content.trim().slice(0, 40) || 'ملاحظة'),
    content,
    caseId,
    caseNo,
    clientName,
    court: String(raw.court ?? ''),
    category: NOTE_CATEGORIES.includes(raw.category) ? raw.category : 'ملاحظة عامة',
    color: raw.color || 'amber',
    isPinned,
    // Android-facing keys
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
    created_at: createdIso,
    updated_at: m.updatedIso,
    updatedAt: m.updatedMs,
    isDeleted: m.isDeleted,
  };
  // Avoid a stray `notes` string colliding with Android's `content` alias
  if (typeof out.notes === 'string') delete out.notes;
  return out;
}

function normalizeAudioNoteRecord(raw, sourceHint) {
  raw = expandSyncExtraFields(raw);
  if (!raw || typeof raw !== 'object') return null;
  if (!raw.id && !raw.uuid && !raw.title && !raw.file_path && !raw.filePath) return null;
  const m = commonMeta(raw, sourceHint, ['note_type', 'duration_seconds', 'recorded_at']);
  const id = String(raw.id || raw.uuid || deterministicId('audio', [raw.title, raw.recorded_at, raw.file_path || raw.filePath]));
  const rawFileUrl = String(raw.file_url || raw.fileUrl || '');
  const dataUrlMatch = /^data:([^;,]+);base64,([\s\S]*)$/i.exec(rawFileUrl);
  const filePath = String(raw.file_path ?? raw.filePath ?? rawFileUrl ?? '');
  const compressed = String(raw.compressed_base64 ?? raw.compressedBase64 ?? dataUrlMatch?.[2] ?? '');
  const mimeType = String(raw.mime_type || raw.mimeType || dataUrlMatch?.[1] || (filePath.endsWith('.mp3') ? 'audio/mpeg' : filePath.endsWith('.wav') ? 'audio/wav' : 'audio/mp4'));
  const previewUrl = compressed ? `data:${mimeType};base64,${compressed}` : rawFileUrl;
  return {
    ...raw,
    ...m.meshMeta,
    id,
    uuid: String(raw.uuid || raw.record_uuid || id),
    caseId: firstNonEmpty(raw.caseId, raw.case_id),
    case_id: firstNonEmpty(raw.case_id, raw.caseId),
    caseNumber: firstNonEmpty(raw.caseNumber, raw.case_number, raw.caseNo, raw.case_no),
    case_number: firstNonEmpty(raw.case_number, raw.caseNumber, raw.caseNo, raw.case_no),
    title: String(raw.title || 'تسجيل صوتي'),
    noteType: firstNonEmpty(raw.noteType, raw.note_type) || 'أقوال شاهد',
    note_type: firstNonEmpty(raw.note_type, raw.noteType) || 'أقوال شاهد',
    filePath,
    file_path: filePath,
    file_url: previewUrl || filePath,
    mime_type: mimeType,
    compressed_base64: compressed,
    durationSeconds: Number(raw.durationSeconds ?? raw.duration_seconds) || 0,
    duration_seconds: Number(raw.duration_seconds ?? raw.durationSeconds) || 0,
    fileSizeBytes: Number(raw.fileSizeBytes ?? raw.file_size_bytes) || 0,
    file_size_bytes: Number(raw.file_size_bytes ?? raw.fileSizeBytes) || 0,
    recordedAt: firstNonEmpty(raw.recordedAt, raw.recorded_at) || m.updatedIso,
    recorded_at: firstNonEmpty(raw.recorded_at, raw.recordedAt) || m.updatedIso,
    notes: String(raw.notes ?? ''),
    device_type: m.deviceType,
    device_name: m.deviceName,
    created_at: raw.created_at ? toIsoTimestamp(raw.created_at) : m.updatedIso,
    updated_at: m.updatedIso,
    updatedAt: m.updatedMs,
    isDeleted: m.isDeleted,
  };
}

function normalizeFieldExpenseRecord(raw, sourceHint) {
  raw = expandSyncExtraFields(raw);
  if (!raw || typeof raw !== 'object') return null;
  const fromMobile = sourceHint === 'mobile' || raw.device_type === 'mobile' || raw.receipt_no !== undefined || raw.is_settled !== undefined;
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
  const paymentMethod = firstNonEmpty(raw.paymentMethod, raw.payment_method) || 'نقداً';
  const isSettled = Boolean(raw.isSettled ?? raw.is_settled ?? false);
  const meshMeta = extractMeshMeta(raw, 'approved');
  // Mobile field expenses are operational side expenses with optional/no case or client fee coupling.
  const clientId = firstNonEmpty(raw.clientId, raw.client_id) || null;
  const clientName = String(firstNonEmpty(raw.clientName, raw.client_name) || '');
  const caseId = firstNonEmpty(raw.caseId, raw.case_id) || null;
  const caseNo = String(firstNonEmpty(raw.caseNo, raw.case_no, raw.caseNumber, raw.case_number) || '');

  return {
    ...raw,
    ...meshMeta,
    id,
    uuid: String(raw.uuid || raw.record_uuid || id),
    office_id: String(raw.office_id || raw.officeId || 'office_main'),
    lawyer_id: String(raw.lawyer_id || raw.lawyerId || meshMeta.lawyer_id || ''),
    device_id: String(raw.device_id || raw.deviceId || meshMeta.submitted_device_id || ''),
    type: 'expense',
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
    clientId,
    client_id: clientId,
    clientName,
    client_name: clientName,
    caseId,
    case_id: caseId,
    caseNo,
    case_no: caseNo,
    device_type: raw.device_type === 'mobile' || raw.device_type === 'desktop' ? raw.device_type : (fromMobile ? 'mobile' : 'desktop'),
    device_name: raw.device_name || (fromMobile ? (meshMeta.submitted_by_lawyer_name || 'تطبيق الأندرويد') : 'كمبيوتر المكتب الرئيسي'),
    created_by: raw.created_by || (fromMobile ? (meshMeta.submitted_by_lawyer_name || raw.device_name || 'تطبيق الأندرويد') : 'كمبيوتر المكتب الرئيسي'),
    created_at: raw.created_at ? toIsoTimestamp(raw.created_at) : updatedIso,
    updated_at: updatedIso,
    updatedAt: updatedMs,
    isDeleted,
  };
}

function normalizeReviewCaseRecord(raw, sourceHint) {
  if (!raw || typeof raw !== 'object') return null;
  const caseNo = String(firstNonEmpty(raw.caseNo, raw.case_number, raw.no) || '').trim();
  const clientName = String(firstNonEmpty(raw.clientName, raw.client_name, raw.client) || '').trim();
  const caseId = String(firstNonEmpty(raw.caseId, raw.case_id) || '').trim();
  if (!raw.id && !caseNo && !caseId) return null;
  const m = commonMeta(raw, sourceHint, []);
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

/**
 * Shape a stored record for the Android wire format. Desktop-created records
 * have no uuid; Android would otherwise invent a random one on every pull.
 */
function toAndroidWire(entity, rec) {
  if (!rec || typeof rec !== 'object') return rec;
  const androidWireFields = new Set([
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
  const extraFields = { ...(rec.extra_fields && typeof rec.extra_fields === 'object' ? rec.extra_fields : {}) };
  for (const key of androidWireFields) delete extraFields[key];
  delete extraFields._pending_transfer_base64;
  delete extraFields.syncWithMobile;
  for (const [key, value] of Object.entries(rec)) {
    if (key !== 'extra_fields' && key !== '_pending_transfer_base64' && key !== 'syncWithMobile' && !androidWireFields.has(key)) {
      extraFields[key] = value;
    }
  }
  const out = {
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

function sortByUpdatedDesc(list) {
  return [...list].sort((a, b) => toEpochMs(b?.updatedAt ?? b?.updated_at, 0) - toEpochMs(a?.updatedAt ?? a?.updated_at, 0));
}

function sortSessionsByDateDesc(list) {
  return [...list].sort((a, b) => {
    const dA = String(a?.date || a?.session_date || '');
    const dB = String(b?.date || b?.session_date || '');
    if (dA !== dB) return dB.localeCompare(dA);
    return toEpochMs(b?.updatedAt ?? b?.updated_at, 0) - toEpochMs(a?.updatedAt ?? a?.updated_at, 0);
  });
}

module.exports = {
  toEpochMs,
  toIsoTimestamp,
  deterministicId,
  recordFingerprint,
  isFromAndroidPayload,
  normalizeClientRecord,
  normalizeCaseRecord,
  normalizeSessionRecord,
  normalizeArchiveRecord,
  normalizeDocumentRecord,
  normalizeExecutionRecord,
  normalizeBorrowRecord,
  normalizeNoteRecord,
  normalizeAudioNoteRecord,
  normalizeFieldExpenseRecord,
  normalizeReviewCaseRecord,
  toAndroidWire,
  firstNonEmpty,
  sortByUpdatedDesc,
  sortSessionsByDateDesc,
};
