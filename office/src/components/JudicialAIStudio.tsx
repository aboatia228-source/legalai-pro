import { UI } from '../lib/uiText';
import React, { useState, useEffect, useMemo, useRef } from 'react';
import {
  X,
  Scale,
  FileText,
  Copy,
  Check,
  Printer,
  Download,
  FolderPlus,
  Building2,
  Gavel,
  AlertCircle,
  Stamp,
  Scroll,
  RefreshCw,
  FileEdit,
  Eye,
  UserPlus,
  Trash2,
  SlidersHorizontal,
  ZoomIn,
  ZoomOut,
  RotateCcw,
  Brain,
  Wand2,
  ShieldCheck,
  PlusCircle,
  Ruler,
} from 'lucide-react';
import { CaseItem, Client, DocumentItem, ExecutionItem, LawyerProfile, NoteItem, Session } from '../types';
import {
  CourtDocumentData,
  buildCourtDocumentPlainText,
  generateStructuredCourtDocument,
  inferPlaintiffGender,
  parseRequestsToBulletItems,
  renderEgyptianCourtDocumentHtml,
} from '../lib/lawsuitDraftEngine';
import {
  AiDraftMode,
  AiJudicialDefense,
  AiJudicialDraftResult,
  JudicialDraftSeed,
  buildJudicialCaseContext,
  requestAiJudicialDraft,
} from '../lib/judicialAiClient';
import { printHtmlDocument } from '../lib/printPdfUtils';
import { APP_LOGO_DATA_URI, APP_LOGO_PRINT_DATA_URI } from '../lib/appLogo';
import { FORM_LOGO_DATA_URI, FORM_WATERMARK_DATA_URI } from '../lib/docx/formAssets';
import { PleadingWordEditor, WORD_TOOLBAR_SLOT_ID } from './PleadingWordEditor';
import { PleadingDesignPanel } from './PleadingDesignPanel';
import { PAPER_POINTS, loadDesign, ptToPx, saveDesign } from '../lib/docx/design';
import type { PleadingDesign } from '../lib/docx/design';
import { buildPleadingDocx, dataUriToBytes, saveDocx } from '../lib/docx/exportPleading';
import {
  buildRichBodySeed,
  letterheadFromCourtDoc,
  makeWatermarkPng,
  marginLinesFromCourtDoc,
  marginTitleFromCourtDoc,
} from '../lib/docx/fromCourtDoc';

export type JudicialCategory =
  | 'notices'
  | 'civil'
  | 'family'
  | 'criminal'
  | 'administrative'
  | 'order'
  | 'contract';

export interface JudicialAIStudioProps {
  mode?: 'tab' | 'modal';
  onClose?: () => void;
  initialCategory?: JudicialCategory;
  initialType?: string;
  profile?: LawyerProfile;
  onSaveProfile?: (profile: LawyerProfile) => void;
  cases?: CaseItem[];
  clients?: Client[];
  sessions?: Session[];
  executions?: ExecutionItem[];
  notes?: NoteItem[];
  documents?: DocumentItem[];
  draftSeed?: JudicialDraftSeed | null;
  onAddCase?: (newCase: Partial<CaseItem>) => void;
  onAddNotice?: (newNotice: Partial<ExecutionItem>) => void;
  onAddNote?: (note: Omit<NoteItem, 'id'>) => void;
  onNotify?: (msg: string) => void;
}

interface LawsuitPreset {
  id: string;
  category: JudicialCategory;
  shortLabel?: string;
  marginLabel?: string;
  title: string;
  court: string;
  courtAddress?: string;
  caseTypeLabel?: string;
  plaintiffRole: string;
  defendantRole: string;
  plaintiffGender?: 'male' | 'female';
  defaultPlaintiff: string;
  defaultDefendant: string;
  defaultFacts: string;
  legalArticles: string;
  defaultRequests: string;
}

interface LetterheadPrefs {
  officeTitle: string;
  lawyerName: string;
  lawyerTitle: string;
  officeSubtitleAr: string;
  officePhone: string;
  lawyerAddress: string;
  officeNameEn: string;
  officeSubtitleEn: string;
  showEnglishHeader: boolean;
  showWatermark: boolean;
  /** شعار المكتب (صورة base64) — يتغير مع المكتب، فلا يُثبت في الكود */
  logoDataUri?: string;
}

const COURT_FONT_STYLE: React.CSSProperties = {
  fontFamily: "'Amiri', 'Traditional Arabic', 'Sakkal Majalla', 'Times New Roman', serif",
};

const LETTERHEAD_STORAGE_KEY = 'pro_court_letterhead_prefs';

function parseCaseNumberAndYear(rawNo?: string): { number: string; year: string } {
  const s = (rawNo || '').trim();
  if (!s) return { number: '', year: '' };
  const match = s.match(/(\d+)\s*(?:لسنة|\/|-)\s*(\d{4})/);
  if (match) return { number: match[1], year: match[2] };
  const nums = s.match(/\d+/g);
  if (nums && nums.length >= 2) return { number: nums[0], year: nums[1] };
  if (nums && nums.length === 1) return { number: nums[0], year: String(new Date().getFullYear()) };
  return { number: s, year: String(new Date().getFullYear()) };
}

