import type { FullBackupAPI } from './components/FullBackupPanel';

export interface Client {
  branchId?: string;
  created_by_uid?: string;
  id: string;
  name: string;
  phone: string;
  national: string;
  poa: string; // Power of attorney (رقم وسنة التوكيل ومكتب التوثيق)
  address: string;
  email?: string;
  status?: string;
  notes?: string;
  folder_path?: string; // مسار مجلد الموكل الخاص بالجهاز
  /**
   * رقم ملف الموكل: بيتاخد مرة واحدة عند الإنشاء، ما بيتغيّرش، وما بيتعاد
   * استخدامه أبدًا. هو اللي بيميّز المجلد على القرص، فالاسم يتغيّر والرقم يفضل.
   */
  fileNo?: number;
  created_by?: string;
  /** المحامي/المحامون المكلّفون بالقضية. السيرفر بيفلتر على الأساس ده. */
  device_type?: 'desktop' | 'mobile';
  isDeleted?: boolean;
  created_at?: string;
  updated_at?: string;
  updatedAt?: number | string;
}

export const DEFAULT_APP_BASE_PATH = 'C:\\المكتب القانوني\\الموسوعة القانونية';
export const DEFAULT_CLIENTS_BASE_PATH = 'C:\\المكتب القانوني\\الموكلين';
export const DEFAULT_UI_ZOOM = 0.85;
export const MIN_UI_ZOOM = 0.7;
export const MAX_UI_ZOOM = 1.15;

export type LitigationDegree = 'first_instance' | 'appeal';

export interface Session {
  branchId?: string;
  created_by_uid?: string;
  id: string;
  date: string; // YYYY-MM-DD
  no: string; // Case / Roll number
  client: string;
  caseId?: string;
  litigationDegree?: LitigationDegree; // درجة التقاضي: أول درجة أو استئناف
  court: string;
  action: string; // المطلوب أو القرار
  caseType?: string; // نوع / موضوع القضية
  status?: string; // حالة القضية / الجلسة
  isArchived?: boolean; // هل تم ارشفتها (يدوياً أو تلقائياً)
  decision?: string; // القرار / الحكم الصادر
  chamber?: string; // الدائرة القضائية
  notes?: string;
  created_by?: string;
  device_type?: 'desktop' | 'mobile';
  device_name?: string;
  isDeleted?: boolean;
  created_at?: string;
  updated_at?: string;
  updatedAt?: number | string;
}

export interface CaseParty {
  id?: string;
  name: string;
  role?: string;
}

export const LEGAL_PARTY_ROLES: string[] = [
  'مدعي',
  'مدعى عليه',
  'متهم',
  'مجني عليه',
  'متدخل هجومي',
  'متدخل انضمامي',
  'مستأنف',
  'مستأنف ضده',
  'طاعن',
  'مطعون ضده',
  'شخص ثالث',
];

export const APPEAL_PARTY_ROLES: string[] = [
  'مستأنف',
  'مستأنف ضده',
  'مستأنف أصلي',
  'مستأنف فرعي',
  'مستأنف منضم',
  'متهم',
  'مجني عليه',
  'مدعي بالحق المدني',
  'مسؤول عن الحقوق المدنية',
  'متدخل هجومي',
  'متدخل انضمامي',
  'خصم مدخل',
];

