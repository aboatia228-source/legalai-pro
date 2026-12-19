import { CaseItem, Client, DocumentItem, ExecutionItem, NoteItem, Session } from '../types';
import { getLocalPdfBlob } from '../utils/documentScanner/localPdfStore';
import { getHubBaseUrl, isNativeShell, isOfficeHostEdition } from './hubEndpoint';

export type AiDraftMode = 'full_draft' | 'defenses_enrich' | 'refine_text' | 'rebuttal';

export interface JudicialCaseContext {
  caseId?: string;
  caseNo?: string;
  appealNo?: string;
  court?: string;
  chamber?: string;
  subject?: string;
  status?: string;
  client?: string;
  clientRole?: string;
  clientAddress?: string;
  opponent?: string;
  opponentRole?: string;
  finalRuling?: string;
  caseNotes?: string;
  sessions: Array<{
    date: string;
    court: string;
    action: string;
    decision?: string;
  }>;
  executions: Array<{
    type: string;
    date: string;
    caseType?: string;
    action: string;
  }>;
  notes: Array<{
    category?: string;
    title: string;
    content: string;
  }>;
  documents: Array<{
    id: string;
    title: string;
    category?: string;
    fileType?: string;
    extractedText?: string;
  }>;
}

export interface JudicialDraftSeed {
  id: number;
  category?: 'notices' | 'civil' | 'family' | 'criminal' | 'administrative' | 'order' | 'contract';
  lawsuitType?: string;
  marginTitle?: string;
  caseId?: string;
  facts?: string;
  legalArticles?: string;
  customRequests?: string;
}

export interface AiJudicialDefense {
  title: string;
  type: string;
  legalBasis: string;
  explanation: string;
}

export interface AiJudicialDraftResult {
  suggestedTitle: string;
  marginTitle: string;
  subjectBody: string;
  requestsBody: string;
  legalArticles: string;
  defenses: AiJudicialDefense[];
  refinementNotes: string[];
}

export interface CaseDossierAttachment {
  id?: string;
  title: string;
  mimeType: string;
  base64Data: string;
  sizeBytes?: number;
}

export interface CaseAnalysisReport {
  executiveSummary: string;
  legalQualification: string;
  strengthPoints: string[];
  gapsAndRisks: Array<{
    severity: string;
    title: string;
    detail: string;
    remedy: string;
  }>;
  recommendedDefenses: Array<{
    title: string;
    type: string;
    legalBasis: string;
    argumentText: string;
  }>;
  missingDocuments: string[];
  urgentActions: Array<{
    title: string;
    suggestedType: string;
    suggestedDate: string;
    detail: string;
  }>;
}

export interface DeadlineAndPrecedentResult {
  title: string;
  deadlineCalculation: {
    hasDeadline: boolean;
    legalDays: number;
    calculatedLastDate: string;
    statusLabel: string;
    governingRule: string;
    distanceAndHolidayNote: string;
  };
  principles: Array<{
    courtName: string;
    principleTitle: string;
    summary: string;
    citationNote: string;
  }>;
  practicalSteps: string[];
  recommendedReminder: {
    title: string;
    suggestedDate: string;
    actionText: string;
  };
}

export interface AiAssistantChatResponse {
  reply: string;
  suggestedTab: string;
  draftIntent: {
    hasDraft: boolean;
    category: string;
    title: string;
    facts: string;
    requests: string;
  };
  noteDraft: {
    hasNote: boolean;
    title: string;
    content: string;
  };
  followUpPrompts: string[];
}

