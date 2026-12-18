/**
 * The core corpus: the articles of the instruments the issue lexicon points at, shipped with the app.
 *
 * Built from his own engine (scripts/build-judicial-core.py). Nothing is fetched at run time and
 * nothing is invented: every article keeps the text, licence, source URL and gazette-verification
 * flag it had in the engine. Token sets are built lazily per instrument and cached, so the first
 * search in a code pays for that code only.
 */

import rawCorpus from './data/core-articles.json';
import { arabicDigits, normalise, stem, stripAl, tokenise } from './normalise';

interface RawArticle {
  i: number;
  c: string;
  n: string;
  p: string;
  b: string;
  t: string;
  v: number;
  u: string;
}

interface RawCorpus {
  v: number;
  codes: Array<{ key: string; title: string; branch: string; number: string; year: string }>;
  articles: RawArticle[];
}

const corpus = rawCorpus as unknown as RawCorpus;

export interface CoreArticle {
  id: number;
  code: string;
  codeTitle: string;
  number: string;
  part: string;
  branch: string;
  text: string;
  gazetteVerified: boolean;
  sourceUrl: string;
  citationAr: string;
}

export interface ScoredArticle extends CoreArticle {
  score: number;
  termsMatched: number;
  termsTotal: number;
  snippet: string;
}

const codeTitles = new Map<string, string>(corpus.codes.map((c) => [c.key, c.title]));

const byCode = new Map<string, CoreArticle[]>();
for (const row of corpus.articles) {
  const title = codeTitles.get(row.c) || row.c;
  const article: CoreArticle = {
    id: row.i,
    code: row.c,
    codeTitle: title,
    number: row.n,
    part: row.p,
    branch: row.b,
    text: row.t,
    gazetteVerified: row.v === 1,
    sourceUrl: row.u,
    citationAr: `المادة ${arabicDigits(row.n)} من ${title} (قانون ${row.c})`,
  };
  const bucket = byCode.get(row.c);
  if (bucket) bucket.push(article);
  else byCode.set(row.c, [article]);
}

const tokenCache = new Map<string, Array<{ article: CoreArticle; tokens: Set<string>; stems: Set<string> }>>();

function tokenSetsFor(code: string) {
  const cached = tokenCache.get(code);
  if (cached) return cached;
  const built = (byCode.get(code) || []).map((article) => {
    const tokens = new Set(tokenise(article.text));
    const stems = new Set<string>();
    for (const token of tokens) stems.add(stem(token));
    return { article, tokens, stems };
  });
  tokenCache.set(code, built);
  return built;
}

export function codesInCorpus(): string[] {
  return corpus.codes.map((c) => c.key);
}

export function codeTitle(code: string): string {
  return codeTitles.get(code) || code;
}

export function articleCount(code?: string): number {
  return code ? (byCode.get(code) || []).length : corpus.articles.length;
}

export function corpusStats() {
  return {
    codes: corpus.codes.length,
    articles: corpus.articles.length,
    gazetteVerified: corpus.articles.filter((a) => a.v === 1).length,
    branches: Array.from(new Set(corpus.codes.map((c) => c.branch))).sort(),
  };
}

export function snippet(text: string, terms: string[]): string {
  const normalised = normalise(text);
  let at = -1;
  for (const term of terms) {
    const found = normalised.indexOf(term);
    if (found >= 0 && (at < 0 || found < at)) at = found;
  }
  if (at < 0) return text.slice(0, 220);
  const start = Math.max(0, at - 70);
  return (start ? '…' : '') + text.slice(start, start + 220) + '…';
}

/** Articles of one instrument that best cover the given terms, weighted by idf inside that code. */
export function withinCode(code: string, terms: string[], limit = 3): ScoredArticle[] {
  if (code === '174/2025') return []; // Deferred by Law 160/2026; review transition before enabling.
  const cleaned = Array.from(new Set(terms.map((t) => stripAl(normalise(t))).filter((t) => t.length > 2)));
  const sets = tokenSetsFor(code);
  if (!sets.length || !cleaned.length) return [];

  const df = new Map<string, number>();
  for (const term of cleaned) {
    let count = 0;
    for (const entry of sets) if (entry.stems.has(stem(term))) count += 1;
    if (count) df.set(term, count);
  }
  if (!df.size) return [];

  const n = sets.length;
  const scored: ScoredArticle[] = [];
  for (const entry of sets) {
    const matched: string[] = [];
    let score = 0;
    for (const [term, count] of df) {
      if (entry.stems.has(stem(term))) {
        matched.push(term);
        score += Math.log(1 + n / count);
      }
    }
    if (!matched.length) continue;
    scored.push({
      ...entry.article,
      score: Math.round(score * 1000) / 1000,
      termsMatched: matched.length,
      termsTotal: df.size,
      snippet: snippet(entry.article.text, matched),
    });
  }
  scored.sort((a, b) => b.score - a.score || b.termsMatched - a.termsMatched || Number(a.number) - Number(b.number));
  return scored.slice(0, limit);
}

/** One article by number inside a code, for checking a citation the model produced. */
export function findArticle(code: string, number: string): CoreArticle | undefined {
  const wanted = normalise(number).trim();
  return (byCode.get(code) || []).find((a) => normalise(a.number).trim() === wanted);
}

/** كل مواد قانون معيّن، بصفحات، للعرض في المكتبة. */
export function articlesOfCode(code: string, offset = 0, limit = 40): CoreArticle[] {
  const rows = byCode.get(code) || [];
  return rows.slice(offset, offset + limit);
}

/** أرقام مواد القانون اللي إحنا عارفينها، لعرض الفهرس. */
export function hasCode(code: string): boolean {
  return (byCode.get(code) || []).length > 0;
}