export interface CaseItem {
  branchId?: string;
  created_by_uid?: string;
  id: string;
  no: string; // Case number (e.g. 1234 لسنة 2026 مدني كلي)
  appealNo?: string; // رقم الطعن بالاستئناف (الدرجة الثانية)
  appealCourt?: string; // محكمة الاستئناف المختصة
  appealChamber?: string; // رقم الدائرة الاستئنافية
  appealDate?: string; // تاريخ قيد الطعن بالاستئناف YYYY-MM-DD
  appealClientRole?: string; // صفة الموكل في الاستئناف
  appealOpponentRole?: string; // صفة الخصم في الاستئناف
  client: string;
  clientRole?: string; // صفة الموكل الرئيسي
  clients?: CaseParty[]; // قائمة الموكلين وصفة كل منهم
  opp: string; // الخصم
  opponentRole?: string; // صفة الخصم الرئيسي
  opponents?: CaseParty[]; // قائمة الخصوم وصفة كل منهم
  sub: string; // موضوع الدعوى
  court: string;
  dir: string; // Local folder path
  status?: string; // حالة القضية
  next_session_date?: string;
  notes?: string;
  chamber?: string; // الدائرة القضائية
  isArchived?: boolean; // هل تم حفظها / ارشفتها
  finalRuling?: string; // منطوق الحكم النهائي
  created_by?: string;
  device_type?: 'desktop' | 'mobile';
  device_name?: string;
  isDeleted?: boolean;
  created_at?: string;
  updated_at?: string;
  updatedAt?: number | string;
}

export interface ReviewCaseItem {
  branchId?: string;
  id: string;
  caseId: string; // ID of registered CaseItem in office
  caseNo: string; // رقم الدعوى
  clientName: string; // اسم الموكل
  court?: string;
  caseType?: string;
  status?: string; // open | closed — الحالة اللي الورقة المطبوعة بتعرضها
  requiredAction: string; // المطلوب (قابل للتعديل المباشر)
  decision: string; // القرار (قابل للتعديل المباشر)
  created_by?: string;
  /** المحامي/المحامون المكلّفون بالقضية. فلترة السيرفر على الأساس ده. */
  assigned_to?: Array<{ uid: string; name?: string; assignedAt?: string }>;
  device_type?: 'desktop' | 'mobile';
  device_name?: string;
  isDeleted?: boolean;
  created_at?: string;
  updated_at?: string;
  updatedAt?: number | string;
}

// أنواع التنفيذ: التعريف الوحيد هنا، والنوع بيتولّد من المصفوفة.
export const EXEC_TYPE_NOTICE = 'إعلان قضائي';
export const EXEC_TYPE_EXECUTION = 'صيغة تنفيذية / توكيل';
export const EXEC_TYPE_EXPERT = 'جلسة خبراء';
export const EXEC_TYPE_SALE = 'جلسة بيوع عقارية';
export const EXECUTION_TYPES = [EXEC_TYPE_NOTICE, EXEC_TYPE_EXECUTION, EXEC_TYPE_EXPERT, EXEC_TYPE_SALE] as const;
export type ExecutionType = (typeof EXECUTION_TYPES)[number];

export interface ExecutionItem {
  branchId?: string;
  created_by_uid?: string;
  id: string;
  uuid?: string;
  type: ExecutionType;
  category?: 'إعلان' | 'تنفيذ' | 'خبراء' | string;
  subType?: string;
  sub_type?: string;
  caseNo: string;
  client: string;
  opponentName?: string;
  opponent_name?: string;
  authorityName?: string;
  authority_name?: string;
  referenceNumber?: string;
  reference_number?: string;
  assigneeName?: string;
  assignee_name?: string;
  expertName?: string; // اسم الخبير أو المحضر أو الجهة
  caseType?: string; // موضوع الإجراء / المأمورية
  date: string; // YYYY-MM-DD
  court?: string; // المحكمة / قلم المحضرين / مكتب الخبراء
  action: string; // المطلوب / الحالة
  status?: string;
  amountText?: string;
  amount_text?: string;
  notes?: string;
  created_by?: string;
  device_type?: 'desktop' | 'mobile';
  device_name?: string;
  isDeleted?: boolean;
  created_at?: string;
  updated_at?: string;
  updatedAt?: number | string;
}

// حالات الإعارة: التعريف الوحيد هنا، والنوع بيتولّد من المصفوفة.
export const BORROW_ACTIVE = 'قيد الإعارة';
export const BORROW_LOANED = 'معار حالياً';
export const BORROW_AT_COURT = 'مسلّم بالمحكمة / الخبير';
export const BORROW_LATE = 'متأخر الاسترداد';
export const BORROW_RETURNED = 'تم الاسترداد';
export const BORROW_STATUSES = [BORROW_ACTIVE, BORROW_LOANED, BORROW_AT_COURT, BORROW_LATE, BORROW_RETURNED] as const;
export type BorrowStatus = (typeof BORROW_STATUSES)[number];

