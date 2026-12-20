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
import { snippet } from './corpus';
import { ISSUE_BY_ID } from './lexicon';
import { DEADLINE_FAMILIES } from './deadlines';
import type { DeadlineFamily } from './deadlines';
import { deadlineTopic } from './deadlineReply';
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
  inForce?: boolean;
  commencement?: string;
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
  deadlineQuestion: boolean;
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

/** المسار الفعلي للموسوعة لو موجود، من غير ما يبني الفهرس ومن غير ما يرمي. */
export function corpusFileIfPresent(): string | null {
  for (const candidate of corpusCandidates()) {
    try {
      if (existsSync(candidate)) return candidate;
    } catch {
      /* مسار مش مقروء: نكمّل */
    }
  }
  return null;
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
  let packed: PackedCorpus;
  try {
    packed = JSON.parse(gunzipSync(raw).toString('utf8')) as PackedCorpus;
  } catch {
    throw new Error('corpus: الملف المضغوط تالف أو محتواه مش JSON صحيح.');
  }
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


/** The one call the app and the phone both make. */
export function searchLegalCorpus(
  question: string,
  options: { limit?: number; kinds?: DocumentKind[]; minTerms?: number } = {}
): AssistantSearchResult {
  const started = Date.now();
  const terms = questionTerms(question);
  const topic = deadlineTopic(question);
  const empty: AssistantSearchResult = {
    found: false,
    deadlineQuestion: topic.intent,
    deadlines: [],
    notes: [],
    question,
    terms,
    articles: [],
    library: [],
    all: [],
    tookMs: 0,
  };
  if (topic.intent) {
    const deadlines = matchDeadlines(question);
    return {
      ...empty, found: deadlines.length > 0, deadlines,
      notes: deadlines.length ? [] : unverifiedNotes(question), tookMs: Date.now() - started,
    };
  }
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
    // Never return the deferred code or held deadline articles as ordinary reference hits.
    if (hit.inForce === false || hit.law === '174/2025' || (hit.law === '150/1950' && ['398', '406', '409'].includes(hit.number)) ||
      (hit.law === '1/2000' && hit.number === '63')) continue;
    const key = `${hit.law}/${hit.number}`;
    if (seen.has(key)) continue;
    seen.add(key);
    merged.push(hit);
    if (merged.length >= DEFAULT_LIMITS.article) break;
  }
  const cleaned = merged.map((hit) => ({
    ...hit,
    citation: /^[0-9\u0660-\u0669]/.test(hit.number) ? hit.citation : hit.lawTitle || hit.citation,
  }));

  const cap = options.limit ?? 12;
  const all = [...cleaned, ...library].slice(0, cap);

  return {
    found: all.length > 0, deadlineQuestion: false, deadlines: [], notes: [],
    question, terms, articles: cleaned, library, all, tookMs: Date.now() - started,
  };
}

// The packed family may be more recent, but changing its law or article cannot bypass this gate.
export function matchDeadlines(question: string): DeadlineHit[] {
  const { intent, id, hold } = deadlineTopic(question);
  if (!intent || hold || !id) return [];
  const endorsed = DEADLINE_FAMILIES.find((family) => family.id === id && family.branch !== 'criminal');
  if (!endorsed) return [];
  const { documents, deadlines } = load();
  const family = deadlines?.length
    ? deadlines.find((item) => item.id === id && item.article.code === endorsed.article.code &&
      item.article.number === endorsed.article.number)
    : endorsed;
  if (!family) return [];
  const doc = documents.find((item) => item.kind === 'article' && item.law === endorsed.article.code &&
    item.number === endorsed.article.number && item.inForce !== false && item.text.trim());
  if (!doc) return [];
  return [{ ...endorsed, citation: doc.citation, articleText: doc.text, verified: Boolean(doc.verified) }];
}

