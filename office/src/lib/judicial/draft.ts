/**
 * Drafting: the prompt the model gets, and the grounded draft used when no model answers.
 *
 * The prompt carries the plan, not just the facts: the issues that fired, the elements that are
 * satisfied and the ones that are not, and the exact articles with their numbers and text. The
 * model may only cite from that list and must leave dots where the file is silent.
 *
 * composeDraft() is the fallback: a skeleton built only from his own facts and the retrieved
 * articles. It is deliberately plain, it marks every unknown, and it never pretends to be prose a
 * lawyer would file without editing.
 */

import type { Intake } from './intake';
import type { ReasoningPlan } from './reason';
import type { DraftShape } from './verify';

export interface DraftRequest {
  mode: 'full_draft' | 'defenses_enrich' | 'refine_text' | 'rebuttal';
  category?: string;
  lawsuitType?: string;
  court?: string;
  caseTypeLabel?: string;
  plaintiff?: string;
  plaintiffRole?: string;
  defendant?: string;
  defendantRole?: string;
  facts: string;
  legalArticles?: string;
  customRequests?: string;
  opponentArguments?: string;
  promptInstruction?: string;
  caseContextText?: string;
}

const MODE_RULES: Record<DraftRequest['mode'], string> = {
  full_draft:
    'صُغ متن العريضة كاملاً: الوقائع بتسلسل زمني، ثم الأسانيد القانونية من المواد المتاحة فقط، ثم الدفوع، ثم الطلبات الختامية كل طلب في سطر.',
  defenses_enrich:
    'حافظ على جوهر الوقائع كما هو، وأضف أسانيد ودفوعاً مبنية على المواد المتاحة فقط، دون اختراع وقائع جديدة.',
  refine_text:
    'أعد صياغة النص الحالي لغةً وقانوناً بأسلوب المحاكم المصري، دون تغيير الوقائع أو الأرقام، ودون إضافة مواد غير متاحة.',
  rebuttal:
    'ردّ على دفوع الخصم المذكورة مادةً بمادة، مستخدماً المواد المتاحة فقط، ثم اطلب رفض هذه الدفوع.',
};

export function buildPrompt(request: DraftRequest, plan: ReasoningPlan, intake: Intake): { system: string; prompt: string } {
  const gender = intake.gender === 'female' ? 'مؤنث (الطالبة/المدعية)' : 'مذكر (الطالب/المدعي)';

  const system = [
    'أنت محامٍ مصري بالنقض تصوغ صحف دعاوى ومذكرات دفاع بأسلوب المحاكم المصرية.',
    'اعمل داخل الخطة المرفقة حصراً: لا تُضف مسألة قانونية لم تُذكر فيها، ولا تستشهد بمادة ليست في قائمة المواد المتاحة.',
    'كل رقم مادة تكتبه يجب أن يكون من القائمة كما هو. وكل ما لا يوجد في الوقائع اكتبه نقاطاً (......) ولا تخترعه.',
    'احترم جنس الطالب كما هو مذكور. أعد النتيجة JSON فقط بالمفاتيح: suggestedTitle, marginTitle, subjectBody, requestsBody, legalArticles, defenses[{title,type,legalBasis,explanation}], refinementNotes[].',
  ].join('\n');

  const issueLines = plan.issues.map((issue, index) => {
    const satisfied = issue.elements.filter((element) => element.status === 'satisfied').map((element) => element.ar);
    const unknown = issue.elements.filter((element) => element.status === 'unknown').map((element) => element.ar);
    return [
      `${index + 1}) ${issue.ar} — ${issue.why}`,
      `   عناصر متوفرة في الوقائع: ${satisfied.length ? satisfied.join(' / ') : 'لا شيء'}`,
      `   عناصر غير متوفرة (تكتب نقاطاً): ${unknown.length ? unknown.join(' / ') : 'لا شيء'}`,
    ].join('\n');
  });

  const articleLines = plan.citations.map(
    (citation, index) =>
      `${index + 1}) ${citation.citationAr}${citation.gazetteVerified ? ' [مطابقة للجريدة الرسمية]' : ' [غير مطابقة للجريدة الرسمية]'}`
  );

  const prompt = [
    `المهمة: ${MODE_RULES[request.mode] || MODE_RULES.full_draft}`,
    `القسم: ${request.category || 'غير محدد'} | النوع: ${request.caseTypeLabel || 'غير محدد'} | المسمى: ${request.lawsuitType || 'غير محدد'}`,
    `المحكمة: ${request.court || 'غير محددة'}`,
    `الطالب: ${request.plaintiff || '......'} (${request.plaintiffRole || 'مدعٍ'}) — الصيغة: ${gender}`,
    `المعلن إليه: ${request.defendant || '......'} (${request.defendantRole || 'مدعى عليه'})`,
    '',
    'الوقائع كما كتبها المحامي:',
    request.facts || '(لا وقائع)',
    request.opponentArguments ? `\nادعاءات الخصم:\n${request.opponentArguments}` : '',
    request.promptInstruction ? `\nتوجيهات المحامي:\n${request.promptInstruction}` : '',
    request.caseContextText ? `\nسياق من سجلات المكتب:\n${request.caseContextText}` : '',
    '',
    'الخطة الاستدلالية (المسائل التي رصدها المحرك):',
    issueLines.join('\n') || '(لم تُرصد مسألة من الوقائع)',
    '',
    'المواد المتاحة — لا تستشهد بغيرها:',
    articleLines.join('\n') || '(لا مواد مسترجعة)',
    '',
    plan.unknowns.length
      ? `مواضع ناقصة يجب أن تظهر نقاطاً في المتن: ${plan.unknowns.map((item) => `${item.issue} / ${item.element}`).join(' — ')}`
      : '',
    intake.unverifiedNumbers.length
      ? `أرقام وردت من مستندات ممسوحة ولم يكتبها المحامي، لا تدرجها كوقائع: ${intake.unverifiedNumbers.join('، ')}`
      : '',
  ]
    .filter(Boolean)
    .join('\n');

  return { system, prompt };
}