export interface BorrowItem {
  branchId?: string;
  created_by_uid?: string;
  id: string;
  uuid?: string;
  doc: string; // اسم المستند أو التوكيل
  itemType?: string;
  item_type?: string;
  poaNumber?: string;
  poa_number?: string;
  client: string; // الموكل المرتبط
  person: string; // اسم المستعير
  phone: string;
  date: string; // تاريخ الاستعارة
  returnDate: string; // تاريخ الاسترداد المتوقع
  returnedDate?: string;
  returned_date?: string;
  status: BorrowStatus | string;
  loan_status?: string;
  notes: string;
  created_by?: string;
  device_type?: 'desktop' | 'mobile';
  device_name?: string;
  isDeleted?: boolean;
  created_at?: string;
  updated_at?: string;
  updatedAt?: number | string;
}

export interface NoteItem {
  branchId?: string;
  created_by_uid?: string;
  id: string;
  uuid?: string;
  title: string;
  content: string;
  caseId?: string; // id of linked case (optional)
  caseNo?: string; // e.g. 1245 لسنة 2026 مدني
  clientName?: string; // name of client
  court?: string; // court name
  category?: 'ملاحظة عامة' | 'مذكرة دفاع' | 'تكليف إجرائي' | 'استفسار موكل' | 'جلسة تحقيق' | 'مستند مطلوب';
  color?: 'amber' | 'blue' | 'emerald' | 'purple' | 'rose' | 'slate';
  isPinned?: boolean;
  sourceSection?: string;
  source_section?: string;
  sourceRecordId?: string;
  source_record_id?: string;
  attachToDesktopNotebook?: boolean;
  attach_to_desktop_notebook?: boolean;
  created_by?: string;
  device_type?: 'desktop' | 'mobile';
  isDeleted?: boolean;
  created_at: string;
  updated_at?: string;
  updatedAt?: number | string;
  device_name?: string;
}

export interface AudioNoteItem {
  branchId?: string;
  id: string;
  uuid?: string;
  caseId?: string;
  case_id?: string;
  caseNumber?: string;
  case_number?: string;
  title: string;
  noteType?: 'أقوال شاهد' | 'وقائع ميدانية' | 'مرافعة / تعليمات' | 'تقرير خبير' | string;
  note_type?: string;
  filePath?: string;
  file_path?: string;
  file_url?: string;
  mime_type?: string;
  compressed_base64?: string;
  durationSeconds?: number;
  duration_seconds?: number;
  fileSizeBytes?: number;
  file_size_bytes?: number;
  file_transfer_id?: string;
  file_sha256?: string;
  recordedAt?: string;
  recorded_at?: string;
  notes?: string;
  created_by?: string;
  device_type?: 'desktop' | 'mobile';
  device_name?: string;
  isDeleted?: boolean;
  created_at?: string;
  updated_at?: string;
  updatedAt?: number | string;
}

export interface LawyerProfile {
  name: string;
  title: string;
  union: string; // رقم القيد بالنقابة
  national: string; // الرقم القومي
  phone: string;
  address: string;
  officeSubtitleAr?: string; // مثال: للمحاماة والاستشارات القانونية
  officeNameEn?: string; // مثال: Law Office of ...
  officeSubtitleEn?: string; // مثال: Legal Services and Consultancy
}

export interface DeviceRecord {
  name: string;
  type: 'desktop' | 'mobile';
  lastActivity: string;
  count: number;
}

export type Palette = 'rgold' | 'elight' | 'lgreen' | 'cblue' | 'rburgundy';
export type ThemeMode = 'dark' | 'light';