const normalizeRef = (s?: string): string =>
  (s || '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();

export function findCaseDocuments(caseItem: CaseItem, documents: DocumentItem[]): DocumentItem[] {
  const caseNoNorm = normalizeRef(caseItem.no);
  const appealNoNorm = normalizeRef(caseItem.appealNo);
  return (documents || []).filter((doc) => {
    if (!doc || doc.isDeleted) return false;
    if (doc.case_id && doc.case_id === caseItem.id) return true;
    const docCaseNo = normalizeRef(doc.case_no);
    if (docCaseNo && (docCaseNo === caseNoNorm || (appealNoNorm && docCaseNo === appealNoNorm))) {
      return true;
    }
    return false;
  });
}

export function buildJudicialCaseContext(params: {
  caseItem: CaseItem;
  clients?: Client[];
  sessions?: Session[];
  executions?: ExecutionItem[];
  notes?: NoteItem[];
  documents?: DocumentItem[];
}): JudicialCaseContext {
  const { caseItem, clients = [], sessions = [], executions = [], notes = [], documents = [] } = params;
  const caseNoNorm = normalizeRef(caseItem.no);
  const appealNoNorm = normalizeRef(caseItem.appealNo);
  const clientNorm = normalizeRef(caseItem.client);

  const matchedClient = clients.find(
    (c) => !c.isDeleted && normalizeRef(c.name) === clientNorm
  );

  const matchedSessions = sessions
    .filter((s) => {
      if (s.isDeleted) return false;
      if (s.caseId && s.caseId === caseItem.id) return true;
      const sNo = normalizeRef(s.no);
      return Boolean(sNo && (sNo === caseNoNorm || (appealNoNorm && sNo === appealNoNorm)));
    })
    .sort((a, b) => (b.date || '').localeCompare(a.date || ''));

  const matchedExecutions = executions
    .filter((ex) => {
      if (ex.isDeleted) return false;
      const exNo = normalizeRef(ex.caseNo);
      if (exNo && (exNo === caseNoNorm || (appealNoNorm && exNo === appealNoNorm))) return true;
      return Boolean(clientNorm && normalizeRef(ex.client) === clientNorm);
    })
    .sort((a, b) => (b.date || '').localeCompare(a.date || ''));

  const matchedNotes = notes.filter((n) => {
    if (n.isDeleted) return false;
    if (n.caseId && n.caseId === caseItem.id) return true;
    const nNo = normalizeRef(n.caseNo);
    return Boolean(nNo && (nNo === caseNoNorm || (appealNoNorm && nNo === appealNoNorm)));
  });

  const matchedDocs = findCaseDocuments(caseItem, documents);

  return {
    caseId: caseItem.id,
    caseNo: caseItem.no,
    appealNo: caseItem.appealNo,
    court: caseItem.appealCourt || caseItem.court,
    chamber: caseItem.appealChamber || caseItem.chamber,
    subject: caseItem.sub,
    status: caseItem.status,
    client: caseItem.client,
    clientRole: caseItem.appealClientRole || caseItem.clientRole,
    clientAddress: matchedClient?.address,
    opponent: caseItem.opp,
    opponentRole: caseItem.appealOpponentRole || caseItem.opponentRole,
    finalRuling: caseItem.finalRuling,
    caseNotes: caseItem.notes,
    sessions: matchedSessions.slice(0, 12).map((s) => ({
      date: s.date,
      court: s.court,
      action: s.action,
      decision: s.decision,
    })),
    executions: matchedExecutions.slice(0, 10).map((ex) => ({
      type: ex.type,
      date: ex.date,
      caseType: ex.caseType,
      action: ex.action,
    })),
    notes: matchedNotes.slice(0, 8).map((n) => ({
      category: n.category,
      title: n.title,
      content: n.content,
    })),
    documents: matchedDocs.slice(0, 10).map((d) => ({
      id: d.id,
      title: d.title,
      category: d.document_category,
      fileType: d.file_type,
      extractedText: d.extracted_text,
    })),
  };
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const res = typeof reader.result === 'string' ? reader.result : '';
      const base64 = res.includes(',') ? res.split(',')[1] : res;
      resolve(base64);
    };
    reader.onerror = () => reject(new Error('تعذرت قراءة بيانات الملف المحلي.'));
    reader.readAsDataURL(blob);
  });
}

export async function readLocalDocumentAsAttachment(
  doc: DocumentItem
): Promise<CaseDossierAttachment | null> {
  try {
    const localBlob = await getLocalPdfBlob(doc.id);
    if (localBlob?.blob) {
      const base64Data = await blobToBase64(localBlob.blob);
      if (!base64Data) return null;
      return {
        id: doc.id,
        title: doc.title || localBlob.filename || 'مستند ممسوح',
        mimeType: localBlob.blob.type || doc.file_type || 'application/pdf',
        base64Data,
        sizeBytes: localBlob.sizeBytes || localBlob.blob.size,
      };
    }

    if (doc.file_url && doc.file_url.startsWith('data:')) {
      const match = doc.file_url.match(/^data:([^;]+);base64,(.+)$/);
      if (match) {
        return {
          id: doc.id,
          title: doc.title || 'مستند ممسوح',
          mimeType: match[1],
          base64Data: match[2],
          sizeBytes: doc.size_bytes,
        };
      }
    }
    return null;
  } catch {
    return null;
  }
}

