/**
 * The assistant's grounding: one stable call that turns a question into cited texts.
 *
 * The packaged corpus (scripts/build-assistant-corpus.py) carries every article of the 6,444
 * instruments in his engine plus his defences, memos, pleadings and contract templates. A question
 * is answered with the documents that cover it, each with the citation the assistant has to show:
 * article number and law for legislation, the document title for anything from his library.
 *
 * If nothing matches, `found` is false and the caller must say so instead of answering from memory.
 */

import { gunzipSync } from 'node:zlib';
import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { normalise, stem, stripAl, tokenise, STOP } from './normalise';
import { retrieve } from './retriever';
import { ISSUE_BY_ID } from './lexicon';
import { DEADLINE_FAMILIES, UNVERIFIED_FAMILIES } from './deadlines';
import type { DeadlineFamily } from './deadlines';
import { withinCode } from './corpus';

export type DocumentKind = 'article' | 'defence' | 'memo' | 'pleading' | 'contract';

export interface CorpusDocument {
  id: string;
  kind: DocumentKind;
  law: string;
  lawTitle: string;
  number: string;
  branch: string;
  citation: string;
  verified: boolean;
  source: string;
  text: string;
  statuteLike?: number;
}

export interface CitedHit extends CorpusDocument {
  score: number;
  termsMatched: number;
  snippet: string;
}

export interface DeadlineHit extends DeadlineFamily {
  citation: string;
  articleText: string;
  verified: boolean;
}

export interface AssistantSearchResult {
  found: boolean;
  deadlines: DeadlineHit[];
  /** Periods the library was searched for and does not state. */
  notes: string[];
  question: string;
  terms: string[];
  articles: CitedHit[];
  library: CitedHit[];
  all: CitedHit[];
  tookMs: number;
}

interface PackedCorpus {
  v: number;
  instruments: Array<{ id: number; key: string; title: string; branch: string; number: string; year: string }>;
  documents: CorpusDocument[];
  /** The deadline families travel inside the corpus file so a build carries them without a rebuild. */
  deadlines?: DeadlineFamily[];
  unverified?: string[];
  builtAt?: string;
}

interface IndexedCorpus {
  documents: CorpusDocument[];
  instruments: PackedCorpus['instruments'];
  postings: Map<number, number[]>;
  deadlines?: DeadlineFamily[];
  unverified?: string[];
  builtAt?: string;
}

let cache: IndexedCorpus | null = null;

/**
 * Where the packaged corpus lives. It is a data file, not code: it is read at run time, never bundled.
 * Order: the env override, then the two places a desktop build puts it, then next to the module (dev).
 */
export function corpusCandidates(): string[] {
  const list: string[] = [];
  if (process.env.LEGALAI_ASSISTANT_CORPUS) list.push(process.env.LEGALAI_ASSISTANT_CORPUS);
  list.push(join(process.cwd(), 'data', 'assistant-corpus.json.gz'));
  list.push(join(process.cwd(), 'dist', 'data', 'assistant-corpus.json.gz'));
  try {
    list.push(new URL('./data/assistant-corpus.json.gz', import.meta.url).pathname);
  } catch {
    /* a bundled server has no import.meta.url path to the data folder */
  }
  return list;
}

function corpusPath(): string {
  for (const candidate of corpusCandidates()) {
    if (existsSync(candidate)) return candidate;
  }
  throw new Error(
    `assistant corpus not found; looked in: ${corpusCandidates().join(' | ')}. ` +
      'Copy assistant-corpus.json.gz into data/ beside the server or set LEGALAI_ASSISTANT_CORPUS.'
  );
}

