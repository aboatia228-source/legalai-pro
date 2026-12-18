import { normalise, tokenise } from './normalise';

// A deadline question never goes through similarity search or a model. These patterns route;
// only one explicitly scoped rule backed by an exact corpus article can answer.
export function deadlineTopic(question: string) {
  const q = tokenise(question).join(' ');
  const any = (re: RegExp) => re.test(q);
  const timing = any(/(?:ميعاد|مواعيد|موعد|مده|مهله|اجل|امتي|متي|قد ايه|اد ايه|كام|كم يوم|كم شهر|كم المده|كام يوم|لحد يوم|اخر يوم|اخر فرصه|يفوت|فات|فوت|ينفع دلوقتي|تقادم|سقوط|يسقط|سقط|انقضاء|تنقضي|يوم|اسبوع|شهر|سنه)/);
  const appeal = any(/(?:استيناف|استانف|يستانف|مستانف)/);
  const cassation = any(/(?:نقض|انقض)/);
  const objection = any(/(?:معارضه|اعارض|يعارض|اعتراض|اعترض)/);
  const retrial = any(/(?:اعاده نظر|التماس)/);
  const administrativeAppeal = any(/اداري[هة]? عليا/);
  const annulment = any(/(?:الغاء|الغي|يلغي)/) && any(/قرار/) && any(/(?:اداري|مجلس دوله)/);
  const settlement = any(/(?:تسويه وديه|تسويه نزاع|لجنه تسويه)/);
  const wageCouncil = any(/مجلس قومي (?:ل)?اجور|مجلس قومي للاجور/) && any(/(?:علاوه|اعفاء|تخفيض)/);
  const criminal = any(/(?:جنح|جناي|نيابه|حبس|افراج|امر جنائي|ادانه|قضايا جناي|150 1950|174 2025)/);
  const personal = any(/(?:طلاق|تطليق|زواج|نفقه|اسره|احوال شخصيه|خلع|حضانه|رؤيه)/);
  const labour = any(/(?:عمالي|عماليه|عامل|عمل|اجور|اجر|تامينات)/);
  const civil = any(/(?:مدني|مرافعات|تجاري)/);
  const civilException = any(/(?:مستعجل|غش|تزوير|زور|نيا?به|نائب عام|محضر|اعلان|غيابي|انقطاع|وقف سير)/);
  const scoped = Number(civil) + Number(criminal) + Number(personal) + Number(labour) + Number(any(/اداري|مجلس دوله/));
  const legalAction = appeal || cassation || objection || retrial || administrativeAppeal || annulment || settlement || wageCouncil || any(/(?:طعن|اقدم|ارفع|تظلم|حكم|دعوي|احاله|انفذ|تنفيذ)/);
  const timingFollowup = /^(?:(?:طيب|طب|يعني|والمده|والميعاد|والوقت|هو|هي)\s*)*(?:كام|كم|امتي|متي|قد ايه|مده|ميعاد|موعد|اخر يوم|ينفع دلوقتي)(?:[\s؟?]|$)/.test(normalise(question));
  const intent = timing && (legalAction || timingFollowup || any(/ميعاد|مواعيد|مده|موعد|مهله|تقادم|اخر يوم/));
  const asksToApply = /[0-9]|امبارح|النهارده|بكره|الاسبوع اللي فات|لحد دلوقتي|ينفع دلوقتي|معايا|قدامي|اتفوت|فات|يخلص|ينتهي|احسب/.test(normalise(question));
  const competingIssue = any(/(?:تقادم|تنفيذ|انفذ|اعاده فتح|اعاده اجراء|تظلم|معارضه|اعتراض|تقديم مذكره|رد علي|الفصل في|جلسه نظر)/);
  let id: string | undefined;
  let hold: 'criminal' | 'personal' | 'civil-objection' | 'labour-appeal' | 'labour-referral' | undefined;
  if (criminal) hold = 'criminal';
  else if (personal && (cassation || any(/(?:طعن|تنفيذ|انفذ)/))) hold = 'personal';
  else if (objection && civil) hold = 'civil-objection';
  else if (labour && (appeal || cassation)) hold = 'labour-appeal';
  else if (labour && any(/احاله/)) hold = 'labour-referral';
  else if (!asksToApply && scoped <= 1) {
    const candidates = [
      appeal && civil && !civilException && !competingIssue && 'appeal_civil',
      cassation && civil && !civilException && !competingIssue && 'cassation_civil',
      retrial && !personal && !labour && !appeal && !cassation && !competingIssue && 'retrial',
      annulment && 'admin_annulment',
      administrativeAppeal && !annulment && 'admin_supreme_appeal',
      settlement && labour && 'labour_settlement',
      wageCouncil && 'labour_wage_council',
    ].filter(Boolean);
    if (candidates.length === 1) id = String(candidates[0]);
  }
  const heldProcedure = Boolean(hold && legalAction && !any(/صياغه|مسوده|نموذج|اكتب مذكره/));
  return { intent: intent || heldProcedure, id, hold };
}

export const deadlineUnavailable = 'الموسوعة ما ردّتش دلوقتي. مش هقدر أقول ميعاد قانوني من غير نص أقدر أراجعه.';
export const deadlineNotFound = 'بحثت في الموسوعة ولم أجد نصًّا كافيًا لتحديد الميعاد في سؤالك.';
export const deadlineVerificationWarning = 'تنبيه التحقق: النص لسه مش مطابق على مصدرين مستقلين. راجع النص الساري وظروف القضية قبل الاعتماد عليه.';
export const deadlineNoGuessWarning = 'تنبيه التحقق: تطابق الكلمات مش كفاية لإثبات ميعاد قانوني.';

type DeadlineLine = { ar: string; citation: string; text?: string; verified?: boolean };
export function formatDeadlineReply(deadlines: DeadlineLine[], notes: string[]) {
  if (!deadlines.length) return [deadlineNotFound, ...notes, deadlineNoGuessWarning].join('\n\n');
  const lines = deadlines.map((d) => `${d.ar}\n${d.citation}\n«${d.text || ''}»`);
  if (deadlines.some((d) => !d.verified)) lines.push(deadlineVerificationWarning);
  return lines.join('\n\n');
}