export async function readFileAsAttachment(file: File): Promise<CaseDossierAttachment> {
  const base64Data = await blobToBase64(file);
  return {
    title: file.name,
    mimeType: file.type || (file.name.toLowerCase().endsWith('.pdf') ? 'application/pdf' : 'image/jpeg'),
    base64Data,
    sizeBytes: file.size,
  };
}

/**
 * رسالة واضحة بدل انهيار غامض: الخادم هنا هو خادم المكتب (أو الخادم المحلي على
 * نفس الجهاز)، ولو مش موجود مفيش صياغة ذكية أصلاً. الرسالة بتقول للمستخدم
 * يعمل إيه بدل ما يشوف خطأ جافاسكريبت.
 */
function hubUnreachableMessage(): string {
  try {
    if (isOfficeHostEdition()) {
      return 'الذكاء القضائي واقف على جهاز المكتب دلوقتي — جرّب تاني بعد شوية. الشغل محفوظ على الجهاز ده.';
    }
    if (isNativeShell() && !getHubBaseUrl()) {
      return 'هذا الجهاز غير مربوط بكمبيوتر المكتب، وصياغة الذكاء القضائي تحتاج الاتصال بالمكتب. اربط الجهاز من «الإعدادات ← الربط والمزامنة» ثم أعد المحاولة.';
    }
  } catch {
    /* ignore */
  }
  return 'تعذر الوصول إلى خادم المكتب. تأكد أن كمبيوتر المكتب شغّال ومتصل بالشبكة، ثم أعد المحاولة.';
}

async function postAiEndpoint<T>(url: string, payload: unknown, signal?: AbortSignal): Promise<T> {
  let response: Response;
  try {
    response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal,
    });
  } catch (error: any) {
    if (error?.name === 'AbortError') throw error;
    throw new Error(hubUnreachableMessage());
  }

  const raw = await response.text().catch(() => '');
  let data: any = null;
  if (raw) {
    try {
      data = JSON.parse(raw);
    } catch {
      data = null;
    }
  }

  // رد مش JSON معناه إن الطلب وقع على صفحة الواجهة نفسها، أي إن خادم المكتب مش موجود.
  if (!data || typeof data !== 'object') {
    throw new Error(hubUnreachableMessage());
  }

  if (!response.ok) {
    throw new Error(typeof data.error === 'string' && data.error ? data.error : `تعذر إتمام الطلب (${response.status})`);
  }
  if (data.success === false) {
    throw new Error(
      typeof data.error === 'string' && data.error ? data.error : 'لم يتم تنفيذ الطلب على خادم المكتب.'
    );
  }
  return data as T;
}

const asText = (value: unknown): string => (typeof value === 'string' ? value : value == null ? '' : String(value));

const asRecord = (value: unknown): Record<string, any> =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, any>) : {};

const asArray = (value: unknown): any[] => (Array.isArray(value) ? value : []);

function missingPayloadMessage(what: string): string {
  return `رد خادم المكتب ناقص (${what}). أعد المحاولة، ولو تكرر شغّل الطلب من كمبيوتر المكتب.`;
}

function normalizeJudicialDraft(value: unknown): AiJudicialDraftResult {
  const source = asRecord(value);
  return {
    suggestedTitle: asText(source.suggestedTitle),
    marginTitle: asText(source.marginTitle) || asText(source.suggestedTitle),
    subjectBody: asText(source.subjectBody),
    requestsBody: asText(source.requestsBody),
    legalArticles: asText(source.legalArticles),
    defenses: asArray(source.defenses).map((defense) => {
      const item = asRecord(defense);
      return {
        title: asText(item.title),
        type: asText(item.type),
        legalBasis: asText(item.legalBasis),
        explanation: asText(item.explanation),
      };
    }),
    refinementNotes: asArray(source.refinementNotes).map((note) => asText(note)),
  };
}

function normalizeCaseAnalysis(value: unknown): CaseAnalysisReport {
  const source = asRecord(value);
  return {
    executiveSummary: asText(source.executiveSummary),
    legalQualification: asText(source.legalQualification),
    strengthPoints: asArray(source.strengthPoints).map((point) => asText(point)),
    gapsAndRisks: asArray(source.gapsAndRisks).map((risk) => {
      const item = asRecord(risk);
      return {
        severity: asText(item.severity),
        title: asText(item.title),
        detail: asText(item.detail),
        remedy: asText(item.remedy),
      };
    }),
    recommendedDefenses: asArray(source.recommendedDefenses).map((defense) => {
      const item = asRecord(defense);
      return {
        title: asText(item.title),
        type: asText(item.type),
        legalBasis: asText(item.legalBasis),
        argumentText: asText(item.argumentText),
      };
    }),
    missingDocuments: asArray(source.missingDocuments).map((item) => asText(item)),
    urgentActions: asArray(source.urgentActions).map((action) => {
      const item = asRecord(action);
      return {
        title: asText(item.title),
        suggestedType: asText(item.suggestedType),
        suggestedDate: asText(item.suggestedDate),
        detail: asText(item.detail),
      };
    }),
  };
}

