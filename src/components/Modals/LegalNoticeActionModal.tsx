import React, { useState } from 'react';
import {
  X,
  Stamp,
  Scroll,
  Calculator,
  Copy,
  Check,
  Printer,
  Download,
  FolderOpen,
  Plus,
  Scale,
  BookOpen,
  FileText,
  ChevronRight,
  Clock,
  ShieldCheck,
  Sparkles,
  ExternalLink,
} from 'lucide-react';
import { printHtmlDocument } from '../../lib/printPdfUtils';
import { generateStructuredCourtDocument, renderEgyptianCourtDocumentHtml } from '../../lib/lawsuitDraftEngine';
import { LawyerProfile } from '../../types';

interface Props {
  isOpen: boolean;
  onClose: () => void;
  basePath: string;
  profile?: LawyerProfile;
  onOpenFolder: (path: string, title: string) => void;
  onOpenAddNoticeModal?: () => void;
  onNavigateNotices?: () => void;
  onNotify?: (msg: string) => void;
}

interface NoticeTemplate {
  id: string;
  title: string;
  type: string;
  article: string;
  description: string;
  template: string;
}

export const LegalNoticeActionModal: React.FC<Props> = ({
  isOpen,
  onClose,
  basePath,
  profile,
  onOpenFolder,
  onOpenAddNoticeModal,
  onNavigateNotices,
  onNotify,
}) => {
  const [activeSubTab, setActiveSubTab] = useState<'templates' | 'calculator' | 'rules'>('templates');
  const [selectedTemplateId, setSelectedTemplateId] = useState<string>('rent_warning');
  const [copied, setCopied] = useState<boolean>(false);

  // Calculator State
  const [calcType, setCalcType] = useState<string>('lawsuit_3months');
  const [startDate, setStartDate] = useState<string>(new Date().toISOString().split('T')[0]);

  const noticeFolderPath = `${basePath}\\الإعلانات والإنذارات القانونية`;

  const templates: NoticeTemplate[] = [
    {
      id: 'rent_warning',
      title: 'إنذار رسمي على يد محضر بالتكليف بالوفاء بالقيمة الإيجارية والإخلاء',
      type: 'إنذار تكليف بالوفاء',
      article: 'مادة 18 ق 136 لسنة 1981 والمادة 563 مدني',
      description: 'إنذار وجوبي يُوجه للمستأجر المتأخر عن سداد الأجرة لمنحه مهلة 15 يوماً قبل رفع دعوى الإخلاء أو فسخ عقد الإيجار.',
      template: `إنه في يوم ............ الموافق ..... / ..... / 202... م
بناءً على طلب السيد / .................................................... المقيم في: ....................................................
ومحله المختار مكتب الأستاذ / .................................... المحامي لدى ....................................
أنا ........................................ محضر محكمة ........................................ الجزئية قد انتقلت وأعلنت:
السيد / .................................................... المقيم في: .................................................... مخاطباً مع: ....................................................

الموضوع والإنذار:
بموجب عقد إيجار مؤرخ في ..... / ..... / ......... استأجر المنذر إليه من الطالب ما هو الشقة / العين الكائنة في: .................................................... بقيمة إيجارية شهرية قدرها ............ جنيهاً (فقط ........................................ جنيهاً مصرياً) تدفع مقدماً أول كل شهر.
وحيث إن المنذر إليه قد امتنع وقصر في سداد القيمة الإيجارية المستحقة عن الفترة من ..... / ..... / ......... حتى ..... / ..... / ......... بإجمالي مبلغ قدره ............ جنيهاً بخلاف ملحقات الأجرة من استهلاك مياه وكهرباء وغاز وقدرها ............ جنيهاً، ليصبح إجمالي المبلغ المطالب به ............ جنيهاً.
وحيث إنه إعمالاً للمادة 18 من القانون رقم 136 لسنة 1981 والمادة 563 من القانون المدني، وإعمالاً لبنود عقد الإيجار سند الدعوى:

بناءً عليه:
أنا المحضر سالف الذكر قد انتقلت في تاريخه أعلاه إلى حيث إقامة المنذر إليه وسلمته صورة من هذا الإنذار وكلفته بالحضور وسداد كامل المبلغ وقدره ............ جنيهاً إلى الطالب شخصياً أو إيداعه خزانة المحكمة على ذمة الطالب في ميعاد غايته خمسة عشر يوماً (15 يوماً) من تاريخ استلام هذا الإنذار، وإلا سيضطر الطالب لاتخاذ كافة الإجراءات القانونية ورفع دعوى الطرد والإخلاء لعدم سداد الأجرة والتعويض مع إلزامه بالمصروفات ومقابل أتعاب المحاماة.
ولأجل العلم ،،،`,
    },
    {
      id: 'origin_claim',
      title: 'صيغة إعلان بأصل صحيفة الدعوى والتكليف بالحضور',
      type: 'إعلان أصل الصحيفة',
      article: 'المادتان 63 و 68 من قانون المرافعات المدنية والتجارية',
      description: 'النموذج الرسمي لإعلان صحيفة الدعوى للخصم بعد قيدها وتحديد جلستها، لتفادي جزاء اعتبار الدعوى كأن لم تكن خلال 3 أشهر.',
      template: `إنه في يوم ............ الموافق ..... / ..... / 202... م
بناءً على طلب السيد / .................................................... المقيم في: ....................................................
ومحله المختار مكتب الأستاذ / .................................... المحامي لدى ....................................
أنا ........................................ محضر محكمة ........................................ الجزئية قد انتقلت وأعلنت:
السيد / .................................................... المقيم في: .................................................... مخاطباً مع: ....................................................

الموضوع:
أقام الطالب ضد المعلن إليه الدعوى رقم ............ لسنة ............ أمام محكمة ........................................ (الدائرة ............ ) طالباً الحكم له بـ: ....................................................................................................
وقد تحدد لنظر الدعوى جلسة يوم ............ الموافق ..... / ..... / 202... م أمام الدائرة الموقرة ابتداءً من الساعة التاسعة صباحاً.
وحيث إنه طبقاً للمادتين 63 و 68 من قانون المرافعات يتعين إعلان أصل الصحيفة للمعلن إليه قانوناً:

بناءً عليه:
أنا المحضر سالف الذكر قد انتقلت في تاريخه أعلاه إلى موطن المعلن إليه وسلمته صورة من هذه الصحيفة وكلفته بالحضور أمام محكمة ........................................ الكائن مقرها في ........................................ بجلستها العلنية المنعقدة يوم ............ الموافق ..... / ..... / 202... م من الساعة التاسعة صباحاً وما بعدها ليسمع الحكم بالطلبات الواردة بأصل الصحيفة.
ولأجل العلم ،،،`,
    },
    {
      id: 're_notice',
      title: 'صيغة إعادة إعلان بصحيفة الدعوى وإعادة التكليف بالحضور',
      type: 'إعادة إعلان بالدعوى',
      article: 'المادتان 84 و 85 من قانون المرافعات',
      description: 'يُقدم عند عدم حضور المدعى عليه في الجلسة الأولى وعدم إعلانه لشخصه، لتفادي بطلان الإجراءات قبل إصدار الحكم.',
      template: `إنه في يوم ............ الموافق ..... / ..... / 202... م
بناءً على طلب السيد / .................................................... المقيم في: ....................................................
ومحله المختار مكتب الأستاذ / .................................... المحامي لدى ....................................
أنا ........................................ محضر محكمة ........................................ الجزئية قد انتقلت وأعلنت:
السيد / .................................................... المقيم في: .................................................... مخاطباً مع: ....................................................

الموضوع:
أقام الطالب ضد المعلن إليه الدعوى رقم ............ لسنة ............ أمام محكمة ........................................ وحيث تداولت الدعوى بالجلسات وبجلسة ..... / ..... / 202... م لم يحضر المعلن إليه وتبين أنه لم يُعلن لشخصه، فقررت المحكمة الموقرة تأجيل نظر الدعوى لجلسة يوم ............ الموافق ..... / ..... / 202... م لإعادة إعلان المعلن إليه بصحيفة الدعوى وتكليفه بالحضور قانوناً.

بناءً عليه:
أنا المحضر سالف الذكر قد انتقلت في تاريخه إلى حيث إقامة المعلن إليه وأعدت إعلانه بصورة من هذه الصحيفة وكلفته بالحضور أمام محكمة ........................................ الدائرة ( ............ ) بجلستها العلنية يوم ............ الموافق ..... / ..... / 202... م لسماع الحكم بالطلبات الختامية الواردة بأصل الصحيفة والمذكرات.
ولأجل العلم ،،،`,
    },
    {
      id: 'renew_struck',
      title: 'صيغة إعلان بالتجديد من الشطب خلال الستين يوماً',
      type: 'إعلان بالتجديد من الشطب',
      article: 'المادة 82 من قانون المرافعات المدنية والتجارية',
      description: 'يُقدم ويُعلن للخصم خلال 60 يوماً من تاريخ قرار شطب الدعوى لتفادي اعتبار الدعوى كأن لم تكن.',
      template: `إنه في يوم ............ الموافق ..... / ..... / 202... م
بناءً على طلب السيد / .................................................... المقيم في: ....................................................
ومحله المختار مكتب الأستاذ / .................................... المحامي، الكائن ....................................
أنا ........................................ محضر محكمة ........................................ قد انتقلت وأعلنت:
السيد / .................................................... - المقيم في: ....................................................
مخاطباً مع / ....................................................

(((الموضوع)))
أقام الطالب ضد المعلن إليه الدعوى رقم ............ لسنة ............ أمام محكمة ........................................، وتداولت بالجلسات وبجلسة ..... / ..... / 202... م قررت المحكمة شطب الدعوى عملاً بنص المادة (82) من قانون المرافعات.
وحيث إن الطالب يبتغي تجديد السير في الدعوى من الشطب خلال الميعاد القانوني المقرر بستين يوماً (60 يوماً) من تاريخ قرار الشطب تفادياً لاعتبار الدعوى كأن لم تكن، فقد تحدد لنظرها جلسة يوم ............ الموافق ..... / ..... / 202... م.

(((بناءً عليه)))
أنا المحضر سالف الذكر قد انتقلت في التاريخ أعلاه إلى مقر المعلن إليه وأعلنته بصورة من هذا الإعلان، وكلفته بالحضور أمام محكمة ........................................ الكائن مقرها بـ ........................................ بجلستها المنعقدة علناً يوم ............ الموافق ..... / ..... / 202... م من الساعة التاسعة صباحاً وما بعدها ليسمع الحكم:
• أولاً: قبول التجديد من الشطب شكلاً لتقديمه وإعلانه خلال الميعاد القانوني المقرر بالمادة (82) مرافعات.
• ثانياً: الحكم للطالب بالطلبات الواردة بأصل صحيفة الدعوى وإلزام المعلن إليه بالمصروفات ومقابل أتعاب المحاماة.
ولأجل العلم،`,
    },
    {
      id: 'correct_form',
      title: 'صيغة إعلان بتصحيح شكل الدعوى وتعديل الطلبات الختامية',
      type: 'إعلان بتصحيح شكل الدعوى',
      article: 'المواد 115 و 123 و 124 من قانون المرافعات',
      description: 'يُعلن على يد محضر لتصحيح الصفة أو شكل الدعوى أو تعديل وتحديد الطلبات الختامية والمستحقات قبل إقفال باب المرافعة.',
      template: `إنه في يوم ............ الموافق ..... / ..... / 202... م
بناءً على طلب السيد / .................................................... المقيم في: ....................................................
ومحله المختار مكتب الأستاذ / .................................... المحامي، الكائن ....................................
أنا ........................................ محضر محكمة ........................................ قد انتقلت وأعلنت:
السيد / .................................................... - المقيم في: ....................................................
مخاطباً مع / ....................................................

(((الموضوع)))
أقام الطالب ضد المعلن إليه الدعوى رقم ............ لسنة ............ أمام محكمة ........................................، وتداولت بالجلسات وبجلسة ..... / ..... / 202... م قررت المحكمة تأجيل الدعوى لجلسة ..... / ..... / 202... م للإعلان بتصحيح شكل الدعوى وتعديل الطلبات الختامية طبقاً للمواد (115 و 123 و 124) من قانون المرافعات.

(((بناءً عليه)))
أنا المحضر سالف الذكر قد انتقلت في التاريخ أعلاه إلى مقر المعلن إليه وأعلنته بصورة من هذا الإعلان، وكلفته بالحضور أمام محكمة ........................................ الكائن مقرها بـ ........................................ بجلستها المنعقدة علناً يوم ............ الموافق ..... / ..... / 202... م من الساعة التاسعة صباحاً وما بعدها ليسمع الحكم بالطلبات الآتية:
• أولاً: قبول تصحيح شكل الدعوى وتعديل الطلبات الختامية شكلاً.
• ثانياً: الحكم للطالب بالطلبات المعدلة وإلزام المعلن إليه بالمصروفات ومقابل أتعاب المحاماة.
ولأجل العلم،`,
    },
    {
      id: 'offer_deposit',
      title: 'صيغة إنذار عرض قانوني وإيداع مبلغ مالي بخزينة المحكمة',
      type: 'إنذار عرض وإيداع',
      article: 'المواد 487 إلى 493 من قانون المرافعات',
      description: 'إجراء فوري لعرض مبالغ الأجرة أو الالتزامات المالية على الدائن، وإيداعها خزانة المحكمة في حال رفض الاستلام تبرئةً لذمة المدين.',
      template: `إنه في يوم ............ الموافق ..... / ..... / 202... م
بناءً على طلب السيد / .................................................... المقيم في: ....................................................
ومحله المختار مكتب الأستاذ / .................................... المحامي لدى ....................................
أنا ........................................ محضر محكمة ........................................ الجزئية قد انتقلت وأعلنت:
السيد / .................................................... المقيم في: .................................................... مخاطباً مع: ....................................................

الموضوع والإنذار بالعرض:
يعرض الطالب على المنذر إليه مبلغاً وقدره ............ جنيهاً (فقط ........................................ جنيهاً مصرياً) يمثل كامل القيمة المستحقة عن: ....................................................................................................
وحيث إن الطالب يرغب في براءة ذمته قانوناً من هذا الالتزام المالي عملاً بنص المادة 487 من قانون المرافعات:

بناءً عليه:
أنا المحضر سالف الذكر قد انتقلت وعرضت على المنذر إليه المبلغ المذكور نقداً عرضاً حقيقياً قانونياً تبرأ به ذمة الطالب، فإذا قبله يتم تسليمه المبلغ بعد توقيعه بالاستلام على أصل هذا الإنذار. أما إذا رفض الاستلام فإني سأقوم بإيداع هذا المبلغ خزانة محكمة ........................................ الجزئية على ذمة المنذر إليه ويصرف له دون قيد أو شرط، وتكون مصاريف الإيداع والإنذار على عاتق المنذر إليه لتعسفه في الامتناع.
ولأجل العلم ،،،`,
    },
    {
      id: 'judgment_execution',
      title: 'صيغة إعلان حكم قضائي مشفوعاً بالصيغة التنفيذية والتنبيه بالوفاء',
      type: 'إعلان حكم وسند تنفيذي',
      article: 'المادة 281 من قانون المرافعات',
      description: 'إجراء إجباري قبل البدء في التنفيذ الجبري بالحجز أو الإخلاء لمنح المنفذ ضده فرصة الوفاء الاختياري قانوناً.',
      template: `إنه في يوم ............ الموافق ..... / ..... / 202... م
بناءً على طلب السيد / .................................................... المقيم في: ....................................................
ومحله المختار مكتب الأستاذ / .................................... المحامي لدى ....................................
أنا ........................................ محضر محكمة ........................................ الجزئية قد انتقلت وأعلنت:
السيد / .................................................... المقيم في: .................................................... مخاطباً مع: ....................................................

الموضوع:
أصدرت محكمة ........................................ في القضية رقم ............ لسنة ............ حكماً يقضي منطوقه بـ: " ................................................................................................................................................................ "
وقد حصل الطالب على الصورة التنفيذية الرسمية من الحكم المذكور والمعلنة صورتها للمعلن إليه طبقاً للقانون.

بناءً عليه:
أنا المحضر سالف الذكر قد انتقلت وأعلنت المنعلن إليه بالصورة التنفيذية من الحكم سالف الذكر ونبهت عليه بالوفاء بما قضي به وتنفيذ منطوق الحكم اختيارياً خلال مدة قانونية غايتها ............ يوماً، وإلا سيشرع الطالب في إجراءات التنفيذ الجبري طبقاً لقانون المرافعات بواسطة إدارة التنفيذ وتوقيع الحجوزات القانونية على أمواله وممتلكاته.
ولأجل العلم ،،،`,
    },
    {
      id: 'forgery_evidence',
      title: 'صيغة مذكرة وإعلان شواهد التزوير في المحررات',
      type: 'إعلان شواهد تزوير',
      article: 'المادة 49 من قانون الإثبات في المواد المدنية والتجارية',
      description: 'يجب إعلانه للخصم خلال ثمانية أيام (8 أيام) من تاريخ التقرير بالطعن بالتزوير بقلم كتاب المحكمة وإلا سقط الحق في الادعاء.',
      template: `إنه في يوم ............ الموافق ..... / ..... / 202... م
بناءً على طلب السيد / .................................................... المقيم في: ....................................................
ومحله المختار مكتب الأستاذ / .................................... المحامي لدى ....................................
أنا ........................................ محضر محكمة ........................................ الجزئية قد انتقلت وأعلنت:
السيد / .................................................... المقيم في: .................................................... مخاطباً مع: ....................................................

الموضوع:
في الدعوى رقم ............ لسنة ............ محكمة ........................................ قرر الطالب بقلم كتاب المحكمة بتاريخ ..... / ..... / 202... بالطعن بالتزوير صلب وتوقيع على المستند المودع بالدعوى وهو عبارة عن: ....................................................
وطبقاً لنص المادة 49 من قانون الإثبات يعلن الطالب خصمه بشواهد التزوير وإجراءات التحقيق المطلوبة وهي:
أولاً - شواهد التزوير المادية: ....................................................................................................
ثانياً - شواهد التزوير المعنوية: ....................................................................................................
ثالثاً - إجراءات التحقيق المطلوبة: ندب مصلحة الطب الشرعي (قسم أبحاث التزييف والتزوير) لمضاهاة الخطوط والتوقيعات وسماع الشهود.

بناءً عليه:
أنا المحضر سالف الذكر قد أعلنت المعلن إليه بصورة من مذكرة شواهد التزوير وإجراءات التحقيق ونبهت عليه بالحضور أمام المحكمة المذكورة بجلستها المحددة يوم ............ الموافق ..... / ..... / 202... م لسماع الحكم بإحالة الدعوى للتحقيق وندب خبير التزييف والتزوير وإلغاء أثر المحرر المطعون عليه.
ولأجل العلم ،،،`,
    },
  ];

  const selectedTemplate = templates.find((t) => t.id === selectedTemplateId) || templates[0];

  const handleCopyTemplate = () => {
    navigator.clipboard.writeText(selectedTemplate.template);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
    if (onNotify) {
      onNotify('تم نسخ الصيغة القانونية بنجاح إلى الحافظة');
    }
  };

  const handlePrintTemplate = () => {
    const presetMap: Record<string, string> = {
      re_notice: 're-notice',
      renew_struck: 'renew-struck',
      correct_form: 'correct-form',
      origin_claim: 'origin-service',
      rent_warning: 'bailiff-warning',
      offer_deposit: 'bailiff-warning',
      judgment_execution: 'bailiff-warning',
      forgery_evidence: 'origin-service',
    };
    const mappedPreset = presetMap[selectedTemplate.id] || 'bailiff-warning';
    const doc = generateStructuredCourtDocument({
      category: 'notices',
      presetId: mappedPreset,
      lawsuitType: selectedTemplate.title,
      marginTitle: selectedTemplate.type,
      legalArticles: selectedTemplate.article,
      facts: selectedTemplate.description,
      lawyerName: profile?.name,
      lawyerTitle: profile?.title,
      officePhone: profile?.phone,
      lawyerAddress: profile?.address,
      officeSubtitleAr: profile?.officeSubtitleAr,
      officeNameEn: profile?.officeNameEn,
      officeSubtitleEn: profile?.officeSubtitleEn,
    });
    printHtmlDocument({
      html: renderEgyptianCourtDocumentHtml(doc, { forWord: false }),
      fileName: selectedTemplate.title,
      title: selectedTemplate.title,
      onNotify,
    });
  };

  const handleDownloadTxt = () => {
    const blob = new Blob([selectedTemplate.template], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${selectedTemplate.title}.txt`;
    a.click();
    URL.revokeObjectURL(url);
    if (onNotify) {
      onNotify('تم تنزيل النموذج القانوني بنجاح كملف نصي');
    }
  };

  // Calculator Logic
  const calculateDeadline = () => {
    if (!startDate) return null;
    const base = new Date(startDate);
    if (isNaN(base.getTime())) return null;

    let resultDate = new Date(base);
    let note = '';
    let isUrgent = false;

    switch (calcType) {
      case 'lawsuit_3months':
        // 3 Months for claim origin notice (Art 70)
        resultDate.setMonth(resultDate.getMonth() + 3);
        note = 'الميعاد الأقصى لإعلان أصل الصحيفة لتفادي جزاء اعتبار الدعوى كأن لم تكن (مادة 70 مرافعات)';
        break;
      case 'rent_warning_15days':
        // 15 days for eviction warning
        resultDate.setDate(resultDate.getDate() + 15);
        note = 'مهلة الوفاء بالأجرة الإلزامية للمستأجر قبل رفع دعوى الإخلاء أو الفسخ (م 18 ق 136 لسنة 1981)';
        isUrgent = true;
        break;
      case 're_notice_8days':
        // 8 days before court session
        resultDate.setDate(resultDate.getDate() - 8);
        note = 'آخر ميعاد لتسليم قلم المحضرين إعادة الإعلان قبل الجلسة في المحاكم الابتدائية (م 84 مرافعات)';
        break;
      case 'forgery_8days':
        // 8 days for forgery evidence
        resultDate.setDate(resultDate.getDate() + 8);
        note = 'وجوب إعلان شواهد التزوير للخصم خلال 8 أيام من تاريخ التقرير بالادعاء بالتزوير في قلم الكتاب (م 49 إثبات)';
        isUrgent = true;
        break;
      case 'appeal_40days':
        // 40 days for civil appeal
        resultDate.setDate(resultDate.getDate() + 40);
        note = 'ميعاد استئناف الأحكام في المواد المدنية والتجارية يبدأ من اليوم التالي للنطق بالحكم أو إعلانه (م 227 مرافعات)';
        break;
      case 'appeal_urgent_15days':
        // 15 days for summary affairs
        resultDate.setDate(resultDate.getDate() + 15);
        note = 'ميعاد استئناف الأحكام الصادرة في المواد المستعجلة والقضاء المستعجل (م 227 مرافعات)';
        isUrgent = true;
        break;
      case 'offer_deposit_3days':
        // 3 days for offer and deposit
        resultDate.setDate(resultDate.getDate() + 3);
        note = 'ميعاد قيام المحضر بإيداع المبلغ المعروض خزانة المحكمة في حال رفض المنذر إليه الاستلام (م 488 مرافعات)';
        break;
      default:
        resultDate.setDate(resultDate.getDate() + 30);
        note = 'ميعاد قانوني افتراضي';
    }

    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const diffTime = resultDate.getTime() - today.getTime();
    const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24));

    return {
      deadlineStr: resultDate.toISOString().split('T')[0],
      note,
      diffDays,
      isUrgent,
    };
  };

  const deadlineResult = calculateDeadline();

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-5 bg-slate-950/80 backdrop-blur-md overflow-y-auto animate-fade-in" onClick={onClose}>
      <div onClick={(e) => e.stopPropagation()} className="relative w-full max-w-5xl bg-slate-900 border border-amber-500/30 rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[92vh]">
        
        {/* Modal Top Header */}
        <div className="p-4 sm:p-5 bg-gradient-to-r from-slate-900 via-amber-950/30 to-slate-900 border-b border-white/10 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-11 h-11 rounded-xl bg-amber-500/20 border border-amber-500/40 flex items-center justify-center text-amber-400 shadow-inner">
              <Stamp className="w-6 h-6" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h3 className="text-base sm:text-lg font-black text-slate-900 dark:text-white">
                  مركز إجراءات الإعلانات والإنذارات القانونية
                </h3>
                <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-amber-500/20 text-amber-300 border border-amber-500/30">
                  الموسوعة التفاعلية
                </span>
              </div>
              <p className="text-xs text-slate-800 dark:text-slate-300/80 mt-0.5">
                صيغ رسمية معتمدة على يد محضر • حاسبة مواعيد السقوط القانونية • ربط فوري بجدول أقلام المحضرين
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              onClick={() => onOpenFolder(noticeFolderPath, 'الإعلانات والإنذارات القانونية')}
              title="فتح مجلد الإعلانات والإنذارات على جهاز الكمبيوتر"
              className="hidden sm:flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white/5 hover:bg-white/10 text-slate-200 border border-white/10 text-xs font-semibold transition cursor-pointer"
            >
              <FolderOpen className="w-3.5 h-3.5 text-amber-400" />
              <span>مجلد النماذج بالكمبيوتر</span>
            </button>

            <button
              onClick={onClose}
              className="p-2 rounded-xl bg-white/5 hover:bg-white/10 text-slate-400 hover:text-slate-900 dark:hover:text-white transition cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Global Action Bar inside Modal */}
        <div className="p-3 bg-slate-950/70 border-b border-white/10 flex flex-wrap items-center justify-between gap-2">
          
          {/* Quick Execution Buttons */}
          <div className="flex flex-wrap items-center gap-2">
            {onOpenAddNoticeModal && (
              <button
                id="notice-action-create-new-btn"
                onClick={() => {
                  onClose();
                  onOpenAddNoticeModal();
                }}
                className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-gradient-to-r from-amber-500 to-amber-600 hover:from-amber-400 hover:to-amber-500 text-slate-950 font-bold text-xs shadow-md shadow-amber-500/20 transition cursor-pointer active:scale-95"
              >
                <Plus className="w-4 h-4" />
                <span>قيد إعلان / إنذار رسمي في الجدول</span>
              </button>
            )}

            {onNavigateNotices && (
              <button
                id="notice-action-view-table-btn"
                onClick={() => {
                  onClose();
                  onNavigateNotices();
                }}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white/10 hover:bg-white/15 text-slate-200 text-xs font-semibold border border-white/10 transition cursor-pointer"
              >
                <Scroll className="w-3.5 h-3.5 text-sky-400" />
                <span>جدول متابعة المحضرين والإعلانات</span>
                <ExternalLink className="w-3 h-3 opacity-60" />
              </button>
            )}
          </div>

          {/* Sub Navigation Tabs */}
          <div className="flex items-center gap-1 bg-slate-900/90 p-1 rounded-xl border border-white/10 text-xs">
            <button
              onClick={() => setActiveSubTab('templates')}
              className={`flex items-center gap-1.5 px-3 py-1 rounded-lg font-bold transition cursor-pointer ${
                activeSubTab === 'templates'
                  ? 'bg-amber-400 text-slate-950 shadow-sm'
                  : 'text-slate-300 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <FileText className="w-3.5 h-3.5" />
              <span>بنك الصيغ والنماذج ({templates.length})</span>
            </button>

            <button
              onClick={() => setActiveSubTab('calculator')}
              className={`flex items-center gap-1.5 px-3 py-1 rounded-lg font-bold transition cursor-pointer ${
                activeSubTab === 'calculator'
                  ? 'bg-amber-400 text-slate-950 shadow-sm'
                  : 'text-slate-300 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <Calculator className="w-3.5 h-3.5" />
              <span>حاسبة مواعيد السقوط</span>
            </button>

            <button
              onClick={() => setActiveSubTab('rules')}
              className={`flex items-center gap-1.5 px-3 py-1 rounded-lg font-bold transition cursor-pointer ${
                activeSubTab === 'rules'
                  ? 'bg-amber-400 text-slate-950 shadow-sm'
                  : 'text-slate-300 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <Scale className="w-3.5 h-3.5" />
              <span>إرشادات المحضرين</span>
            </button>
          </div>
        </div>

        {/* Modal Main Body */}
        <div className="p-4 sm:p-5 overflow-y-auto flex-1 space-y-4">
          
          {/* TAB 1: Templates Bank */}
          {activeSubTab === 'templates' && (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
              
              {/* Sidebar Template Selector */}
              <div className="lg:col-span-4 space-y-2">
                <div className="text-xs font-bold text-slate-300 flex items-center justify-between pb-1">
                  <span>اختر نوع الإنذار أو الإعلان:</span>
                  <span className="text-[10px] text-amber-400 font-mono">جاهزة للنسخ</span>
                </div>

                <div className="space-y-1.5 max-h-[460px] overflow-y-auto pr-1">
                  {templates.map((tpl) => {
                    const isSelected = selectedTemplateId === tpl.id;
                    return (
                      <button
                        key={tpl.id}
                        onClick={() => setSelectedTemplateId(tpl.id)}
                        className={`w-full text-right p-3 rounded-xl border transition-all cursor-pointer flex flex-col gap-1 ${
                          isSelected
                            ? 'bg-amber-500/20 border-amber-400/50 shadow-md text-white'
                            : 'bg-white/[0.03] hover:bg-white/[0.06] border-white/5 text-slate-300'
                        }`}
                      >
                        <div className="flex items-center justify-between">
                          <span className="font-bold text-xs leading-snug line-clamp-1">{tpl.title}</span>
                          {isSelected && <ChevronRight className="w-4 h-4 text-amber-400 shrink-0" />}
                        </div>
                        <div className="flex items-center gap-2 text-[10px] text-slate-400">
                          <span className="text-amber-300/90 font-medium">{tpl.type}</span>
                          <span>•</span>
                          <span className="truncate">{tpl.article}</span>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Template Preview & Actions */}
              <div className="lg:col-span-8 flex flex-col space-y-3">
                <div className="p-3.5 rounded-xl bg-slate-950/70 border border-white/10 flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h4 className="text-sm font-black text-amber-300">{selectedTemplate.title}</h4>
                    <p className="text-[11px] text-slate-400 mt-0.5">{selectedTemplate.description}</p>
                    <div className="inline-block mt-1 text-[10px] px-2 py-0.5 rounded bg-emerald-500/10 text-emerald-300 border border-emerald-500/20 font-mono">
                      السند القانوني: {selectedTemplate.article}
                    </div>
                  </div>

                  {/* Actions for current template */}
                  <div className="flex items-center gap-1.5">
                    <button
                      id="copy-template-btn"
                      onClick={handleCopyTemplate}
                      className="flex items-center gap-1 px-3 py-1.5 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 text-xs font-bold transition shadow-sm cursor-pointer"
                      title="نسخ الصيغة القانونية بالكامل"
                    >
                      {copied ? <Check className="w-3.5 h-3.5 text-slate-950" /> : <Copy className="w-3.5 h-3.5" />}
                      <span>{copied ? 'تم النسخ!' : 'نسخ الصيغة'}</span>
                    </button>

                    <button
                      id="print-template-btn"
                      onClick={handlePrintTemplate}
                      className="flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-white/10 hover:bg-white/15 text-slate-200 text-xs font-semibold border border-white/10 transition cursor-pointer"
                      title="طباعة النموذج بصيغة رسمية"
                    >
                      <Printer className="w-3.5 h-3.5" />
                      <span>طباعة</span>
                    </button>

                    <button
                      id="download-template-btn"
                      onClick={handleDownloadTxt}
                      className="p-1.5 rounded-xl bg-white/10 hover:bg-white/15 text-slate-200 transition cursor-pointer"
                      title="تنزيل كملف نصي"
                    >
                      <Download className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                {/* Text Viewport */}
                <div className="relative flex-1 min-h-[300px] max-h-[380px] bg-slate-950 border border-white/10 rounded-xl p-4 overflow-y-auto font-mono text-xs leading-relaxed text-slate-200 whitespace-pre-wrap select-all shadow-inner">
                  {selectedTemplate.template}
                </div>

                <div className="flex items-center justify-between text-[11px] text-slate-400 px-1">
                  <span>💡 نصيحة: يمكنك استبدال النقاط بالبيانات المباشرة للموكل والخصم ومحكمة الاختصاص.</span>
                  <button
                    onClick={() => onOpenFolder(noticeFolderPath, selectedTemplate.title)}
                    className="text-amber-400 hover:text-amber-300 underline font-medium cursor-pointer"
                  >
                    حفظ في مجلد الإعلانات
                  </button>
                </div>
              </div>

            </div>
          )}

          {/* TAB 2: Legal Deadlines Calculator */}
          {activeSubTab === 'calculator' && (
            <div className="max-w-3xl mx-auto space-y-4">
              <div className="p-4 rounded-xl bg-gradient-to-br from-amber-500/10 via-slate-950 to-slate-950 border border-amber-500/30 space-y-3">
                <div className="flex items-center gap-2">
                  <Calculator className="w-5 h-5 text-amber-400" />
                  <h4 className="font-bold text-sm text-slate-900 dark:text-white">
                    حاسبة المواعيد القانونية لمأموريات المحضرين والإعلانات
                  </h4>
                </div>
                <p className="text-xs text-slate-300">
                  احسب الميعاد النهائي الدقيق لإعلان الصحيفة أو توجيه الإنذار أو الطعن لتجنب الدفع بسقوط الخصومة أو اعتبار الدعوى كأن لم تكن.
                </p>

                {/* Form Controls */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2">
                  <div>
                    <label className="block text-xs font-semibold text-slate-300 mb-1">نوع الميعاد القانوني:</label>
                    <select
                      value={calcType}
                      onChange={(e) => setCalcType(e.target.value)}
                      className="w-full bg-slate-900 border border-white/10 rounded-xl px-3 py-2 text-xs text-slate-200 focus:outline-none focus:border-amber-400"
                    >
                      <option value="lawsuit_3months">إعلان أصل الصحيفة (3 أشهر - مادة 70 مرافعات)</option>
                      <option value="rent_warning_15days">إنذار سداد الأجرة والإخلاء (15 يوماً - ق 136 لسنة 1981)</option>
                      <option value="forgery_8days">إعلان شواهد التزوير (8 أيام - مادة 49 إثبات)</option>
                      <option value="re_notice_8days">إعادة الإعلان قبل الجلسة (8 أيام - مادة 84 مرافعات)</option>
                      <option value="appeal_40days">استئناف أحكام مدني/تجاري (40 يوماً - مادة 227 مرافعات)</option>
                      <option value="appeal_urgent_15days">استئناف القضاء المستعجل (15 يوماً - مادة 227 مرافعات)</option>
                      <option value="offer_deposit_3days">إيداع خزانة المحكمة بعد العرض (3 أيام - مادة 488 مرافعات)</option>
                    </select>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-300 mb-1">
                      تاريخ البدء (القيد بالمحكمة / استلام الإنذار / الحكم):
                    </label>
                    <input
                      type="date"
                      value={startDate}
                      onChange={(e) => setStartDate(e.target.value)}
                      className="w-full bg-slate-900 border border-white/10 rounded-xl px-3 py-2 text-xs text-slate-200 focus:outline-none focus:border-amber-400 font-mono"
                    />
                  </div>
                </div>

                {/* Calculation Output Box */}
                {deadlineResult && (
                  <div className="mt-4 p-4 rounded-xl bg-slate-900/90 border border-amber-400/40 shadow-lg space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <Clock className="w-5 h-5 text-amber-400" />
                        <span className="text-xs font-bold text-slate-200">تاريخ انتهاء الميعاد القانوني:</span>
                        <span className="text-base font-black text-amber-300 font-mono px-2 py-0.5 rounded-lg bg-amber-400/10 border border-amber-400/30">
                          {deadlineResult.deadlineStr}
                        </span>
                      </div>

                      <div>
                        {deadlineResult.diffDays > 0 ? (
                          <span className="text-xs font-bold px-2.5 py-1 rounded-full bg-emerald-500/20 text-emerald-300 border border-emerald-500/30">
                            متبقي {deadlineResult.diffDays} يوم عمل
                          </span>
                        ) : deadlineResult.diffDays === 0 ? (
                          <span className="text-xs font-bold px-2.5 py-1 rounded-full bg-amber-500/20 text-amber-300 border border-amber-500/30">
                            اليوم هو الميعاد الأخير!
                          </span>
                        ) : (
                          <span className="text-xs font-bold px-2.5 py-1 rounded-full bg-rose-500/20 text-rose-300 border border-rose-500/30">
                            انقضى الميعاد منذ {Math.abs(deadlineResult.diffDays)} يوم
                          </span>
                        )}
                      </div>
                    </div>

                    <p className="text-xs text-slate-300 leading-relaxed pt-1 border-t border-white/5">
                      📌 <strong>السند والإثر القانوني:</strong> {deadlineResult.note}
                    </p>

                    {onOpenAddNoticeModal && (
                      <div className="pt-2 flex justify-end">
                        <button
                          onClick={() => {
                            onClose();
                            onOpenAddNoticeModal();
                          }}
                          className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 text-xs font-bold transition shadow-sm cursor-pointer"
                        >
                          <Plus className="w-3.5 h-3.5" />
                          <span>إدراج هذا الميعاد في جدول إعلانات ومأموريات المحضرين</span>
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* TAB 3: Professional Execution & Bailiff Guidelines */}
          {activeSubTab === 'rules' && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5 text-xs">
              <div className="p-4 rounded-xl bg-slate-950/70 border border-white/10 space-y-2">
                <div className="flex items-center gap-2 text-amber-400 font-bold">
                  <ShieldCheck className="w-4 h-4" />
                  <span>قواعد تسليم الإعلانات لأقلام المحضرين</span>
                </div>
                <ul className="space-y-1.5 text-slate-300 list-disc list-inside leading-relaxed text-[11px]">
                  <li>سداد رسم الانتقال المقرر في خزينة المحكمة طبقاً لعدد المعلن إليهم ونطاق كل قسم أو مركز شرطة.</li>
                  <li>تقديم أصل الإعلان مصحوباً بعدد كافٍ من الصور مساوٍ لعدد المعلن إليهم + صورة للمكتب.</li>
                  <li>تدوين الرقم الآلي وقيد قلم المحضرين والتاريخ على إيصال التوريد لسهولة الاستعلام.</li>
                  <li>متابعة تسليم أصل الإعلان قبل الجلسة بوقت كافٍ لإيداعه بملف الدعوى أمام الدائرة.</li>
                </ul>
              </div>

              <div className="p-4 rounded-xl bg-slate-950/70 border border-white/10 space-y-2">
                <div className="flex items-center gap-2 text-sky-400 font-bold">
                  <Scale className="w-4 h-4" />
                  <span>طرق الإعلان القانونية وصحتها (المواد 10 - 13 مرافعات)</span>
                </div>
                <ul className="space-y-1.5 text-slate-300 list-disc list-inside leading-relaxed text-[11px]">
                  <li><strong>الإعلان لشخص الخصم:</strong> أقوى درجات الإعلان ويغني عن إعادة الإعلان في الجلسات التالية.</li>
                  <li><strong>الإعلان في الموطن لتابع أو شريك:</strong> صحيح إذا تسلمه من يساكنه من أزواجه أو أقاربه.</li>
                  <li><strong>الإعلان لجهة الإدارة (القسم):</strong> يوجب على المحضر إرسال كتاب مسجل خلال 24 ساعة وإثبات ذلك بالصحيفة.</li>
                  <li><strong>إعلان الشركات والهيئات:</strong> يسلم في مركز إدارتها للنائب القانوني أو المدير المفوض.</li>
                </ul>
              </div>

              <div className="p-4 rounded-xl bg-slate-950/70 border border-white/10 space-y-2">
                <div className="flex items-center gap-2 text-emerald-400 font-bold">
                  <BookOpen className="w-4 h-4" />
                  <span>شروط قبول دعوى الإخلاء للتكرار</span>
                </div>
                <p className="text-[11px] text-slate-300 leading-relaxed">
                  يشترط لقبول دعوى الإخلاء لتكرار التأخير في سداد الأجرة أن يكون المستأجر قد سبق توجيه إنذار رسمي إليه أو رُفعت ضده دعوى وتوقى الإخلاء بالسداد قبل إقفال باب المرافعة، ويكون الإنذار السابق صحيحاً ومستوفياً لكافة عناصره القانونية.
                </p>
              </div>

              <div className="p-4 rounded-xl bg-slate-950/70 border border-white/10 space-y-2">
                <div className="flex items-center gap-2 text-purple-400 font-bold">
                  <Sparkles className="w-4 h-4" />
                  <span>مواعيد سقوط الخصومة وانقضائها</span>
                </div>
                <p className="text-[11px] text-slate-300 leading-relaxed">
                  تسقط الخصومة بمضي سنتين من تاريخ آخر إجراء صحيح من إجراءات التقاضي إذا كان عدم السير فيها راجعاً للمدعي (م 134 مرافعات)، وتنقضي بمضي 3 سنوات في جميع الأحوال، وتعتبر كأن لم تكن إذا لم يعلن المدعى عليه خلال 3 أشهر من القيد (م 70 مرافعات).
                </p>
              </div>
            </div>
          )}

        </div>

        {/* Modal Footer */}
        <div className="p-3.5 bg-slate-950/90 border-t border-white/10 flex flex-wrap items-center justify-between text-xs text-slate-400 gap-2">
          <div className="flex items-center gap-2">
            <span className="w-2 h-2 rounded-full bg-emerald-400" />
            <span>المسار النشط:</span>
            <code className="text-amber-300/90 font-mono text-[11px]">{noticeFolderPath}</code>
          </div>

          <button
            onClick={onClose}
            className="px-4 py-1.5 rounded-xl bg-white/10 hover:bg-white/15 text-slate-900 dark:text-white font-semibold transition cursor-pointer"
          >
            إغلاق
          </button>
        </div>

      </div>
    </div>
  );
};