export interface DocumentItem {
  branchId?: string;
  id: string;
  uuid?: string;
  title: string;
  file_url: string;
  file_path?: string;
  file_name?: string;
  mime_type?: string;
  compressed_base64?: string;
  file_sha256?: string;
  file_transfer_id?: string;
  file_size_bytes?: number;
  drive_file_id?: string;
  case_id?: string;
  case_no?: string;
  client_id?: string;
  client_name?: string;
  opponent_name?: string;
  doc_type?: string;
  docType?: string;
  file_type?: string;
  size_bytes?: number;
  extracted_text?: string;
  document_category?: string;
  document_scope?: 'case' | 'client';
  scanner_source?: string;
  date_added?: string;
  notes?: string;
  syncWithMobile?: boolean;
  uploaded_by?: string;
  created_by?: string;
  device_name?: string;
  device_type?: 'desktop' | 'mobile';
  isDeleted?: boolean;
  created_at?: string;
  updated_at?: string;
  updatedAt?: number | string;
}

export type TransactionType = 'income' | 'expense';

// تصنيفات المالية: التعريف الوحيد هنا، والنوع بيتولّد من المصفوفة.
export const CATEGORY_LEGAL_FEES = 'أتعاب محاماة';
export const CATEGORY_ADVANCE = 'دفعة مقدمة أتعاب';
export const CATEGORY_BALANCE_FEES = 'مؤخر أتعاب';
export const CATEGORY_CONSULTATION_FEES = 'أتعاب استشارة قانونية';
export const CATEGORY_COURT_FEES = 'مصاريف قضائية ورسوم محكمة';
export const CATEGORY_EXPERT_FEES = 'مصاريف خبراء ومحضرين';
export const CATEGORY_TRAVEL = 'انتقالات وبدل سفر';
export const CATEGORY_PRINTING = 'تصوير';
export const CATEGORY_STAMPS = 'دمغات';
export const CATEGORY_TRANSPORT = 'مواصلات';
export const CATEGORY_FEES = 'رسوم';
export const CATEGORY_HOSPITALITY = 'ضيافة';
export const CATEGORY_OFFICE_ADMIN = 'إداريات ومصروفات مكتب';
export const CATEGORY_OTHER = 'أخرى';
export const TRANSACTION_CATEGORIES = [
  CATEGORY_LEGAL_FEES, CATEGORY_ADVANCE, CATEGORY_BALANCE_FEES, CATEGORY_CONSULTATION_FEES,
  CATEGORY_COURT_FEES, CATEGORY_EXPERT_FEES, CATEGORY_TRAVEL, CATEGORY_PRINTING,
  CATEGORY_STAMPS, CATEGORY_TRANSPORT, CATEGORY_FEES, CATEGORY_HOSPITALITY,
  CATEGORY_OFFICE_ADMIN, CATEGORY_OTHER,
] as const;
export type TransactionCategory = (typeof TRANSACTION_CATEGORIES)[number] | (string & {});

export type PaymentMethod = 'نقداً' | 'تحويل بنكي' | 'محفظة إلكترونية' | 'شيك';

export interface FinanceTransaction {
  branchId?: string;
  created_by_uid?: string;
  id: string;
  type: TransactionType; // دخل (أتعاب) أو صرف (مصروفات)
  category: TransactionCategory;
  amount: number;
  date: string; // YYYY-MM-DD
  clientId?: string;
  clientName?: string;
  caseId?: string;
  caseNo?: string;
  notes?: string;
  description?: string;
  receiptNo?: string; // رقم السند / الإيصال
  paymentMethod?: PaymentMethod;
  isSettled?: boolean; // هل خضعت للتصفية
  isDeleted?: boolean;
  /** 'office' = مالية المكتب وحسابات الموكلين، 'field' = مصروف ميداني للمحامي المساعد */
  scope?: 'office' | 'field';
  created_by?: string;
  created_at?: string;
  updated_at?: string;
  updatedAt?: number | string;
  device_type?: 'desktop' | 'mobile';
  device_name?: string;
}

export interface ClientSettlementRecord {
  isSettled: boolean;
  settledDate?: string;
  notes?: string;
  settledBy?: string;
}