function normalizeDeadlinesResult(value: unknown): DeadlineAndPrecedentResult {
  const source = asRecord(value);
  const deadline = asRecord(source.deadlineCalculation);
  const reminder = asRecord(source.recommendedReminder);
  return {
    title: asText(source.title),
    deadlineCalculation: {
      hasDeadline: Boolean(deadline.hasDeadline),
      legalDays: Number.isFinite(Number(deadline.legalDays)) ? Number(deadline.legalDays) : 0,
      calculatedLastDate: asText(deadline.calculatedLastDate),
      statusLabel: asText(deadline.statusLabel),
      governingRule: asText(deadline.governingRule),
      distanceAndHolidayNote: asText(deadline.distanceAndHolidayNote),
    },
    principles: asArray(source.principles).map((principle) => {
      const item = asRecord(principle);
      return {
        courtName: asText(item.courtName),
        principleTitle: asText(item.principleTitle),
        summary: asText(item.summary),
        citationNote: asText(item.citationNote),
      };
    }),
    practicalSteps: asArray(source.practicalSteps).map((step) => asText(step)),
    recommendedReminder: {
      title: asText(reminder.title),
      suggestedDate: asText(reminder.suggestedDate),
      actionText: asText(reminder.actionText),
    },
  };
}

function normalizeAssistantChat(value: unknown): AiAssistantChatResponse {
  const source = asRecord(value);
  const draftIntent = asRecord(source.draftIntent);
  const noteDraft = asRecord(source.noteDraft);
  return {
    reply: asText(source.reply),
    suggestedTab: asText(source.suggestedTab),
    draftIntent: {
      hasDraft: Boolean(draftIntent.hasDraft),
      category: asText(draftIntent.category),
      title: asText(draftIntent.title),
      facts: asText(draftIntent.facts),
      requests: asText(draftIntent.requests),
    },
    noteDraft: {
      hasNote: Boolean(noteDraft.hasNote),
      title: asText(noteDraft.title),
      content: asText(noteDraft.content),
    },
    followUpPrompts: asArray(source.followUpPrompts).map((prompt) => asText(prompt)),
  };
}

export async function requestAiJudicialDraft(
  payload: {
    mode: AiDraftMode;
    category: string;
    lawsuitType: string;
    court: string;
    caseTypeLabel: string;
    plaintiff: string;
    plaintiffRole: string;
    plaintiffGender: 'male' | 'female';
    defendant: string;
    defendantRole: string;
    facts: string;
    legalArticles: string;
    customRequests: string;
    opponentArguments?: string;
    promptInstruction?: string;
    includeDocuments?: boolean;
    caseContext?: JudicialCaseContext | null;
  },
  signal?: AbortSignal
): Promise<AiJudicialDraftResult> {
  const data = await postAiEndpoint<{ success?: boolean; result?: unknown }>(
    '/api/ai/judicial-draft',
    payload,
    signal
  );
  if (!data || typeof data.result !== 'object' || data.result === null) {
    throw new Error(missingPayloadMessage('لا يوجد نص صياغة في الرد'));
  }
  return normalizeJudicialDraft(data.result);
}

export async function requestCaseDossierAnalysis(
  payload: {
    caseContext: JudicialCaseContext | null;
    attachments: CaseDossierAttachment[];
    focusQuestion?: string;
  },
  signal?: AbortSignal
): Promise<CaseAnalysisReport> {
  const data = await postAiEndpoint<{ success?: boolean; report?: unknown }>(
    '/api/ai/analyze-case-dossier',
    payload,
    signal
  );
  if (!data || typeof data.report !== 'object' || data.report === null) {
    throw new Error(missingPayloadMessage('لا يوجد تحليل في الرد'));
  }
  return normalizeCaseAnalysis(data.report);
}

