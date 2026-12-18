/**
 * محرك صياغة صحف الدعاوى والعرائض والإعلانات القضائية المصرية
 * يلتزم بالتنسيق الرسمي المعتمد للمحاكم المصرية وإعلانات المحضرين على ورق A4:
 * - ترويسة ثنائية اللغة في أعلى الصفحة تتوسطها علامة ميزان العدالة
 * - إطار خارجي رسمي يضم متن الصحيفة يميناً وعمود الهامش الجانبي المستدير يساراً
 * - تقسيم (((الموضوع))) و (((بناءً عليه))) وطلبات نقطية، مع دعم كامل لإعادة الإعلان وتصحيح الشكل والتجديد من الشطب.
 */
import { APP_LOGO_PRINT_DATA_URI } from './appLogo';

export interface CourtDocumentDefendant {
  name: string;
  address?: string;
  role?: string;
  addressedWith?: string;
}

export interface LawsuitDraftInput {
  category?: string;
  presetId?: string;
  lawsuitType?: string;
  court?: string;
  courtAddress?: string;
  chamber?: string;
  bailiffCourt?: string;
  district?: string;
  dayName?: string;
  dateDisplay?: string;
  caseNumber?: string;
  caseYear?: string;
  caseTypeLabel?: string;
  previousSessionDate?: string;
  nextSessionDay?: string;
  nextSessionDate?: string;
  sessionTime?: string;

  plaintiff?: string;
  plaintiffGender?: 'male' | 'female';
  plaintiffRole?: string;
  plaintiffAddress?: string;

  defendant?: string;
  defendantRole?: string;
  defendantAddress?: string;
  defendant2?: string;
  defendant2Address?: string;
  defendants?: CourtDocumentDefendant[];

  // الترويسة والمكتب
  officeTitle?: string;
  lawyerName?: string;
  lawyerTitle?: string;
  lawyerAddress?: string;
  officeSubtitleAr?: string;
  officePhone?: string;
  officeNameEn?: string;
  officeSubtitleEn?: string;
  showEnglishHeader?: boolean;
  showWatermark?: boolean;

  marginTitle?: string;
  facts?: string;
  legalArticles?: string;
  customRequests?: string;
}

export interface CourtDocumentData {
  docTitle: string;

  // الترويسة الثنائية في أعلى ورقة A4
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

  // الهامش الجانبي المستدير (يسار الورقة في RTL)
  marginDocTitleLines: string[];
  marginResponsibilityLines: string[];
  marginAgentLines: string[];
  marginLawyerLines: string[];

  // بيانات التصدير والربط
  dayName: string;
  dateDisplay: string;
  district: string;
  bailiffCourt: string;
  plaintiffGender: 'male' | 'female';
  plaintiff: string;
  plaintiffRole: string;
  plaintiffAddress: string;
  defendants: CourtDocumentDefendant[];
  addressedWith: string;

  court: string;
  courtAddress: string;
  chamber: string;
  caseNumber: string;
  caseYear: string;
  caseTypeLabel: string;
  previousSessionDate: string;
  nextSessionDay: string;
  nextSessionDate: string;
  sessionTime: string;

  // نصوص الورقة القابلة للتحرير الحر المباشر
  openingLine: string;
  requestorLine: string;
  domicileLine: string;
  bailiffLine: string;

  subjectHeading: string;
  subjectBody: string;
  summonsHeading: string;
  summonsText: string;
  requestsBody: string;
  closingNote: string;

  fullPlainText: string;
}