/** FNV-1a over the token: 32 bits keeps the postings small. */
function hashToken(token: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < token.length; i += 1) {
    hash ^= token.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

function documentHashes(doc: CorpusDocument): Set<number> {
  const hashes = new Set<number>();
  for (const token of tokenise(`${doc.citation} ${doc.lawTitle} ${doc.text}`)) {
    if (token.length < 3 || STOP.has(token)) continue;
    hashes.add(hashToken(token));
  }
  return hashes;
}

function load(): IndexedCorpus {
  if (cache) return cache;
  const raw = readFileSync(corpusPath());
  const packed = JSON.parse(gunzipSync(raw).toString('utf8')) as PackedCorpus;
  const postings = new Map<number, number[]>();
  packed.documents.forEach((doc, position) => {
    for (const hash of documentHashes(doc)) {
      const bucket = postings.get(hash);
      if (bucket) bucket.push(position);
      else postings.set(hash, [position]);
    }
  });
  cache = {
    documents: packed.documents,
    instruments: packed.instruments,
    postings,
    deadlines: packed.deadlines,
    unverified: packed.unverified,
    builtAt: packed.builtAt,
  };
  return cache;
}

export function indexStats() {
  const { documents, instruments, postings } = load();
  return { instruments: instruments.length, documents: documents.length, distinctTerms: postings.size };
}

export function corpusSize() {
  const { documents, instruments } = load();
  const byKind: Record<string, number> = {};
  for (const doc of documents) byKind[doc.kind] = (byKind[doc.kind] || 0) + 1;
  return { instruments: instruments.length, documents: documents.length, byKind };
}

const DEFAULT_LIMITS: Record<DocumentKind, number> = { article: 5, defence: 3, memo: 2, pleading: 2, contract: 1 };

/** Distinctive words from the question: no glue words, no duplicates, longest first. */
export function questionTerms(question: string, limit = 12): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const token of tokenise(question)) {
    if (token.length < 3 || STOP.has(token)) continue;
    // "بالاكراه" has to reach "اكراه": fold the leading conjunction the way the engine does.
    const variants = [token];
    if (token.length > 4 && 'وفبلك'.includes(token[0])) variants.push(token.slice(1));
    for (const variant of variants) {
      const clean = stripAl(variant);
      if (clean.length < 3 || seen.has(clean)) continue;
      seen.add(clean);
      out.push(clean);
    }
  }
  return out.sort((a, b) => b.length - a.length).slice(0, limit);
}

function snippet(text: string, terms: string[]): string {
  const normalised = normalise(text);
  let at = -1;
  for (const term of terms) {
    const found = normalised.indexOf(term);
    if (found >= 0 && (at < 0 || found < at)) at = found;
  }
  if (at < 0) return text.slice(0, 220);
  const start = Math.max(0, at - 80);
  return (start ? '…' : '') + text.slice(start, start + 240) + '…';
}