export type TabId = 
  | 'dashboard'
  | 'clients'
  | 'calendar-sessions'
  | 'cases'
  | 'folder-tree'
  | 'case-document-scanner'
  | 'review-cases'
  | 'approvals'
  | 'finance'
  | 'notes'
  | 'execution-notices'
  | 'borrowing'
  | 'ai-assistant'
  | 'gov-browser'
  | 'encyclopedia'
  | 'mesh-sync'
  | 'settings'
  | 'users-permissions'
  | 'field-expenses'
  | 'users-sync'
  | 'backup';

export interface MeshConfig {
  meshIp: string;
  port: number;
  bindMode: 'all' | 'mesh_only';
  requireApproval: boolean;
  allowNewPairing?: boolean;
  autoBackupHours: number;
  lastAutoBackupAt?: string | null;
  backupDirectory?: string;
  lastExternalBackupAt?: string | null;
  lastBackupError?: string | null;
  officeName?: string;
}

export interface AuditLogEntry {
  at: string;
  entityType: string;
  action: string;
  recordId: string;
  source?: string;
}

export interface MeshInterfaceEntry {
  name: string;
  ip: string;
  isMesh: boolean;
}

export interface MeshInterfaceInfo {
  localIp: string;
  meshIp: string;
  dedicatedMeshIp?: string | null;
  hasDedicatedMesh: boolean;
  allMeshInterfaces?: MeshInterfaceEntry[];
  allLanInterfaces?: MeshInterfaceEntry[];
}

export interface MeshServerStatus {
  isRunning: boolean;
  host: string;
  port: number;
  bindMode?: 'all' | 'mesh_only';
  webProxyPort?: number;
}

export interface MeshTestResult {
  success: boolean;
  reachable: boolean;
  statusCode?: number;
  latencyMs: number;
  url: string;
  remoteStatus?: any;
  authorized?: boolean;
  accessStatus?: 'active' | 'revoked' | 'blocked' | 'unauthorized';
  blockedUntil?: string | null;
  error?: string;
}

export interface LawyerDeviceCredential {
  deviceId: string;
  lawyerId: string;
  lawyerName: string;
  deviceName: string;
  meshIp?: string;
  ipAddress?: string;
  authToken?: string | null;
  isActive: boolean;
  status?: 'active' | 'revoked' | 'blocked';
  isOnline?: boolean;
  pairedAt: string;
  lastSyncAt?: string | null;
  revokedAt?: string | null;
  blockedUntil?: string | null;
  blockedAt?: string | null;
  blockReason?: string | null;
  wipePending?: boolean;
}

export interface PendingApprovalItem {
  id: string;
  entityType:
    | 'client'
    | 'case'
    | 'session'
    | 'document'
    | 'archive'
    | 'execution'
    | 'borrow'
    | 'note'
    | 'audio_note'
    | 'field_expense';
  operation?: 'upsert' | 'delete';
  recordId: string;
  summary: string;
  /** قناة الفرز اللي الطلب وصل منها على المكتب: assistant | general_manager. */
  channel?: string;
  /** السجل الكامل — مش بيتبعت من المكتب في قائمة الاعتمادات (شوف recordPreview). */
  record?: any;
  /** معاينة مسطّحة من الحقول البسيطة للسجل. */
  recordPreview?: Record<string, any> | null;
  lawyerId: string;
  lawyerName: string;
  deviceId: string;
  status: 'pending_review' | 'approved' | 'rejected';
  submittedAt: string;
  reviewedAt?: string | null;
  rejectionReason?: string | null;
}

export interface LocalBackupInfo {
  id: string;
  fileName: string;
  filePath?: string;
  backupType?: 'full' | string;
  hasUiSettings?: boolean;
  label: string;
  createdAt: string;
  sizeBytes: number;
  integrityStatus?: 'verified' | 'legacy' | 'invalid';
  counts?: {
    cases: number;
    clients: number;
    sessions: number;
    documents?: number;
    financeTransactions?: number;
    pendingApprovals?: number;
  };
}

