/**
 * The grounding step: facts in, the issues they raise and the articles that answer them out.
 *
 * The branch is detected first, then the curated lexicon decides which issues fire and in what
 * order, then each issue's own codes are searched with its own terms. Nothing here calls a model;
 * this is the evidence the drafting step is allowed to cite.
 */

import { ISSUES } from './lexicon';
import type { JudicialBranch, LexiconIssue } from './lexicon';
import { hitsWithPosition, positionMap, tokenise } from './normalise';
import { withinCode } from './corpus';
import type { ScoredArticle } from './corpus';

export const BRANCH_TOKENS: Record<JudicialBranch, string[]> = {
  personal_status: ['احوال شخصيه', 'احوال مدنيه', 'ميراث', 'وصيه', 'وقف', 'خلع', 'نفقه', 'حضانه', 'طلاق', 'اسره', 'مهور', 'نسب', 'ولايه', 'زواج', 'عده', 'طاعه', 'رضاعه', 'ماذون'],
  criminal: ['عقوبات', 'جنائيه', 'جنائي', 'مخدرات', 'تزوير', 'ارهاب', 'جريمه', 'سجون', 'سلاح', 'قتل', 'ضرب', 'سرقه', 'نصب', 'رشوه', 'اختلاس', 'تهديد', 'اتجار', 'مفرقعات', 'بغاء', 'دعاره', 'غش', 'تهريب', 'اختطاف', 'تحرش', 'اصابه', 'حبس', 'غرامه', 'شروع', 'شريك', 'فاعل'],
  administrative: ['ضريبه', 'ضرائب', 'رسوم', 'موظف', 'معاش', 'تامينات', 'اداري', 'اداريه', 'جامعه', 'انتخاب', 'محافظ', 'وزاره', 'هيئه', 'رقابه', 'دستور', 'بلديه', 'حكومه', 'دوله', 'قضاء', 'قرار اداري', 'الغاء قرار', 'تعويض عن ضرر'],
  labour: ['عمل', 'عامل', 'عمال', 'اجور', 'نقابات', 'اجتماعي', 'فصل', 'اجازه', 'اصابه عمل', 'تعويض عمالي'],
  companies_commercial: ['شركات', 'شركه', 'تجاره', 'تجاري', 'تجاريه', 'بنوك', 'بنك', 'شيك', 'افلاس', 'فكريه', 'منافسه', 'اوراق', 'استثمار', 'تمويل', 'تاجر', 'سوق', 'بورصه', 'علامه'],
  property: ['ايجار', 'عقار', 'عقاري', 'عقاريه', 'شهر عقاري', 'تملك', 'اراضي', 'ارض', 'بناء', 'تسجيل', 'بيع', 'شفعه', 'حيازه', 'منفعه', 'ملكيه'],
  civil: ['عقد', 'التزام', 'تعويض', 'فسخ', 'بطلان', 'مدني', 'مدنيه', 'اثبات', 'تنفيذ', 'دين', 'اقراض', 'كفاله', 'رهن', 'مسئوليه'],
};

export interface IssueHit {
  id: string;
  ar: string;
  branch: JudicialBranch;
  hits: string[];
  pos: number | null;
  why: string;
}

export interface RetrievalResult {
  branch: JudicialBranch | null;
  branchHits: Record<string, string[]>;
  issues: IssueHit[];
  articles: ScoredArticle[];
  terms: string[];
}

const MAX_ISSUES = 3;

export function detectBranch(facts: string): { branch: JudicialBranch | null; hits: Record<string, string[]> } {
  const tokens = tokenise(facts);
  const map = positionMap(tokens);
  const scores: Array<{ branch: JudicialBranch; hits: string[]; pos: number }> = [];
  for (const [branch, keys] of Object.entries(BRANCH_TOKENS) as Array<[JudicialBranch, string[]]>) {
    const { hits, pos } = hitsWithPosition(tokens, keys, map);
    if (hits.length && pos !== null) scores.push({ branch, hits, pos });
  }
  if (!scores.length) return { branch: null, hits: {} };
  scores.sort((a, b) => a.pos - b.pos || b.hits.length - a.hits.length || a.branch.localeCompare(b.branch));
  const hits: Record<string, string[]> = {};
  for (const entry of scores) hits[entry.branch] = entry.hits;
  return { branch: scores[0].branch, hits };
}

export function detectIssues(facts: string, branch?: JudicialBranch | null): IssueHit[] {
  const tokens = tokenise(facts);
  const map = positionMap(tokens);
  const found: IssueHit[] = [];
  for (const issue of ISSUES) {
    if (branch && issue.branch !== branch) continue;
    const { hits } = hitsWithPosition(tokens, issue.trig, map);
    if (hits.length < (issue.need || 2)) continue;
    // Order by where the issue's defining term first appears, the way the engine does: the charge
    // raised first leads, rather than whichever issue happens to share an early trigger word.
    const defining = hitsWithPosition(tokens, issue.trig.slice(0, 1), map).pos;
    found.push({ id: issue.id, ar: issue.ar, branch: issue.branch, hits, pos: defining, why: issue.why });
  }
  found.sort((a, b) => (a.pos ?? 1e9) - (b.pos ?? 1e9) || b.hits.length - a.hits.length);
  return found.slice(0, MAX_ISSUES);
}

/** The words the facts are actually about, in order, minus the glue words. */
export function keyTerms(facts: string, limit = 14): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const token of tokenise(facts)) {
    if (seen.has(token) || token.length < 3) continue;
    seen.add(token);
    out.push(token);
  }
  return out.slice(0, limit);
}

function articlesForIssue(issue: LexiconIssue, limit: number): ScoredArticle[] {
  const hits: ScoredArticle[] = [];
  const seen = new Set<string>();
  for (const code of issue.codes) {
    for (const article of withinCode(code, issue.terms, limit)) {
      const key = `${article.code}/${article.number}`;
      if (seen.has(key)) continue;
      seen.add(key);
      hits.push(article);
    }
  }
  hits.sort((a, b) => b.score - a.score);
  return hits.slice(0, limit);
}

export function retrieve(facts: string, options: { branch?: JudicialBranch | null } = {}): RetrievalResult {
  const detected = detectBranch(facts);
  const branch = options.branch || detected.branch;
  const issues = detectIssues(facts, branch);
  const articles: ScoredArticle[] = [];
  const seen = new Set<string>();
  issues.forEach((issue, index) => {
    const lexicon = ISSUES.find((item) => item.id === issue.id);
    if (!lexicon) return;
    const limit = index === 0 ? 5 : 3;
    for (const article of articlesForIssue(lexicon, limit)) {
      const key = `${article.code}/${article.number}`;
      if (seen.has(key)) continue;
      seen.add(key);
      articles.push(article);
    }
  });
  return { branch, branchHits: detected.hits, issues, articles, terms: keyTerms(facts) };
}