export function unverifiedNotes(question: string): string[] {
  const { intent, hold } = deadlineTopic(question);
  if (!intent) return [];
  // These notes must not display the held numbers as alternative filing deadlines.
  if (hold === 'criminal') return [
    'مواعيد الإجراءات الجنائية لسه قيد المراجعة. القانون 160 لسنة 2026 أجّل بدء العمل بالقانون 174 لسنة 2025 إلى أول أكتوبر 2027. ما ينفعش أطبّق نصوصه قبل سريانها، ولا أؤكد ميعادًا من القانون السابق قبل مراجعة النص وتعديلاته والقواعد الانتقالية.',
  ];
  if (hold === 'personal') return ['المادة 63 من القانون 1 لسنة 2000 بتتكلم عن التنفيذ وتحديد جلسة بعد إيداع الطعن. ما بتحددش مدة تقديم الطعن بالنقض.'];
  if (hold === 'civil-objection') return ['ما لقيتش في قانون المرافعات نصًّا يسند ميعاد المعارضة في الحكم الغيابي المدني.'];
  if (hold === 'labour-appeal') return ['ما لقيتش في النصوص اللي راجعتها سند كافي لميعاد الاستئناف أو النقض في المواد العمالية.'];
  if (hold === 'labour-referral') return ['ما لقيتش في النصوص اللي راجعتها سند كافي لميعاد إحالة النزاع العمالي أو تحديد أول جلسة.'];
  return [];
}

export function evidenceLines(result: AssistantSearchResult, maxChars = 1200): string[] {
  const deadlineLines = result.deadlines.map(
    (hit, index) =>
      `[ميعاد ${index + 1}] ${hit.ar} — ${hit.citation}\n` +
      `   النص: ${hit.articleText}`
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

export interface LibraryDocument {
  id: string;
  kind: DocumentKind;
  branch: string;
  title: string;
  citation: string;
  law: string;
  lawTitle: string;
  number: string;
  source: string;
  verified: boolean;
  text: string;
}

function documentTitle(doc: CorpusDocument): string {
  if (doc.kind === 'article') return doc.citation;
  return doc.lawTitle || doc.citation;
}

/** فهرس المكتبة: مستندات فعليه من نفس اللي المساعد بيقرأ منه، بصفحات. */
export function listLibraryDocuments(options: {
  kinds?: DocumentKind[];
  branches?: string[];
  offset?: number;
  limit?: number;
} = {}): { total: number; offset: number; limit: number; documents: LibraryDocument[] } {
  const { documents } = load();
  const kinds = options.kinds && options.kinds.length ? new Set(options.kinds) : null;
  const branches = options.branches && options.branches.length ? new Set(options.branches) : null;
  const offset = Math.max(0, Number(options.offset) || 0);
  const limit = Math.max(1, Math.min(100, Number(options.limit) || 30));

  const matched = documents.filter((doc) => {
    if (kinds && !kinds.has(doc.kind)) return false;
    if (branches && !branches.has(doc.branch)) return false;
    return true;
  });

  return {
    total: matched.length,
    offset,
    limit,
    documents: matched.slice(offset, offset + limit).map((doc) => ({
      id: doc.id,
      kind: doc.kind,
      branch: doc.branch,
      title: documentTitle(doc),
      citation: doc.citation,
      law: doc.law,
      lawTitle: doc.lawTitle,
      number: doc.number,
      source: doc.source,
      verified: doc.verified,
      text: doc.text,
    })),
  };
}

/** المستند كامل بالمعرّف، لفتحه في المكتبة. */
export function getLibraryDocument(id: string): LibraryDocument | undefined {
  const { documents } = load();
  const doc = documents.find((entry) => entry.id === id);
  if (!doc) return undefined;
  return {
    id: doc.id,
    kind: doc.kind,
    branch: doc.branch,
    title: documentTitle(doc),
    citation: doc.citation,
    law: doc.law,
    lawTitle: doc.lawTitle,
    number: doc.number,
    source: doc.source,
    verified: doc.verified,
    text: doc.text,
  };
}

/** توزيع المستندات على الفروع والأنواع، عشان المكتبات تعرض أرقام حقيقية. */
export function libraryInventory(): Array<{ kind: DocumentKind; branch: string; count: number }> {
  const { documents } = load();
  const map = new Map<string, { kind: DocumentKind; branch: string; count: number }>();
  for (const doc of documents) {
    const key = `${doc.kind}|${doc.branch}`;
    const row = map.get(key);
    if (row) row.count += 1;
    else map.set(key, { kind: doc.kind, branch: doc.branch, count: 1 });
  }
  return Array.from(map.values()).sort((a, b) => b.count - a.count);
}