/** Auto-growing borderless textarea for seamless free-form editing inside the A4 paper */
const SheetTextarea: React.FC<{
  value: string;
  onChange: (val: string) => void;
  className?: string;
  style?: React.CSSProperties;
  placeholder?: string;
  rows?: number;
  dir?: 'rtl' | 'ltr';
}> = ({ value, onChange, className = '', style, placeholder, rows = 1, dir = 'rtl' }) => {
  const ref = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${el.scrollHeight}px`;
  }, [value]);

  return (
    <textarea
      ref={ref}
      rows={rows}
      dir={dir}
      value={value}
      placeholder={placeholder}
      onChange={(e) => onChange(e.target.value)}
      style={style}
      className={`w-full bg-transparent border border-dashed border-slate-300/80 hover:border-amber-600/60 focus:border-amber-700 focus:bg-amber-50/30 rounded px-1 py-0.5 focus:outline-none resize-none overflow-hidden transition-colors ${className}`}
    />
  );
};

export const JudicialAIStudio: React.FC<JudicialAIStudioProps> = ({
  mode = 'tab',
  onClose,
  initialCategory = 'notices',
  initialType = '',
  profile,
  onSaveProfile,
  cases = [],
  clients = [],
  sessions = [],
  executions = [],
  notes = [],
  documents = [],
  draftSeed = null,
  onAddCase,
  onAddNotice,
  onAddNote,
  onNotify,
}) => {
  const savedPrefs = useMemo<Partial<LetterheadPrefs>>(() => {
    try {
      const raw = localStorage.getItem(LETTERHEAD_STORAGE_KEY);
      return raw ? JSON.parse(raw) : {};
    } catch {
      return {};
    }
  }, []);

  const [category, setCategory] = useState<JudicialCategory>(initialCategory);
  const [activePresetId, setActivePresetId] = useState<string>('re-notice');
  const [lawsuitType, setLawsuitType] = useState<string>(
    initialType || UI.t04
  );
  const [marginTitle, setMarginTitle] = useState<string>('إعادة إعلان بصحيفة الدعوى');
  const [selectedCaseId, setSelectedCaseId] = useState<string>('');

  // بيانات القيد والجلسات والمحضرين
  const [caseNumber, setCaseNumber] = useState<string>('');
  const [caseYear, setCaseYear] = useState<string>(String(new Date().getFullYear()));
  const [caseTypeLabel, setCaseTypeLabel] = useState<string>('مدني كلي');
  const [previousSessionDate, setPreviousSessionDate] = useState<string>('');
  const [nextSessionDate, setNextSessionDate] = useState<string>('');

  const [court, setCourt] = useState<string>('محكمة بلقاس الجزئية');
  const [courtAddress, setCourtAddress] = useState<string>('مجمع المحاكم');
  const [bailiffCourt, setBailiffCourt] = useState<string>('بلقاس الجزئية');
  const [district, setDistrict] = useState<string>('');

  // بيانات الأطراف
  const [plaintiff, setPlaintiff] = useState<string>('');
  const [plaintiffGender, setPlaintiffGender] = useState<'male' | 'female'>('male');
  const [plaintiffRole, setPlaintiffRole] = useState<string>('مدعٍ');
  const [plaintiffAddress, setPlaintiffAddress] = useState<string>('');

  const [defendant, setDefendant] = useState<string>('');
  const [defendantRole, setDefendantRole] = useState<string>('مدعى عليه');
  const [defendantAddress, setDefendantAddress] = useState<string>('');
  const [showSecondDefendant, setShowSecondDefendant] = useState<boolean>(false);
  const [defendant2, setDefendant2] = useState<string>('');
  const [defendant2Address, setDefendant2Address] = useState<string>('');

  // الترويسة الثنائية والشعار المائي (تسحب تلقائياً من ملف المكتب مع إمكانية التعديل)
  const [officeTitle, setOfficeTitle] = useState<string>(savedPrefs.officeTitle || 'مكتب الأستاذ');
  const [lawyerName, setLawyerName] = useState<string>(profile?.name || savedPrefs.lawyerName || '');
  const [lawyerTitle, setLawyerTitle] = useState<string>(profile?.title || savedPrefs.lawyerTitle || 'المحامي');
  const [officeSubtitleAr, setOfficeSubtitleAr] = useState<string>(
    profile?.officeSubtitleAr || savedPrefs.officeSubtitleAr || UI.t26
  );
  const [officePhone, setOfficePhone] = useState<string>(profile?.phone || savedPrefs.officePhone || '');
  const [lawyerAddress, setLawyerAddress] = useState<string>(profile?.address || savedPrefs.lawyerAddress || '');
  const [officeNameEn, setOfficeNameEn] = useState<string>(
    profile?.officeNameEn || savedPrefs.officeNameEn || 'Law Office & Legal Services'
  );
  const [officeSubtitleEn, setOfficeSubtitleEn] = useState<string>(
    profile?.officeSubtitleEn || savedPrefs.officeSubtitleEn || 'Legal Services and Consultancy'
  );
  const [showEnglishHeader, setShowEnglishHeader] = useState<boolean>(
    savedPrefs.showEnglishHeader !== undefined ? savedPrefs.showEnglishHeader : true
  );
  const [showWatermark, setShowWatermark] = useState<boolean>(
    savedPrefs.showWatermark !== undefined ? savedPrefs.showWatermark : true
  );
  const [logoDataUri, setLogoDataUri] = useState<string>(savedPrefs.logoDataUri || '');
  const [showLetterheadDrawer, setShowLetterheadDrawer] = useState<boolean>(false);

  // متن العريضة
  const [facts, setFacts] = useState<string>('');
  const [legalArticles, setLegalArticles] = useState<string>('');
  const [customRequests, setCustomRequests] = useState<string>('');

  const [loading, setLoading] = useState<boolean>(false);
  const [generatedDoc, setGeneratedDoc] = useState<CourtDocumentData | null>(null);
  const [isDirectSheetEdit, setIsDirectSheetEdit] = useState<boolean>(true);
  const [sheetZoom, setSheetZoom] = useState<number>(0.86);
  const [isAutoFitZoom, setIsAutoFitZoom] = useState<boolean>(true);
  const [autoFitScale, setAutoFitScale] = useState<number>(0.86);
  const [paperHeight, setPaperHeight] = useState<number>(1123);
  const [noticeMsg, setNoticeMsg] = useState<string | null>(null);
  const [copied, setCopied] = useState<boolean>(false);

  // تنسيق حر مثل الوورد: المتن مستند واحد ينسّقه كما يشاء، والملف ينزل .docx بنفس التنسيق
  const [isWordMode, setIsWordMode] = useState<boolean>(false);
  const [richBodyHtml, setRichBodyHtml] = useState<string>('');
  const richSeedRef = useRef<string>('');

  // تصميم العريضة: يُحفظ مرة واحدة وتخرج به كل العرايض (مقاس الورق، الهوامش، الهامش، العلامة المائية، المتن)
  const [design, setDesign] = useState<PleadingDesign>(() => loadDesign());
  const [showDesignPanel, setShowDesignPanel] = useState<boolean>(false);
  const paperPt = PAPER_POINTS[design.pageSize] || PAPER_POINTS.a4;
  const sheetWidthPx = ptToPx(paperPt.w);
  const sheetHeightPx = ptToPx(paperPt.h);
  const marginColumnPx = Math.max(70, ptToPx((design.marginBox.widthPt || 68) + 16));

  // الصياغة الذكية عبر النموذج المدمج على الخادم
  const [aiMode, setAiMode] = useState<AiDraftMode>('full_draft');
  const [aiPrompt, setAiPrompt] = useState<string>('');
  const [aiOpponentArgs, setAiOpponentArgs] = useState<string>('');
  const [includeCaseDocuments, setIncludeCaseDocuments] = useState<boolean>(true);
  const [aiDraftLoading, setAiDraftLoading] = useState<boolean>(false);
  const [aiDraftError, setAiDraftError] = useState<string | null>(null);
  const [aiDraftResult, setAiDraftResult] = useState<AiJudicialDraftResult | null>(null);
  const [showAiDraftPanel, setShowAiDraftPanel] = useState<boolean>(true);

  const selectedCaseObj = useMemo(
    () => (selectedCaseId ? cases.find((c) => c.id === selectedCaseId) || null : null),
    [cases, selectedCaseId]
  );

  const selectedCaseContext = useMemo(() => {
    if (!selectedCaseObj) return null;
    return buildJudicialCaseContext({
      caseItem: selectedCaseObj,
      clients,
      sessions,
      executions,
      notes,
      documents,
    });
  }, [selectedCaseObj, clients, sessions, executions, notes, documents]);

  const paperDeskRef = useRef<HTMLDivElement>(null);
  const paperSheetRef = useRef<HTMLDivElement>(null);
  const isTabMode = mode === 'tab';
  const effectiveZoom = isAutoFitZoom ? autoFitScale : sheetZoom;

  useEffect(() => {
    const deskEl = paperDeskRef.current;
    if (!deskEl) return;

    const updateFitScale = () => {
      const style = window.getComputedStyle(deskEl);
      const padLeft = parseFloat(style.paddingLeft || '0') || 0;
      const padRight = parseFloat(style.paddingRight || '0') || 0;
      const availableWidth = Math.max(240, deskEl.clientWidth - padLeft - padRight - 4);
      const nextFit = Math.max(0.35, Math.min(1, Number((availableWidth / 794).toFixed(3))));
      setAutoFitScale(nextFit);
    };

    updateFitScale();
    const observer = new ResizeObserver(updateFitScale);
    observer.observe(deskEl);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const sheetEl = paperSheetRef.current;
    if (!sheetEl) return;

    const updateSheetHeight = () => {
      const measured = sheetEl.offsetHeight || 1123;
      setPaperHeight(Math.max(1123, measured));
    };

    updateSheetHeight();
    const observer = new ResizeObserver(updateSheetHeight);
    observer.observe(sheetEl);
    return () => observer.disconnect();
  }, [generatedDoc, isDirectSheetEdit]);

  useEffect(() => {
    if (profile?.name && !lawyerName) setLawyerName(profile.name);
    if (profile?.title && lawyerTitle === 'المحامي') setLawyerTitle(profile.title);
    if (profile?.phone && !officePhone) setOfficePhone(profile.phone);
    if (profile?.address && !lawyerAddress) setLawyerAddress(profile.address);
    if (profile?.officeSubtitleAr) setOfficeSubtitleAr(profile.officeSubtitleAr);
    if (profile?.officeNameEn) setOfficeNameEn(profile.officeNameEn);
    if (profile?.officeSubtitleEn) setOfficeSubtitleEn(profile.officeSubtitleEn);
  }, [profile]);

  const presets: LawsuitPreset[] = useMemo(
    () => [
      // ====== إعلانات المحضرين والتجديد وتصحيح الشكل ======
      {
        id: 're-notice',
        category: 'notices',
        shortLabel: 'إعادة إعلان',
        marginLabel: 'إعادة إعلان بصحيفة الدعوى',
        title: UI.t04,
        court: 'محكمة بلقاس الجزئية - الدائرة المدنية',
        courtAddress: 'مبنى محكمة بلقاس الجزئية',
        caseTypeLabel: 'مدني جزئي',
        plaintiffRole: 'مدعٍ',
        defendantRole: 'مدعى عليه',
        plaintiffGender: 'male',
        defaultPlaintiff: 'السيد / عادل مراد إسكندر',
        defaultDefendant: 'السيد / شريف أنور غنيم',
        defaultFacts:
          'أقام الطالب الدعوى المرقومة بصدر هذا الإعلان، وبجلسة نظرها لم يحضر المعلن إليه وتبين أنه لم يُعلن لشخصه، فقررت المحكمة تأجيل الدعوى لإعادة إعلانه بصحيفة الدعوى وتكليفه بالحضور قانوناً تلافياً لأي بطلان.',
        legalArticles:
          'وحيث تنص المادة (84) من قانون المرافعات المدنية والتجارية على أنه:\n"إذا تخلف المدعى عليه وحده في الجلسة الأولى وكانت صحيفة الدعوى قد أعلنت لشخصه حكمت المحكمة في الدعوى، فإذا لم يكن قد أعلن لشخصه كان على المحكمة في غير الدعاوى المستعجلة تأجيل نظر القضية إلى جلسة تالية يعلن المدعي بها الخصم الغائب، ويعتبر الحكم في الدعوى في الحالتين حكماً حضورياً."',
        defaultRequests:
          'الحكم للطالب بكافة الطلبات الختامية الواردة بأصل صحيفة الدعوى مع إلزام المعلن إليه بالمصروفات القضائية ومقابل أتعاب المحاماة.',
      },
      {
        id: 'correct-form',
        category: 'notices',
        shortLabel: 'تصحيح شكل الدعوى',
        marginLabel: 'إعلان بتصحيح شكل الدعوى',
        title: UI.t09,
        court: 'محكمة دكرنس الكلية - الدائرة المدنية',
        courtAddress: 'مبنى محكمة دكرنس الكلية',
        caseTypeLabel: 'مدني كلي',
        plaintiffRole: 'مدعٍ',
        defendantRole: 'مدعى عليه',
        plaintiffGender: 'male',
        defaultPlaintiff: 'السيد / أحمد محمود إبراهيم',
        defaultDefendant: 'السيد / خالد عبد الرحمن علي',
        defaultFacts:
          'سبق للطالب إقامة الدعوى الماثلة بالطلبات المبينة بأصل الصحيفة، وبجلسة المرافعة السابقة صرحت المحكمة بالتأجيل للإعلان بتصحيح شكل الدعوى وتعديل الطلبات الختامية وشرح وتحديد المستحقات القانونية والمالية وإعلان المعلن إليه قانوناً على يد محضر.',
        legalArticles:
          'وحيث تنص المادة (115) من قانون المرافعات المدنية والتجارية على أنه:\n"إذا رأت المحكمة أن الدفع بعدم قبول الدعوى لعيب في صفة المدعى عليه قائم على أساس أجلت الدعوى لإعلان ذي الصفة."\nكما تقرر المادتان (123 و124) مرافعات حق المدعي في تعديل طلباته الختامية قبل إقفال باب المرافعة.',
        defaultRequests:
          'أولاً: قبول تصحيح شكل الدعوى وتعديل الطلبات الختامية على النحو المبين بصدر هذا الإعلان.\nثانياً: الحكم للطالب بالطلبات المعدلة حالاً ومستقبلاً مع إلزام المعلن إليه بالمصروفات القضائية ومقابل أتعاب المحاماة.',
      },
      {
        id: 'renew-struck',
        category: 'notices',
        shortLabel: 'التجديد من الشطب',
        marginLabel: UI.t07,
        title: 'إعلان بالتجديد من الشطب (مادة 82 مرافعات)',
        court: 'محكمة شمال القاهرة الابتدائية - الدائرة المدنية',
        courtAddress: 'مجمع المحاكم',
        caseTypeLabel: 'مدني كلي',
        plaintiffRole: 'مدعٍ',
        defendantRole: 'مدعى عليه',
        plaintiffGender: 'male',
        defaultPlaintiff: 'السيد / محمود حسن عبد العال',
        defaultDefendant: 'السيد / طارق عبد الوهاب مسعود',
        defaultFacts:
          'تداولت الدعوى بالجلسات أمام المحكمة الموقرة، وبجلسة المرافعة السابقة قررت المحكمة شطب الدعوى عملاً بالمادة 82 مرافعات. وحيث لم ينقضِ ميعاد الستين يوماً المقرر قانوناً لتجديد الدعوى من الشطب، فإن الطالب يبادر بتجديد السير فيها وإعلان المعلن إليه بالجلسة المحددة.',
        legalArticles:
          'وحيث تنص المادة (82) من قانون المرافعات المدنية والتجارية على أنه:\n"إذا لم يحضر المدعي ولا المدعى عليه حكمت المحكمة في الدعوى إذا كانت صالحة للحكم فيها وإلا قررت شطبها، فإذا انقضى ستون يوماً ولم يطلب أحد الخصوم السير فيها، أو لم يحضر الطرفان بعد السير فيها اعتبرت كأن لم تكن."',
        defaultRequests:
          'أولاً: قبول التجديد من الشطب شكلاً لتقديمه وإعلانه خلال الميعاد القانوني المقرر بالمادة (82) مرافعات.\nثانياً: الحكم للطالب بكافة الطلبات الواردة بأصل صحيفة الدعوى مع إلزام المعلن إليه بالمصروفات القضائية ومقابل أتعاب المحاماة.',
      },
      {
        id: 'resume-suspension',
        category: 'notices',
        shortLabel: 'تعجيل من الوقف',
        marginLabel: UI.t08,
        title: 'إعلان بالتعجيل من الوقف واستئناف السير في الدعوى',
        court: 'محكمة جنوب القاهرة الابتدائية - الدائرة المدنية',
        courtAddress: 'مجمع المحاكم',
        caseTypeLabel: 'مدني كلي',
        plaintiffRole: 'مدعٍ',
        defendantRole: 'مدعى عليه',
        plaintiffGender: 'male',
        defaultPlaintiff: 'السيد / ياسر عبد الفتاح سالم',
        defaultDefendant: 'السيد / إبراهيم السيد مرزوق',
        defaultFacts:
          'تداولت الدعوى بالجلسات وقررت المحكمة وقف الدعوى، وحيث زال سبب الوقف أو انقضى أجله القانوني، فإن الطالب يعجل السير في الدعوى ويعلن المعلن إليه بالجلسة المحددة لنظرها.',
        legalArticles:
          'المواد 99 و 128 و 129 من قانون المرافعات المدنية والتجارية بشأن تعجيل الدعوى من الوقف خلال المواعيد القانونية المقررة.',
        defaultRequests:
          'أولاً: قبول التعجيل من الوقف شكلاً واستئناف السير في الدعوى.\nثانياً: الحكم للطالب بكافة الطلبات الواردة بأصل الصحيفة مع إلزام المعلن إليه بالمصروفات القضائية ومقابل أتعاب المحاماة.',
      },
      {
        id: 'join-party',
        category: 'notices',
        shortLabel: 'إدخال خصم جديد',
        marginLabel: 'إعلان بإدخال خصم جديد',
        title: 'إعلان بإدخال خصم جديد في الدعوى (مادة 117 مرافعات)',
        court: 'محكمة شمال القاهرة الابتدائية - الدائرة المدنية',
        courtAddress: 'مجمع المحاكم',
        caseTypeLabel: 'مدني كلي',
        plaintiffRole: 'مدعية',
        defendantRole: 'خصم مدخل في الدعوى',
        plaintiffGender: 'female',
        defaultPlaintiff: 'السيدة / فاطمة حسن الأنصاري',
        defaultDefendant: 'السيد / وليد عاطف النجار',
        defaultFacts:
          'تداولت الدعوى بالجلسات وصرحت المحكمة الموقرة للطالبة بإدخال المعلن إليه خصماً جديداً في الدعوى ليصدر الحكم في مواجهته ولكي يقدم ما تحت يده من مستندات.',
        legalArticles:
          'المادتان 117 و 118 من قانون المرافعات المدنية والتجارية بشأن إدخال من كان يصح اختصامه عند رفع الدعوى.',
        defaultRequests:
          'قبول إدخال المعلن إليه خصماً في الدعوى والحكم في مواجهته بكافة الطلبات الواردة بأصل الصحيفة مع إلزامه بالمصروفات القضائية ومقابل أتعاب المحاماة.',
      },
      {
        id: 'origin-service',
        category: 'notices',
        shortLabel: 'إعلان أصل الصحيفة',
        marginLabel: 'إعلان بأصل الصحيفة',
        title: UI.t06,
        court: 'محكمة القاهرة الجديدة الابتدائية',
        courtAddress: 'مجمع المحاكم',
        caseTypeLabel: 'مدني كلي',
        plaintiffRole: 'مدعٍ',
        defendantRole: 'مدعى عليه',
        plaintiffGender: 'male',
        defaultPlaintiff: 'السيد / محمد حسام الدين كمال',
        defaultDefendant: 'السيد / حسام صبري عبد الرحيم',
        defaultFacts:
          'أودع الطالب صحيفة الدعوى قلم كتاب المحكمة وقيدت بالجدول وتحدد لنظرها الجلسة المحددة، وعملاً بنصوص قانون المرافعات يتم إعلان المعلن إليه بأصل الصحيفة خلال الميعاد القانوني.',
        legalArticles: 'المواد 63 و 65 و 68 و 70 من قانون المرافعات المدنية والتجارية.',
        defaultRequests:
          'الحكم للطالب بكافة الطلبات الواردة بأصل صحيفة الدعوى مع إلزام المعلن إليه بالمصروفات القضائية ومقابل أتعاب المحاماة.',
      },
      {
        id: 'bailiff-warning',
        category: 'notices',
        shortLabel: 'إنذار على يد محضر',
        marginLabel: UI.t10,
        title: 'إنذار رسمي على يد محضر بالتكليف بالوفاء',
        court: 'قلم محضري المحكمة المختصة',
        courtAddress: 'مقر المحكمة المختصة',
        caseTypeLabel: 'إنذار رسمي',
        plaintiffRole: 'طالب / منذر',
        defendantRole: 'منذر إليه',
        plaintiffGender: 'male',
        defaultPlaintiff: 'السيد / عماد الدين مصطفى كامل',
        defaultDefendant: 'السيد / رامي سليمان جرجس',
        defaultFacts:
          'التزم المنذر إليه بموجب العقد المؤرخ بين الطرفين بسداد المستحقات المالية والالتزامات التعاقدية في مواعيدها، إلا أنه تقاعس عن الوفاء رغم مطالبته ودياً مما استوجب توجيه هذا الإنذار الرسمي.',
        legalArticles:
          'المواد 147 و 157 و 218 من القانون المدني المصري بشأن الإعذار الرسمي والوفاء بالالتزامات التعاقدية.',
        defaultRequests:
          'التنبيه على المنذر إليه بسداد المستحقات وتنفيذ التزاماته خلال خمسة عشر يوماً من تاريخ استلام الإنذار وإلا سيضطر الطالب لاتخاذ الإجراءات القضائية مع إلزامه بالمصروفات والأتعاب.',
      },

      // ====== دعاوى مدنية وتجارية ======
      {
        id: 'sale-validity',
        category: 'civil',
        shortLabel: 'صحة ونفاذ عقار',
        marginLabel: UI.t17,
        title: 'دعوى صحة ونفاذ عقد بيع عقار',
        court: 'محكمة شمال القاهرة الابتدائية - الدائرة المدنية الكلية',
        courtAddress: 'مجمع محاكم شمال القاهرة',
        caseTypeLabel: 'مدني كلي',
        plaintiffRole: 'مدعٍ (المشتري)',
        defendantRole: 'مدعى عليه (البائع)',
        plaintiffGender: 'male',
        defaultPlaintiff: 'السيد / أحمد محمود إبراهيم',
        defaultDefendant: 'السيد / خالد عبد الرحمن علي',
        defaultFacts:
          'بموجب عقد بيع ابتدائي باع المعلن إليه للطالب كامل أرض وبناء العقار الموضح الحدود والمعالم بالعقد نظير ثمن مدفوع بالكامل بمجلس العقد، وامتنع البائع عن الحضور للشهر العقاري لنقل التكليف رغم إنذاره رسمياً.',
        legalArticles:
          'المادتان 418 و 206 من القانون المدني، والمادتان 65 و 126 مكرر من قانون المرافعات بشأن القيد والشهر العقاري.',
        defaultRequests:
          'الحكم بصحة ونفاذ عقد البيع الابتدائي وجعل الحكم سنداً ناقلاً للملكية مع إلزام المعلن إليه بالمصروفات القضائية ومقابل أتعاب المحاماة.',
      },
      {
        id: 'signature-validity',
        category: 'civil',
        shortLabel: 'صحة توقيع',
        marginLabel: 'دعوى صحة توقيع',
        title: 'دعوى صحة توقيع على عقد بيع ابتدائي',
        court: 'محكمة مدينة نصر الجزئية - دائرة صحة التوقيع',
        courtAddress: 'مجمع محاكم مدينة نصر',
        caseTypeLabel: 'صحة توقيع',
        plaintiffRole: 'مدعٍ',
        defendantRole: 'مدعى عليه',
        plaintiffGender: 'male',
        defaultPlaintiff: 'السيد / محمد حسام الدين كمال',
        defaultDefendant: 'السيد / طارق عبد الوهاب مسعود',
        defaultFacts:
          'بموجب عقد بيع ابتدائي حرر المعلن إليه للطالب المحرر العرفي ومهره بتوقيعه وبصمته، ويبتغي الطالب إثبات صحة توقيع المعلن إليه حفظاً لحقوقه عملاً بنص المادة 45 من قانون الإثبات.',
        legalArticles: 'المادة 45 من قانون الإثبات في المواد المدنية والتجارية رقم 25 لسنة 1968.',
        defaultRequests:
          'الحكم بصحة توقيع وبصمة المعلن إليه المذيل بهما العقد المؤرخ مع إلزامه بالمصروفات القضائية ومقابل أتعاب المحاماة.',
      },
      {
        id: 'eviction-usurp',
        category: 'civil',
        shortLabel: 'طرد للغصب والتسليم',
        marginLabel: 'دعوى طرد للغصب',
        title: 'دعوى طرد للغصب والتسليم وريع',
        court: 'محكمة الجيزة الابتدائية - الدائرة المدنية',
        courtAddress: 'مجمع محاكم الجيزة',
        caseTypeLabel: 'مدني كلي',
        plaintiffRole: 'مدعية (المالكة)',
        defendantRole: 'مدعى عليه (الغاصب)',
        plaintiffGender: 'female',
        defaultPlaintiff: 'السيدة / فاطمة حسن الأنصاري',
        defaultDefendant: 'السيد / إبراهيم السيد مرزوق',
        defaultFacts:
          'تمتلك الطالبة بموجب العقد المسجل الشقة السكنية المبينة الحدود، وقام المعلن إليه بوضع يده عليها بطريق الغصب دون سند مشروع أو إيجارة، وامتنع عن الإخلاء والتسليم رغم إنذاره.',
        legalArticles: 'المادة 802 من القانون المدني، وقواعد محكمة النقض في حماية حق الملكية وجبر ضرر الغصب بالريع.',
        defaultRequests:
          'الحكم بطرد المعلن إليه من العين وتسليمها خالية من الشواغل والأشخاص مع إلزامه بمقابل ريع شهري من تاريخ الغصب حتى التسليم الفعلي والمصروفات.',
      },
      {
        id: 'contract-rescission',
        category: 'civil',
        shortLabel: 'فسخ عقد وتعويض',
        marginLabel: 'دعوى فسخ وتعويض',
        title: 'دعوى فسخ عقد بيع والشرط الجزائي والتعويض',
        court: 'محكمة القاهرة الجديدة الابتدائية - الدائرة المدنية الكلية',
        courtAddress: 'مجمع محاكم القاهرة الجديدة',
        caseTypeLabel: 'مدني كلي',
        plaintiffRole: 'مدعٍ',
        defendantRole: 'مدعى عليه',
        plaintiffGender: 'male',
        defaultPlaintiff: 'السيد / ياسر عبد الفتاح سالم',
        defaultDefendant: 'شركة الأفق للتطوير العقاري (يمثلها الممثل القانوني)',
        defaultFacts:
          'تعاقد الطالب مع الشركة المدعى عليها على شراء وحدة تحت الإنشاء وسدد الأقساط المستحقة، إلا أن الشركة أخلت بالتزامها الجوهري بالتسليم وتحقق الشرط الفاسخ الصريح.',
        legalArticles: 'المادتان 157 و 158 من القانون المدني في الفسخ، والمادة 223 مدني في الشرط الجزائي.',
        defaultRequests:
          'الحكم بفسخ عقد البيع وإلزام المدعى عليها برد المبالغ المسددة مع الشرط الجزائي والتعويض والمصروفات.',
      },
      {
        id: 'legal-defenses-memo',
        category: 'civil',
        shortLabel: 'مذكرة دفوع قانونية',
        marginLabel: 'صحيفة استئناف ودفاع',
        title: 'صحيفة استئناف وأوجه دفاع قانونية',
        court: 'محكمة استئناف القاهرة - الدائرة المدنية',
        courtAddress: 'دار القضاء العالي / محكمة الاستئناف',
        caseTypeLabel: 'استئناف مدني',
        plaintiffRole: 'المستأنف',
        defendantRole: 'المستأنف ضده',
        plaintiffGender: 'male',
        defaultPlaintiff: 'السيد / طارق منصور علام',
        defaultDefendant: 'السيد / محمود عبد الحميد بدر',
        defaultFacts:
          'استئناف الحكم الصادر في الدعوى مع التمسك بالدفع بعدم قبول الدعوى لانتفاء الصفة والمصلحة، وسقوط الحق بالتقادم، وبطلان الإعلان لعدم تمامه على الموطن القانوني الصحيح.',
        legalArticles: 'المواد 3 و 13 و 108 و 178 من قانون المرافعات، ومبادئ محكمة النقض في إهدار الدفاع الجوهري.',
        defaultRequests:
          'أصلياً: قبول الاستئناف شكلاً وفي الموضوع بإلغاء الحكم المستأنف والقضاء بعدم قبول الدعوى ورفضها.\nاحتياطياً: ندب خبير لفحص عناصر النزاع مع إلزام المستأنف ضده بالمصروفات والأتعاب عن الدرجتين.',
      },

      // ====== محكمة الأسرة ======
      {
        id: 'family-movables',
        category: 'family',
        shortLabel: 'تسليم منقولات ومصاغ',
        marginLabel: 'دعوى تسليم منقولات ومصاغ ذهبي',
        title: UI.t16,
        court: 'محكمة أسرة بلقاس',
        courtAddress: 'مجمع محاكم بلقاس',
        caseTypeLabel: 'أسرة / منقولات',
        plaintiffRole: 'المدعية',
        defendantRole: 'المدعى عليه',
        plaintiffGender: 'female',
        defaultPlaintiff: 'السيدة / نورا العبادي عيد العرفي',
        defaultDefendant: 'السيد / محمد عبد الباري إبراهيم',
        defaultFacts:
          'الطالبة (المدعية) زوجة للمعلن إليه بصحيح عقد الزواج الرسمي الموثق والمحرر شرعاً، ودخل بها وعاشرها معاشرة الأزواج وما زالت في عصمته وذمته.\nوحيث طالبت المدعية المعلن إليه بأن يرد إليها ويسلمها منقولاتها الزوجية ومصاغها الذهبي عيناً المحرر عنها قائمة منقولات زوجية ومصاغ ممهورة بتوقيعه، والتي تتضمن النص الصريح على حق الزوجة في المطالبة في أي وقت برد واستلام هذه المنقولات والمصاغ عيناً، إلا أنه رفض ذلك دون سند من القانون، الأمر الذي يجعل يده على هذه المنقولات والمصاغ يد غاصب.\nوحيث إن الزوجة المدعية سبق وأن تقدمت إلى مكتب تسوية المنازعات الأسرية التابع لمحكمة الأسرة المختصة، إلا أن الزوج المعلن إليه رفض الحضور وتعذرت التسوية، وهو الثابت بملف التسوية.',
        legalArticles:
          'وحيث تنص المادة الثالثة من القانون رقم 1 لسنة 2000 بشأن تنظيم بعض أوضاع وإجراءات التقاضي في مسائل الأحوال الشخصية (الفقرة الأولى) على أنه:\n"تصدر الأحكام طبقاً لقوانين الأحوال الشخصية والوقف المعمول بها، ويعمل فيما لم يرد بشأنه نص في تلك القوانين بأرجح الأقوال من مذهب الإمام أبي حنيفة."\nوحيث إنه من المقرر أيضاً أن فقهاء المذهب الحنفي قد ذهبوا إلى أنه لا حق للزوج في شيء من جهاز زوجته ومصاغها، وليس له أن يجبرها على شيء منها، وإنما له الانتفاع بها بإذن منها، ولو اغتصب شيئاً منها حال قيام الزوجية أو بعد انحلال عقدتها فلها مطالبته بردها عيناً لأن يده عليها يد غاصب ملزمة بالرد العيني.',
        defaultRequests:
          'بإلزامه بأن يرد للمدعية كامل منقولاتها الزوجية ومصاغها الذهبي عيناً على النحو الثابت بقائمة المنقولات والمصاغ، بذات الوصف والحالة التي تسلمها عليها مع إلزامه بالمصروفات القضائية ومقابل أتعاب المحاماة.',
      },
      {
        id: 'family-khula',
        category: 'family',
        shortLabel: 'دعوى خلع',
        marginLabel: 'دعوى تطليق خلعاً',
        title: 'دعوى تطليق خلعاً',
        court: 'محكمة الأسرة بمدينة نصر',
        courtAddress: 'مجمع محاكم الأسرة بمدينة نصر',
        caseTypeLabel: 'أسرة / خلع',
        plaintiffRole: 'المدعية',
        defendantRole: 'المدعى عليه',
        plaintiffGender: 'female',
        defaultPlaintiff: 'السيدة / نورهان علاء الدين فؤاد',
        defaultDefendant: 'السيد / كريم مدحت الشناوي',
        defaultFacts:
          'الطالبة زوجة للمعلن إليه بصحيح العقد الشرعي ودخل بها وعاشرها، وقد بغضت الحياة معه واستحكم الخلاف وتخشى ألا تقيم حدود الله، وافتدت نفسها برد مقدم الصداق وتنازلت عن حقوقها المالية والشرعية.',
        legalArticles:
          'وحيث تنص المادة (20) من القانون رقم 1 لسنة 2000 على أنه:\n"للزوجين أن يتراضيا فيما بينهما على الخلع، فإن لم يتراضيا عليه وأقامت الزوجة دعواها بطلبه وافتدت نفسها وخلعت زوجها بالتنازل عن جميع حقوقها المالية الشرعية وردت عليه الصداق الذي أعطاه لها حكمت المحكمة بتطليقها عليه."',
        defaultRequests:
          'الحكم بتطليق الطالبة على المعلن إليه طلقة بائنة للخلع وإلزامه بالمصروفات القضائية ومقابل أتعاب المحاماة.',
      },
      {
        id: 'family-divorce-harm',
        category: 'family',
        shortLabel: 'تطليق للضرر',
        marginLabel: 'دعوى تطليق للضرر',
        title: 'دعوى تطليق للضرر واستحكام الخلاف',
        court: 'محكمة الأسرة بمصر الجديدة',
        courtAddress: 'مجمع محاكم الأسرة',
        caseTypeLabel: 'أسرة / تطليق',
        plaintiffRole: 'المدعية',
        defendantRole: 'المدعى عليه',
        plaintiffGender: 'female',
        defaultPlaintiff: 'السيدة / منى كمال الشربيني',
        defaultDefendant: 'السيد / سامح فتحي عبد السلام',
        defaultFacts:
          'دائم التعدي على الطالبة بالسب والضرب والامتناع عن الإنفاق وهجرها، مما ألحق بها أضراراً مادية ومعنوية بالغة لا يستطاع معها دوام العشرة بين أمثالهما.',
        legalArticles: 'المادة 6 من المرسوم بقانون رقم 25 لسنة 1929 المعدل بالقانون 100 لسنة 1985.',
        defaultRequests:
          'الحكم بتطليق الطالبة على المدعى عليه طلقة بائنة للضرر مع إلزامه بكافة حقوقها المالية الشرعية والمصروفات.',
      },
      {
        id: 'family-alimony',
        category: 'family',
        shortLabel: 'نفقة زوجية وصغار',
        marginLabel: 'دعوى نفقة زوجية وصغار',
        title: 'دعوى نفقة زوجية بأنواعها وصغار وأجر مسكن',
        court: 'محكمة الأسرة بالمعادي',
        courtAddress: 'مجمع محاكم الأسرة',
        caseTypeLabel: 'أسرة / نفقة',
        plaintiffRole: 'المدعية',
        defendantRole: 'المدعى عليه',
        plaintiffGender: 'female',
        defaultPlaintiff: 'السيدة / هند طاهر الجوهري',
        defaultDefendant: 'السيد / وائل صلاح الدين الباز',
        defaultFacts:
          'المدعى عليه زوج الطالبة ورزقت منه بالصغار، وقد امتنع عن الإنفاق عليهم رغم يسار حاله وقدرته المالية الثابتة.',
        legalArticles: 'المادتان 1 و 18 مكرر ثانياً من القانون رقم 25 لسنة 1929 المعدل بالقانون 100 لسنة 1985.',
        defaultRequests:
          'إلزام المدعى عليه بأن يؤدي للطالبة نفقة زوجية بأنواعها ونفقة بنوعيها للصغار مع أجر حضانة ومسكن والنفاذ المعجل.',
      },

      // ====== جنح وعرائض جنائية ======
      {
        id: 'criminal-trust-receipt',
        category: 'criminal',
        shortLabel: 'جنحة إيصال أمانة',
        marginLabel: 'عريضة جنحة مباشرة',
        title: 'عريضة جنحة مباشرة خيانة أمانة (إيصال أمانة)',
        court: 'محكمة جنح الدقي الجزئية',
        courtAddress: 'مبنى محكمة الدقي',
        caseTypeLabel: 'جنح مباشرة',
        plaintiffRole: 'المدعي بالحق المدني',
        defendantRole: 'المتهم',
        plaintiffGender: 'male',
        defaultPlaintiff: 'السيد / محمود حسن عبد العال',
        defaultDefendant: 'السيد / هاني رفعت توفيق',
        defaultFacts:
          'تسلم المتهم من الشاكي على سبيل الأمانة المبلغ الموضح بإيصال الأمانة لتسليمه للغير، إلا أنه خان الأمانة وبدد واختلس المبلغ لنفسه إضراراً بالشاكي وامتنع عن السداد رغم إنذاره.',
        legalArticles: 'المادة 341 من قانون العقوبات المصري ومواد قانون الإجراءات الجنائية بشأن الادعاء المدني.',
        defaultRequests:
          'توقيع أقصى عقوبة مقررة بالمادة 341 عقوبات مع إلزام المتهم بتعويض مدني مؤقت 15001 جنيه والمصروفات والأتعاب.',
      },
      {
        id: 'criminal-check',
        category: 'criminal',
        shortLabel: 'جنحة شيك بدون رصيد',
        marginLabel: 'عريضة جنحة شيك',
        title: 'عريضة جنحة مباشرة إصدار شيك بدون رصيد',
        court: 'محكمة جنح مدينة نصر أول',
        courtAddress: 'مجمع محاكم مدينة نصر',
        caseTypeLabel: 'جنح مباشرة',
        plaintiffRole: 'المدعي بالحق المدني',
        defendantRole: 'المتهم',
        plaintiffGender: 'male',
        defaultPlaintiff: 'السيد / إسلام نبيل عثمان',
        defaultDefendant: 'السيد / حسام صبري عبد الرحيم',
        defaultFacts:
          'أصدر المتهم للطالب بسوء نية الشيك البنكي المستحق الصرف، وحال تقديمه للبنك أفاد بالرفض لعدم وجود رصيد كافٍ وقائم وقابل للسحب.',
        legalArticles: 'المواد 473 و 534 من قانون التجارة رقم 17 لسنة 1999 وتعديلاته.',
        defaultRequests:
          'توقيع عقوبة الحبس والغرامة المقررة بالمادة 534 تجارة وإلزام المتهم بتعويض مدني مؤقت والمصروفات.',
      },
      {
        id: 'criminal-movables-spoil',
        category: 'criminal',
        shortLabel: 'تبديد منقولات زوجية',
        marginLabel: 'عريضة جنحة تبديد',
        title: 'عريضة جنحة تبديد قائمة منقولات زوجية',
        court: 'محكمة جنح حلوان',
        courtAddress: 'مبنى محكمة حلوان',
        caseTypeLabel: 'جنح مباشرة',
        plaintiffRole: 'الشاكية',
        defendantRole: 'المتهم',
        plaintiffGender: 'female',
        defaultPlaintiff: 'السيدة / شيماء فاروق عبد الحميد',
        defaultDefendant: 'السيد / وليد عاطف النجار',
        defaultFacts:
          'تسلم المتهم منقولات الزوجية المبينة بالقائمة على سبيل عارية الاستعمال وتعهد بردها عند الطلب، إلا أنه بدد المنقولات واستولى عليها إضراراً بالشاكية.',
        legalArticles: 'المادة 341 من قانون العقوبات المصري.',
        defaultRequests:
          'معاقبة المتهم بمقتضى المادة 341 عقوبات وإلزامه بتعويض مدني مؤقت 15001 جنيه والنفاذ المعجل.',
      },

      // ====== أوامر أداء وعرائض وقتية ======
      {
        id: 'order-payment',
        category: 'order',
        shortLabel: 'أمر أداء مالي',
        marginLabel: 'عريضة أمر أداء',
        title: 'طلب واستصدار أمر أداء بمبلغ نقدي ثابت بالكتابة',
        court: 'محكمة جنوب القاهرة الابتدائية - السيد المستشار رئيس المحكمة',
        courtAddress: 'مجمع محاكم جنوب القاهرة',
        caseTypeLabel: 'أمر أداء',
        plaintiffRole: 'الدائن الطالب',
        defendantRole: 'المدين المطلوب ضده الأمر',
        plaintiffGender: 'male',
        defaultPlaintiff: 'السيد / عادل مراد إسكندر',
        defaultDefendant: 'السيد / شريف أنور غنيم',
        defaultFacts:
          'الطالب دائن للمطلوب ضده بمبلغ نقدي ثابت بالكتابة ومستحق الأداء بموجب سند إذني / إقرار مديونية، وتم تكليفه بالوفاء على يد محضر ومضت مهلة الخمسة أيام دون وفاء.',
        legalArticles: 'المادتان 201 و 202 من قانون المرافعات المدنية والتجارية رقم 13 لسنة 1968.',
        defaultRequests:
          'إصدار أمر الأداء بإلزام المطلوب ضده بسداد أصل المبلغ والفوائد القانونية والمصروفات والأتعاب.',
      },

      // ====== مجلس الدولة والقضاء الإداري ======
      {
        id: 'admin-cancel-decision',
        category: 'administrative',
        shortLabel: 'إلغاء قرار إداري',
        marginLabel: 'عريضة قضاء إداري',
        title: 'دعوى إلغاء قرار إداري سلبي مع وقف التنفيذ',
        court: 'محكمة القضاء الإداري بمجلس الدولة - الدائرة الأولى',
        courtAddress: 'مجمع محاكم مجلس الدولة',
        caseTypeLabel: 'قضاء إداري',
        plaintiffRole: 'المدعي',
        defendantRole: 'الجهة الإدارية المدعى عليها',
        plaintiffGender: 'male',
        defaultPlaintiff: 'الدكتور / حسام سعيد الشريف',
        defaultDefendant: 'السيد الأستاذ وزير (...) بصفته ومحافظ (...) بصفته',
        defaultFacts:
          'امتناع جهة الإدارة السلبي عن إصدار القرار الإداري المستحق قانوناً للطالب رغم استيفائه كافة الشروط وتقديم تظلم وجوبي مضت عليه المدة القانونية دون رد.',
        legalArticles: 'المادتان 10 و 49 من قانون مجلس الدولة رقم 47 لسنة 1972.',
        defaultRequests:
          'أولاً: قبول الدعوى شكلاً وبوقف تنفيذ القرار المطعون فيه عاجلاً.\nثانياً: بإلغاء القرار مع ما يترتب على ذلك من آثار والمصروفات.',
      },

      // ====== صيغ العقود والمنازعات ======
      {
        id: 'contract-sale-draft',
        category: 'contract',
        shortLabel: 'عقد بيع ابتدائي',
        marginLabel: 'محرر عقد بيع',
        title: 'صياغة عقد بيع ابتدائي مع الشرط الفاسخ والجزائي',
        court: 'محكمة الاختصاص النوعي والمحلي',
        courtAddress: 'مقر انعقاد المحكمة المختصة',
        caseTypeLabel: 'منازعة عقدية',
        plaintiffRole: 'الطرف الأول',
        defendantRole: 'الطرف الثاني',
        plaintiffGender: 'male',
        defaultPlaintiff: 'السيد / عماد الدين مصطفى كامل',
        defaultDefendant: 'السيد / رامي سليمان جرجس',
        defaultFacts:
          'اتفاق بيع وحدة سكنية كاملة التشطيب والمرافق مع سداد مقدم الثمن وتقسيط الباقي واشتراط الشرط الفاسخ الصريح والشرط الجزائي حال الإخلال.',
        legalArticles: 'المواد 147 و 158 و 223 و 418 من القانون المدني المصري.',
        defaultRequests:
          'إثبات بنود العقد والضمانات القانونية وخلو العين من الحقوق العينية والالتزام بالتسليم والتسجيل.',
      },
    ],
    []
  );

  const buildDocFromState = (overrides?: Partial<{
    category: JudicialCategory;
    presetId: string;
    lawsuitType: string;
    marginTitle: string;
    court: string;
    courtAddress: string;
    bailiffCourt: string;
    district: string;
    caseNumber: string;
    caseYear: string;
    caseTypeLabel: string;
    previousSessionDate: string;
    nextSessionDate: string;
    plaintiff: string;
    plaintiffGender: 'male' | 'female';
    plaintiffRole: string;
    plaintiffAddress: string;
    defendant: string;
    defendantRole: string;
    defendantAddress: string;
    defendant2: string;
    defendant2Address: string;
    facts: string;
    legalArticles: string;
    customRequests: string;
    officeTitle: string;
    lawyerName: string;
    lawyerTitle: string;
    lawyerAddress: string;
    officeSubtitleAr: string;
    officePhone: string;
    officeNameEn: string;
    officeSubtitleEn: string;
    showEnglishHeader: boolean;
    showWatermark: boolean;
  }>): CourtDocumentData => {
    const pName = overrides?.plaintiff !== undefined ? overrides.plaintiff : plaintiff;
    const pRole = overrides?.plaintiffRole !== undefined ? overrides.plaintiffRole : plaintiffRole;
    const pGender = overrides?.plaintiffGender || plaintiffGender || inferPlaintiffGender(pName, pRole);

    return generateStructuredCourtDocument({
      category: overrides?.category ?? category,
      presetId: overrides?.presetId ?? activePresetId,
      lawsuitType: overrides?.lawsuitType ?? lawsuitType,
      marginTitle: overrides?.marginTitle ?? marginTitle,
      court: overrides?.court ?? court,
      courtAddress: overrides?.courtAddress ?? courtAddress,
      bailiffCourt: overrides?.bailiffCourt ?? bailiffCourt,
      district: overrides?.district ?? district,
      caseNumber: overrides?.caseNumber ?? caseNumber,
      caseYear: overrides?.caseYear ?? caseYear,
      caseTypeLabel: overrides?.caseTypeLabel ?? caseTypeLabel,
      previousSessionDate: overrides?.previousSessionDate ?? previousSessionDate,
      nextSessionDate: overrides?.nextSessionDate ?? nextSessionDate,
      plaintiff: pName || '...........................................',
      plaintiffGender: pGender,
      plaintiffRole: pRole,
      plaintiffAddress: (overrides?.plaintiffAddress ?? plaintiffAddress) || '...........................................',
      defendant: (overrides?.defendant ?? defendant) || '...........................................',
      defendantRole: overrides?.defendantRole ?? defendantRole,
      defendantAddress: (overrides?.defendantAddress ?? defendantAddress) || '...........................................',
      defendant2: showSecondDefendant ? (overrides?.defendant2 ?? defendant2) : '',
      defendant2Address: showSecondDefendant ? (overrides?.defendant2Address ?? defendant2Address) : '',
      officeTitle: overrides?.officeTitle ?? officeTitle,
      lawyerName: (overrides?.lawyerName ?? lawyerName) || profile?.name || '..............................',
      lawyerTitle: (overrides?.lawyerTitle ?? lawyerTitle) || profile?.title || 'المحامي',
      lawyerAddress: (overrides?.lawyerAddress ?? lawyerAddress) || profile?.address || '...........................................',
      officeSubtitleAr: overrides?.officeSubtitleAr ?? officeSubtitleAr,
      officePhone: overrides?.officePhone ?? officePhone,
      officeNameEn: overrides?.officeNameEn ?? officeNameEn,
      officeSubtitleEn: overrides?.officeSubtitleEn ?? officeSubtitleEn,
      showEnglishHeader: overrides?.showEnglishHeader ?? showEnglishHeader,
      showWatermark: overrides?.showWatermark ?? showWatermark,
      facts: overrides?.facts ?? facts,
      legalArticles: overrides?.legalArticles ?? legalArticles,
      customRequests: overrides?.customRequests ?? customRequests,
    });
  };

  const handleSelectPreset = (p: LawsuitPreset) => {
    setActivePresetId(p.id);
    setCategory(p.category);
    setLawsuitType(p.title);
    setMarginTitle(p.marginLabel || p.shortLabel || p.title);
    setCourt(p.court);
    if (p.courtAddress) setCourtAddress(p.courtAddress);
    if (p.caseTypeLabel) setCaseTypeLabel(p.caseTypeLabel);
    const gender = p.plaintiffGender || inferPlaintiffGender(p.defaultPlaintiff, p.plaintiffRole);
    setPlaintiff(p.defaultPlaintiff);
    setPlaintiffGender(gender);
    setPlaintiffRole(p.plaintiffRole);
    setDefendant(p.defaultDefendant);
    setDefendantRole(p.defendantRole);
    setFacts(p.defaultFacts);
    setLegalArticles(p.legalArticles);
    setCustomRequests(p.defaultRequests);

    const doc = buildDocFromState({
      category: p.category,
      presetId: p.id,
      lawsuitType: p.title,
      marginTitle: p.marginLabel || p.shortLabel || p.title,
      court: p.court,
      courtAddress: p.courtAddress || courtAddress,
      caseTypeLabel: p.caseTypeLabel || caseTypeLabel,
      plaintiff: p.defaultPlaintiff,
      plaintiffGender: gender,
      plaintiffRole: p.plaintiffRole,
      defendant: p.defaultDefendant,
      defendantRole: p.defendantRole,
      facts: p.defaultFacts,
      legalArticles: p.legalArticles,
      customRequests: p.defaultRequests,
    });
    setGeneratedDoc(doc);
    setNoticeMsg(null);
  };

  // تحميل النموذج الافتراضي فور فتح الاستوديو بحيث تكون ورقة A4 جاهزة للتحرير الحر فوراً
  useEffect(() => {
    if (initialType) {
      const exactPreset = presets.find((p) => p.title === initialType || p.shortLabel === initialType);
      if (exactPreset) {
        handleSelectPreset(exactPreset);
        return;
      }
      setLawsuitType(initialType);
      setMarginTitle(initialType);
      if (initialCategory) setCategory(initialCategory);
      setGeneratedDoc(
        buildDocFromState({
          category: initialCategory || category,
          lawsuitType: initialType,
          marginTitle: initialType,
        })
      );
      return;
    }
    const targetPreset =
      presets.find((p) => p.category === (initialCategory || 'notices')) || presets[0];
    handleSelectPreset(targetPreset);
  }, [initialCategory, initialType]);

  // استقبال صياغة أو بذرة محوّلة من محلل القضايا أو المساعد العائم
  useEffect(() => {
    if (!draftSeed) return;
    if (draftSeed.category) setCategory(draftSeed.category);
    if (draftSeed.caseId) {
      handleImportFromCase(draftSeed.caseId);
    }
    const nextTitle = draftSeed.lawsuitType || lawsuitType;
    const nextMargin = draftSeed.marginTitle || nextTitle;
    const nextFacts = draftSeed.facts ?? facts;
    const nextArticles = draftSeed.legalArticles ?? legalArticles;
    const nextRequests = draftSeed.customRequests ?? customRequests;
    if (draftSeed.lawsuitType) setLawsuitType(draftSeed.lawsuitType);
    if (draftSeed.marginTitle) setMarginTitle(draftSeed.marginTitle);
    if (draftSeed.facts !== undefined) setFacts(draftSeed.facts);
    if (draftSeed.legalArticles !== undefined) setLegalArticles(draftSeed.legalArticles);
    if (draftSeed.customRequests !== undefined) setCustomRequests(draftSeed.customRequests);

    const linkedCase = draftSeed.caseId ? cases.find((c) => c.id === draftSeed.caseId) : undefined;
    const parsedCase = linkedCase ? parseCaseNumberAndYear(linkedCase.appealNo || linkedCase.no) : null;
    const linkedPlaintiff = linkedCase?.client || plaintiff;
    const linkedRole = linkedCase ? linkedCase.appealClientRole || linkedCase.clientRole || plaintiffRole : plaintiffRole;
    const linkedGender = inferPlaintiffGender(linkedPlaintiff, linkedRole);

    setGeneratedDoc(
      buildDocFromState({
        category: draftSeed.category || category,
        lawsuitType: nextTitle,
        marginTitle: nextMargin,
        facts: nextFacts,
        legalArticles: nextArticles,
        customRequests: nextRequests,
        ...(linkedCase
          ? {
              caseNumber: parsedCase?.number || caseNumber,
              caseYear: parsedCase?.year || caseYear,
              court: linkedCase.appealCourt || linkedCase.court || court,
              plaintiff: linkedPlaintiff,
              plaintiffRole: linkedRole,
              plaintiffGender: linkedGender,
              defendant: linkedCase.opp || defendant,
              defendantRole: linkedCase.appealOpponentRole || linkedCase.opponentRole || defendantRole,
            }
          : {}),
      })
    );
    setNoticeMsg('تم تحميل الصياغة والملاحظات على ورقة A4 وجاهز للتنقيح أو الطباعة.');
  }, [draftSeed?.id]);

  const handleImportFromCase = (caseId: string) => {
    setSelectedCaseId(caseId);
    if (!caseId) return;
    const found = cases.find((c) => c.id === caseId);
    if (!found) return;

    const useAppeal = Boolean(found.appealNo);
    const parsed = parseCaseNumberAndYear(useAppeal ? found.appealNo : found.no);
    const nextNo = parsed.number || caseNumber;
    const nextYr = parsed.year || caseYear;
    if (parsed.number) setCaseNumber(parsed.number);
    if (parsed.year) setCaseYear(parsed.year);

    const targetCourt = useAppeal ? found.appealCourt || found.court : found.court;
    const targetChamber = useAppeal ? found.appealChamber || found.chamber : found.chamber;
    const nextCourt = targetCourt ? (targetChamber ? `${targetCourt} - ${targetChamber}` : targetCourt) : court;
    const nextCourtAddr = targetCourt ? `مبنى ${targetCourt}` : courtAddress;
    if (targetCourt) {
      setCourt(nextCourt);
      setCourtAddress(nextCourtAddr);
    }

    const nextPlaintiff = found.client || plaintiff;
    const nextDefendant = found.opp || defendant;
    const nextPRole = useAppeal ? found.appealClientRole || 'مستأنف' : found.clientRole || plaintiffRole;
    const nextDRole = useAppeal ? found.appealOpponentRole || 'مستأنف ضده' : found.opponentRole || defendantRole;
    const nextTypeLabel = useAppeal ? 'استئناف' : found.chamber || caseTypeLabel;
    const nextGender = inferPlaintiffGender(nextPlaintiff, nextPRole);

    const matchedClient = clients.find(
      (c) => !c.isDeleted && c.name.trim().toLowerCase() === nextPlaintiff.trim().toLowerCase()
    );
    const nextPlaintiffAddr = matchedClient?.address || plaintiffAddress;
    if (matchedClient?.address) setPlaintiffAddress(matchedClient.address);

    const useSubject = found.sub && !facts.trim() ? found.sub : facts;
    if (found.sub && !facts.trim()) setFacts(found.sub);

    setPlaintiff(nextPlaintiff);
    setDefendant(nextDefendant);
    setPlaintiffRole(nextPRole);
    setDefendantRole(nextDRole);
    setCaseTypeLabel(nextTypeLabel);
    setPlaintiffGender(nextGender);

    setGeneratedDoc(
      buildDocFromState({
        caseNumber: nextNo,
        caseYear: nextYr,
        court: nextCourt,
        courtAddress: nextCourtAddr,
        plaintiff: nextPlaintiff,
        plaintiffGender: nextGender,
        plaintiffRole: nextPRole,
        plaintiffAddress: nextPlaintiffAddr,
        defendant: nextDefendant,
        defendantRole: nextDRole,
        caseTypeLabel: nextTypeLabel,
        facts: useSubject,
      })
    );
    onNotify?.(`تم استيراد بيانات القضية (${useAppeal ? found.appealNo : found.no}) وتحديث ورقة A4`);
  };

  const handleSaveLetterheadPrefs = () => {
    const prefs: LetterheadPrefs = {
      officeTitle,
      lawyerName,
      lawyerTitle,
      officeSubtitleAr,
      officePhone,
      lawyerAddress,
      officeNameEn,
      officeSubtitleEn,
      showEnglishHeader,
      showWatermark,
      logoDataUri,
    };
    try {
      localStorage.setItem(LETTERHEAD_STORAGE_KEY, JSON.stringify(prefs));
    } catch {
      // ignore storage failure
    }
    if (onSaveProfile && profile) {
      onSaveProfile({
        ...profile,
        name: lawyerName || profile.name,
        title: lawyerTitle || profile.title,
        phone: officePhone || profile.phone,
        address: lawyerAddress || profile.address,
        officeSubtitleAr,
        officeNameEn,
        officeSubtitleEn,
      });
    }
    updateGeneratedField({
      officeTitle,
      lawyerName: lawyerName || '..............................',
      lawyerTitle,
      officeSubtitleAr,
      officePhone,
      lawyerAddress,
      officeNameEn,
      officeSubtitleEn,
      showEnglishHeader,
      showWatermark,
    });
    onNotify?.('تم حفظ وتطبيق إعدادات الترويسة الثنائية والشعار المائي على ورقة A4');
  };

  const handleGenerateLawsuit = () => {
    if (!lawsuitType.trim() && !facts.trim()) {
      setNoticeMsg('يرجى تحديد مسمى العريضة أو الإعلان أو كتابة ملخص للوقائع أولاً.');
      return;
    }

    setLoading(true);
    setNoticeMsg(null);

    try {
      const doc = buildDocFromState();
      setGeneratedDoc(doc);
      setNoticeMsg('تم تحديث ورقة A4 بالتنسيق الرسمي المعتمد للمحاكم المصرية وإعلانات المحضرين.');
    } catch {
      setNoticeMsg('تعذرت الصياغة، يرجى مراجعة البيانات المدخلة والمحاولة مرة أخرى.');
    } finally {
      setLoading(false);
    }
  };

  const handleRunAiJudicialDraft = async () => {
    setAiDraftLoading(true);
    setAiDraftError(null);
    try {
      const currentSubject = generatedDoc?.subjectBody ?? facts;
      const currentRequests = generatedDoc?.requestsBody ?? customRequests;
      const res = await requestAiJudicialDraft({
        mode: aiMode,
        category,
        lawsuitType,
        court,
        caseTypeLabel,
        plaintiff,
        plaintiffRole,
        plaintiffGender,
        defendant,
        defendantRole,
        facts: currentSubject || facts,
        legalArticles,
        customRequests: currentRequests || customRequests,
        opponentArguments: aiMode === 'rebuttal' ? aiOpponentArgs : aiOpponentArgs || undefined,
        promptInstruction: aiPrompt,
        includeDocuments: includeCaseDocuments,
        caseContext: selectedCaseContext,
      });

      setAiDraftResult(res);
      const nextTitle = res.suggestedTitle || lawsuitType;
      const nextMargin = res.marginTitle || marginTitle;
      const nextFacts = res.subjectBody || currentSubject;
      const nextArticles = res.legalArticles || legalArticles;
      const nextRequests = res.requestsBody || currentRequests;

      setLawsuitType(nextTitle);
      setMarginTitle(nextMargin);
      setFacts(nextFacts);
      setLegalArticles(nextArticles);
      setCustomRequests(nextRequests);

      const rebuilt = buildDocFromState({
        lawsuitType: nextTitle,
        marginTitle: nextMargin,
        facts: nextFacts,
        legalArticles: nextArticles,
        customRequests: nextRequests,
      });
      setGeneratedDoc({
        ...rebuilt,
        subjectBody: nextFacts,
        requestsBody: nextRequests,
        fullPlainText: buildCourtDocumentPlainText({
          ...rebuilt,
          subjectBody: nextFacts,
          requestsBody: nextRequests,
        }),
      });
      setNoticeMsg('تمت الصياغة القضائية المتكاملة وتطبيقها على ورقة A4 مع استخراج الدفوع والأسانيد.');
      onNotify?.('تم تحديث ورقة A4 بصياغة الذكاء القضائي بنجاح');
    } catch (err: any) {
      setAiDraftError(err?.message || 'تعذر الاتصال بخدمة الصياغة الذكية.');
    } finally {
      setAiDraftLoading(false);
    }
  };

  const handleAppendDefenseToSheet = (def: AiJudicialDefense) => {
    const block = `${def.title} (${def.legalBasis || def.type}):\n${def.explanation}`;
    const prevBody = generatedDoc?.subjectBody ?? facts;
    const nextBody = prevBody ? `${prevBody.trim()}\n\n${block}` : block;
    setFacts(nextBody);
    if (generatedDoc) {
      updateGeneratedField({ subjectBody: nextBody });
    }
    onNotify?.(`تم إدراج «${def.title}» داخل متن الورقة`);
  };

  const updateGeneratedField = (patch: Partial<CourtDocumentData>) => {
    setGeneratedDoc((prev) => {
      if (!prev) return prev;
      const updated = { ...prev, ...patch };
      updated.fullPlainText = buildCourtDocumentPlainText(updated);
      return updated;
    });
  };

  const handleCopyPrompt = () => {
    if (!generatedDoc) return;
    navigator.clipboard.writeText(buildCourtDocumentPlainText(generatedDoc));
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
    onNotify?.('تم نسخ نص الصحيفة / الإعلان بالكامل إلى الحافظة بنجاح');
  };

  const handlePrint = () => {
    if (!generatedDoc) return;
    const html = renderEgyptianCourtDocumentHtml(generatedDoc, { forWord: false });
    printHtmlDocument({
      html,
      fileName: generatedDoc.docTitle || lawsuitType || 'صحيفة_قضائية_A4',
      title: generatedDoc.docTitle || lawsuitType || 'صحيفة قضائية رسمية A4',
      onNotify,
    });
  };

  const handleDownloadWord = () => {
    if (!generatedDoc) return;
    const html = renderEgyptianCourtDocumentHtml(generatedDoc, { forWord: true });
    const blob = new Blob(['\ufeff', html], { type: 'application/msword;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${(generatedDoc.docTitle || 'عريضة_قضائية').replace(/[\\/:*?"<>|]/g, '_')}_${
      new Date().toISOString().split('T')[0]
    }.doc`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    onNotify?.('تم تنزيل الصحيفة بصيغة Word (.doc) بمقاس A4 مطابقة للنموذج');
  };

  /** يفتح المتن كمستند واحد قابل للتنسيق، ويبدأ من نفس نص العريضة المعروضة. */
  const handleToggleWordMode = () => {
    if (!generatedDoc) return;
    if (!isWordMode) {
      // نفس العريضة: نحتفظ بتنسيقه. عريضة جديدة: نبدأ من نصها هي.
      const signature = [
        generatedDoc.docTitle,
        generatedDoc.caseNumber,
        generatedDoc.caseYear,
        generatedDoc.plaintiff,
        (generatedDoc.subjectBody || '').slice(0, 120),
      ].join('|');
      if (richSeedRef.current !== signature) {
        setRichBodyHtml(buildRichBodySeed(generatedDoc));
        richSeedRef.current = signature;
      }
    }
    setIsWordMode((v) => !v);
  };

  /** ينزّل الملف بصيغة .docx حقيقية: تنسيقه فوق الترويسة والهامش، بدون أي مكتبة خارجية. */
  const handleExportDocx = async () => {
    if (!generatedDoc) return;
    try {
      const bodyHtml = richBodyHtml.trim() ? richBodyHtml : buildRichBodySeed(generatedDoc);
      const activeLogo = logoDataUri || FORM_LOGO_DATA_URI;
      const logoBytes = dataUriToBytes(activeLogo);
      const watermarkBytes = design.watermark.imageDataUri
        ? dataUriToBytes(design.watermark.imageDataUri)
        : await makeWatermarkPng(FORM_WATERMARK_DATA_URI, design.watermark.opacity);
      const bytes = buildPleadingDocx({
        bodyHtml,
        letterhead: letterheadFromCourtDoc(generatedDoc),
        marginTitle: marginTitleFromCourtDoc(generatedDoc) || generatedDoc.docTitle || '',
        marginLines: marginLinesFromCourtDoc(generatedDoc),
        clientGender: generatedDoc.plaintiffGender,
        design,
        logoPng: logoBytes,
        watermarkPng: watermarkBytes,
        title: generatedDoc.docTitle || 'صحيفة قضائية',
        author: [generatedDoc.officeTitle, generatedDoc.lawyerName].filter(Boolean).join(' '),
      });
      const safeName = (generatedDoc.docTitle || 'عريضة_قضائية').replace(/[\\/:*?"<>|]/g, '_');
      saveDocx(bytes, `${safeName}_${new Date().toISOString().split('T')[0]}.docx`);
      onNotify?.('تم تنزيل الملف بصيغة Word (.docx) بتنسيقك كما هو');
    } catch (err) {
      onNotify?.('تعذر إنشاء ملف Word. جرّب مرة أخرى أو أبلغ الدعم.');
    }
  };

  const handleSaveDesign = () => {
    saveDesign(design);
    setShowDesignPanel(false);
    onNotify?.('تم حفظ تصميم العريضة — كل العرايض هتطلع بيه من الآن');
  };

  const handleSaveToOfficeCases = () => {
    if (!onAddCase) return;
    const cleanNo =
      caseNumber && caseYear
        ? `${caseNumber} لسنة ${caseYear}`
        : `دعوى قيد ${new Date().getFullYear()} ${
            category === 'criminal' ? 'جنح' : category === 'family' ? 'أسرة' : 'مدني'
          }`;
    const cleanClient = plaintiff || 'موكل جديد (صياغة قضائية)';
    const cleanOpp = defendant || 'الخصم المعلن إليه';

    onAddCase({
      no: cleanNo,
      client: cleanClient,
      opp: cleanOpp,
      sub: lawsuitType || 'دعوى / إعلان قضائي',
      court,
      chamber: caseTypeLabel || (category === 'family' ? 'أسرة' : category === 'criminal' ? 'جنح' : 'مدني'),
      status: UI.t23,
    });

    onNotify?.(`تم حفظ الملف في قضايا المكتب: "${lawsuitType}"`);
  };

  const handleSendToNoticeSchedule = () => {
    if (!onAddNotice) return;
    const targetDate = nextSessionDate || new Date().toISOString().split('T')[0];
    onAddNotice({
      type: 'إعلان قضائي',
      caseNo: caseNumber && caseYear ? `${caseNumber} لسنة ${caseYear}` : lawsuitType,
      client: plaintiff || 'الموكل الطالب',
      court,
      caseType: marginTitle || lawsuitType || 'إعلان على يد محضر',
      date: targetDate,
      action: lawsuitType || 'تسليم أصل الإعلان لقلم المحضرين ومتابعة وروده قبل الجلسة',
    });

    onNotify?.('تم إدراج الإعلان في جدول الإعلانات وقلم المحضرين بنجاح');
  };

  const filteredPresets = presets.filter((p) => p.category === category);
  const activeCases = useMemo(() => (cases || []).filter((c) => !c.isDeleted), [cases]);

  const cleanPartyPrefix = (name: string) =>
    (name || '').replace(/^(السيد|السيدة|الأستاذ|الأستاذة)\s*\/\s*/u, '').trim();

  return (
    <div
      className={
        mode === 'modal'
          ? 'relative w-full max-w-[1400px] h-[94vh] flex flex-col bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden text-slate-900 dark:text-slate-100'
          : 'w-full shrink-0 flex flex-col bg-white/95 dark:bg-slate-900/95 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-sm text-slate-900 dark:text-slate-100'
      }
      dir="rtl"
      onClick={(e) => e.stopPropagation()}
    >
      {/* Top Studio Header */}
      <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-900 flex flex-wrap items-center justify-between gap-3 shrink-0">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-slate-900 dark:bg-amber-500 text-white dark:text-slate-950 flex items-center justify-center shrink-0">
            <Scale className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-sm sm:text-base font-bold text-slate-900 dark:text-white leading-tight">
              استوديو الصياغة القضائية الرسمية وإعلانات المحضرين (A4)
            </h2>
            <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5">
              مطابق لنموذج المحاكم المصرية مع تحرير حر مباشر داخل الورقة لإعادة الإعلان وتصحيح الشكل والتجديد من الشطب
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0 flex-wrap">
          <button
            type="button"
            onClick={() => setShowAiDraftPanel((v) => !v)}
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold border transition cursor-pointer whitespace-nowrap ${
              showAiDraftPanel
                ? 'bg-amber-500 text-slate-950 border-amber-500 font-bold'
                : 'bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-700'
            }`}
          >
            <Brain className="w-3.5 h-3.5" />
            <span>مساعد الصياغة الذكية</span>
          </button>

          <button
            type="button"
            onClick={() => setShowDesignPanel(true)}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 transition cursor-pointer whitespace-nowrap"
            title="مقاس الورق والهوامش وصندوق الهامش والعلامة المائية وخط المتن — يُحفظ مرة واحدة"
          >
            <Ruler className="w-3.5 h-3.5" />
            <span>تصميم العريضة</span>
          </button>

          <button
            type="button"
            onClick={() => setShowLetterheadDrawer((v) => !v)}
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold border transition cursor-pointer whitespace-nowrap ${
              showLetterheadDrawer
                ? 'bg-slate-900 dark:bg-amber-500 text-white dark:text-slate-950 border-slate-900 dark:border-amber-400'
                : 'bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-700'
            }`}
          >
            <SlidersHorizontal className="w-3.5 h-3.5" />
            <span>تخصيص الترويسة والشعار المائي</span>
          </button>

          {mode === 'modal' && onClose && (
            <button
              type="button"
              onClick={onClose}
              className="p-2 rounded-lg text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white hover:bg-slate-200/70 dark:hover:bg-slate-800 transition cursor-pointer"
              title="إغلاق النافذة"
            >
              <X className="w-5 h-5" />
            </button>
          )}
        </div>
      </div>

      {/* Collapsible Bilingual Letterhead & Watermark Editor */}
      {showLetterheadDrawer && (
        <div className="px-4 py-3.5 bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 shrink-0">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 text-xs">
            <div>
              <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">
                بداية الترويسة (عربي):
              </label>
              <input
                type="text"
                value={officeTitle}
                onChange={(e) => setOfficeTitle(e.target.value)}
                placeholder="مكتب الأستاذ"
                className="w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg px-2.5 py-1.5 text-xs"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">
                اسم الأستاذ المحامي:
              </label>
              <input
                type="text"
                value={lawyerName}
                onChange={(e) => setLawyerName(e.target.value)}
                placeholder="اسم المحامي..."
                className="w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg px-2.5 py-1.5 text-xs"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">
                الصفة / الوصف العربي:
              </label>
              <input
                type="text"
                value={officeSubtitleAr}
                onChange={(e) => setOfficeSubtitleAr(e.target.value)}
                placeholder={UI.t26}
                className="w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg px-2.5 py-1.5 text-xs"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">
                أرقام الهواتف (ت / Tel):
              </label>
              <input
                type="text"
                value={officePhone}
                onChange={(e) => setOfficePhone(e.target.value)}
                placeholder="01000000000"
                className="w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg px-2.5 py-1.5 text-xs tabular-nums"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">
                اسم المكتب بالإنجليزية (يسار الترويسة):
              </label>
              <input
                type="text"
                dir="ltr"
                value={officeNameEn}
                onChange={(e) => setOfficeNameEn(e.target.value)}
                placeholder="Law Office of ..."
                className="w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-left"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">
                الوصف بالإنجليزية:
              </label>
              <input
                type="text"
                dir="ltr"
                value={officeSubtitleEn}
                onChange={(e) => setOfficeSubtitleEn(e.target.value)}
                placeholder="Legal Services and Consultancy"
                className="w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-left"
              />
            </div>
            <div className="flex flex-col justify-end gap-1.5">
              <label className="flex items-center gap-2 text-[11px] font-semibold text-slate-700 dark:text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={showEnglishHeader}
                  onChange={(e) => setShowEnglishHeader(e.target.checked)}
                  className="accent-amber-600 rounded"
                />
                <span>إظهار الترويسة الإنجليزية باليسار</span>
              </label>
              <label className="flex items-center gap-2 text-[11px] font-semibold text-slate-700 dark:text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={showWatermark}
                  onChange={(e) => setShowWatermark(e.target.checked)}
                  className="accent-amber-600 rounded"
                />
                <span>إظهار العلامة المائية في الخلفية</span>
              </label>
              <label className="flex items-center gap-2 text-[11px] font-semibold text-slate-700 dark:text-slate-300 cursor-pointer">
                <span className="px-2 py-1 rounded-md border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800">
                  شعار المكتب
                </span>
                <input
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  className="hidden"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (!file) return;
                    if (file.size > 600 * 1024) {
                      onNotify?.('حجم الشعار كبير. اختر صورة أقل من 600 كيلوبايت.');
                      return;
                    }
                    const reader = new FileReader();
                    reader.onload = () => setLogoDataUri(String(reader.result || ''));
                    reader.readAsDataURL(file);
                  }}
                />
                <span className="text-[10px] text-slate-500 dark:text-slate-400">
                  {logoDataUri ? 'مضبوط — اضغط للتغيير' : 'PNG أو JPG'}
                </span>
              </label>
            </div>
            <div className="flex items-end">
              <button
                type="button"
                onClick={handleSaveLetterheadPrefs}
                className="w-full px-3 py-2 rounded-lg bg-slate-900 dark:bg-amber-500 text-white dark:text-slate-950 font-bold text-xs hover:bg-slate-800 dark:hover:bg-amber-400 transition cursor-pointer whitespace-nowrap"
              >
                تطبيق وحفظ الترويسة على A4
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Quick Presets Bar */}
      <div className="px-4 py-2 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex flex-wrap items-center gap-1.5 shrink-0">
        <span className="text-[11px] font-bold text-slate-600 dark:text-slate-400 shrink-0 pl-1.5">
          إعلانات وصحف سريعة:
        </span>
        {presets.map((p) => (
          <button
            key={p.id}
            type="button"
            onClick={() => handleSelectPreset(p)}
            className={`text-[11px] font-semibold px-2.5 py-1 rounded-md border transition cursor-pointer whitespace-nowrap shrink-0 ${
              activePresetId === p.id
                ? 'bg-slate-900 dark:bg-amber-500 text-white dark:text-slate-950 border-slate-900 dark:border-amber-400'
                : 'bg-slate-50 dark:bg-slate-800/80 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700'
            }`}
          >
            {p.shortLabel || p.title}
          </button>
        ))}
      </div>

      {/* Categories Strip */}
      <div className="px-4 py-2 border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/70 flex flex-wrap items-center gap-1.5 shrink-0">
        {[
          { id: 'notices', label: 'إعلانات المحضرين والتجديد وتصحيح الشكل', icon: Stamp },
          { id: 'civil', label: 'دعاوى مدنية وتجارية', icon: Scale },
          { id: 'family', label: 'محكمة الأسرة', icon: Scroll },
          { id: 'criminal', label: 'جنح وعرائض جنائية', icon: Gavel },
          { id: 'order', label: 'أوامر أداء', icon: FileText },
          { id: 'administrative', label: 'مجلس الدولة', icon: Building2 },
          { id: 'contract', label: 'العقود والمنازعات', icon: FileText },
        ].map((cat) => {
          const IconComp = cat.icon;
          const isSelected = category === cat.id;
          return (
            <button
              key={cat.id}
              type="button"
              onClick={() => {
                setCategory(cat.id as JudicialCategory);
                const firstP = presets.find((p) => p.category === cat.id);
                if (firstP) handleSelectPreset(firstP);
              }}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 transition cursor-pointer border ${
                isSelected
                  ? 'bg-slate-900 dark:bg-amber-500 text-white dark:text-slate-950 border-slate-900 dark:border-amber-400 font-bold'
                  : 'bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-700'
              }`}
            >
              <IconComp className="w-3.5 h-3.5" />
              <span>{cat.label}</span>
            </button>
          );
        })}
      </div>

      {showDesignPanel && (
        <PleadingDesignPanel
          design={design}
          onChange={setDesign}
          onSave={handleSaveDesign}
          onClose={() => setShowDesignPanel(false)}
          onNotify={onNotify}
        />
      )}

      {/* Main Split: Controls Column (4 Cols) + Authentic A4 Paper Editor & Preview (8 Cols) */}
      <div
        className={
          isTabMode
            ? 'grid grid-cols-1 lg:grid-cols-12 items-stretch'
            : 'flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-12 overflow-hidden'
        }
      >
        {/* Structured Data Controls (4 Cols) */}
        <div
          className={`lg:col-span-4 p-4 space-y-3.5 border-b lg:border-b-0 lg:border-l border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 ${
            isTabMode ? '' : 'overflow-y-auto'
          }`}
        >
          {/* Active Category Presets */}
          <div className="space-y-1.5">
            <label className="text-xs font-bold text-slate-800 dark:text-slate-200 flex items-center justify-between">
              <span>الصيغ المعتمدة بالقسم:</span>
              <span className="text-[11px] text-slate-500 dark:text-slate-400 font-normal">
                اضغط للتحميل على ورقة A4
              </span>
            </label>
            <div className="flex flex-wrap gap-1.5">
              {filteredPresets.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => handleSelectPreset(p)}
                  className={`text-[11px] px-2.5 py-1 rounded-md transition font-medium cursor-pointer border ${
                    activePresetId === p.id
                      ? 'bg-slate-900 dark:bg-amber-500 text-white dark:text-slate-950 border-slate-900 dark:border-amber-400 font-bold'
                      : 'bg-slate-50 dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700'
                  }`}
                >
                  {p.title}
                </button>
              ))}
            </div>
          </div>

          {/* Import from Office Cases */}
          {activeCases.length > 0 && (
            <div className="pt-2.5 border-t border-slate-200 dark:border-slate-800 space-y-1.5">
              <label className="block text-[11px] font-bold text-slate-700 dark:text-slate-300">
                استيراد والربط التلقائي بقضية من المكتب:
              </label>
              <select
                value={selectedCaseId}
                onChange={(e) => handleImportFromCase(e.target.value)}
                className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:border-amber-500"
              >
                <option value="">-- اختر قضية لتعبئة البيانات وسحب سياقها --</option>
                {activeCases.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.appealNo ? `[استئناف ${c.appealNo}] ` : ''}
                    {c.no} — {c.client} ضد {c.opp}
                  </option>
                ))}
              </select>
              {selectedCaseContext && (
                <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-600 dark:text-slate-400 tabular-nums">
                  <span>{selectedCaseContext.sessions.length} جلسة</span>
                  <span aria-hidden="true">·</span>
                  <span>{selectedCaseContext.executions.length} إعلان</span>
                  <span aria-hidden="true">·</span>
                  <span>{selectedCaseContext.notes.length} مذكرة</span>
                  <span aria-hidden="true">·</span>
                  <span>{selectedCaseContext.documents.length} مستند ممسوح</span>
                </div>
              )}
            </div>
          )}

          {/* Smart AI Judicial Drafting Panel */}
          {showAiDraftPanel && (
            <div className="pt-2.5 border-t border-slate-200 dark:border-slate-800 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 text-xs font-bold text-slate-900 dark:text-white">
                  <Brain className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
                  <span>الصياغة والتنقيح بالذكاء القضائي</span>
                </div>
                <span className="text-[11px] text-slate-500 dark:text-slate-400">عبر خادم المكتب</span>
              </div>

              <div className="grid grid-cols-2 gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg text-[11px]">
                {[
                  { id: 'full_draft', label: 'صياغة متكاملة' },
                  { id: 'defenses_enrich', label: 'تدعيم بالدفوع' },
                  { id: 'refine_text', label: 'تنقيح لغوي وقانوني' },
                  { id: 'rebuttal', label: 'الرد على الخصم' },
                ].map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => setAiMode(m.id as AiDraftMode)}
                    className={`px-2 py-1.5 rounded-md font-semibold transition cursor-pointer whitespace-nowrap truncate ${
                      aiMode === m.id
                        ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-xs'
                        : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    {m.label}
                  </button>
                ))}
              </div>

              {aiMode === 'rebuttal' && (
                <div>
                  <label className="block text-[11px] font-bold text-slate-700 dark:text-slate-300 mb-1">
                    ادعاءات أو دفوع الخصم المراد الرد عليها:
                  </label>
                  <textarea
                    rows={2}
                    value={aiOpponentArgs}
                    onChange={(e) => setAiOpponentArgs(e.target.value)}
                    placeholder="أدخل ملخص مذكرة الخصم أو الدفوع التي أثارها..."
                    className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg p-2 text-xs leading-relaxed resize-none focus:outline-none focus:border-amber-500"
                  />
                </div>
              )}

              <div>
                <label className="block text-[11px] font-bold text-slate-700 dark:text-slate-300 mb-1">
                  توجيهات الصياغة الإضافية (اختياري):
                </label>
                <textarea
                  rows={2}
                  value={aiPrompt}
                  onChange={(e) => setAiPrompt(e.target.value)}
                  placeholder="مثال: ركز على عدم قبول الدعوى لرفعها بغير الطريق القانوني وأدرج نص المادة..."
                  className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg p-2 text-xs leading-relaxed resize-none focus:outline-none focus:border-amber-500"
                />
              </div>

              {selectedCaseContext && selectedCaseContext.documents.length > 0 && (
                <label className="flex items-center gap-2 text-[11px] font-semibold text-slate-700 dark:text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={includeCaseDocuments}
                    onChange={(e) => setIncludeCaseDocuments(e.target.checked)}
                    className="accent-amber-600 rounded"
                  />
                  <span>
                    إشراك نصوص المستندات الممسوحة المرتبطة ({selectedCaseContext.documents.length})
                  </span>
                </label>
              )}

              {aiDraftError && (
                <div className="p-2.5 rounded-lg border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/40 text-[11px] text-red-700 dark:text-red-300 flex items-start gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{aiDraftError}</span>
                </div>
              )}

              <button
                type="button"
                onClick={handleRunAiJudicialDraft}
                disabled={aiDraftLoading}
                className="w-full py-2.5 px-3 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold text-xs flex items-center justify-center gap-2 transition cursor-pointer disabled:opacity-60 whitespace-nowrap"
              >
                {aiDraftLoading ? (
                  <RefreshCw className="w-4 h-4 animate-spin" />
                ) : (
                  <Wand2 className="w-4 h-4" />
                )}
                <span>
                  {aiDraftLoading ? 'جاري التحليل والصياغة القانونية...' : 'توليد وتنقيح على ورقة A4'}
                </span>
              </button>

              {aiDraftResult && (aiDraftResult.defenses.length > 0 || aiDraftResult.refinementNotes.length > 0) && (
                <div className="pt-2 space-y-2 border-t border-slate-200 dark:border-slate-800">
                  {aiDraftResult.defenses.length > 0 && (
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between text-[11px] font-bold text-slate-800 dark:text-slate-200">
                        <span className="flex items-center gap-1">
                          <ShieldCheck className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                          <span>الدفوع المقترحة ({aiDraftResult.defenses.length})</span>
                        </span>
                        {onAddNote && (
                          <button
                            type="button"
                            onClick={() => {
                              onAddNote({
                                title: `دفوع: ${aiDraftResult.suggestedTitle || lawsuitType}`,
                                content: aiDraftResult.defenses
                                  .map((d, idx) => `${idx + 1}. ${d.title} (${d.legalBasis}): ${d.explanation}`)
                                  .join('\n\n'),
                                caseId: selectedCaseObj?.id,
                                caseNo: selectedCaseObj?.no,
                                clientName: plaintiff,
                                court,
                                category: 'مذكرة دفاع',
                                color: 'amber',
                                created_at: new Date().toISOString().split('T')[0],
                              });
                              onNotify?.('تم حفظ قائمة الدفوع في المفكرة القانونية');
                            }}
                            className="text-[11px] font-semibold text-amber-700 dark:text-amber-400 hover:underline cursor-pointer"
                          >
                            حفظ بالمفكرة
                          </button>
                        )}
                      </div>
                      <div className="space-y-1.5">
                        {aiDraftResult.defenses.map((def, idx) => (
                          <div
                            key={idx}
                            className="p-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/50 text-[11px] space-y-1"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-bold text-slate-900 dark:text-white">{def.title}</span>
                              <button
                                type="button"
                                onClick={() => handleAppendDefenseToSheet(def)}
                                className="flex items-center gap-1 text-[10px] font-bold text-amber-700 dark:text-amber-400 hover:underline shrink-0 cursor-pointer"
                              >
                                <PlusCircle className="w-3 h-3" />
                                <span>دمج بالورقة</span>
                              </button>
                            </div>
                            <div className="text-[10px] text-slate-500 dark:text-slate-400">
                              {def.type} · {def.legalBasis}
                            </div>
                            <p className="text-slate-700 dark:text-slate-300 leading-relaxed m-0">
                              {def.explanation}
                            </p>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {aiDraftResult.refinementNotes.length > 0 && (
                    <div className="text-[11px] text-slate-600 dark:text-slate-400 space-y-1">
                      <div className="font-bold text-slate-800 dark:text-slate-200">ملاحظات التنقيح الإجرائية:</div>
                      {aiDraftResult.refinementNotes.map((note, idx) => (
                        <div key={idx} className="leading-relaxed">
                          • {note}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* Core Fields */}
          <div className="space-y-2.5 pt-2.5 border-t border-slate-200 dark:border-slate-800">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <div>
                <label className="block text-[11px] font-bold text-slate-700 dark:text-slate-300 mb-1">
                  مسمى العريضة / الإعلان:
                </label>
                <input
                  type="text"
                  value={lawsuitType}
                  onChange={(e) => setLawsuitType(e.target.value)}
                  className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg px-2.5 py-1.5 text-xs focus:outline-none focus:border-amber-500"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold text-slate-700 dark:text-slate-300 mb-1">
                  العنوان بالهامش الجانبي:
                </label>
                <input
                  type="text"
                  value={marginTitle}
                  onChange={(e) => setMarginTitle(e.target.value)}
                  className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg px-2.5 py-1.5 text-xs focus:outline-none focus:border-amber-500"
                />
              </div>
            </div>

            <div className="grid grid-cols-3 gap-2">
              <div>
                <label className="block text-[11px] font-bold text-slate-700 dark:text-slate-300 mb-1">
                  رقم الدعوى:
                </label>
                <input
                  type="text"
                  value={caseNumber}
                  onChange={(e) => setCaseNumber(e.target.value)}
                  placeholder="1245"
                  className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg px-2.5 py-1.5 text-xs tabular-nums focus:outline-none focus:border-amber-500"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold text-slate-700 dark:text-slate-300 mb-1">
                  لسنة:
                </label>
                <input
                  type="text"
                  value={caseYear}
                  onChange={(e) => setCaseYear(e.target.value)}
                  className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg px-2.5 py-1.5 text-xs tabular-nums focus:outline-none focus:border-amber-500"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold text-slate-700 dark:text-slate-300 mb-1">
                  الجدول / النوع:
                </label>
                <input
                  type="text"
                  value={caseTypeLabel}
                  onChange={(e) => setCaseTypeLabel(e.target.value)}
                  className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg px-2.5 py-1.5 text-xs focus:outline-none focus:border-amber-500"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-[11px] font-bold text-slate-700 dark:text-slate-300 mb-1">
                  تاريخ الجلسة السابقة / الشطب:
                </label>
                <input
                  type="date"
                  value={previousSessionDate}
                  onChange={(e) => setPreviousSessionDate(e.target.value)}
                  className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg px-2 py-1.5 text-xs tabular-nums focus:outline-none focus:border-amber-500"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold text-slate-700 dark:text-slate-300 mb-1">
                  تاريخ الجلسة المحددة للحضور:
                </label>
                <input
                  type="date"
                  value={nextSessionDate}
                  onChange={(e) => setNextSessionDate(e.target.value)}
                  className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg px-2 py-1.5 text-xs tabular-nums focus:outline-none focus:border-amber-500"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-[11px] font-bold text-slate-700 dark:text-slate-300 mb-1">
                  المحكمة والدائرة:
                </label>
                <input
                  type="text"
                  value={court}
                  onChange={(e) => setCourt(e.target.value)}
                  className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg px-2.5 py-1.5 text-xs focus:outline-none focus:border-amber-500"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold text-slate-700 dark:text-slate-300 mb-1">
                  قلم محضري محكمة:
                </label>
                <input
                  type="text"
                  value={bailiffCourt}
                  onChange={(e) => setBailiffCourt(e.target.value)}
                  className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg px-2.5 py-1.5 text-xs focus:outline-none focus:border-amber-500"
                />
              </div>
            </div>

            <div>
              <label className="block text-[11px] font-bold text-slate-700 dark:text-slate-300 mb-1">
                المركز / القسم:
              </label>
              <input
                type="text"
                value={district}
                onChange={(e) => setDistrict(e.target.value)}
                placeholder="مثال: بلقاس"
                className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg px-2.5 py-1.5 text-xs focus:outline-none focus:border-amber-500"
              />
            </div>

            {/* Plaintiff & Gender Toggle */}
            <div className="p-2.5 rounded-xl border border-slate-200 dark:border-slate-800 space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <label className="text-[11px] font-bold text-slate-800 dark:text-slate-200">
                  بيانات الطالب / المدعي:
                </label>
                <div className="flex items-center gap-1 p-0.5 bg-slate-100 dark:bg-slate-800 rounded-md text-[10px]">
                  <button
                    type="button"
                    onClick={() => setPlaintiffGender('male')}
                    className={`px-2 py-0.5 rounded font-semibold cursor-pointer ${
                      plaintiffGender === 'male'
                        ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-xs'
                        : 'text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    طالب (ذكر)
                  </button>
                  <button
                    type="button"
                    onClick={() => setPlaintiffGender('female')}
                    className={`px-2 py-0.5 rounded font-semibold cursor-pointer ${
                      plaintiffGender === 'female'
                        ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-xs'
                        : 'text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    طالبة (أنثى)
                  </button>
                </div>
              </div>
              <input
                type="text"
                value={plaintiff}
                onChange={(e) => {
                  const val = e.target.value;
                  setPlaintiff(val);
                  if (/^(السيدة|الأستاذة)/.test(val.trim())) setPlaintiffGender('female');
                }}
                placeholder="الاسم الكامل للطالب..."
                className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg px-2.5 py-1.5 text-xs focus:outline-none focus:border-amber-500"
              />
              <div className="grid grid-cols-2 gap-1.5">
                <input
                  type="text"
                  value={plaintiffAddress}
                  onChange={(e) => setPlaintiffAddress(e.target.value)}
                  placeholder="العنوان / الإقامة..."
                  className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg px-2 py-1 text-[11px] focus:outline-none focus:border-amber-500"
                />
                <input
                  type="text"
                  value={plaintiffRole}
                  onChange={(e) => setPlaintiffRole(e.target.value)}
                  placeholder="الصفة (مدعٍ / مستأنفة)..."
                  className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg px-2 py-1 text-[11px] focus:outline-none focus:border-amber-500"
                />
              </div>
            </div>

            {/* Defendant */}
            <div className="p-2.5 rounded-xl border border-slate-200 dark:border-slate-800 space-y-1.5">
              <div className="flex items-center justify-between">
                <label className="text-[11px] font-bold text-slate-800 dark:text-slate-200">
                  المعلن إليه (الخصم):
                </label>
                <button
                  type="button"
                  onClick={() => setShowSecondDefendant((v) => !v)}
                  className="text-[11px] font-semibold text-amber-700 dark:text-amber-400 hover:underline flex items-center gap-1 cursor-pointer"
                >
                  {showSecondDefendant ? <Trash2 className="w-3 h-3" /> : <UserPlus className="w-3 h-3" />}
                  <span>{showSecondDefendant ? 'إزالة الثاني' : '+ معلن إليه ثانٍ'}</span>
                </button>
              </div>
              <input
                type="text"
                value={defendant}
                onChange={(e) => setDefendant(e.target.value)}
                placeholder="الاسم الكامل للمعلن إليه..."
                className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg px-2.5 py-1.5 text-xs focus:outline-none focus:border-amber-500"
              />
              <div className="grid grid-cols-2 gap-1.5">
                <input
                  type="text"
                  value={defendantAddress}
                  onChange={(e) => setDefendantAddress(e.target.value)}
                  placeholder="عنوان الإعلان..."
                  className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg px-2 py-1 text-[11px] focus:outline-none focus:border-amber-500"
                />
                <input
                  type="text"
                  value={defendantRole}
                  onChange={(e) => setDefendantRole(e.target.value)}
                  placeholder="الصفة..."
                  className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg px-2 py-1 text-[11px] focus:outline-none focus:border-amber-500"
                />
              </div>

              {showSecondDefendant && (
                <div className="grid grid-cols-2 gap-1.5 pt-1 border-t border-slate-200 dark:border-slate-800">
                  <input
                    type="text"
                    value={defendant2}
                    onChange={(e) => setDefendant2(e.target.value)}
                    placeholder="المعلن إليه الثاني..."
                    className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg px-2 py-1 text-[11px]"
                  />
                  <input
                    type="text"
                    value={defendant2Address}
                    onChange={(e) => setDefendant2Address(e.target.value)}
                    placeholder="عنوانه..."
                    className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg px-2 py-1 text-[11px]"
                  />
                </div>
              )}
            </div>

            {/* Lawyer Office Address */}
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-[11px] font-bold text-slate-700 dark:text-slate-300 mb-1">
                  المحامي (المحل المختار):
                </label>
                <input
                  type="text"
                  value={lawyerName}
                  onChange={(e) => setLawyerName(e.target.value)}
                  className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg px-2.5 py-1.5 text-xs focus:outline-none focus:border-amber-500"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold text-slate-700 dark:text-slate-300 mb-1">
                  عنوان المكتب (الكائن):
                </label>
                <input
                  type="text"
                  value={lawyerAddress}
                  onChange={(e) => setLawyerAddress(e.target.value)}
                  className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg px-2.5 py-1.5 text-xs focus:outline-none focus:border-amber-500"
                />
              </div>
            </div>

            <div>
              <label className="block text-[11px] font-bold text-slate-700 dark:text-slate-300 mb-1">
                ملخص الوقائع / أسباب الإجراء (أو حرر مباشرة في ورقة A4):
              </label>
              <textarea
                rows={3}
                value={facts}
                onChange={(e) => setFacts(e.target.value)}
                className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg p-2 text-xs leading-relaxed resize-none focus:outline-none focus:border-amber-500"
              />
            </div>

            <div>
              <label className="block text-[11px] font-bold text-slate-700 dark:text-slate-300 mb-1">
                الطلبات الختامية (سطر لكل طلب نقطي):
              </label>
              <textarea
                rows={2}
                value={customRequests}
                onChange={(e) => setCustomRequests(e.target.value)}
                className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg p-2 text-xs leading-relaxed resize-none focus:outline-none focus:border-amber-500"
              />
            </div>

            <button
              type="button"
              id="generate-lawsuit-submit-btn"
              onClick={handleGenerateLawsuit}
              disabled={loading}
              className="w-full py-2.5 rounded-xl bg-slate-900 dark:bg-amber-500 hover:bg-slate-800 dark:hover:bg-amber-400 text-white dark:text-slate-950 font-bold text-xs flex items-center justify-center gap-2 transition cursor-pointer disabled:opacity-60"
            >
              {loading ? <RefreshCw className="w-4 h-4 animate-spin" /> : <RotateCcw className="w-4 h-4" />}
              <span>تحديث وإعادة توليد ورقة A4 من الحقول</span>
            </button>
          </div>
        </div>

        {/* Authentic A4 Court Sheet Canvas (8 Cols) */}
        <div
          className={`lg:col-span-8 flex flex-col bg-slate-200/75 dark:bg-slate-950 ${
            isTabMode ? 'rounded-b-2xl lg:rounded-bl-2xl lg:rounded-br-none' : 'min-h-0'
          }`}
        >
          {/* Preview & Export Toolbar */}
          <div className="px-4 py-2.5 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex flex-wrap items-center justify-between gap-2 shrink-0">
            <div className="flex items-center gap-2">
              <FileText className="w-4 h-4 text-slate-700 dark:text-amber-400" />
              <span className="text-xs font-bold text-slate-800 dark:text-slate-100 whitespace-nowrap">
                ورقة المحكمة الرسمية (A4 — 210×297 مم)
              </span>

              {/* Zoom controls */}
              <div className="hidden sm:flex items-center gap-1 mr-2 px-1.5 py-0.5 rounded-lg bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-[11px] tabular-nums">
                <button
                  type="button"
                  onClick={() => {
                    setIsAutoFitZoom(false);
                    setSheetZoom(Math.max(0.45, Number((effectiveZoom - 0.08).toFixed(2))));
                  }}
                  className="p-0.5 hover:text-amber-600 cursor-pointer"
                  title="تصغير المعاينة"
                >
                  <ZoomOut className="w-3.5 h-3.5" />
                </button>
                <span className="w-10 text-center font-semibold">{Math.round(effectiveZoom * 100)}%</span>
                <button
                  type="button"
                  onClick={() => {
                    setIsAutoFitZoom(false);
                    setSheetZoom(Math.min(1.2, Number((effectiveZoom + 0.08).toFixed(2))));
                  }}
                  className="p-0.5 hover:text-amber-600 cursor-pointer"
                  title="تكبير المعاينة"
                >
                  <ZoomIn className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => setIsAutoFitZoom(true)}
                  className={`px-1.5 py-0.5 rounded font-semibold transition cursor-pointer whitespace-nowrap ${
                    isAutoFitZoom
                      ? 'bg-slate-900 dark:bg-amber-500 text-white dark:text-slate-950'
                      : 'text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
                  }`}
                  title="ملاءمة عرض الورقة تلقائياً مع مساحة العرض"
                >
                  ملاءمة
                </button>
              </div>
            </div>

            {generatedDoc && (
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setIsDirectSheetEdit((v) => !v)}
                  className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold border transition cursor-pointer whitespace-nowrap ${
                    isDirectSheetEdit
                      ? 'bg-amber-500 text-slate-950 border-amber-500'
                      : 'bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-100 border-slate-200 dark:border-slate-700'
                  }`}
                >
                  {isDirectSheetEdit ? <Eye className="w-3.5 h-3.5" /> : <FileEdit className="w-3.5 h-3.5" />}
                  <span>{isDirectSheetEdit ? 'معاينة طباعة صافية' : 'تحرير حر داخل الورقة'}</span>
                </button>

                <button
                  type="button"
                  onClick={handleToggleWordMode}
                  className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold border transition cursor-pointer whitespace-nowrap ${
                    isWordMode
                      ? 'bg-amber-500 text-slate-950 border-amber-500'
                      : 'bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-100 border-slate-200 dark:border-slate-700'
                  }`}
                  title="تنسيق المتن كأنك في الوورد: خط وحجم ولون ومحاذاة وقوائم وجداول وتباعد"
                >
                  <SlidersHorizontal className="w-3.5 h-3.5" />
                  <span>{isWordMode ? 'إغلاق محرر التنسيق' : 'تنسيق حر مثل الوورد'}</span>
                </button>

                <button
                  type="button"
                  onClick={handleCopyPrompt}
                  className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-100 text-xs font-semibold border border-slate-200 dark:border-slate-700 transition cursor-pointer whitespace-nowrap shrink-0"
                >
                  {copied ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                  <span>{copied ? 'تم النسخ' : 'نسخ'}</span>
                </button>

                <button
                data-print-trigger="judicial-studio"
                  type="button"
                  onClick={handlePrint}
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-900 dark:bg-amber-500 hover:bg-slate-800 dark:hover:bg-amber-400 text-white dark:text-slate-950 text-xs font-bold transition cursor-pointer whitespace-nowrap shrink-0"
                >
                  <Printer className="w-3.5 h-3.5" />
                  <span>طباعة / PDF</span>
                </button>

                <button
                  type="button"
                  onClick={handleDownloadWord}
                  className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-100 text-xs font-semibold border border-slate-200 dark:border-slate-700 transition cursor-pointer whitespace-nowrap shrink-0"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Word (.doc)</span>
                </button>

                <button
                  type="button"
                  onClick={handleExportDocx}
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold transition cursor-pointer whitespace-nowrap shrink-0"
                  title="ملف Word حقيقي (.docx) يحمل تنسيقك فوق الترويسة والهامش"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Word (.docx)</span>
                </button>

                {onAddCase && (
                  <button
                    type="button"
                    onClick={handleSaveToOfficeCases}
                    className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-100 border border-slate-200 dark:border-slate-700 text-xs font-semibold transition cursor-pointer whitespace-nowrap shrink-0"
                  >
                    <FolderPlus className="w-3.5 h-3.5" />
                    <span>حفظ كقضية</span>
                  </button>
                )}

                {onAddNotice && (
                  <button
                    type="button"
                    onClick={handleSendToNoticeSchedule}
                    className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white border border-emerald-700 text-xs font-semibold transition cursor-pointer whitespace-nowrap shrink-0"
                  >
                    <Stamp className="w-3.5 h-3.5" />
                    <span>جدول الإعلانات</span>
                  </button>
                )}
              </div>
            )}
          </div>

          {noticeMsg && (
            <div className="px-4 py-2 bg-slate-100 dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 text-xs text-slate-800 dark:text-slate-200 flex items-center gap-2 shrink-0">
              <AlertCircle className="w-4 h-4 shrink-0 text-amber-600 dark:text-amber-400" />
              <span>{noticeMsg}</span>
            </div>
          )}

          {/* شريط تنسيق الوورد: ثابت فوق الورقة، لا يطفو عليها */}
          {isWordMode && (
            <div
              id={WORD_TOOLBAR_SLOT_ID}
              className="shrink-0 border-y border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-1.5"
            />
          )}

          {/* Scrollable A4 Paper Desk */}
          <div
            ref={paperDeskRef}
            className={
              isTabMode
                ? `p-3 sm:p-6 flex justify-center items-start ${isAutoFitZoom ? 'overflow-x-hidden' : 'overflow-x-auto'}`
                : `flex-1 overflow-y-auto p-4 sm:p-6 flex justify-center items-start ${isAutoFitZoom ? 'overflow-x-hidden' : 'overflow-x-auto'}`
            }
          >
            {generatedDoc && (
              <div
                style={{
                  width: `${Math.round(sheetWidthPx * effectiveZoom)}px`,
                  height: `${Math.round(Math.max(paperHeight, sheetHeightPx) * effectiveZoom)}px`,
                }}
                className="shrink-0 relative"
              >
                <div
                  ref={paperSheetRef}
                  className="print-paper-sheet absolute top-0 right-0 bg-white text-black shadow-[0_12px_40px_rgba(15,23,42,0.22)] select-text origin-top-right"
                  style={{
                    width: `${sheetWidthPx}px`,
                    minHeight: `${sheetHeightPx}px`,
                    transform: `scale(${effectiveZoom})`,
                    transformOrigin: 'top right',
                    padding: `${ptToPx(design.borderSpacePt || 24)}px`,
                    ...COURT_FONT_STYLE,
                    fontFamily: design.body.fontFamily
                      ? `${design.body.fontFamily}, 'Traditional Arabic', serif`
                      : undefined,
                    fontSize: `${design.body.fontSizePt}pt`,
                    lineHeight: design.body.lineSpacing,
                  }}
                  dir="rtl"
                >
                  {/* Outer A4 Border Matching PDF Exactly */}
                  <div
                    className="bg-white flex flex-col"
                    style={{
                      minHeight: `${Math.max(0, sheetHeightPx - 2 * ptToPx(design.borderSpacePt || 24))}px`,
                      border: !design.pageBorder
                        ? 'none'
                        : /thick/i.test(design.borderStyle || '')
                        ? '3px double #000'
                        : '1.5px solid #000',
                    }}
                  >
                    {/* Header: the logo alone in its box closed by the rule (his blank form), or the bilingual text */}
                    {design.letterhead.showText ? (
                    <div className="grid grid-cols-[1fr_110px_1fr] items-center border-b-[1.5px] border-black px-4 py-2.5 gap-2">
                      {/* Right: Arabic Office Info */}
                      <div className="text-center font-bold leading-snug text-black" style={COURT_FONT_STYLE}>
                        <div className="text-[15.5px]">
                          {generatedDoc.officeTitle}{' '}
                          {generatedDoc.lawyerName && generatedDoc.lawyerName !== '..............................'
                            ? generatedDoc.lawyerName
                            : '..............................'}
                        </div>
                        {generatedDoc.lawyerTitle && <div className="text-[14px]">{generatedDoc.lawyerTitle}</div>}
                        {generatedDoc.officeSubtitleAr && (
                          <div className="text-[13.5px]">{generatedDoc.officeSubtitleAr}</div>
                        )}
                        {generatedDoc.officePhone && (
                          <div className="text-[12.5px] font-semibold mt-0.5 tabular-nums">
                            ت / {generatedDoc.officePhone}
                          </div>
                        )}
                      </div>

                      {/* Center: Scales of Justice Emblem */}
                      <div className="flex items-center justify-center">
                        <img
                          src={logoDataUri || FORM_LOGO_DATA_URI}
                          alt="شعار المكتب"
                          referrerPolicy="no-referrer"
                          className="h-[64px] w-auto object-contain"
                        />
                      </div>

                      {/* Left: English Office Info */}
                      <div
                        className="text-center font-bold leading-snug text-black"
                        dir="ltr"
                        style={{ fontFamily: "'Times New Roman', Georgia, serif" }}
                      >
                        {generatedDoc.showEnglishHeader && (
                          <>
                            <div className="text-[12.5px]">{generatedDoc.officeNameEn}</div>
                            {generatedDoc.officeSubtitleEn && (
                              <div className="text-[12px]">{generatedDoc.officeSubtitleEn}</div>
                            )}
                            {generatedDoc.officePhone && (
                              <div className="text-[11.5px] font-semibold mt-0.5 tabular-nums">
                                Tel: {generatedDoc.officePhone}
                              </div>
                            )}
                          </>
                        )}
                      </div>
                    </div>

                    ) : (
                      <div
                        className="flex items-center justify-center"
                        style={{
                          borderTop: '0.5pt solid #000',
                          borderLeft: '0.5pt solid #000',
                          borderRight: '0.5pt solid #000',
                          borderBottom: design.letterhead.showRule
                            ? `1pt solid ${design.letterhead.ruleColor || '#4472C4'}`
                            : '0.5pt solid #000',
                          paddingTop: ptToPx(6),
                          paddingBottom: ptToPx(5),
                          marginLeft: '1px',
                          marginRight: '1px',
                          minHeight: ptToPx(72),
                        }}
                      >
                        <img
                          src={logoDataUri || FORM_LOGO_DATA_URI}
                          alt="شعار المكتب"
                          referrerPolicy="no-referrer"
                          style={{
                            width: `${ptToPx(design.letterhead.logoWidthPt || 62)}px`,
                            height: 'auto',
                            maxHeight: `${ptToPx(56)}px`,
                            objectFit: 'contain',
                          }}
                        />
                      </div>
                    )}

                    {/* Two-Column Body Below Letterhead: Right ~82% Text | Left ~18% Rounded Margin Capsule */}
                    <div
                      className="flex-1 grid"
                      style={{
                        gridTemplateColumns: !design.marginBox.show
                          ? '1fr'
                          : design.marginBox.side === 'right'
                          ? `${marginColumnPx}px 1fr`
                          : `1fr ${marginColumnPx}px`,
                      }}
                    >
                      {/* Main Body Column (Right side in RTL) */}
                      <div
                        className="relative p-5 text-[15.5px] leading-[1.78] text-black flex flex-col justify-between"
                        style={COURT_FONT_STYLE}
                      >
                        {/* Centered Faint Watermark */}
                        {generatedDoc.showWatermark && design.watermark.show && (
                          <div
                            className="absolute inset-0 flex items-center justify-center pointer-events-none z-0"
                            style={{ opacity: design.watermark.opacity }}
                          >
                            <img
                              src={design.watermark.imageDataUri || FORM_WATERMARK_DATA_URI}
                              alt=""
                              className="max-w-[85%] h-auto"
                              style={{
                                width: `${ptToPx(design.watermark.sizePt)}px`,
                                opacity: Math.min(1, design.watermark.opacity * 0.55),
                              }}
                            />
                          </div>
                        )}

                        <div className="relative z-10 space-y-2.5" style={COURT_FONT_STYLE}>
                          {isWordMode ? (
                            <PleadingWordEditor
                              html={richBodyHtml}
                              onChange={setRichBodyHtml}
                              fontStyle={COURT_FONT_STYLE}
                              placeholder="اكتب أو نسّق العريضة كما تشاء، ثم نزّلها Word بنفس التنسيق."
                            />
                          ) : isDirectSheetEdit ? (
                            <>
                              <SheetTextarea
                                value={generatedDoc.openingLine}
                                onChange={(val) => updateGeneratedField({ openingLine: val })}
                                style={COURT_FONT_STYLE}
                                className="text-[15.5px] leading-[1.7]"
                              />
                              <SheetTextarea
                                value={generatedDoc.requestorLine}
                                onChange={(val) => updateGeneratedField({ requestorLine: val })}
                                style={COURT_FONT_STYLE}
                                className="text-[15.5px] leading-[1.7]"
                              />
                              <SheetTextarea
                                value={generatedDoc.domicileLine}
                                onChange={(val) => updateGeneratedField({ domicileLine: val })}
                                style={COURT_FONT_STYLE}
                                className="text-[15.5px] leading-[1.7]"
                              />
                              <SheetTextarea
                                value={generatedDoc.bailiffLine}
                                onChange={(val) => updateGeneratedField({ bailiffLine: val })}
                                style={COURT_FONT_STYLE}
                                className="text-[15.5px] leading-[1.7]"
                              />

                              <div className="space-y-1">
                                {generatedDoc.defendants.map((def, idx) => (
                                  <div key={idx} className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                                    <SheetTextarea
                                      value={`${generatedDoc.defendants.length > 1 ? `${idx + 1}. ` : ''}السيد / ${cleanPartyPrefix(def.name)}${
                                        def.role ? ` (${def.role})` : ''
                                      }`}
                                      onChange={(val) => {
                                        const nextDefs = [...generatedDoc.defendants];
                                        nextDefs[idx] = {
                                          ...nextDefs[idx],
                                          name: val.replace(/^\d+\.\s*/, '').replace(/^السيد\s*\/\s*/, ''),
                                          role: '',
                                        };
                                        updateGeneratedField({ defendants: nextDefs });
                                      }}
                                      style={COURT_FONT_STYLE}
                                      className="text-[15px]"
                                    />
                                    <SheetTextarea
                                      value={def.address || ''}
                                      placeholder="عنوان المعلن إليه..."
                                      onChange={(val) => {
                                        const nextDefs = [...generatedDoc.defendants];
                                        nextDefs[idx] = { ...nextDefs[idx], address: val };
                                        updateGeneratedField({ defendants: nextDefs });
                                      }}
                                      style={COURT_FONT_STYLE}
                                      className="text-[15px]"
                                    />
                                  </div>
                                ))}
                                <SheetTextarea
                                  value={`مخاطباً مع / ${generatedDoc.addressedWith}`}
                                  onChange={(val) =>
                                    updateGeneratedField({
                                      addressedWith: val.replace(/^مخاطباً\s+مع\s*\/\s*/, ''),
                                    })
                                  }
                                  style={COURT_FONT_STYLE}
                                  className="text-[15px]"
                                />
                              </div>

                              {/* (((الموضوع))) */}
                              <div className="pt-2">
                                <input
                                  type="text"
                                  value={generatedDoc.subjectHeading}
                                  onChange={(e) => updateGeneratedField({ subjectHeading: e.target.value })}
                                  style={COURT_FONT_STYLE}
                                  className="w-full text-center font-bold text-[17px] bg-transparent border border-dashed border-slate-300/80 hover:border-amber-600/60 focus:border-amber-700 rounded py-0.5 focus:outline-none mb-1.5"
                                />
                                <SheetTextarea
                                  rows={6}
                                  value={generatedDoc.subjectBody}
                                  onChange={(val) => updateGeneratedField({ subjectBody: val })}
                                  style={COURT_FONT_STYLE}
                                  className="text-[15.5px] leading-[1.75] text-justify"
                                />
                              </div>

                              {/* (((بناءً عليه))) */}
                              <div className="pt-2">
                                <input
                                  type="text"
                                  value={generatedDoc.summonsHeading}
                                  onChange={(e) => updateGeneratedField({ summonsHeading: e.target.value })}
                                  style={COURT_FONT_STYLE}
                                  className="w-full text-center font-bold text-[17px] bg-transparent border border-dashed border-slate-300/80 hover:border-amber-600/60 focus:border-amber-700 rounded py-0.5 focus:outline-none mb-1.5"
                                />
                                <SheetTextarea
                                  rows={3}
                                  value={generatedDoc.summonsText}
                                  onChange={(val) => updateGeneratedField({ summonsText: val })}
                                  style={COURT_FONT_STYLE}
                                  className="text-[15.5px] leading-[1.75] text-justify"
                                />
                                <div className="mt-1.5 pr-3">
                                  <div className="text-[11px] text-slate-600 dark:text-slate-400 font-sans mb-1">
                                    الطلبات (كل سطر يظهر كنقطة مستقلة • في الطباعة):
                                  </div>
                                  <SheetTextarea
                                    rows={3}
                                    value={generatedDoc.requestsBody}
                                    onChange={(val) => updateGeneratedField({ requestsBody: val })}
                                    style={COURT_FONT_STYLE}
                                    className="text-[15.5px] font-bold leading-[1.75] text-justify"
                                  />
                                </div>
                              </div>

                              <div className="pt-3">
                                <SheetTextarea
                                  value={generatedDoc.closingNote}
                                  onChange={(val) => updateGeneratedField({ closingNote: val })}
                                  style={COURT_FONT_STYLE}
                                  className="text-[15.5px] font-bold"
                                />
                              </div>
                            </>
                          ) : (
                            /* Pure Print-Fidelity Read-Only A4 Preview */
                            <>
                              <p className="m-0">{generatedDoc.openingLine}</p>
                              <p className="m-0">{generatedDoc.requestorLine}</p>
                              <p className="m-0">{generatedDoc.domicileLine}</p>
                              <p className="m-0">{generatedDoc.bailiffLine}</p>
                              {generatedDoc.defendants.map((def, idx) => (
                                <p key={idx} className="m-0">
                                  {generatedDoc.defendants.length > 1 ? `${idx + 1}. ` : ''}
                                  السيد / {cleanPartyPrefix(def.name) || '........................................'}
                                  {def.role ? ` (${def.role})` : ''}، المقيم:{' '}
                                  {def.address || '......................................................'}.
                                </p>
                              ))}
                              <p className="m-0">مخاطباً مع / {generatedDoc.addressedWith}</p>

                              <div className="pt-2">
                                <h4 className="text-center font-bold text-[17px] mb-1.5">
                                  {generatedDoc.subjectHeading}
                                </h4>
                                <div className="space-y-1.5 text-justify">
                                  {generatedDoc.subjectBody
                                    .split(/\n+/)
                                    .map((p) => p.trim())
                                    .filter(Boolean)
                                    .map((p, i) => {
                                      const isQuote =
                                        p.startsWith('"') || p.startsWith('«') || p.endsWith('"') || p.endsWith('»');
                                      return (
                                        <p key={i} className={isQuote ? 'italic font-bold m-0' : 'm-0'}>
                                          {p}
                                        </p>
                                      );
                                    })}
                                </div>
                              </div>

                              <div className="pt-2">
                                <h4 className="text-center font-bold text-[17px] mb-1.5">
                                  {generatedDoc.summonsHeading}
                                </h4>
                                <p className="text-justify m-0 mb-2">{generatedDoc.summonsText}</p>
                                <ul className="list-disc pr-6 space-y-1.5 font-bold text-justify">
                                  {parseRequestsToBulletItems(generatedDoc.requestsBody).map((item, idx) => (
                                    <li key={idx}>{item}</li>
                                  ))}
                                </ul>
                              </div>

                              <div className="pt-4 font-bold">{generatedDoc.closingNote}</div>
                            </>
                          )}
                        </div>
                      </div>

                      {/* Rounded margin column: on the side the design says */}
                      <div
                        className="p-3.5 flex flex-col"
                        style={{ order: design.marginBox.side === 'right' ? -1 : 1 }}
                      >
                        <div
                          className={`flex-1 ${
                            design.marginBox.border ? 'border-[1.5px] border-black' : 'border-0'
                          } rounded-[16px] px-2 py-8 flex flex-col items-center justify-between text-center font-bold leading-[1.65] text-black`}
                          style={{
                            ...COURT_FONT_STYLE,
                            minHeight: `${ptToPx(design.marginBox.heightPt || 475)}px`,
                            fontSize: `${Math.max(9, design.body.fontSizePt - 1)}pt`,
                            display: design.marginBox.show ? undefined : 'none',
                          }}
                        >
                          {isDirectSheetEdit ? (
                            <>
                              <SheetTextarea
                                rows={3}
                                value={generatedDoc.marginDocTitleLines.join('\n')}
                                onChange={(val) =>
                                  updateGeneratedField({
                                    marginDocTitleLines: val
                                      .split('\n')
                                      .map((s) => s.trim())
                                      .filter(Boolean),
                                  })
                                }
                                style={COURT_FONT_STYLE}
                                className="text-center font-bold text-[14.5px]"
                              />
                              <SheetTextarea
                                rows={3}
                                value={generatedDoc.marginResponsibilityLines.join('\n')}
                                onChange={(val) =>
                                  updateGeneratedField({
                                    marginResponsibilityLines: val
                                      .split('\n')
                                      .map((s) => s.trim())
                                      .filter(Boolean),
                                  })
                                }
                                style={COURT_FONT_STYLE}
                                className="text-center font-bold text-[14.5px]"
                              />
                              <SheetTextarea
                                rows={2}
                                value={generatedDoc.marginAgentLines.join('\n')}
                                onChange={(val) =>
                                  updateGeneratedField({
                                    marginAgentLines: val
                                      .split('\n')
                                      .map((s) => s.trim())
                                      .filter(Boolean),
                                  })
                                }
                                style={COURT_FONT_STYLE}
                                className="text-center font-bold text-[14.5px]"
                              />
                              <SheetTextarea
                                rows={1}
                                value={generatedDoc.marginLawyerLines.join('\n')}
                                onChange={(val) =>
                                  updateGeneratedField({
                                    marginLawyerLines: val
                                      .split('\n')
                                      .map((s) => s.trim())
                                      .filter(Boolean),
                                  })
                                }
                                style={COURT_FONT_STYLE}
                                className="text-center font-bold text-[14.5px]"
                              />
                            </>
                          ) : (
                            <>
                              <div className="mt-6 space-y-0.5">
                                {generatedDoc.marginDocTitleLines.map((line, i) => (
                                  <div key={i}>{line}</div>
                                ))}
                              </div>
                              <div className="space-y-0.5">
                                {generatedDoc.marginResponsibilityLines.map((line, i) => (
                                  <div key={i}>{line}</div>
                                ))}
                              </div>
                              <div className="space-y-0.5">
                                {generatedDoc.marginAgentLines.map((line, i) => (
                                  <div key={i}>{line}</div>
                                ))}
                              </div>
                              <div className="mb-6 space-y-0.5">
                                {generatedDoc.marginLawyerLines.map((line, i) => (
                                  <div key={i}>{line}</div>
                                ))}
                              </div>
                            </>
                          )}
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

export default JudicialAIStudio;