const ARABIC_WEEKDAYS = ['الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];

export function formatIsoDateForCourt(isoDate?: string): { formatted: string; dayName: string } {
  const raw = (isoDate || '').trim();
  if (!raw) return { formatted: '', dayName: '' };
  const match = raw.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return { formatted: raw, dayName: '' };
  const [, y, m, d] = match;
  const dt = new Date(Number(y), Number(m) - 1, Number(d));
  const dayName = !Number.isNaN(dt.getTime()) ? ARABIC_WEEKDAYS[dt.getDay()] || '' : '';
  return { formatted: `${d} / ${m} / ${y} م`, dayName };
}

export function inferPlaintiffGender(name?: string, role?: string): 'male' | 'female' {
  const text = `${name || ''} ${role || ''}`.trim();
  if (/^(السيدة|الأستاذة|الآنسة|المهندسة|الدكتورة)\b/.test(text)) return 'female';
  if (/(المدعية|الطالبة|الشاكية|المستأنفة|الزوجة|المطلقة|الحاضنة|المدعي عليها)/.test(text)) return 'female';
  return 'male';
}

function splitMarginTitleLines(title: string): string[] {
  const clean = (title || '').trim();
  if (!clean) return ['صحيفة', 'دعوى', 'قضائية'];
  const words = clean.split(/\s+/).filter(Boolean);
  if (words.length <= 5) return words;
  const lines: string[] = [];
  for (let i = 0; i < words.length; i += 2) {
    lines.push(words.slice(i, i + 2).join(' '));
  }
  return lines.slice(0, 6);
}

function escapeHtml(val: unknown): string {
  return String(val ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function cleanPrefix(name: string): string {
  return name.replace(/^(السيد|السيدة|الأستاذ|الأستاذة)\s*\/\s*/u, '').trim();
}

export function parseRequestsToBulletItems(requestsBody: string): string[] {
  return String(requestsBody || '')
    .split(/\n+/)
    .map((line) => line.replace(/^[•●▪\-*]+\s*/, '').trim())
    .filter(Boolean);
}

export function buildCourtDocumentPlainText(doc: CourtDocumentData): string {
  const lines: string[] = [];
  lines.push(`${doc.officeTitle}${doc.lawyerName ? ` / ${doc.lawyerName}` : ''}`);
  if (doc.lawyerTitle) lines.push(doc.lawyerTitle);
  if (doc.officeSubtitleAr) lines.push(doc.officeSubtitleAr);
  if (doc.officePhone) lines.push(`ت / ${doc.officePhone}`);
  if (doc.showEnglishHeader && doc.officeNameEn) {
    lines.push(`${doc.officeNameEn}${doc.officeSubtitleEn ? ` - ${doc.officeSubtitleEn}` : ''}`);
  }
  lines.push(`[ ${doc.marginDocTitleLines.join(' ')} ]`);
  lines.push('');
  lines.push(doc.openingLine);
  lines.push(doc.requestorLine);
  lines.push(doc.domicileLine);
  lines.push(doc.bailiffLine);
  doc.defendants.forEach((def, idx) => {
    const prefix = doc.defendants.length > 1 ? `${idx + 1}. ` : '';
    const cleanName = cleanPrefix(def.name);
    lines.push(
      `${prefix}السيد / ${cleanName || '........................................'}${def.role ? ` (${def.role})` : ''}، المقيم: ${
        def.address || '...............................................'
      }`
    );
  });
  lines.push(`مخاطباً مع / ${doc.addressedWith || '......................................................'}`);
  lines.push('');
  lines.push(doc.subjectHeading);
  lines.push(doc.subjectBody.trim());
  lines.push('');
  lines.push(doc.summonsHeading);
  lines.push(doc.summonsText.trim());
  parseRequestsToBulletItems(doc.requestsBody).forEach((item) => {
    lines.push(`• ${item}`);
  });
  lines.push('');
  lines.push(doc.closingNote);
  lines.push('');
  lines.push(doc.marginResponsibilityLines.join(' '));
  lines.push(`${doc.marginAgentLines.join(' ')} / ${doc.marginLawyerLines.join(' ')}`);
  return lines.join('\n');
}

export function generateStructuredCourtDocument(data: LawsuitDraftInput): CourtDocumentData {
  const category = (data?.category || 'notices').trim();
  const presetId = (data?.presetId || '').trim();
  const type = (data?.lawsuitType || '').trim();
  const court = (data?.court || 'محكمة بلقاس الجزئية').trim();
  const courtAddress = (data?.courtAddress || `مبنى ${court}`).trim();
  const chamber = (data?.chamber || '').trim();
  const bailiffCourt = (data?.bailiffCourt || '...........................').trim();
  const district = (data?.district || '').trim();
  const dayName = (data?.dayName || '.........').trim();
  const currentYear = String(new Date().getFullYear());
  const dateDisplay = (data?.dateDisplay || `   /   / ${currentYear} م`).trim();

  const rawPlaintiff = (data?.plaintiff || '...........................................').trim();
  const plaintiffRole = (data?.plaintiffRole || '').trim();
  const plaintiffGender: 'male' | 'female' =
    data?.plaintiffGender || inferPlaintiffGender(rawPlaintiff, plaintiffRole);
  const isFemale = plaintiffGender === 'female';
  const plaintiffClean = cleanPrefix(rawPlaintiff);
  const plaintiffAddress = (data?.plaintiffAddress || '...........................................').trim();

  const rawLawyerName = (data?.lawyerName || '').trim();
  const lawyerName = rawLawyerName || '..............................';
  const lawyerTitle = (data?.lawyerTitle || 'المحامي').trim();
  const lawyerAddress = (data?.lawyerAddress || '...........................................').trim();
  const officeTitle = (data?.officeTitle || 'مكتب الأستاذ').trim();
  const officeSubtitleAr = (data?.officeSubtitleAr || 'للمحاماة والاستشارات القانونية').trim();
  const officePhone = (data?.officePhone || '').trim();
  const officeNameEn =
    (data?.officeNameEn || '').trim() ||
    (rawLawyerName && rawLawyerName !== '..............................'
      ? 'Law Office & Legal Services'
      : 'Law Office – Legal Services and Consultancy');
  const officeSubtitleEn = (data?.officeSubtitleEn || 'Legal Services and Consultancy').trim();
  const showEnglishHeader = data?.showEnglishHeader !== false;
  const showWatermark = data?.showWatermark !== false;

  const caseNumber = (data?.caseNumber || '.........').trim();
  const caseYear = (data?.caseYear || currentYear).trim();
  const caseTypeLabel = (
    data?.caseTypeLabel ||
    (category === 'family' ? 'أسرة' : category === 'criminal' ? 'جنح' : 'مدني كلي')
  ).trim();

  const prevFmt = formatIsoDateForCourt(data?.previousSessionDate);
  const previousSessionDisplay = prevFmt.formatted || data?.previousSessionDate?.trim() || '   /   / ' + currentYear + ' م';

  const nextFmt = formatIsoDateForCourt(data?.nextSessionDate);
  const nextSessionDateDisplay = nextFmt.formatted || data?.nextSessionDate?.trim() || `   /   / ${currentYear} م`;
  const nextSessionDayDisplay = (data?.nextSessionDay || nextFmt.dayName || '.............').trim();
  const sessionTime = (data?.sessionTime || 'تمام الساعة الثامنة صباحاً وما يليها').trim();

  const defendants: CourtDocumentDefendant[] =
    Array.isArray(data?.defendants) && data.defendants.length > 0
      ? data.defendants
      : [
          {
            name: (data?.defendant || '...........................................').trim(),
            address: (data?.defendantAddress || '...........................................').trim(),
            role: (data?.defendantRole || '').trim(),
            addressedWith: '',
          },
          ...(data?.defendant2?.trim()
            ? [
                {
                  name: data.defendant2.trim(),
                  address: (data?.defendant2Address || '...........................................').trim(),
                  role: '',
                  addressedWith: '',
                },
              ]
            : []),
        ];

  const addressedWith =
    defendants[defendants.length - 1]?.addressedWith || '......................................................';

  const userFacts = (data?.facts || '').trim();
  const userLaw = (data?.legalArticles || '').trim();
  const userRequests = (data?.customRequests || '').trim();
  const textToMatch = `${presetId} ${type} ${category} ${userFacts}`.toLowerCase();

  let docTitle = type || 'صحيفة افتتاح دعوى قضائية';
  let marginDocTitleLines = data?.marginTitle?.trim()
    ? splitMarginTitleLines(data.marginTitle)
    : splitMarginTitleLines(docTitle);

  let subjectIntro = '';
  let factsBody = '';
  let lawBody = '';
  let summonsDocRef = 'صحيفة افتتاح الدعوى';
  let requestsBody = '';

  const plaintiffNoun = isFemale ? 'الطالبة (المدعية)' : 'الطالب (المدعي)';
  const plaintiffShort = isFemale ? 'الطالبة' : 'الطالب';
  const caseRefPhrase =
    caseNumber && caseNumber !== '.........'
      ? `رقم ${caseNumber} لسنة ${caseYear} (${caseTypeLabel})`
      : `رقم ......... لسنة ${caseYear} (${caseTypeLabel})`;

  // 1. إعادة إعلان بصحيفة الدعوى والتكليف بالحضور (المادتان 84 و 85 مرافعات)
  if (
    presetId === 're-notice' ||
    textToMatch.includes('اعادة اعلان') ||
    textToMatch.includes('إعادة إعلان') ||
    textToMatch.includes('اعادة الاعلان')
  ) {
    docTitle = type || 'إعادة إعلان بصحيفة الدعوى والتكليف بالحضور';
    marginDocTitleLines = data?.marginTitle?.trim()
      ? splitMarginTitleLines(data.marginTitle)
      : ['إعادة', 'إعلان', 'بصحيفة', 'الدعوى'];
    summonsDocRef = 'هذا الإعلان وإعادة إعلانها بأصل صحيفة الدعوى';
    subjectIntro = `أقام${isFemale ? 'ت' : ''} ${plaintiffNoun} الدعوى ${caseRefPhrase} أمام ${court}${
      chamber ? ` (${chamber})` : ''
    }، وتداولت بالجلسات، وبجلسة ${previousSessionDisplay} لم يحضر المعلن إليه وتبين أنه لم يُعلن لشخصه، فقررت المحكمة الموقرة تأجيل نظر الدعوى لجلسة ${nextSessionDateDisplay} لإعادة إعلان المعلن إليه بصحيفة الدعوى وتكليفه بالحضور قانوناً.`;
    factsBody =
      userFacts ||
      `وحيث إنه بالمثول بالجلسة السابقة المشار إليها تخلف المعلن إليه عن الحضور، ولما كان الإعلان السابق لم يتم لشخصه، فقد أصدرت المحكمة الموقرة قرارها بالتأجيل لإعادة إعلان المعلن إليه إعلاناً قانونياً صحيحاً حتى تنعقد الخصومة في مواجهته ويصدر الحكم حجة عليه.`;
    lawBody =
      userLaw ||
      `وحيث تنص المادة (84) من قانون المرافعات المدنية والتجارية على أنه:\n"إذا تخلف المدعى عليه وحده في الجلسة الأولى وكانت صحيفة الدعوى قد أعلنت لشخصه حكمت المحكمة في الدعوى، فإذا لم يكن قد أعلن لشخصه كان على المحكمة في غير الدعاوى المستعجلة تأجيل نظر القضية إلى جلسة تالية يعلن المدعي بها الخصم الغائب، ويعتبر الحكم في الدعوى في الحالتين حكماً حضورياً."\nكما توجب المادة (85) من ذات القانون إعادة الإعلان في حال تعدد المدعى عليهم وتغيب بعضهم ممن لم يُعلنوا لشخصهم قبل الفصل في الموضوع.`;
    requestsBody =
      userRequests ||
      `الحكم ل${plaintiffShort} بكافة الطلبات الختامية الواردة بأصل صحيفة الدعوى ${caseRefPhrase} وما أُبدي من طلبات بالجلسات، مع إلزام المعلن إليه بالمصروفات القضائية ومقابل أتعاب المحاماة.`;
  }
  // 2. إعلان بتصحيح شكل الدعوى وتعديل الطلبات الختامية (المواد 115، 123، 124 مرافعات)
  else if (
    presetId === 'correct-form' ||
    textToMatch.includes('تصحيح شكل') ||
    textToMatch.includes('تعديل الطلبات')
  ) {
    docTitle = type || 'إعلان بتصحيح شكل الدعوى وتعديل الطلبات الختامية';
    marginDocTitleLines = data?.marginTitle?.trim()
      ? splitMarginTitleLines(data.marginTitle)
      : ['إعلان', 'بتصحيح', 'شكل', 'الدعوى'];
    summonsDocRef = 'إعلان تصحيح شكل الدعوى وتعديل الطلبات الختامية';
    subjectIntro = `أقام${isFemale ? 'ت' : ''} ${plaintiffNoun} الدعوى ${caseRefPhrase} أمام ${court}${
      chamber ? ` (${chamber})` : ''
    }، وتداولت الدعوى بالجلسات، وبجلسة ${previousSessionDisplay} صرحت المحكمة الموقرة ل${plaintiffShort} بالتأجيل لجلسة ${nextSessionDateDisplay} للإعلان بتصحيح شكل الدعوى وتعديل الطلبات الختامية وإعلان المعلن إليه قانوناً على يد محضر.`;
    factsBody =
      userFacts ||
      `وإعمالاً لقرار المحكمة الموقرة، يبادر ${plaintiffShort} بإعلان المعلن إليه بتصحيح شكل الدعوى وتحديد وتعديل الطلبات الختامية على النحو المبين بصدر هذا الإعلان قبل إقفال باب المرافعة لتستقيم الدعوى شكلاً وموضوعاً في مواجهة الخصم المعلن إليه.`;
    lawBody =
      userLaw ||
      `وحيث تنص المادة (115) من قانون المرافعات المدنية والتجارية على أنه:\n"إذا رأت المحكمة أن الدفع بعدم قبول الدعوى لعيب في صفة المدعى عليه قائم على أساس أجلت الدعوى لإعلان ذي الصفة."\nكما تقرر المادتان (123 و124) من قانون المرافعات حق المدعي في تقديم ما يراه من طلبات عارضة أو مكملة للطلب الأصلي أو تعديل طلباته الختامية بإجراء يُعلن للخصوم على يد محضر قبل إقفال باب المرافعة.`;
    requestsBody =
      userRequests ||
      `أولاً: قبول تصحيح شكل الدعوى وتعديل الطلبات الختامية على النحو المبين بصدر هذا الإعلان.\nثانياً: الحكم ل${plaintiffShort} بكافة الطلبات المعدلة والمحددة تفصيلاً حالاً ومستقبلاً، مع إلزام المعلن إليه بالمصروفات القضائية ومقابل أتعاب المحاماة.`;
  }
  // 3. إعلان بالتجديد من الشطب (المادة 82 مرافعات - خلال ستين يوماً)
  else if (
    presetId === 'renew-struck' ||
    textToMatch.includes('تجديد من الشطب') ||
    textToMatch.includes('بالتجديد من الشطب') ||
    textToMatch.includes('الشطب')
  ) {
    docTitle = type || 'إعلان بالتجديد من الشطب';
    marginDocTitleLines = data?.marginTitle?.trim()
      ? splitMarginTitleLines(data.marginTitle)
      : ['إعلان', 'بالتجديد', 'من', 'الشطب'];
    summonsDocRef = 'صحيفة التجديد من الشطب';
    subjectIntro = `أقام${isFemale ? 'ت' : ''} ${plaintiffNoun} الدعوى ${caseRefPhrase} أمام ${court}${
      chamber ? ` (${chamber})` : ''
    }، وتداولت بالجلسات على النحو الثابت بمحاضرها، وبجلسة ${previousSessionDisplay} قررت المحكمة الموقرة شطب الدعوى عملاً بنص المادة (82) من قانون المرافعات.`;
    factsBody =
      userFacts ||
      `وحيث إنه لم ينقضِ ميعاد الستين يوماً المقرر قانوناً لتجديد الدعوى من الشطب من تاريخ قرار الشطب، فإن ${plaintiffShort} يبادر بتجديد السير في الدعوى من الشطب أمام قلم كتاب المحكمة، وتحدد لنظرها الجلسة الموضحة أدناه، وإعلان المعلن إليه قانوناً لموالاة السير في الدعوى من النقطة التي وقفت عندها قبل الشطب.`;
    lawBody =
      userLaw ||
      `وحيث تنص المادة (82) من قانون المرافعات المدنية والتجارية على أنه:\n"إذا لم يحضر المدعي ولا المدعى عليه حكمت المحكمة في الدعوى إذا كانت صالحة للحكم فيها وإلا قررت شطبها، فإذا انقضى ستون يوماً ولم يطلب أحد الخصوم السير فيها، أو لم يحضر الطرفان بعد السير فيها اعتبرت كأن لم تكن."\nوقد استقر قضاء محكمة النقض المصرية على أن تجديد الدعوى من الشطب يتحقق بإيداع وإعلان الخصم بصحيفة التجديد خلال أجل الستين يوماً التالية لقرار الشطب، وتستأنف الدعوى سيرها بكافة إجراءاتها وما تم فيها من مرافعات ودفوع.`;
    requestsBody =
      userRequests ||
      `أولاً: قبول التجديد من الشطب شكلاً لتقديمه وإعلانه خلال الميعاد القانوني المقرر بالمادة (82) مرافعات.\nثانياً: السير في الدعوى والحكم ل${plaintiffShort} بكافة الطلبات الواردة بأصل صحيفة الدعوى ${caseRefPhrase} مع إلزام المعلن إليه بالمصروفات القضائية ومقابل أتعاب المحاماة.`;
  }
  // 4. إعلان بالتعجيل من الوقف (المواد 99، 128، 129 مرافعات)
  else if (
    presetId === 'resume-suspension' ||
    textToMatch.includes('التعجيل من الوقف') ||
    textToMatch.includes('تعجيل من الوقف')
  ) {
    docTitle = type || 'إعلان بالتعجيل من الوقف';
    marginDocTitleLines = data?.marginTitle?.trim()
      ? splitMarginTitleLines(data.marginTitle)
      : ['إعلان', 'بالتعجيل', 'من', 'الوقف'];
    summonsDocRef = 'صحيفة التعجيل من الوقف';
    subjectIntro = `أقام${isFemale ? 'ت' : ''} ${plaintiffNoun} الدعوى ${caseRefPhrase} أمام ${court}، وبجلسة ${previousSessionDisplay} قررت المحكمة وقف الدعوى، وحيث زال سبب الوقف أو انقضى أجله القانوني، فإن ${plaintiffShort} يعجل السير في الدعوى وتحدد لنظرها جلسة ${nextSessionDateDisplay}.`;
    factsBody =
      userFacts ||
      `وحيث إن التعجيل يتم خلال المواعيد الحتمية المقررة قانوناً لاستئناف السير في الدعوى بعد زوال مانع الوقف التعليقي أو الاتفاقي أو الجزائي، فقد وجب إعلان المعلن إليه بالجلسة المحددة للحضور وإبداء دفاعه.`;
    lawBody =
      userLaw ||
      `وحيث تقرر المواد (99 و128 و129) من قانون المرافعات المدنية والتجارية قواعد وإجراءات تعجيل الدعوى من الوقف وإعلان الخصوم بالجلسة المحددة لنظرها خلال الأجل القانوني.`;
    requestsBody =
      userRequests ||
      `أولاً: قبول التعجيل من الوقف شكلاً واستئناف السير في الدعوى.\nثانياً: الحكم ل${plaintiffShort} بكافة الطلبات الواردة بأصل صحيفة الدعوى مع إلزام المعلن إليه بالمصروفات القضائية ومقابل أتعاب المحاماة.`;
  }
  // 5. إعلان بإدخال خصم جديد (المادة 117 مرافعات)
  else if (
    presetId === 'join-party' ||
    textToMatch.includes('إدخال خصم') ||
    textToMatch.includes('ادخال خصم')
  ) {
    docTitle = type || 'إعلان بإدخال خصم جديد في الدعوى';
    marginDocTitleLines = data?.marginTitle?.trim()
      ? splitMarginTitleLines(data.marginTitle)
      : ['إعلان', 'بإدخال', 'خصم', 'جديد'];
    summonsDocRef = 'صحيفة إدخال خصم جديد وأصل الصحيفة';
    subjectIntro = `أقام${isFemale ? 'ت' : ''} ${plaintiffNoun} الدعوى ${caseRefPhrase} أمام ${court}، وتداولت بالجلسات، وبجلسة ${previousSessionDisplay} صرحت المحكمة الموقرة بتأجيل الدعوى لجلسة ${nextSessionDateDisplay} لإدخال المعلن إليه خصماً جديداً في الدعوى.`;
    factsBody =
      userFacts ||
      `وقد تبين أثناء تداول الدعوى ضرورة اختصام المعلن إليه وإدخاله في الدعوى ليصدر الحكم في مواجهته ولكي يقدم ما تحت يده من مستندات وأوجه دفاع لازمة للفصل في النزاع.`;
    lawBody =
      userLaw ||
      `وحيث تنص المادة (117) من قانون المرافعات المدنية والتجارية على أنه:\n"للخصم أن يدخل في الدعوى من كان يصح اختصامه فيها عند رفعها، ويكون ذلك بالإجراءات المعتادة لرفع الدعوى قبل يوم الجلسة مع مراعاة حكم المادة (66)."\nكما تجيز المادة (118) مرافعات إدخال من تقتضي مصلحة العدالة اختصامه لإظهار الحقيقة.`;
    requestsBody =
      userRequests ||
      `قبول إدخال المعلن إليه خصماً في الدعوى ${caseRefPhrase} والحكم في مواجهته بكافة الطلبات الواردة بأصل الصحيفة مع إلزامه بالمصروفات القضائية ومقابل أتعاب المحاماة.`;
  }
  // 6. إعلان بأصل صحيفة الدعوى بعد القيد (المواد 63، 68، 70 مرافعات)
  else if (
    presetId === 'origin-service' ||
    textToMatch.includes('أصل صحيفة') ||
    textToMatch.includes('اصل الصحيفة')
  ) {
    docTitle = type || 'إعلان بأصل صحيفة الدعوى والتكليف بالحضور';
    marginDocTitleLines = data?.marginTitle?.trim()
      ? splitMarginTitleLines(data.marginTitle)
      : ['إعلان', 'بأصل', 'الصحيفة'];
    summonsDocRef = 'أصل صحيفة الدعوى المعلنة';
    subjectIntro = `أودع${isFemale ? 'ت' : ''} ${plaintiffNoun} صحيفة الدعوى الماثلة قلم كتاب ${court} وقيدت برقم ${caseNumber} لسنة ${caseYear} (${caseTypeLabel})، وتحدد لنظرها جلسة ${nextSessionDateDisplay}.`;
    factsBody =
      userFacts ||
      `وحيث توجب المادتان (68 و70) من قانون المرافعات المدنية والتجارية إعلان أصل صحيفة الدعوى للمعلن إليه خلال ثلاثة أشهر من تاريخ تقديمها لقلم الكتاب، فإن ${plaintiffShort} يبادر بإعلانه بالجلسة المحددة للحضور وإبداء دفاعه.`;
    lawBody =
      userLaw ||
      `عملاً بأحكام المواد (63 و65 و68 و70) من قانون المرافعات المدنية والتجارية بشأن قيد صحيفة الدعوى وإعلانها للمعلن إليه خلال الميعاد القانوني المقرر.`;
    requestsBody =
      userRequests ||
      `الحكم ل${plaintiffShort} بكافة الطلبات الواردة بأصل صحيفة الدعوى مع إلزام المعلن إليه بالمصروفات القضائية ومقابل أتعاب المحاماة.`;
  }
  // 7. إنذار رسمي على يد محضر
  else if (
    presetId === 'bailiff-warning' ||
    textToMatch.includes('إنذار رسمي') ||
    textToMatch.includes('انذار رسمي') ||
    textToMatch.includes('تكليف بالوفاء')
  ) {
    docTitle = type || 'إنذار رسمي على يد محضر';
    marginDocTitleLines = data?.marginTitle?.trim()
      ? splitMarginTitleLines(data.marginTitle)
      : ['إنذار', 'رسمي', 'على يد', 'محضر'];
    subjectIntro = `ينذر ${plaintiffShort} المنذر إليه بموجب هذا الإنذار الرسمي على يد محضر بما هو آتٍ للعلم به قانوناً وترتيب آثاره من تاريخ استلامه:`;
    factsBody =
      userFacts ||
      `بموجب العلاقة التعاقدية والقانونية الثابتة بين الطرفين، التزم المنذر إليه بالوفاء بالتزاماته المالية والتعاقدية في مواعيدها المقررة، إلا أنه تقاعس عن الوفاء رغم مطالبته ودياً مما استوجب توجيه هذا الإنذار الرسمي.`;
    lawBody =
      userLaw ||
      `وذلك إعمالاً لنصوص المواد (147 و157 و218) من القانون المدني المصري بشأن القوة الملزمة للعقد والإعذار الرسمي قبل المطالبة القضائية بالفسخ أو التنفيذ أو التعويض.`;
    requestsBody =
      userRequests ||
      `التنبيه على المنذر إليه بالوفاء وتنفيذ التزاماته المبينة بصدر هذا الإنذار خلال خمسة عشر يوماً من تاريخ استلامه، وإلا سيضطر ${plaintiffShort} لاتخاذ كافة الإجراءات القضائية اللازمة مع تحميله المصروفات والأتعاب.`;
  }
  // 8. دعوى تسليم منقوالت ومصاغ ذهبي (مطابقة لموضوع النموذج المرفق)
  else if (
    presetId === 'family-movables' ||
    textToMatch.includes('منقولات') ||
    textToMatch.includes('منقوالت') ||
    textToMatch.includes('مصاغ')
  ) {
    docTitle = type || 'دعوى تسليم منقولات زوجية ومصاغ ذهبي';
    marginDocTitleLines = data?.marginTitle?.trim()
      ? splitMarginTitleLines(data.marginTitle)
      : ['دعوى', 'تسليم', 'منقولات', 'ومصاغ', 'ذهبي'];
    subjectIntro = `${plaintiffShort} زوجة للمعلن إليه بصحيح عقد الزواج الرسمي الموثق والمحرر شرعاً، ودخل بها وعاشرها معاشرة الأزواج وما زالت في عصمته وذمته.`;
    factsBody =
      userFacts ||
      `وحيث طالبت المدعية المعلنَ إليه بأن يرد إليها ويسلمها منقولاتها الزوجية ومصاغها الذهبي عيناً المحرر عنها قائمة منقولات زوجية ومصاغ ممهورة بتوقيعه، والتي تتضمن النص الصريح على حق الزوجة في المطالبة في أي وقت برد واستلام هذه المنقولات والمصاغ عيناً، إلا أنه رفض ذلك دون سند من القانون، الأمر الذي يجعل يده على هذه المنقولات والمصاغ يد غاصب.\nوحيث إن الزوجة المدعية سبق وأن تقدمت إلى مكتب تسوية المنازعات الأسرية المختص، إلا أن الزوج المعلن إليه رفض الحضور وتعذرت التسوية، وهو الثابت بملف التسوية.`;
    lawBody =
      userLaw ||
      `وحيث تنص المادة الثالثة من القانون رقم 1 لسنة 2000 بشأن تنظيم بعض أوضاع وإجراءات التقاضي في مسائل الأحوال الشخصية (الفقرة الأولى) على أنه:\n"تصدر الأحكام طبقاً لقوانين الأحوال الشخصية والوقف المعمول بها، ويعمل فيما لم يرد بشأنه نص في تلك القوانين بأرجح الأقوال من مذهب الإمام أبي حنيفة."\nوحيث إنه من المقرر أيضاً أن فقهاء المذهب الحنفي قد ذهبوا إلى أنه لا حق للزوج في شيء من جهاز زوجته ومصاغها، وليس له أن يجبرها على شيء منها، وإنما له الانتفاع بها بإذن منها، ولو اغتصب شيئاً منها حال قيام الزوجية أو بعد انحلال عقدتها فلها مطالبته بردها عيناً لأن يده عليها يد غاصب ملزمة بالرد العيني.`;
    requestsBody =
      userRequests ||
      `بإلزامه بأن يرد للمدعية كامل منقولاتها الزوجية ومصاغها الذهبي عيناً على النحو الثابت بقائمة المنقولات والمصاغ، بذات الوصف والحالة التي تسلمها عليها، مع إلزامه بالمصروفات القضائية ومقابل أتعاب المحاماة.`;
  }
  // 9. صحة ونفاذ / صحة توقيع / خلع / إيصال أمانة / عام
  else if (textToMatch.includes('صحة ونفاذ')) {
    docTitle = type || 'صحيفة دعوى صحة ونفاذ عقد بيع عقاري';
    marginDocTitleLines = data?.marginTitle?.trim()
      ? splitMarginTitleLines(data.marginTitle)
      : ['دعوى', 'صحة', 'ونفاذ', 'عقد بيع'];
    subjectIntro = `يقيم ${plaintiffShort} هذه الدعوى ضد المعلن إليه أمام ${court} للحكم بصحة ونفاذ عقد البيع الابتدائي المبرم بين الطرفين ونقل الملكية وفقاً للبيان الآتي:`;
    factsBody =
      userFacts ||
      `بموجب عقد بيع ابتدائي باع وأسقط وتنازل المعلن إليه بكافة الضمانات الفعلية والقانونية إلى ${plaintiffShort} العقار الموضح الحدود والمعالم بالعقد لقاء ثمن إجمالي مدفوع بالكامل بمجلس العقد، والتزم البائع بالمثول أمام مأمورية الشهر العقاري لنقل التكليف والتسجيل إلا أنه امتنع رغم إنذاره رسمياً، فتم التأشير بالصحيفة هامشياً وفقاً للقانون.`;
    lawBody =
      userLaw ||
      `وحيث تنص المادتان (418 و206) من القانون المدني المصري والمادتان (65 و126 مكرر) من قانون المرافعات على وجوب وفاء البائع بالتزامه بنقل الملكية وجعل الحكم النهائي سنداً ناقلاً لها.`;
    requestsBody =
      userRequests ||
      `أولاً: الحكم بصحة ونفاذ عقد البيع الابتدائي الموضح بصدر الصحيفة وجعل الحكم سنداً ناقلاً للملكية وصالحاً للتسجيل والشهر.\nثانياً: إلزام المعلن إليه بالمصروفات القضائية ومقابل أتعاب المحاماة.`;
  } else if (textToMatch.includes('صحة توقيع')) {
    docTitle = type || 'صحيفة دعوى صحة توقيع';
    marginDocTitleLines = data?.marginTitle?.trim()
      ? splitMarginTitleLines(data.marginTitle)
      : ['دعوى', 'صحة', 'توقيع'];
    subjectIntro = `يقيم ${plaintiffShort} هذه الدعوى التحفظية لإثبات صحة توقيع المعلن إليه وبصمته المذيل بهما المحرر العرفي محل التداعي:`;
    factsBody =
      userFacts ||
      `حرر المعلن إليه لصالح ${plaintiffShort} المحرر العرفي المؤرخ بصدر هذه الصحيفة ومهره بتوقيعه وبصمته، ويبتغي ${plaintiffShort} إثبات صحة التوقيع وإضفاء الحجية على الورقة العرفية دون التعرض لأصل الحق.`;
    lawBody =
      userLaw ||
      `وحيث تنص المادة (45) من قانون الإثبات رقم 25 لسنة 1968 على جواز إقامة دعوى أصلية لإثبات صحة التوقيع على المحررات العرفية.`;
    requestsBody =
      userRequests ||
      `الحكم بصحة توقيع وبصمة المعلن إليه المذيل بهما المحرر العرفي سند الدعوى وإلزامه بالمصروفات القضائية ومقابل أتعاب المحاماة.`;
  } else if (textToMatch.includes('خلع')) {
    docTitle = type || 'صحيفة دعوى تطليق خلعاً';
    marginDocTitleLines = data?.marginTitle?.trim()
      ? splitMarginTitleLines(data.marginTitle)
      : ['دعوى', 'تطليق', 'خلعاً'];
    subjectIntro = `الطالبة زوجة للمعلن إليه بصحيح العقد الشرعي ودخل بها وعاشرها معاشرة الأزواج وما زالت في عصمته.`;
    factsBody =
      userFacts ||
      `وحيث إن الطالبة قد بغضت الحياة الزوجية مع المعلن إليه ولا سبيل لاستمرار الحياة بينهما وتخشى ألا تقيم حدود الله بسبب هذا البغض، فإنها تفتدي نفسها برد مقدم الصداق المسمى بعقد الزواج وتتنازل عن كافة حقوقها المالية الشرعية، وقد تقدمت بطلب تسوية لمكتب تسوية المنازعات الأسرية المختص وتعذرت التسوية.`;
    lawBody =
      userLaw ||
      `وحيث تنص المادة (20) من القانون رقم 1 لسنة 2000 على أنه:\n"للزوجين أن يتراضيا فيما بينهما على الخلع، فإن لم يتراضيا عليه وأقامت الزوجة دعواها بطلبه وافتدت نفسها وخلعت زوجها بالتنازل عن جميع حقوقها المالية الشرعية وردت عليه الصداق الذي أعطاه لها حكمت المحكمة بتطليقها عليه."`;
    requestsBody =
      userRequests ||
      `الحكم بتطليق الطالبة على المعلن إليه طلقة بائنة للخلع مع إلزامه بالمصروفات القضائية ومقابل أتعاب المحاماة.`;
  } else if (textToMatch.includes('إيصال أمانة') || textToMatch.includes('ايصال امانة') || textToMatch.includes('خيانة أمانة')) {
    docTitle = type || 'عريضة جنحة مباشرة خيانة أمانة';
    marginDocTitleLines = data?.marginTitle?.trim()
      ? splitMarginTitleLines(data.marginTitle)
      : ['عريضة', 'جنحة', 'مباشرة'];
    summonsDocRef = 'عريضة الجنحة المباشرة';
    subjectIntro = `يحرك ${plaintiffShort} هذه الجنحة المباشرة ضد المعلن إليه الأول وبإعلان المعلن إليه الثاني (السيد وكيل النيابة العامة بصفته) لتحريك الدعوى الجنائية عملاً بالمادة (341) عقوبات:`;
    factsBody =
      userFacts ||
      `تسلم المتهم المعلن إليه الأول من الشاكي على سبيل الأمانة المبلغ النقدي الموضح بإيصال الأمانة سند الجنحة لتسليمه للمستفيد، إلا أنه خان الأمانة وبدد واختلس المبلغ لنفسه إضراراً بالشاكي وامتنع عن الرد رغم مطالبته ودياً ورسمياً.`;
    lawBody =
      userLaw ||
      `وحيث تنص المادة (341) من قانون العقوبات على معاقبة كل من اختلس أو بدد مبالغ أو أمتعة أو نقوداً سُلمت إليه على سبيل الأمانة إضراراً بمالكيها أو أصحابها، مع أحقية المضرور في الادعاء المدني المباشر.`;
    requestsBody =
      userRequests ||
      `أولاً: توقيع أقصى عقوبة مقررة بالمادة (341) من قانون العقوبات مع المصروفات الجنائية.\nثانياً: إلزام المتهم بأن يؤدي للطالب مبلغ 15001 جنيه على سبيل التعويض المدني المؤقت والمصروفات ومقابل أتعاب المحاماة.`;
  } else {
    docTitle = type || 'صحيفة افتتاح دعوى قضائية';
    marginDocTitleLines = data?.marginTitle?.trim()
      ? splitMarginTitleLines(data.marginTitle)
      : splitMarginTitleLines(docTitle);
    const hasCaseRef = caseNumber && caseNumber !== '.........' && caseYear && caseYear !== '.........';
    subjectIntro = hasCaseRef
      ? `في الدعوى ${caseRefPhrase} المنظورة أمام ${court}${chamber ? ` (${chamber})` : ''}، وبشأن موضوع: ${docTitle}.`
      : `يقيم ${plaintiffShort} هذه الدعوى ضد المعلن إليه أمام ${court}${chamber ? ` (${chamber})` : ''} بشأن موضوع: ${docTitle}.`;
    factsBody =
      userFacts ||
      `تخلص وقائع النزاع في أن ${plaintiffShort} يطالب بحقه القانوني المشروع إزاء الإخلال الثابت من جانب المعلن إليه، وقد طالبه بالوفاء بالطرق الودية والرسمية دون جدوى، مما اضطره إلى اللجوء للقضاء الموقر.`;
    lawBody =
      userLaw ||
      `وتأسيساً على نصوص القانون المدني وقانون المرافعات المدنية والتجارية وقانون الإثبات ذات الصلة بموضوع الدعوى، والمبادئ المستقرة بقضاء محكمة النقض المصرية.`;
    requestsBody =
      userRequests ||
      `الحكم ل${plaintiffShort} بكافة الطلبات المبينة بصدر هذه الصحيفة مع إلزام المعلن إليه بالمصروفات القضائية ومقابل أتعاب المحاماة.`;
  }

  // تكوين فقرات (((الموضوع))) المتصلة بأسلوب الصحف المصرية الأصيل
  const subjectBodyParts = [subjectIntro, factsBody, lawBody].map((s) => s.trim()).filter(Boolean);
  const subjectBody = subjectBodyParts.join('\n\n');

  // تكوين فقرة (((بناءً عليه))) المطابقة للنموذج المرفق
  const summonsText =
    presetId === 'bailiff-warning' || textToMatch.includes('إنذار رسمي') || textToMatch.includes('انذار رسمي')
      ? `أنا المحضر سالف الذكر قد انتقلت في التاريخ الموضح أعلاه حيث سلمت المنذر إليه صورة من هذا الإنذار الرسمي للعلم بما ورد به ونفاذ مفعوله قانوناً في مواجهته، ونبهت عليه بالوفاء والتنفيذ خلال المدة المحددة قانوناً، ليسمع المنذر إليه التنبيه:`
      : `أنا المحضر سالف الذكر قد انتقلت في التاريخ الموضح أعلاه حيث أعلنت المعلن إليه بصورة من ${summonsDocRef} وكلفته الحضور أمام ${court}${
          chamber ? ` (${chamber})` : ''
        }${courtAddress && !courtAddress.includes(court) ? ` الكائن مقرها ${courtAddress}` : ''}، وذلك بجلستها المنعقدة علناً ${sessionTime} يوم ${nextSessionDayDisplay} الموافق ${nextSessionDateDisplay} ، ليسمع المعلن إليه الحكم:`;

  // افتتاحية المحضر والبيانات الرسمية المطابقة للنموذج المرفق
  const openingLine = `إنه في يوم ${dayName} الموافق ${dateDisplay}${
    district && district !== 'ـــــــــــــــــــــــــ' ? ` بناحية ${district}` : ''
  }`;
  const requestorLine = `بناءً على طلب ${isFemale ? 'السيدة' : 'السيد'} / ${plaintiffClean}${
    plaintiffRole ? ` (${plaintiffRole})` : ''
  }، ${isFemale ? 'المقيمة' : 'المقيم'}: ${plaintiffAddress}.`;
  const domicileLine = `ومحل${isFemale ? 'ها' : 'ه'} المختار ${officeTitle} / ${lawyerName} ${lawyerTitle}، الكائن: ${lawyerAddress}`;
  const bailiffLine = `أنا ...... محضر محكمة ${bailiffCourt} قد انتقلت وأعلنت:`;

  const marginResponsibilityLines = isFemale
    ? ['كطلب', 'الطالبة', 'وتحت', 'مسؤوليتها']
    : ['كطلب', 'الطالب', 'وتحت', 'مسؤوليته'];
  const marginAgentLines = isFemale ? ['وكيل', 'الطالبة'] : ['وكيل', 'الطالب'];
  const marginLawyerLines = [lawyerTitle && lawyerTitle !== 'المحامي' ? lawyerTitle : 'المحامي'];

  const doc: CourtDocumentData = {
    docTitle,
    officeTitle,
    lawyerName,
    lawyerTitle,
    lawyerAddress,
    officeSubtitleAr,
    officePhone,
    officeNameEn,
    officeSubtitleEn,
    showEnglishHeader,
    showWatermark,
    marginDocTitleLines,
    marginResponsibilityLines,
    marginAgentLines,
    marginLawyerLines,
    dayName,
    dateDisplay,
    district,
    bailiffCourt,
    plaintiffGender,
    plaintiff: plaintiffClean,
    plaintiffRole,
    plaintiffAddress,
    defendants,
    addressedWith,
    court,
    courtAddress,
    chamber,
    caseNumber,
    caseYear,
    caseTypeLabel,
    previousSessionDate: previousSessionDisplay,
    nextSessionDay: nextSessionDayDisplay,
    nextSessionDate: nextSessionDateDisplay,
    sessionTime,
    openingLine,
    requestorLine,
    domicileLine,
    bailiffLine,
    subjectHeading: '(((الموضوع)))',
    subjectBody,
    summonsHeading: '(((بناءً عليه)))',
    summonsText,
    requestsBody,
    closingNote: 'ولأجل العلم،',
    fullPlainText: '',
  };

  doc.fullPlainText = buildCourtDocumentPlainText(doc);
  return doc;
}

export function generateComprehensiveEgyptianLawsuit(data: LawsuitDraftInput): string {
  return generateStructuredCourtDocument(data).fullPlainText;
}

function renderSubjectParagraphsHtml(text: string): string {
  return String(text || '')
    .split(/\n+/)
    .map((p) => p.trim())
    .filter(Boolean)
    .map((p) => {
      const isQuotedLaw = p.startsWith('"') || p.startsWith('«') || p.endsWith('"') || p.endsWith('»');
      return `<p class="${isQuotedLaw ? 'court-p court-quote' : 'court-p'}">${escapeHtml(p)}</p>`;
    })
    .join('');
}

/**
 * توليد كود HTML الكامل لورقة العريضة / الإعلان القضائي على ورق A4
 * مطابق تماماً لتصميم النموذج المرفق (ترويسة ثلاثية ثنائية اللغة + إطار محيطي + كبسولة هامش مستديرة + (((الموضوع))) و (((بناءً عليه)))).
 */
export function renderEgyptianCourtDocumentHtml(
  doc: CourtDocumentData,
  options?: { forWord?: boolean }
): string {
  const forWord = Boolean(options?.forWord);
  // Local, bundled fonts. Never a CDN: the app must render legal documents offline.
  const localFontsBase = (() => {
    try {
      const base = typeof document !== 'undefined' ? document.baseURI : 'http://localhost/';
      return new URL('fonts/', base).href.replace(/\/$/, '');
    } catch {
      return 'fonts';
    }
  })();
  const lawyerDisplay =
    doc.lawyerName && doc.lawyerName !== '..............................' ? doc.lawyerName : '..............................';

  const defendantsHtml = doc.defendants
    .map((def, idx) => {
      const cleanName = cleanPrefix(def.name);
      const prefix = doc.defendants.length > 1 ? `${idx + 1}. ` : '';
      return `<p class="party-p">${prefix}السيد / ${escapeHtml(cleanName || '........................................')}${
        def.role ? ` (${escapeHtml(def.role)})` : ''
      }، المقيم: ${escapeHtml(def.address || '......................................................')}.</p>`;
    })
    .join('');

  const addressedWithHtml = `<p class="party-p">مخاطباً مع / ${escapeHtml(
    doc.addressedWith || '......................................................'
  )}</p>`;

  const bulletItems = parseRequestsToBulletItems(doc.requestsBody);
  const requestsHtml =
    bulletItems.length > 0
      ? `<ul class="requests-ul">${bulletItems.map((item) => `<li>${escapeHtml(item)}</li>`).join('')}</ul>`
      : '';

  const renderMarginStack = (lines: string[]) =>
    lines.map((l) => `<div>${escapeHtml(l)}</div>`).join('');

  if (forWord) {
    return `<html xmlns:o="urn:schemas-microsoft-com:office:office"
xmlns:w="urn:schemas-microsoft-com:office:word"
xmlns="http://www.w3.org/TR/REC-html40" dir="rtl" lang="ar">
<head>
<meta charset="utf-8" />
<title>${escapeHtml(doc.docTitle)}</title>
<!--[if gte mso 9]><xml>
<w:WordDocument>
  <w:View>Print</w:View>
  <w:Zoom>100</w:Zoom>
  <w:DoNotOptimizeForBrowser/>
</w:WordDocument>
</xml><![endif]-->
<style>
  @page WordSection1 {
    size: A4 portrait;
    margin: 7mm 8mm 7mm 8mm;
    mso-header-margin: 4mm;
    mso-footer-margin: 4mm;
  }
  div.WordSection1 { page: WordSection1; }
  body {
    direction: rtl;
    font-family: 'Traditional Arabic', 'Amiri', 'Times New Roman', serif;
    color: #000000;
    background: #ffffff;
    margin: 0;
    padding: 0;
  }
  .outer-frame {
    width: 100%;
    border: 1.5pt solid #000000;
    border-collapse: collapse;
  }
  .lh-cell {
    border-bottom: 1.5pt solid #000000;
    padding: 6pt 10pt;
  }
  .lh-inner {
    width: 100%;
    border-collapse: collapse;
  }
  .lh-ar {
    width: 40%;
    text-align: center;
    vertical-align: middle;
    font-weight: bold;
    font-size: 12.5pt;
    line-height: 1.45;
  }
  .lh-logo {
    width: 20%;
    text-align: center;
    vertical-align: middle;
  }
  .lh-en {
    width: 40%;
    text-align: center;
    vertical-align: middle;
    direction: ltr;
    font-family: 'Times New Roman', serif;
    font-weight: bold;
    font-size: 10pt;
    line-height: 1.45;
  }
  .main-cell {
    width: 82%;
    vertical-align: top;
    padding: 12pt 14pt 14pt 10pt;
    font-size: 13.5pt;
    line-height: 1.68;
    text-align: right;
  }
  .sidebar-cell {
    width: 18%;
    vertical-align: top;
    padding: 14pt 8pt 14pt 10pt;
    text-align: center;
  }
  .margin-box {
    width: 100%;
    border: 1.5pt solid #000000;
    border-collapse: collapse;
    height: 615pt;
  }
  .margin-box td {
    padding: 20pt 6pt;
    text-align: center;
    vertical-align: middle;
    font-weight: bold;
    font-size: 12.5pt;
    line-height: 1.65;
  }
  .sec-center {
    text-align: center;
    font-weight: bold;
    font-size: 14.5pt;
    margin: 10pt 0 6pt 0;
  }
  .court-p {
    margin: 0 0 5pt 0;
    text-align: justify;
    line-height: 1.65;
  }
  .court-quote {
    font-style: italic;
    font-weight: bold;
  }
  .party-p {
    margin: 0 0 5pt 0;
    text-align: right;
  }
  .requests-ul {
    margin: 4pt 18pt 8pt 0;
    padding: 0;
  }
  .requests-ul li {
    margin-bottom: 4pt;
    font-weight: bold;
    text-align: justify;
  }
</style>
</head>
<body dir="rtl">
<div class="WordSection1">
<table class="outer-frame" dir="rtl">
  <tr>
    <td colspan="2" class="lh-cell">
      <table class="lh-inner" dir="rtl">
        <tr>
          <td class="lh-ar">
            <div>${escapeHtml(doc.officeTitle)} ${escapeHtml(lawyerDisplay)}</div>
            ${doc.lawyerTitle ? `<div>${escapeHtml(doc.lawyerTitle)}</div>` : ''}
            ${doc.officeSubtitleAr ? `<div>${escapeHtml(doc.officeSubtitleAr)}</div>` : ''}
            ${doc.officePhone ? `<div style="font-size:11pt;font-weight:normal;">ت / ${escapeHtml(doc.officePhone)}</div>` : ''}
          </td>
          <td class="lh-logo">
            <img src="${APP_LOGO_PRINT_DATA_URI}" width="58" height="58" alt="شعار المكتب" />
          </td>
          <td class="lh-en">
            ${
              doc.showEnglishHeader
                ? `<div>${escapeHtml(doc.officeNameEn)}</div>
                   ${doc.officeSubtitleEn ? `<div>${escapeHtml(doc.officeSubtitleEn)}</div>` : ''}
                   ${doc.officePhone ? `<div style="font-weight:normal;">Tel: ${escapeHtml(doc.officePhone)}</div>` : ''}`
                : ''
            }
          </td>
        </tr>
      </table>
    </td>
  </tr>
  <tr>
    <td class="main-cell">
      <p class="party-p">${escapeHtml(doc.openingLine)}</p>
      <p class="party-p">${escapeHtml(doc.requestorLine)}</p>
      <p class="party-p">${escapeHtml(doc.domicileLine)}</p>
      <p class="party-p">${escapeHtml(doc.bailiffLine)}</p>
      ${defendantsHtml}
      ${addressedWithHtml}

      <div class="sec-center">${escapeHtml(doc.subjectHeading)}</div>
      ${renderSubjectParagraphsHtml(doc.subjectBody)}

      <div class="sec-center">${escapeHtml(doc.summonsHeading)}</div>
      ${renderSubjectParagraphsHtml(doc.summonsText)}
      ${requestsHtml}

      <p class="party-p" style="margin-top: 12pt; font-weight: bold;">${escapeHtml(doc.closingNote)}</p>
    </td>
    <td class="sidebar-cell">
      <table class="margin-box">
        <tr>
          <td>
            <div>${renderMarginStack(doc.marginDocTitleLines)}</div>
            <br/><br/><br/>
            <div>${renderMarginStack(doc.marginResponsibilityLines)}</div>
            <br/><br/><br/>
            <div>${renderMarginStack(doc.marginAgentLines)}</div>
            <br/><br/><br/>
            <div>${renderMarginStack(doc.marginLawyerLines)}</div>
          </td>
        </tr>
      </table>
    </td>
  </tr>
</table>
</div>
</body>
</html>`;
  }

  return `<!DOCTYPE html>
<html dir="rtl" lang="ar">
<head>
  <meta charset="utf-8" />
  <title>${escapeHtml(doc.docTitle)}</title>
  <style>
    /* الخط محزوم داخل التطبيق، ولا يُطلب من أي CDN. */
    @font-face {
      font-family: 'Amiri';
      font-style: normal;
      font-weight: 400 700;
      font-display: swap;
      src: url('__LOCAL_FONTS__/amiri-400-arabic.woff2') format('woff2');
    }
    @font-face {
      font-family: 'Amiri';
      font-style: normal;
      font-weight: 700;
      font-display: swap;
      src: url('__LOCAL_FONTS__/amiri-700-arabic.woff2') format('woff2');
    }
  </style>
  <style>
    @page {
      size: A4 portrait;
      margin: 7mm 8mm;
    }
    * {
      box-sizing: border-box;
    }
    html, body {
      margin: 0;
      padding: 0;
      direction: rtl;
      background: #ffffff;
      color: #000000;
      font-family: 'Amiri', 'Traditional Arabic', 'Sakkal Majalla', 'Times New Roman', serif;
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
    }
    .a4-sheet {
      width: 100%;
      min-height: 281mm;
      border: 1.5px solid #000000;
      background: #ffffff;
      display: flex;
      flex-direction: column;
    }
    .lh-header {
      display: table;
      width: 100%;
      table-layout: fixed;
      border-bottom: 1.5px solid #000000;
      padding: 8px 14px;
      page-break-inside: avoid;
    }
    .lh-row {
      display: table-row;
    }
    .lh-ar {
      display: table-cell;
      width: 40%;
      vertical-align: middle;
      text-align: center;
      font-weight: 700;
      font-size: 13pt;
      line-height: 1.4;
    }
    .lh-center {
      display: table-cell;
      width: 20%;
      vertical-align: middle;
      text-align: center;
    }
    .lh-center img {
      height: 62px;
      width: auto;
      display: block;
      margin: 0 auto;
    }
    .lh-en {
      display: table-cell;
      width: 40%;
      vertical-align: middle;
      text-align: center;
      direction: ltr;
      font-family: 'Times New Roman', Georgia, serif;
      font-weight: 700;
      font-size: 10pt;
      line-height: 1.45;
    }
    .lh-phone {
      font-size: 10.5pt;
      font-weight: 600;
      margin-top: 2px;
    }
    .sheet-body-table {
      display: table;
      width: 100%;
      table-layout: fixed;
      flex: 1;
    }
    .sheet-body-row {
      display: table-row;
    }
    .sheet-main {
      display: table-cell;
      width: 82%;
      vertical-align: top;
      position: relative;
      padding: 14px 18px 16px 12px;
      font-size: 12.5pt;
      line-height: 1.72;
      color: #000000;
    }
    .sheet-watermark {
      position: absolute;
      inset: 0;
      display: flex;
      align-items: center;
      justify-content: center;
      pointer-events: none;
      z-index: 0;
      opacity: 0.085;
    }
    .sheet-watermark img {
      width: 280px;
      max-width: 65%;
      height: auto;
      filter: grayscale(100%);
    }
    .sheet-content-z {
      position: relative;
      z-index: 1;
    }
    .sheet-margin {
      display: table-cell;
      width: 18%;
      vertical-align: top;
      padding: 16px 10px 16px 12px;
      text-align: center;
    }
    .margin-capsule {
      border: 1.5px solid #000000;
      border-radius: 16px;
      min-height: 222mm;
      padding: 28px 8px;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: space-between;
      text-align: center;
      font-weight: 700;
      font-size: 12pt;
      line-height: 1.65;
      page-break-inside: avoid;
    }
    .margin-block {
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: 1px;
    }
    .party-p {
      margin: 0 0 6px 0;
      text-align: right;
    }
    .sec-center {
      text-align: center;
      font-weight: 700;
      font-size: 13.5pt;
      margin: 12px 0 6px 0;
    }
    .court-p {
      margin: 0 0 6px 0;
      text-align: justify;
      text-justify: inter-word;
    }
    .court-quote {
      font-style: italic;
      font-weight: 700;
    }
    .requests-ul {
      margin: 6px 20px 10px 0;
      padding: 0;
      list-style-type: disc;
    }
    .requests-ul li {
      margin-bottom: 5px;
      font-weight: 700;
      text-align: justify;
    }
    .closing-line {
      margin-top: 14px;
      text-align: right;
      font-weight: 700;
    }
  </style>
</head>
<body>
  <div class="a4-sheet">
    <div class="lh-header">
      <div class="lh-row">
        <div class="lh-ar">
          <div>${escapeHtml(doc.officeTitle)} ${escapeHtml(lawyerDisplay)}</div>
          ${doc.lawyerTitle ? `<div>${escapeHtml(doc.lawyerTitle)}</div>` : ''}
          ${doc.officeSubtitleAr ? `<div>${escapeHtml(doc.officeSubtitleAr)}</div>` : ''}
          ${doc.officePhone ? `<div class="lh-phone">ت / ${escapeHtml(doc.officePhone)}</div>` : ''}
        </div>
        <div class="lh-center">
          <img src="${APP_LOGO_PRINT_DATA_URI}" alt="شعار المكتب" />
        </div>
        <div class="lh-en">
          ${
            doc.showEnglishHeader
              ? `<div>${escapeHtml(doc.officeNameEn)}</div>
                 ${doc.officeSubtitleEn ? `<div>${escapeHtml(doc.officeSubtitleEn)}</div>` : ''}
                 ${doc.officePhone ? `<div class="lh-phone">Tel: ${escapeHtml(doc.officePhone)}</div>` : ''}`
              : ''
          }
        </div>
      </div>
    </div>

    <div class="sheet-body-table">
      <div class="sheet-body-row">
        <div class="sheet-main">
          ${
            doc.showWatermark
              ? `<div class="sheet-watermark"><img src="${APP_LOGO_PRINT_DATA_URI}" alt="" /></div>`
              : ''
          }
          <div class="sheet-content-z">
            <p class="party-p">${escapeHtml(doc.openingLine)}</p>
            <p class="party-p">${escapeHtml(doc.requestorLine)}</p>
            <p class="party-p">${escapeHtml(doc.domicileLine)}</p>
            <p class="party-p">${escapeHtml(doc.bailiffLine)}</p>
            ${defendantsHtml}
            ${addressedWithHtml}

            <div class="sec-center">${escapeHtml(doc.subjectHeading)}</div>
            ${renderSubjectParagraphsHtml(doc.subjectBody)}

            <div class="sec-center">${escapeHtml(doc.summonsHeading)}</div>
            ${renderSubjectParagraphsHtml(doc.summonsText)}
            ${requestsHtml}

            <div class="closing-line">${escapeHtml(doc.closingNote)}</div>
          </div>
        </div>

        <div class="sheet-margin">
          <div class="margin-capsule">
            <div class="margin-block">${renderMarginStack(doc.marginDocTitleLines)}</div>
            <div class="margin-block">${renderMarginStack(doc.marginResponsibilityLines)}</div>
            <div class="margin-block">${renderMarginStack(doc.marginAgentLines)}</div>
            <div class="margin-block">${renderMarginStack(doc.marginLawyerLines)}</div>
          </div>
        </div>
      </div>
    </div>
  </div>
</body>
</html>`.replace(/__LOCAL_FONTS__/g, localFontsBase);
}
