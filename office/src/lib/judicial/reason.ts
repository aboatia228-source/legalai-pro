/**
 * The reasoning path: from the facts and the retrieved articles to an explicit plan.
 *
 * Each issue carries the elements a court has to find before it can rule for him. An element is
 * either satisfied by something in the facts or unknown, and an unknown element is never papered
 * over: it becomes a placeholder in the draft and a note for him to fill. This is the layer that
 * stops a model from writing a confident paragraph where the file has a hole.
 */

import type { IssueHit, RetrievalResult } from './retriever';
import { hitsWithPosition, tokenise } from './normalise';

export interface ElementStatus {
  ar: string;
  status: 'satisfied' | 'unknown';
  evidence: string[];
}

interface ElementRule {
  ar: string;
  probes: string[];
}

const ELEMENTS: Record<string, ElementRule[]> = {
  theft_force: [
    { ar: 'وقوع الاستيلاء على مال منقول مملوك للغير', probes: ['سرقه', 'هاتف', 'مال', 'استولى', 'اخذ'] },
    { ar: 'اقتران الواقعة بإكراه أو تهديد أو سلاح', probes: ['اكراه', 'تهديد', 'سلاح', 'قوه'] },
    { ar: 'القصد الجنائي', probes: ['قصد', 'عمد', 'ترصد'] },
  ],
  self_defence: [
    { ar: 'وجود اعتداء حال على النفس أو المال', probes: ['اعتداء', 'دفاع', 'مشاجره'] },
    { ar: 'تناسب الدفاع مع الاعتداء', probes: ['تناسب', 'مقاومه', 'خطر'] },
    { ar: 'انتفاء إمكان اللجوء إلى السلطات', probes: ['استغاثه', 'شرطه', 'نجده'] },
  ],
  search_null: [
    { ar: 'صدور إذن من النيابة العامة أو حالة تلبس', probes: ['اذن', 'نيابه', 'تلبس'] },
    { ar: 'نطاق الإجراء المأذون به', probes: ['منزل', 'حيازه', 'ضبط'] },
    { ar: 'أثر البطلان على الدليل', probes: ['بطلان', 'دليل', 'اعتراف'] },
  ],
  confession: [
    { ar: 'صحة إجراءات التحقيق التي أُخذ فيها الاعتراف', probes: ['تحقيق', 'نيابه', 'محضر'] },
    { ar: 'خلو الاعتراف من الإكراه', probes: ['اكراه', 'تعذيب', 'تهديد', 'ضغط'] },
    { ar: 'مطابقة الاعتراف لباقي الأدلة', probes: ['اعتراف', 'دليل', 'شاهد'] },
  ],
  dismissal: [
    { ar: 'قيام علاقة العمل ومدتها', probes: ['عمل', 'عقد', 'سنوات', 'مده'] },
    { ar: 'الإخطار أو بطلان سببه', probes: ['اخطار', 'فصل', 'سبب', 'اسباب'] },
    { ar: 'توافر التعسف في الفصل', probes: ['تعسف', 'تعسفي'] },
    { ar: 'المستحقات المالية المترتبة', probes: ['اجور', 'مستحقات', 'مكافاه', 'اجازه'] },
  ],
  wages: [
    { ar: 'استحقاق الأجر المتفق عليه', probes: ['اجر', 'اجور', 'راتب', 'اتفاق'] },
    { ar: 'التأخر في السداد', probes: ['تاخر', 'امتنع', 'سداد'] },
    { ar: 'مدة التأخر ومقدار المستحق', probes: ['شهر', 'مده', 'مبلغ'] },
  ],
  end_service: [
    { ar: 'مدة الخدمة المحسوبة', probes: ['خدمه', 'سنوات', 'مده'] },
    { ar: 'الأجر الأخير أساساً للحساب', probes: ['اجر', 'راتب', 'اخير'] },
    { ar: 'رصيد الإجازات', probes: ['اجازه', 'رصيد', 'اجازات'] },
  ],
  sale: [
    { ar: 'ثبوت العقد وموضوعه', probes: ['عقد', 'بيع', 'ابتدائي'] },
    { ar: 'سداد الثمن', probes: ['ثمن', 'سداد', 'سدد'] },
    { ar: 'التسليم أو الامتناع عنه', probes: ['تسليم', 'امتنع', 'حيازه'] },
    { ar: 'التسجيل ونقل الملكية', probes: ['تسجيل', 'شهر عقاري', 'ملكيه'] },
  ],
  rescission: [
    { ar: 'الإخلال بالالتزام', probes: ['اخلال', 'امتنع', 'تاخر'] },
    { ar: 'الضرر الناتج عن الإخلال', probes: ['ضرر', 'خساره', 'تعويض'] },
    { ar: 'إمكان التنفيذ العيني من عدمه', probes: ['تنفيذ', 'عيني', 'فسخ'] },
  ],
  damages: [
    { ar: 'الخطأ', probes: ['خطا', 'اهمال', 'تقصير'] },
    { ar: 'الضرر', probes: ['ضرر', 'خساره', 'اصابه'] },
    { ar: 'علاقة السببية', probes: ['سببيه', 'بسبب', 'نتيجه'] },
  ],
  lease: [
    { ar: 'ثبوت عقد الإيجار ومدته', probes: ['ايجار', 'عقد', 'مده'] },
    { ar: 'الأجرة المتفق عليها', probes: ['اجره', 'قيمه', 'مبلغ'] },
    { ar: 'الاستعمال أو الإخلال بالالتزام', probes: ['استعمال', 'اخلال', 'تسليم'] },
  ],
  divorce: [
    { ar: 'ثبوت الزوجية', probes: ['زواج', 'زوجه', 'عقد'] },
    { ar: 'الضرر الموجب للطلاق أو الخلع', probes: ['ضرر', 'خلع', 'طلاق', 'هجر'] },
    { ar: 'المستحقات المترتبة', probes: ['مهر', 'نفقه', 'عده', 'متعه'] },
  ],
  maintenance: [
    { ar: 'ثبوت النفقة ومقدارها', probes: ['نفقه', 'مبلغ', 'مقدار'] },
    { ar: 'الامتناع عن الإنفاق', probes: ['امتنع', 'تاخر'] },
    { ar: 'حاجة المستحق ويسار الملتزم', probes: ['حاجه', 'يسار', 'دخل'] },
  ],
  custody: [
    { ar: 'ثبوت الحضانة وأهلية الحاضن', probes: ['حضانه', 'حاضن', 'اهليه'] },
    { ar: 'مصلحة المحضون', probes: ['مصلحه', 'صغير', 'طفل'] },
  ],
  cheque: [
    { ar: 'ثبوت إصدار الشيك', probes: ['شيك', 'اصدار', 'توقيع'] },
    { ar: 'عدم الوفاء عند الاستحقاق', probes: ['وفاء', 'ارتد', 'رصيد'] },
  ],
  admin_decision: [
    { ar: 'ثبوت القرار الإداري وتاريخه', probes: ['قرار', 'تاريخ', 'اداري'] },
    { ar: 'مواعيد الطعن', probes: ['ميعاد', 'طعن', 'ستون'] },
    { ar: 'عيوب القرار (عدم الاختصاص أو السبب)', probes: ['اختصاص', 'سبب', 'شكل'] },
  ],
};