export interface BackupFileInspection {
  success: boolean;
  fileName?: string;
  backupType?: 'full' | string;
  hasUiSettings?: boolean;
  createdAt?: string;
  sizeBytes?: number;
  integrityStatus?: 'verified' | 'legacy' | 'invalid';
  counts?: {
    cases: number;
    clients: number;
    sessions: number;
    documents: number;
    financeTransactions: number;
  };
  error?: string;
  collection?: string;
}

export interface P2pNodeStatus {
  isActive: boolean;
  port: number;
  localIp: string;
  meshIp?: string;
  hasDedicatedMesh?: boolean;
  deviceId: string;
  publicKeyBase64: string;
  curve: string;
  allowNewPairing: boolean;
  activeConnectionsCount: number;
  trustedDevicesCount: number;
  pendingApprovalsCount?: number;
}

export interface PairedDevice {
  deviceId: string;
  deviceName: string;
  lawyerId?: string;
  lawyerName: string;
  pairedAt: string;
  lastSyncAt: string;
  ipAddress?: string;
  meshIp?: string;
  isActive?: boolean;
  status?: 'active' | 'revoked' | 'blocked';
  blockedUntil?: string | null;
  blockReason?: string | null;
  wipePending?: boolean;
  isOnline: boolean;
}

export interface P2pPairingResult {
  success: boolean;
  qrDataUrl?: string;
  pairingNonce?: string;
  expiresAt?: number;
  remainingSeconds?: number;
  error?: string;
  payload?: any;
}

