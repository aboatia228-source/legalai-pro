/**
 * مكتبة المرجع اللي بتتدمج جوه التطبيق نفسه.
 *
 * المستندات بتتحمّل من ملف مدمج في حزمة التطبيق (public/data/library-corpus.json.gz)،
 * وبتتفك في الجهاز نفسه. مفيش شبكة، ومفيش لينك خارجي للنص.
 */

import { normalise, tokenise } from './normalise';

export interface LibraryDoc {
  id: string;
  kind: 'defence' | 'memo' | 'pleading' | 'contract' | string;
  branch: string;
  law: string;
  lawTitle: string;
  number: string;
  citation: string;
  verified: boolean;
  source: string;
  text: string;
}

let cache: LibraryDoc[] | null = null;
let loading: Promise<LibraryDoc[]> | null = null;

function assetUrls(): string[] {
  const base = (import.meta as any).env?.BASE_URL || '/';
  const root = base.replace(/\/$/, '');
  // أندرويد بيفك ضغط أي ملف امتداده .gz وقت التغليف وبيشيل الامتداد نفسه،
  // فالتليفون بيلاقي الكوربس باسم library-corpus.json والمتصفح/الديسكتوب
  // بيلاقيه library-corpus.json.gz. بنجرب الاتنين، والقارئ بيفك الضغط لو
  // البايتات مضغوطة أصلًا.
  return [`${root}/data/library-corpus.json.gz`, `${root}/data/library-corpus.json`];
}

/** تحميل وفك ضغط الكوربس المدمج مرة واحدة. */
export function loadLibrary(): Promise<LibraryDoc[]> {
  if (cache) return Promise.resolve(cache);
  if (loading) return loading;
  loading = (async () => {
    let response: Response | null = null;
    let lastError = '';
    for (const url of assetUrls()) {
      try {
        const attempt = await fetch(url);
        if (attempt.ok) {
          response = attempt;
          break;
        }
        lastError = `HTTP ${attempt.status} ${url}`;
      } catch (err: any) {
        lastError = `${String(err?.message || err)} ${url}`;
      }
    }
    if (!response) throw new Error(`library corpus: ${lastError || 'not found'}`);
    const bytes = new Uint8Array(await response.arrayBuffer());
    let text: string;
    // السيرفر ممكن يبعت الملف مضغوط وممكن يبعت محتواه بعد فك الضغط (Content-Encoding).
    // بنفك الضغط بس لو البايتات فعلاً gzip، وإلا بنقراها نص على طول.
    const isGzip = bytes.length > 2 && bytes[0] === 0x1f && bytes[1] === 0x8b;
    if (!isGzip) {
      text = new TextDecoder('utf-8').decode(bytes);
    } else if (typeof DecompressionStream === 'function') {
      const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
      text = await new Response(stream).text();
    } else {
      throw new Error('library corpus: decompression not supported on this device');
    }
    let parsed: { documents?: LibraryDoc[] };
    try {
      parsed = JSON.parse(text) as { documents?: LibraryDoc[] };
    } catch {
      throw new Error('library corpus: محتوى الملف مش JSON صحيح.');
    }
    cache = Array.isArray(parsed.documents) ? parsed.documents : [];
    return cache;
  })();
  return loading;
}

export interface LibraryPage {
  total: number;
  offset: number;
  documents: LibraryDoc[];
  counts: Record<string, number>;
}

function matches(doc: LibraryDoc, branches: string[], kinds: string[]): boolean {
  if (branches.length && !branches.includes(doc.branch)) return false;
  if (kinds.length && !kinds.includes(doc.kind)) return false;
  return true;
}

export async function listDocuments(options: {
  branches?: string[];
  kinds?: string[];
  offset?: number;
  limit?: number;
} = {}): Promise<LibraryPage> {
  const docs = await loadLibrary();
  const branches = options.branches || [];
  const kinds = options.kinds || [];
  const offset = Math.max(0, options.offset || 0);
  const limit = Math.max(1, Math.min(100, options.limit || 30));
  const filtered = docs.filter((doc) => matches(doc, branches, kinds));
  const counts: Record<string, number> = {};
  for (const doc of docs) counts[`${doc.kind}|${doc.branch}`] = (counts[`${doc.kind}|${doc.branch}`] || 0) + 1;
  return { total: filtered.length, offset, documents: filtered.slice(offset, offset + limit), counts };
}

export async function getDocument(id: string): Promise<LibraryDoc | undefined> {
  const docs = await loadLibrary();
  return docs.find((doc) => doc.id === id);
}

/** بحث داخل مكتبة: ترتيب بالكلمات المطابقة، من غير أي اتصال. */
export async function searchInLibrary(
  query: string,
  options: { branches?: string[]; kinds?: string[]; limit?: number } = {}
): Promise<Array<LibraryDoc & { score: number; snippet: string }>> {
  const terms = tokenise(query);
  if (!terms.length) return [];
  const docs = await loadLibrary();
  const branches = options.branches || [];
  const kinds = options.kinds || [];
  const limit = Math.max(1, Math.min(50, options.limit || 20));
  const scored: Array<LibraryDoc & { score: number; snippet: string }> = [];

  for (const doc of docs) {
    if (!matches(doc, branches, kinds)) continue;
    const haystack = normalise(`${doc.citation} ${doc.lawTitle} ${doc.text}`);
    let matched = 0;
    for (const term of terms) if (haystack.includes(normalise(term))) matched += 1;
    if (!matched) continue;
    const at = haystack.indexOf(normalise(terms[0]));
    const start = at > 90 ? at - 90 : 0;
    scored.push({
      ...doc,
      score: matched,
      snippet: (start ? '…' : '') + doc.text.slice(start, start + 240) + '…',
    });
  }

  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, limit);
}

export async function libraryCounts(): Promise<Record<string, number>> {
  const page = await listDocuments({ limit: 1 });
  return page.counts;
}