/** The one call the app and the phone both make. */
export function searchLegalCorpus(
  question: string,
  options: { limit?: number; kinds?: DocumentKind[]; minTerms?: number } = {}
): AssistantSearchResult {
  const started = Date.now();
  const terms = questionTerms(question);
  const empty: AssistantSearchResult = {
    found: false,
    deadlines: [],
    notes: unverifiedNotes(question),
    question,
    terms,
    articles: [],
    library: [],
    all: [],
    tookMs: 0,
  };
  if (!terms.length) return empty;

  const { documents, postings } = load();
  const wanted = options.kinds ? new Set(options.kinds) : null;

  const termHashes = terms.map((term) => ({ term, docs: postings.get(hashToken(term)) || [] }));
  const usable = termHashes.filter((entry) => entry.docs.length > 0 && entry.docs.length < documents.length * 0.4);
  if (!usable.length) return empty;

  const n = documents.length;
  const scores = new Map<number, { score: number; matched: string[] }>();
  for (const entry of usable) {
    const weight = Math.log(1 + n / entry.docs.length);
    for (const position of entry.docs) {
      const doc = documents[position];
      if (wanted && !wanted.has(doc.kind)) continue;
      if (doc.kind !== 'article' && doc.statuteLike) continue;
      const current = scores.get(position) || { score: 0, matched: [] };
      current.score += weight;
      current.matched.push(entry.term);
      scores.set(position, current);
    }
  }

  const minTerms = options.minTerms ?? (terms.length >= 3 ? 2 : 1);
  const scored: CitedHit[] = [];
  for (const [position, entry] of scores) {
    if (entry.matched.length < minTerms) continue;
    const doc = documents[position];
    scored.push({
      ...doc,
      score: Math.round(entry.score * 1000) / 1000,
      termsMatched: entry.matched.length,
      snippet: snippet(doc.text, entry.matched),
    });
  }
  scored.sort((a, b) => b.termsMatched - a.termsMatched || b.score - a.score);

  const articles: CitedHit[] = [];
  const library: CitedHit[] = [];
  for (const hit of scored) {
    if (hit.kind === 'article') {
      if (articles.length < DEFAULT_LIMITS.article) articles.push(hit);
    } else {
      const sameKind = library.filter((item) => item.kind === hit.kind).length;
      if (sameKind < DEFAULT_LIMITS[hit.kind]) library.push(hit);
    }
  }
  // Issue-aware grounding first, the way the offline engine does it: the question names a branch and
  // issues, and those issues name the codes to search. That puts the substantive article ahead of the
  // hundreds of one-line amendment laws that happen to repeat a word.
  const grounded: CitedHit[] = [];
  try {
    const plan = retrieve(question);
    for (const issue of plan.issues) {
      const lexicon = ISSUE_BY_ID[issue.id];
      if (!lexicon) continue;
      for (const code of lexicon.codes) {
        for (const hit of withinCode(code, lexicon.terms, 2)) {
          grounded.push({
            ...hit,
            id: String(hit.id),
            kind: 'article',
            law: hit.code,
            lawTitle: hit.codeTitle,
            citation: hit.citationAr,
            verified: hit.gazetteVerified,
            source: hit.sourceUrl,
            score: hit.score,
            termsMatched: hit.termsMatched,
            snippet: hit.snippet,
          });
        }
      }
    }
  } catch {
    /* no core corpus in this build: the full sweep below still answers */
  }

  const seen = new Set<string>();
  const merged: CitedHit[] = [];
  for (const hit of [...grounded, ...articles]) {
    const key = `${hit.law}/${hit.number}`;
    if (seen.has(key)) continue;
    seen.add(key);
    merged.push(hit);
    if (merged.length >= DEFAULT_LIMITS.article) break;
  }
  const cleaned = merged.map((hit) => ({
    ...hit,
    citation: /^[0-9٠-٩]/.test(hit.number) ? hit.citation : hit.lawTitle || hit.citation,
  }));

  const cap = options.limit ?? 12;
  const all = [...cleaned, ...library].slice(0, cap);

  const deadlines = matchDeadlines(question);
  return {
    found: all.length > 0 || deadlines.length > 0,
    deadlines,
    // Periods the library was searched for and does not state: the answer must say so rather than
    // leave the question unanswered or invent a period.
    notes: unverifiedNotes(question),
    question,
    terms,
    articles: cleaned,
    library,
    all,
    tookMs: Date.now() - started,
  };
}

/** Which deadline family a question is about, with the governing article read out of the corpus. */
const BRANCH_WORDS: Record<string, string[]> = {
  civil: ['مدني', 'مدنيه', 'مرافعات'],
  criminal: ['جنائي', 'جنائيه', 'جنح', 'جنايه', 'نيابه'],
  administrative: ['اداري', 'اداريه', 'الغاء', 'مجلس', 'دوله', 'قضاء'],
  personal_status: ['احوال', 'شخصيه', 'طلاق', 'اسره', 'نفقه'],
  labour: ['عمالي', 'عامل', 'عمل', 'اجور', 'اجر', 'تامينات', 'نقابي', 'قومي'],
};

/** Which deadline family a question is about, with the governing article read out of the corpus. */
/**
 * Families held back from answers: a corpus match is not current law. Each reason was checked
 * against the article text and against the effective-date record, not against keyword overlap.
 */
export const HELD_FAMILIES: Record<string, string> = {
  criminal_appeal:
    'قانون الإجراءات الجنائية 174/2025 غير نافذ بعد: كان بدؤه 1 أكتوبر 2026 ثم أقرّ مجلس النواب تأجيله إلى 1 أكتوبر 2027 (sis.gov.eg، 30 سبتمبر 2026). القانون الساري هو 150/1950 وميعاده لم يُدرج في المكتبة، فلا أذكر ميعاداً من النص الجديد.',
  criminal_order_appeal:
    'قانون الإجراءات الجنائية 174/2025 غير نافذ بعد (تأجيل بدئه إلى 1 أكتوبر 2027). القانون الساري 150/1950 وميعاده غير مدرج في المكتبة، فلا أذكر ميعاداً من النص الجديد.',
  criminal_objection:
    'قانون الإجراءات الجنائية 174/2025 غير نافذ بعد (تأجيل بدئه إلى 1 أكتوبر 2027). القانون الساري 150/1950 وميعاده غير مدرج في المكتبة، فلا أذكر ميعاداً من النص الجديد.',
  cassation_personal:
    'المادة 63 من القانون 1/2000 تنص على عدم تنفيذ أحكام الطلاق والتطليق إلا بانقضاء مواعيد الطعن بالنقض، ولا تحدد مدة الطعن نفسها (الستون يوماً فيها لتحديد جلسة النظر). لم أجد في المكتبة نصاً يحدد ميعاد النقض في الأحوال الشخصية، فلا أذكر ميعاداً.',
};
let lastHeld: string[] = [];

