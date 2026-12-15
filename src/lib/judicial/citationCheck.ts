/**
 * Citation coverage: nothing reaches him without its support.
 *
 * The reply is checked against the documents the retriever actually returned. Two failures matter:
 * a citation the library never produced, and a legal claim written with no citation at all. Both are
 * reported to the caller so the route can withhold or mark the answer instead of passing it on.
 */

import { normalise } from './normalise';

const ARTICLE = /الماد(?:ة|ه|تين|تان)\s+([0-9]{1,4}(?:\s*مكرر)?)/g;

/** Sentences that assert law rather than small talk. */
const CLAIM = /(يجوز|لا يجوز|يحق|يلتزم|باطل|صحيح|يسقط|سقوط|مده|ميعاد|واجب|يحظر|يعاقب|يستحق|تنقضي|يلزم)/;

export interface CoverageInput {
  reply: string;
  allowedNumbers: string[];
  allowedCitations: string[];
}

export interface CoverageResult {
  ok: boolean;
  unsupportedCitations: string[];
  uncitedClaims: string[];
  citedCount: number;
}

export function checkCitationCoverage(input: CoverageInput): CoverageResult {
  const reply = input.reply || '';
  const normalisedReply = normalise(reply);
  const allowed = new Set(input.allowedNumbers.map((value) => normalise(value).replace(/\s+/g, '')));

  const unsupportedCitations: string[] = [];
  let citedCount = 0;
  for (const match of normalisedReply.matchAll(new RegExp(ARTICLE.source, 'g'))) {
    const number = (match[1] || '').replace(/\s+/g, '');
    if (!number) continue;
    citedCount += 1;
    if (!allowed.has(number)) unsupportedCitations.push(match[1].trim());
  }

  const sentences = reply
    .split(/(?<=[.!؟\n])\s+/)
    .map((sentence) => sentence.trim())
    .filter(Boolean);

  const uncitedClaims: string[] = [];
  let previousCited = false;
  for (const sentence of sentences) {
    const hasCitation =
      new RegExp(ARTICLE.source).test(sentence) ||
      input.allowedCitations.some((citation) => citation && sentence.includes(citation.slice(0, 24)));
    if (CLAIM.test(sentence) && !hasCitation && !previousCited) {
      uncitedClaims.push(sentence.slice(0, 220));
    }
    previousCited = hasCitation;
  }

  return {
    ok: unsupportedCitations.length === 0 && uncitedClaims.length === 0,
    unsupportedCitations: Array.from(new Set(unsupportedCitations)),
    uncitedClaims,
    citedCount,
  };
}

/** The line the route appends when the answer is not fully backed. */
export function coverageWarning(result: CoverageResult): string {
  if (result.ok) return '';
  const parts: string[] = [];
  if (result.unsupportedCitations.length) {
    parts.push(`مواد لم تُسترجع من المكتبة: ${result.unsupportedCitations.join('، ')}`);
  }
  if (result.uncitedClaims.length) {
    parts.push(`عبارات بلا سند نصي: ${result.uncitedClaims.length}`);
  }
  return `\n\nتنبيه التحقق: ${parts.join(' — ')}. راجع النصوص قبل الاعتماد.`;
}
