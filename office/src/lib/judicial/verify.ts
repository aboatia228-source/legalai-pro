/**
 * Verification: what the draft is not allowed to get away with.
 *
 * A model writing Egyptian pleadings will happily produce "المادة 345 من القانون المدني" when the
 * retrieved set never contained it, or a case number that came from nowhere. Every citation in the
 * draft has to come from the articles the retriever actually returned; every case number and date
 * has to come from what he typed. Violations are fed back once, and anything left is reported.
 */

import { normalise } from './normalise';
import { codesInCorpus } from './corpus';
import type { Citation } from './reason';

export type ViolationCode =
  | 'citation_not_retrieved'
  | 'invented_case_number'
  | 'invented_date'
  | 'gender_mismatch'
  | 'empty_subject'
  | 'empty_requests';

export interface Violation {
  code: ViolationCode;
  ar: string;
  detail: string;
}

export interface DraftShape {
  suggestedTitle: string;
  marginTitle: string;
  subjectBody: string;
  requestsBody: string;
  legalArticles: string;
  defenses: Array<{ title: string; type: string; legalBasis: string; explanation: string }>;
  refinementNotes: string[];
}

const ARTICLE = /الماد(?:ة|ه|تين|تان)\s+([0-9]{1,4}(?:\s*مكرر)?)/g;
const CASE_NO = /\b\d{1,6}\s*\/\s*\d{4}\b/g;
const DATE = /\b\d{1,2}\s*\/\s*\d{1,2}\s*\/\s*\d{2,4}\b/g;

function uniqueMatches(text: string, pattern: RegExp): string[] {
  const normalised = normalise(text);
  const found: string[] = [];
  for (const match of normalised.matchAll(new RegExp(pattern.source, 'g'))) {
    const value = (match[1] ?? match[0] ?? '').replace(/\s+/g, '');
    if (value) found.push(value);
  }
  return Array.from(new Set(found));
}

export interface VerifyInput {
  draft: DraftShape;
  allowed: Citation[];
  caseNumbers: string[];
  dates: string[];
  gender: 'male' | 'female';
  /** Text of everything he typed, so a number he really wrote is never flagged. */
  sourceText: string;
}

export function verifyDraft(input: VerifyInput): Violation[] {
  const violations: Violation[] = [];
  const { draft } = input;

  const allowedNumbers = new Set(input.allowed.map((citation) => normalise(citation.number).replace(/\s+/g, '')));
  const draftText = [draft.subjectBody, draft.legalArticles, draft.requestsBody]
    .concat(draft.defenses.map((defense) => `${defense.legalBasis} ${defense.explanation}`))
    .join('\n');

  for (const number of uniqueMatches(draftText, ARTICLE)) {
    const clean = number.replace(/\s+/g, '');
    if (!allowedNumbers.has(clean)) {
      violations.push({
        code: 'citation_not_retrieved',
        ar: 'مادة غير مسترجعة',
        detail: `المادة ${number} ليست من المواد المسترجعة لهذه الوقائع`,
      });
    }
  }

  const source = normalise(input.sourceText);
  // A law's own number (58/1937) has exactly the shape of a case number, so the corpus's instrument
  // keys are never read as case numbers.
  const lawKeys = new Set(codesInCorpus().map((code) => normalise(code).replace(/\s+/g, '')));
  const allowedCaseNumbers = new Set(input.caseNumbers.map((value) => normalise(value).replace(/\s+/g, '')));
  for (const value of uniqueMatches(draftText, CASE_NO)) {
    const clean = value.replace(/\s+/g, '');
    if (lawKeys.has(clean)) continue;
    if (!allowedCaseNumbers.has(clean) && !source.includes(clean)) {
      violations.push({
        code: 'invented_case_number',
        ar: 'رقم غير موجود في المدخلات',
        detail: `الرقم ${value} لم يرد في الوقائع أو بيانات القضية`,
      });
    }
  }

  const allowedDates = new Set(input.dates.map((value) => normalise(value).replace(/\s+/g, '')));
  for (const value of uniqueMatches(draftText, DATE)) {
    const clean = value.replace(/\s+/g, '');
    if (!allowedDates.has(clean) && !source.includes(clean)) {
      violations.push({
        code: 'invented_date',
        ar: 'تاريخ غير موجود في المدخلات',
        detail: `التاريخ ${value} لم يرد في الوقائع`,
      });
    }
  }

  if (input.gender === 'female') {
    const masculine = /(^|\s)الطالب(\s|$|،|\.)/;
    if (masculine.test(normalise(draft.subjectBody))) {
      violations.push({
        code: 'gender_mismatch',
        ar: 'صيغة الجنس',
        detail: 'الطالبة مؤنث، وجاء في المتن صيغة «الطالب»',
      });
    }
  }

  if (normalise(draft.subjectBody).trim().length < 120) {
    violations.push({ code: 'empty_subject', ar: 'متن ناقص', detail: 'متن الموضوع أقصر من أن يصلح عريضة' });
  }
  if (normalise(draft.requestsBody).trim().length < 20) {
    violations.push({ code: 'empty_requests', ar: 'طلبات ناقصة', detail: 'لا توجد طلبات ختامية' });
  }

  return violations;
}

/** The repair instruction sent back to the model with its own violations. */
export function repairInstruction(violations: Violation[]): string {
  return [
    'المسودة السابقة خالفت القواعد الآتية. أعد كتابة النتيجة كاملة بصيغة JSON بنفس المخطط، مصححة:',
    ...violations.map((violation, index) => `${index + 1}) ${violation.ar}: ${violation.detail}`),
    'لا تستشهد بأي مادة ليست في قائمة المواد المتاحة أعلاه، ولا تكتب رقماً أو تاريخاً غير موجود في الوقائع، واستخدم نقاطاً (......) للمجهول.',
  ].join('\n');
}