export async function requestDeadlinesResearch(
  payload: {
    queryType: 'deadline' | 'precedent' | 'procedure' | 'mixed';
    actionOrJudgmentType?: string;
    eventDate?: string;
    courtDegree?: string;
    queryText: string;
    caseContext?: JudicialCaseContext | null;
  },
  signal?: AbortSignal
): Promise<DeadlineAndPrecedentResult> {
  const data = await postAiEndpoint<{ success?: boolean; result?: unknown }>(
    '/api/ai/deadlines-research',
    payload,
    signal
  );
  if (!data || typeof data.result !== 'object' || data.result === null) {
    throw new Error(missingPayloadMessage('لا يوجد بحث في الرد'));
  }
  return normalizeDeadlinesResult(data.result);
}

export async function requestAssistantChat(
  payload: {
    message: string;
    messages: Array<{ from: 'user' | 'bot'; text: string }>;
    officeSummary: {
      officeName?: string;
      activeTab?: string;
      clientsCount: number;
      casesCount: number;
      documentsCount: number;
      netBalance: number;
      todaySessions: Array<{ no: string; client: string; court: string; action: string }>;
      upcomingSessions: Array<{ date: string; no: string; client: string; court: string; action: string }>;
      recentCases: Array<{ no: string; client: string; opp: string; sub: string; court: string }>;
    };
    activeCaseContext?: JudicialCaseContext | null;
  },
  signal?: AbortSignal
): Promise<AiAssistantChatResponse> {
  const data = await postAiEndpoint<{ success?: boolean; result?: unknown }>(
    '/api/ai/assistant-chat',
    payload,
    signal
  );
  if (!data || typeof data.result !== 'object' || data.result === null) {
    throw new Error(missingPayloadMessage('لا يوجد رد من المساعد'));
  }
  return normalizeAssistantChat(data.result);
}

/** بحث في الموسوعة القانونية عبر المكتب (استرجاع فقط — مفيش توليد ولا تخمين). */
export async function searchLegalEncyclopedia(
  question: string,
  limit = 4,
  signal?: AbortSignal
): Promise<{
  found: boolean;
  notes: string[];
  deadlinePolicy: number;
  deadlineQuestion: boolean;
  deadlines: Array<{ id: string; ar: string; citation: string; text?: string; verified?: boolean }>;
  documents: Array<{ id: string; citation: string; lawTitle?: string; number?: string; snippet: string; source?: string; kind?: string; branch?: string }>;
}> {
  const data = await postAiEndpoint<{ success?: boolean; found?: boolean; deadlinePolicy?: number; deadlineQuestion?: boolean; notes?: string[]; deadlines?: any[]; documents?: any[] }>(
    '/api/assistant/search',
    { question, limit },
    signal
  );
  return {
    found: Boolean(data?.found),
    deadlinePolicy: Number(data?.deadlinePolicy || 0),
    deadlineQuestion: Boolean(data?.deadlineQuestion),
    notes: Array.isArray(data?.notes) ? data.notes : [],
    deadlines: Array.isArray(data?.deadlines) ? data.deadlines : [],
    documents: Array.isArray(data?.documents) ? data.documents : [],
  };
}

export interface LibraryDocumentSummary {
  id: string;
  kind: string;
  branch: string;
  title: string;
  citation: string;
  lawTitle?: string;
  number?: string;
  source?: string;
  verified?: boolean;
  snippet: string;
}

export interface LibraryInventoryRow { kind: string; branch: string; count: number }

/** فهرس مكتبة من الكوربس نفسه: أنواع وفروع، بصفحات. */
export async function fetchLibraryDocuments(
  params: { kinds?: string[]; branches?: string[]; offset?: number; limit?: number },
  signal?: AbortSignal
): Promise<{ total: number; documents: LibraryDocumentSummary[]; inventory: LibraryInventoryRow[] }> {
  const data = await postAiEndpoint<{ total?: number; documents?: any[]; inventory?: any[] }>(
    '/api/assistant/library',
    { kinds: params.kinds, branches: params.branches, offset: params.offset || 0, limit: params.limit || 30 },
    signal
  );
  return {
    total: Number(data?.total || 0),
    documents: Array.isArray(data?.documents) ? data.documents : [],
    inventory: Array.isArray(data?.inventory) ? data.inventory : [],
  };
}

/** نص المستند كامل لفتحه في المكتبة. */
export async function fetchLibraryDocument(
  id: string,
  signal?: AbortSignal
): Promise<{ id: string; title: string; citation: string; text: string; source?: string; verified?: boolean; branch?: string; kind?: string } | null> {
  const data = await postAiEndpoint<{ document?: any }>('/api/assistant/document', { id }, signal);
  return data?.document ? { ...data.document } : null;
}