export interface ElectronAPI {
  backup?: FullBackupAPI;
  isElectron: boolean;
  platform?: string;
  openFolder?: (path: string) => Promise<{ success: boolean; error?: string }>;
  createFolder?: (path: string) => Promise<{ success: boolean; error?: string }>;
  ensureCaseFolders?: (payload: {
    clientsBasePath?: string;
    clientName: string;
    clients?: Array<{ name: string; role?: string }>;
    opponentName: string;
    opponents?: Array<{ name: string; role?: string }>;
    clientRole?: string;
    opponentRole?: string;
    caseNo: string;
    caseSub?: string;
    caseCourt?: string;
    allCasesForClientOpp?: Array<{ no: string; sub?: string; court?: string }>;
  }) => Promise<{
    success: boolean;
    clientFolder?: string;
    opponentFolder?: string;
    caseFolder?: string;
    createdPaths?: string[];
    error?: string;
  }>;
  getAppVersion?: () => Promise<string>;
  openExternal?: (url: string) => Promise<{ success: boolean; error?: string }>;
  openGovWindow?: (url: string) => Promise<{ success: boolean; error?: string }>;
  openPdf?: (payload: {
    html: string;
    title?: string;
    fileName?: string;
  }) => Promise<{ success: boolean; filePath?: string; error?: string }>;
  savePdf?: (payload: {
    html: string;
    title?: string;
    fileName?: string;
  }) => Promise<{ success: boolean; canceled?: boolean; filePath?: string; error?: string }>;
  setZoomFactor?: (factor: number) => Promise<{ success: boolean; zoomFactor?: number; error?: string }>;
  getZoomFactor?: () => Promise<{ success: boolean; zoomFactor?: number }>;
  saveCase?: (caseData: any) => Promise<any>;
  updateCase?: (payload: { id: string; updates: any }) => Promise<any>;
  deleteCase?: (caseId: string) => Promise<any>;
  getAllCases?: (filters?: any) => Promise<any>;
  saveSession?: (sessionData: any) => Promise<any>;
  updateSession?: (payload: { id: string; updates: any }) => Promise<any>;
  deleteHearing?: (hearingId: string) => Promise<any>;
  deleteSession?: (sessionId: string) => Promise<any>;
  getAllHearings?: (filters?: any) => Promise<any>;
  saveClient?: (clientData: any) => Promise<any>;
  updateClient?: (payload: { id: string; updates: any }) => Promise<any>;
  deleteClient?: (clientId: string) => Promise<any>;
  getAllClients?: (searchQuery?: string) => Promise<any>;
  getAllData?: () => Promise<any>;
  saveAllData?: (data: any) => Promise<any>;
  saveDocumentFile?: (filePayload: {
    id?: string;
    fileName: string;
    contentBase64: string;
    title?: string;
    clientName?: string;
    caseNo?: string;
    mimeType?: string;
    sizeBytes?: number;
    senderName?: string;
    extractedText?: string;
    categoryId?: string;
    scannerSource?: string;
    documentScope?: 'case' | 'client';
    deviceType?: 'desktop' | 'mobile';
    syncWithMobile?: boolean;
    caseId?: string;
    clientId?: string;
    caseDir?: string;
    clientDir?: string;
    clientsBasePath?: string;
    createdAt?: string;
    updatedAt?: string;
  }) => Promise<{ success: boolean; filePath?: string; fileName?: string; document?: DocumentItem; error?: string }>;
  deleteDocumentItem?: (docId: string) => Promise<{ success: boolean; error?: string }>;
  getAllAudioNotes?: () => Promise<{ success: boolean; data: AudioNoteItem[]; error?: string }>;
  saveAudioNote?: (audioData: Partial<AudioNoteItem>) => Promise<{ success: boolean; data?: AudioNoteItem; error?: string }>;
  deleteAudioNote?: (audioId: string) => Promise<{ success: boolean; error?: string }>;
  readMediaDataUrl?: (payload: { filePath: string; mimeType?: string } | string) => Promise<{
    success: boolean;
    mimeType?: string;
    sizeBytes?: number;
    dataUrl?: string;
    error?: string;
  }>;
  p2p?: {
    getStatus: () => Promise<P2pNodeStatus>;
    startServer?: () => Promise<{ success: boolean; status?: P2pNodeStatus; error?: string }>;
    restartServer?: () => Promise<{ success: boolean; status?: P2pNodeStatus; error?: string }>;
    generateQr: (options?: {
      officeName?: string;
      port?: number;
      ipAddress?: string;
      meshIp?: string;
      lawyerId?: string;
      lawyerName?: string;
      deviceId?: string;
      authToken?: string;
    }) => Promise<P2pPairingResult>;
    getDevices: () => Promise<PairedDevice[]>;
    revokeDevice: (deviceId: string) => Promise<{ success: boolean; error?: string }>;
    syncPayload?: (payload: any) => Promise<any>;
    setAllowPairing: (allowed: boolean) => Promise<{ success: boolean; allowNewPairing: boolean }>;
    regenerateKeys: () => Promise<{ success: boolean; deviceId: string; publicKeyBase64: string; error?: string }>;
    onDevicePaired?: (callback: (device: PairedDevice) => void) => () => void;
    onDataSynced?: (callback: (payload: any) => void) => () => void;
    onDataPushed?: (callback: (payload: any) => void) => () => void;
    onStatusChanged?: (callback: (status: any) => void) => () => void;
    onDeviceRevoked?: (callback: (device: any) => void) => () => void;
  };
  mesh?: {
    getConfig: () => Promise<{ success: boolean; config?: MeshConfig; interfaces?: MeshInterfaceInfo; serverStatus?: MeshServerStatus; error?: string }>;
    saveConfig: (config: Partial<MeshConfig>) => Promise<{ success: boolean; config?: MeshConfig; interfaces?: MeshInterfaceInfo; serverStatus?: MeshServerStatus; error?: string }>;
    detectInterfaces: () => Promise<{ success: boolean; interfaces: MeshInterfaceInfo }>;
    testConnection: (target?: { meshIp?: string; ip?: string; port?: number }) => Promise<MeshTestResult>;
    listDevices: () => Promise<{ success: boolean; devices: LawyerDeviceCredential[] }>;
    issueDevice: (options: {
      lawyerId?: string;
      lawyerName: string;
      deviceName: string;
      meshIp?: string;
      serverMeshIp?: string;
    }) => Promise<{ success: boolean; device?: LawyerDeviceCredential; qrDataUrl?: string; payload?: any; error?: string }>;
    revokeDevice: (deviceId: string) => Promise<{ success: boolean; device?: LawyerDeviceCredential; error?: string }>;
    activateDevice?: (deviceId: string) => Promise<{ success: boolean; device?: LawyerDeviceCredential; error?: string }>;
    blockDevice?: (deviceId: string, durationMinutes: number, reason?: string) => Promise<{ success: boolean; device?: LawyerDeviceCredential; blockedUntil?: string; error?: string }>;
    unblockDevice?: (deviceId: string) => Promise<{ success: boolean; device?: LawyerDeviceCredential; error?: string }>;
    deleteDevice?: (deviceId: string) => Promise<{ success: boolean; deviceId?: string; deleted?: boolean; error?: string; message?: string }>;
    generateProvisionQr: (options: any) => Promise<{ success: boolean; qrDataUrl?: string; payload?: any; error?: string }>;
    getApprovals: (statusFilter?: string) => Promise<{ success: boolean; items: PendingApprovalItem[] }>;
    approveSubmission: (approvalId: string) => Promise<{
      success: boolean;
      item?: PendingApprovalItem;
      savedRecord?: any;
      deletedId?: string;
      deletedEntityType?: string;
      deletedAt?: string;
      error?: string;
    }>;
    rejectSubmission: (approvalId: string, reason?: string) => Promise<{ success: boolean; item?: PendingApprovalItem; error?: string }>;
    createBackup: (label?: string) => Promise<{ success: boolean; backupType?: string; fileName?: string; createdAt?: string; prunedCount?: number; activeDirectory?: string; error?: string }>;
    listBackups: () => Promise<{ success: boolean; backups: LocalBackupInfo[] }>;
    getAuditLog: (limit?: number) => Promise<{ success: boolean; entries: Array<{ at: string; entityType: string; action: string; recordId: string; source: string }> }>;
    restoreBackup: (fileNameOrId: string) => Promise<{ success: boolean; restoredFrom?: string; error?: string }>;
    chooseBackupDirectory: () => Promise<string | null>;
    chooseBackupFile: (initialPath?: string) => Promise<string | null>;
    inspectBackupFile: (backupPath: string) => Promise<BackupFileInspection>;
    openBackupDirectory: () => Promise<{ success: boolean; error?: string }>;
    restoreBackupFromPath: (backupPath: string) => Promise<{ success: boolean; restoredFrom?: string; error?: string }>;
    deleteBackup?: (fileNameOrId: string) => Promise<{ success: boolean; deletedFileName?: string; error?: string }>;
    deleteAllBackups?: () => Promise<{ success: boolean; deletedCount?: number; error?: string }>;
    onPendingReceived?: (callback: (payload: any) => void) => () => void;
    onDataSynced?: (callback: (payload: any) => void) => () => void;
  };
}

declare global {
  interface Window {
    electronAPI?: ElectronAPI;
    /** نفس جسر الغلاف باسمه الحقيقي (Tauri). electronAPI اسم قديم بيفضل للتوافق. */
    hostApi?: ElectronAPI;
    nativeAPI?: { isElectron: boolean; openFolder: (path: string) => Promise<any> };
  }
}

/** المدخلات اللي كل شاشات الذكاء القضائي بتاخدها من المكتب: نفس الست مصادر
 * ونفس معالجات الإضافة. كانت مكتوبة حرفيًا في كل شاشة. */
export interface JudicialSourcesProps {
  cases: CaseItem[];
  clients: Client[];
  sessions: Session[];
  executions: ExecutionItem[];
  notes: NoteItem[];
  documents: DocumentItem[];
  onAddNotice?: (notice: Partial<ExecutionItem>) => void;
  onAddSession?: (session: Omit<Session, 'id'>) => void;
  onAddNote?: (note: Omit<NoteItem, 'id'>) => void;
  onNotify?: (msg: string) => void;
}
