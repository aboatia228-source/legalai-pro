import { CaseItem, Client, DocumentItem, ExecutionItem, NoteItem, Session } from '../types';
import { getLocalPdfBlob } from '../utils/documentScanner/localPdfStore';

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

async function postAiEndpoint<T>(url: string, payload: unknown, signal?: AbortSignal): Promise<T> {
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    signal,
  });

  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(data?.error || `تعذر إتمام الطلب (${response.status})`);
  }
  return data as T;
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
  const data = await postAiEndpoint<{ success: boolean; result: AiJudicialDraftResult }>(
    '/api/ai/judicial-draft',
    payload,
    signal
  );
  return data.result;
}

export async function requestCaseDossierAnalysis(
  payload: {
    caseContext: JudicialCaseContext | null;
    attachments: CaseDossierAttachment[];
    focusQuestion?: string;
  },
  signal?: AbortSignal
): Promise<CaseAnalysisReport> {
  const data = await postAiEndpoint<{ success: boolean; report: CaseAnalysisReport }>(
    '/api/ai/analyze-case-dossier',
    payload,
    signal
  );
  return data.report;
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
  const data = await postAiEndpoint<{ success: boolean; result: DeadlineAndPrecedentResult }>(
    '/api/ai/deadlines-research',
    payload,
    signal
  );
  return data.result;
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
  const data = await postAiEndpoint<{ success: boolean; result: AiAssistantChatResponse }>(
    '/api/ai/assistant-chat',
    payload,
    signal
  );
  return data.result;
}
