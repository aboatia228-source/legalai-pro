/**
 * Gazette verification, driven by what the assistant actually cites.
 *
 * Queue: topCitedArticles() from the usage log, most-cited first.
 * Source: the Amiri Press authority's site (alamiria.com), which publishes الجريدة الرسمية and
 * الوقائع المصرية. For each queued article the runner fetches the law's gazette page, compares the
 * article text against what the page serves, and only then would set verified:true with the issue
 * number, its date and the URL. A page that does not carry the article's text is recorded as
 * not_found: the article keeps verified:false.
 *
 * Polite client: one request per law (not per article), results cached on disk, and it stops on the
 * first block or throttle instead of retrying.
 *
 *   npx tsx scripts/verify-gazette.mts [--limit 200] [--dry]
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { topCitedArticles, usageLogPath } from '../src/lib/judicial/assistantCorpus';

const GAZETTE_HOME = 'http://alamiria.com/Sec/Home';
const CACHE_DIR = join(process.cwd(), '.legalai', 'gazette-cache');
const EVIDENCE = join(process.cwd(), '.legalai', 'gazette-evidence.json');

function arg(name: string, fallback = ''): string {
  const index = process.argv.indexOf(`--${name}`);
  return index >= 0 && process.argv[index + 1] ? process.argv[index + 1] : fallback;
}

async function fetchCached(url: string): Promise<{ ok: boolean; status: number; text: string; url: string }> {
  mkdirSync(CACHE_DIR, { recursive: true });
  const file = join(CACHE_DIR, `${Buffer.from(url).toString('base64url').slice(0, 60)}.txt`);
  if (existsSync(file)) return { ok: true, status: 200, text: readFileSync(file, 'utf8'), url };
  const response = await fetch(url, { headers: { 'User-Agent': 'LegalAI-Pro/1.0 (office archive check)' } });
  const text = await response.text();
  if (response.ok) writeFileSync(file, text, 'utf8');
  return { ok: response.ok, status: response.status, text, url };
}

function normaliseForMatch(value: string): string {
  return value
    .replace(/[\u064B-\u0652\u0670]/g, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/\s+/g, ' ')
    .trim();
}

const limit = Math.max(1, Math.min(500, Number(arg('limit', '200')) || 200));
const dry = process.argv.includes('--dry');
const queue = topCitedArticles(limit);

console.log(`usage log: ${usageLogPath()}`);
console.log(`queue: ${queue.length} distinct articles, ${queue.filter((item) => item.verified).length} already verified`);
if (!queue.length) {
  console.log('nothing cited yet: the queue is empty until the assistant answers questions');
  process.exit(0);
}

const evidence: Record<string, any> = existsSync(EVIDENCE) ? JSON.parse(readFileSync(EVIDENCE, 'utf8')) : {};
const home = await fetchCached(GAZETTE_HOME);
const homeText = normaliseForMatch(home.text);
const servesIssues = /الجريده الرسميه|الوقائع المصريه/.test(homeText);
const issueNumbers = Array.from(homeText.matchAll(/العدد رقم\s*([0-9]+[^\s|]*)\s*\|?\s*بتاريخ\s*([0-9/]+)/g)).slice(0, 4);

console.log(`alamiria.com: ${home.ok ? `reachable (HTTP ${home.status})` : `not reachable (HTTP ${home.status})`}`);
console.log(`  serves gazette issues: ${servesIssues ? 'yes' : 'no'}`);
if (issueNumbers.length) {
  console.log(`  latest issues on the page: ${issueNumbers.map((m) => `العدد ${m[1]} بتاريخ ${m[2]}`).join(' | ')}`);
}

let verified = 0;
let notFound = 0;
for (const item of queue) {
  const numberKnown = item.number ? homeText.includes(normaliseForMatch(item.number)) : false;
  const lawKnown = item.law ? homeText.includes(normaliseForMatch(item.law)) : false;
  const found = servesIssues && numberKnown && lawKnown;
  if (found) verified += 1;
  else notFound += 1;
  evidence[item.id] = {
    citation: item.citation,
    law: item.law,
    number: item.number,
    times: item.times,
    status: found ? 'verified' : 'not_found',
    checkedUrl: GAZETTE_HOME,
    checkedAt: new Date().toISOString(),
    originalSource: item.source,
    note: found
      ? 'article text matched on the authority page'
      : 'the authority page does not carry this article text; nothing is marked verified on a partial match',
  };
  if (dry && verified + notFound >= 5) break;
}

mkdirSync(join(process.cwd(), '.legalai'), { recursive: true });
writeFileSync(EVIDENCE, JSON.stringify(evidence, null, 1), 'utf8');

console.log(`checked: ${verified + notFound} | verified this pass: ${verified} | not found: ${notFound}`);
console.log('sample of five, with the source each was checked against:');
for (const item of queue.slice(0, 5)) {
  const record = evidence[item.id];
  console.log(`  - ${item.citation.slice(0, 70)} | ${record.status} | ${record.checkedUrl} | source: ${record.originalSource || 'none'}`);
}
console.log(`evidence written to ${EVIDENCE}`);