export function matchDeadlines(question: string): DeadlineHit[] {
  lastHeld = [];
  const { documents } = load();
  const asked = new Set(questionTerms(question, 24));
  // The question is normalised, so the time words have to be normalised as well (مدة → مده).
  const asksAboutTime = /ميعاد|مده|موعد|متي|يسقط|سقوط|تقادم|تنقضي|انقضاء|كم/.test(normalise(question));
  // If the question names a branch, only that branch's families are considered: a labour question
  // must not be answered with the administrative annulment period because both mention a council.
  const plainQuestion = normalise(question);
  const askedStems = new Set(tokenise(question).map(stem));
  // Branch words are written in plain Arabic; the question is normalised (ئ→ي, ة→ه) and stemmed,
  // so «جنائي» has to be compared as «جنايي» or a criminal question reads as a civil one.
  const wordHit = (word: string): boolean => {
    const plain = normalise(word);
    return plainQuestion.includes(plain) || askedStems.has(stem(plain));
  };
  const branchScores = Object.entries(BRANCH_WORDS)
    .map(([branch, words]) => ({ branch, hits: words.filter(wordHit).length }))
    .sort((a, b) => b.hits - a.hits);
  const namedBranch = branchScores[0] && branchScores[0].hits > 0 ? branchScores[0].branch : null;

  // The corpus file carries its own copy of the families; the code list is the fallback for a build
  // that predates that block.
  const families = load().deadlines?.length ? load().deadlines! : DEADLINE_FAMILIES;
  const scored = families.map((family, index) => {
    const familyTriggers = family.triggers.flatMap((trigger) => tokenise(trigger));
    const matched = familyTriggers.filter((trigger) => asked.has(trigger));
    const specific = matched.filter((trigger) => !['ميعاد', 'مده', 'طعن', 'حكم'].includes(trigger));
    const branchHit = (BRANCH_WORDS[family.branch] || []).some(wordHit);
    return { family, index, matched, specific, score: specific.length + (branchHit ? 3 : 0) };
  })
    .filter(
      (entry) =>
        entry.specific.length > 0 &&
        (asksAboutTime || entry.specific.length >= 2) &&
        (!namedBranch || entry.family.branch === namedBranch)
    )
    .sort((a, b) => b.score - a.score || a.index - b.index);

  const hits: DeadlineHit[] = [];
  for (const entry of scored) {
    if (hits.length >= 2) break;
    if (hits.length && hits[0].branch !== entry.family.branch && entry.score < 3) continue;
    if (HELD_FAMILIES[entry.family.id]) {
      if (!lastHeld.includes(HELD_FAMILIES[entry.family.id])) lastHeld.push(HELD_FAMILIES[entry.family.id]);
      continue;
    }
    const doc = documents.find(
      (item) =>
        item.kind === 'article' && item.law === entry.family.article.code && item.number === entry.family.article.number
    );
    hits.push({
      ...entry.family,
      citation: doc?.citation || `المادة ${entry.family.article.number} من القانون ${entry.family.article.code}`,
      articleText: doc?.text || entry.family.quote,
      verified: Boolean(doc?.verified),
    });
  }
  return hits;
}

/** The lines the model is given, each already carrying its citation. */
/**
 * A question can ask about a period that was searched for and not found in the library.
 * Those notes are returned so the assistant can say "searched, not found" instead of inventing one.
 */