const DEFAULT_ELEMENTS: ElementRule[] = [
  { ar: 'ثبوت صفة الطالب ومصلحته', probes: ['صفه', 'مصلحه', 'موكل', 'طالب'] },
  { ar: 'ثبوت الواقعة محل الطلب', probes: ['واقعه', 'ثبت', 'عقد', 'امتنع'] },
  { ar: 'الأساس القانوني المطبق', probes: ['ماده', 'قانون', 'حكم'] },
  { ar: 'الطلب المحدد المترتب', probes: ['طلب', 'الزام', 'فسخ', 'تعويض'] },
];

export function elementsFor(issueId: string): ElementRule[] {
  return ELEMENTS[issueId] || DEFAULT_ELEMENTS;
}

export function assessElements(facts: string, issueId: string): ElementStatus[] {
  const tokens = tokenise(facts);
  return elementsFor(issueId).map((rule) => {
    const { hits } = hitsWithPosition(tokens, rule.probes);
    return { ar: rule.ar, status: hits.length ? ('satisfied' as const) : ('unknown' as const), evidence: hits };
  });
}

export interface Citation {
  code: string;
  number: string;
  citationAr: string;
  gazetteVerified: boolean;
  score: number;
}

export interface ReasonedIssue extends IssueHit {
  elements: ElementStatus[];
  citations: Citation[];
}

export interface ReasoningPlan {
  branch: RetrievalResult['branch'];
  issues: ReasonedIssue[];
  citations: Citation[];
  unknowns: Array<{ issue: string; element: string }>;
  terms: string[];
}

export function buildPlan(facts: string, retrieval: RetrievalResult): ReasoningPlan {
  const citations: Citation[] = retrieval.articles.map((article) => ({
    code: article.code,
    number: article.number,
    citationAr: article.citationAr,
    gazetteVerified: article.gazetteVerified,
    score: article.score,
  }));

  let cursor = 0;
  const issues: ReasonedIssue[] = retrieval.issues.map((issue, index) => {
    const take = index === 0 ? 5 : 3;
    const own = citations.slice(cursor, cursor + take);
    cursor += take;
    return { ...issue, elements: assessElements(facts, issue.id), citations: own };
  });

  const unknowns = issues.flatMap((issue) =>
    issue.elements
      .filter((element) => element.status === 'unknown')
      .map((element) => ({ issue: issue.ar, element: element.ar }))
  );

  return { branch: retrieval.branch, issues, citations, unknowns, terms: retrieval.terms };
}