const DOTS = '................';

/** The grounded skeleton used when the model is down, slow, or returns something unusable. */
export function composeDraft(request: DraftRequest, plan: ReasoningPlan, intake: Intake): DraftShape {
  const genderWord = intake.gender === 'female' ? 'الطالبة' : 'الطالب';
  const title = request.lawsuitType || (plan.issues[0] ? plan.issues[0].ar : 'صحيفة دعوى');

  const body: string[] = [];
  body.push(`حيث إن وقائع الدعوى — كما يبين من صحيفتها — تتمثل في: ${request.facts.trim() || DOTS}`);

  plan.issues.forEach((issue) => {
    const citations = issue.citations.map((citation) => citation.citationAr);
    const missing = issue.elements.filter((element) => element.status === 'unknown').map((element) => element.ar);
    body.push('');
    body.push(`وحيث إن المسألة المطروحة هي ${issue.ar}: ${issue.why}.`);
    if (citations.length) body.push(`وحيث إن ما تحكمه هذه المسألة وارد في: ${citations.join(' — ')}.`);
    body.push(
      `وحيث إن ${genderWord} يستند في ذلك إلى: ${
        issue.elements.filter((element) => element.status === 'satisfied').map((element) => element.ar).join(' / ') || DOTS
      }.`
    );
    if (missing.length) {
      body.push(`ويستكمل الملف: ${missing.map((element) => `${element}: ${DOTS}`).join(' — ')}.`);
    }
  });

  const requests = (request.customRequests || '')
    .split(/\n+/)
    .map((line) => line.trim())
    .filter(Boolean);
  if (!requests.length) {
    plan.issues.forEach((issue) => requests.push(`إلزام المعلن إليه بما يترتب على ${issue.ar}: ${DOTS}`));
    if (!plan.issues.length) requests.push(`إلزام المعلن إليه بالطلبات المترتبة على الوقائع: ${DOTS}`);
  }

  const defenses = plan.issues.map((issue) => ({
    title: `دفع في ${issue.ar}`,
    type: 'موضوعي',
    legalBasis: issue.citations.map((citation) => citation.citationAr).join(' — ') || DOTS,
    explanation: `${issue.why}. ${
      issue.elements.filter((element) => element.status === 'unknown').length
        ? `يُراجع استيفاء: ${issue.elements.filter((element) => element.status === 'unknown').map((element) => element.ar).join(' / ')}.`
        : 'عناصره متوفرة في الوقائع كما وردت.'
    }`,
  }));

  const notes: string[] = [
    'هذه مسودة مبنية على المواد المسترجعة من مكتبتكم دون نموذج لغوي: تُحرَّر وتُصاغ بأسلوبكم قبل الاستخدام.',
  ];
  if (plan.unknowns.length) {
    notes.push(`عناصر ناقصة تحتاج استيفاءً: ${plan.unknowns.map((item) => `${item.issue} / ${item.element}`).join(' — ')}`);
  }
  if (!plan.citations.length) notes.push('لم تُستخرج مواد قانونية من الوقائع: أضف المواد يدوياً قبل الطباعة.');
  if (plan.citations.some((citation) => !citation.gazetteVerified)) {
    notes.push('بعض المواد غير مطابقة لنص الجريدة الرسمية في المكتبة: راجع أرقامها ونصوصها.');
  }
  if (intake.unverifiedNumbers.length) {
    notes.push(`أرقام وردت من مستندات ممسوحة ولم تُعتمد: ${intake.unverifiedNumbers.join('، ')}`);
  }
  if (intake.hasOpponentArguments) notes.push('وردت دفوع للخصم: تُعالج في وضع «الرد على الخصم».');

  return {
    suggestedTitle: title,
    marginTitle: title,
    subjectBody: body.join('\n'),
    requestsBody: requests.join('\n'),
    legalArticles: plan.citations.map((citation) => citation.citationAr).join('\n') || request.legalArticles || '',
    defenses,
    refinementNotes: notes,
  };
}