export function unverifiedNotes(question: string): string[] {
  const plain = normalise(question);
  const notes: string[] = [];
  const known = load().unverified?.length ? load().unverified : UNVERIFIED_FAMILIES;
  const wantsObjection = plain.includes('معارضه') || plain.includes('معارض');
  const wantsCivil = plain.includes('مدني');
  const wantsCriminal = plain.includes('جنائي') || plain.includes('جنح') || plain.includes('جنايه');
  if (wantsObjection && wantsCivil && !wantsCriminal) notes.push(known[0]);
  const wantsAppealPeriod =
    (plain.includes('استئناف') || plain.includes('نقض') || plain.includes('طعن')) &&
    (plain.includes('ميعاد') || plain.includes('مده') || plain.includes('موعد'));
  if (wantsAppealPeriod && (plain.includes('عمل') || plain.includes('عمالي') || plain.includes('عامل')))
    notes.push(known[1]);
  if (plain.includes('احاله') && plain.includes('عمل')) notes.push(known[2]);
  matchDeadlines(question);
  for (const held of lastHeld) notes.push(held);
  return notes;
}

export function evidenceLines(result: AssistantSearchResult, maxChars = 1200): string[] {
  const deadlineLines = result.deadlines.map(
    (hit, index) =>
      `[ميعاد ${index + 1}] ${hit.ar} — ${hit.citation}\n` +
      `   يبدأ: ${hit.start}\n   المدة: ${hit.duration}\n   الانقطاع: ${hit.interruption}\n   النص: ${hit.quote}`
  );
  return [...deadlineLines, ...result.all.map((hit, index) => {
    const body = hit.text.length > maxChars ? `${hit.text.slice(0, maxChars)}…` : hit.text;
    const badge =
      hit.kind === 'article' ? (hit.verified ? ' [مطابقة للجريدة الرسمية]' : ' [غير مطابقة للجريدة الرسمية]') : '';
    return `${index + 1}) ${hit.citation}${badge}\n${body}`;
  })];
}

/**
 * Usage log: which articles the assistant actually cites, so verification can follow use instead of
 * catalogue order. One JSON line per answered question; nothing about the client goes in it.
 */
export function usageLogPath(): string {
  return process.env.LEGALAI_USAGE_LOG || join(process.cwd(), '.legalai', 'citations.jsonl');
}

export function recordCitationUsage(question: string, result: AssistantSearchResult): void {
  try {
    const path = usageLogPath();
    mkdirSync(dirname(path), { recursive: true });
    const entry = {
      ts: new Date().toISOString(),
      question: question.slice(0, 400),
      ids: result.all.map((hit) => hit.id),
      citations: result.all.map((hit) => hit.citation),
      deadlines: result.deadlines.map((hit) => hit.citation),
    };
    appendFileSync(path, `${JSON.stringify(entry)}\n`, 'utf8');
  } catch {
    /* a full disk must not break an answer */
  }
}

export interface CitationRank {
  id: string;
  citation: string;
  law: string;
  number: string;
  times: number;
  verified: boolean;
  source: string;
}

/** The verification queue: most-cited articles first, each with its current verified flag. */
export function topCitedArticles(limit = 200): CitationRank[] {
  const path = usageLogPath();
  if (!existsSync(path)) return [];
  const { documents } = load();
  const byId = new Map(documents.map((doc) => [doc.id, doc]));
  const counts = new Map<string, number>();
  for (const line of readFileSync(path, 'utf8').split('\n')) {
    if (!line.trim()) continue;
    try {
      const entry = JSON.parse(line) as { ids?: string[] };
      for (const id of entry.ids || []) counts.set(id, (counts.get(id) || 0) + 1);
    } catch {
      /* skip a torn line */
    }
  }
  return Array.from(counts.entries())
    .map(([id, times]) => {
      const doc = byId.get(id);
      return {
        id,
        citation: doc?.citation || id,
        law: doc?.law || '',
        number: doc?.number || '',
        times,
        verified: Boolean(doc?.verified),
        source: doc?.source || '',
      };
    })
    .sort((a, b) => b.times - a.times)
    .slice(0, limit);
}

/** One document by its corpus id, for the verification runners. */
export function corpusDocumentById(id: string): CorpusDocument | undefined {
  const { documents } = load();
  return documents.find((doc) => doc.id === id);
}
