/**
 * Self-test for the judicial-AI pipeline. Run: npx tsx scripts/judicial-selftest.mts
 *
 * It checks the pieces that can silently be wrong: the Arabic folds, branch and issue detection
 * against the offline engine's own answers, the citation verifier, and the three ways the pipeline
 * can finish (model, repaired model, grounded composer).
 */

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { normalise, tokenise } from '../src/lib/judicial/normalise';
import { corpusStats } from '../src/lib/judicial/corpus';
import { detectBranch, retrieve } from '../src/lib/judicial/retriever';
import { runJudicialPipeline } from '../src/lib/judicial/pipeline';
import { verifyDraft } from '../src/lib/judicial/verify';

const ENGINE_FACTS = '/downloads/corpus/engine/facts';
const ENGINE_SAMPLES = '/downloads/corpus/engine/samples';

let passed = 0;
function check(name: string, fn: () => void | Promise<void>) {
  const result = fn();
  if (result instanceof Promise) throw new Error(`use acheck for async: ${name}`);
  passed += 1;
  console.log(`  ok  ${name}`);
}

async function acheck(name: string, fn: () => Promise<void>) {
  await fn();
  passed += 1;
  console.log(`  ok  ${name}`);
}

console.log('normalisation');
check('folds hamza, ta marbuta and diacritics', () => {
  assert.equal(normalise('أَحْمَد'), 'احمد');
  assert.equal(normalise('مَحْكَمَة'), 'محكمه');
  assert.equal(normalise('٢٠٢٦'), '2026');
});
check('drops the leading al only on longer words', () => {
  assert.deepEqual(tokenise('البيع'), ['بيع']);
  assert.deepEqual(tokenise('المال'), ['مال']);
});

console.log('corpus');
const stats = corpusStats();
check('core corpus is the 19 instruments the lexicon points at', () => {
  assert.equal(stats.codes, 19);
  assert.ok(stats.articles > 6000, `articles ${stats.articles}`);
});

console.log('retrieval agrees with the offline engine');
const expected: Record<string, { branch: string; issues: string[] }> = {
  criminal_theft: { branch: 'criminal', issues: ['theft_force', 'self_defence', 'search_null'] },
  civil_sale: { branch: 'civil', issues: ['sale'] },
  labour_dismissal: { branch: 'labour', issues: ['dismissal', 'wages', 'end_service'] },
};
for (const [name, want] of Object.entries(expected)) {
  const caseFacts = readFileSync(`${ENGINE_FACTS}/${name}.txt`, 'utf8');
  check(`${name}: branch ${want.branch}`, () => {
    assert.equal(detectBranch(caseFacts).branch, want.branch);
  });
  check(`${name}: issues ${want.issues.join(', ')}`, () => {
    const ids = retrieve(caseFacts).issues.map((issue) => issue.id);
    for (const id of want.issues) assert.ok(ids.includes(id), `missing ${id} in ${ids.join(',')}`);
  });
  const sample = JSON.parse(readFileSync(`${ENGINE_SAMPLES}/${name}.json`, 'utf8'));
  const engineArticles: string[] = sample.articles.map((a: any) => `${a.instrument_key}/${a.number}`);
  const mine = retrieve(caseFacts).articles.map((article) => `${article.code}/${article.number}`);
  const overlap = mine.filter((key) => engineArticles.includes(key));
  check(`${name}: shares at least two articles with the engine (${overlap.length} of ${mine.length})`, () => {
    assert.ok(overlap.length >= 2, `overlap ${overlap.join(',')} vs engine ${engineArticles.join(',')}`);
  });
}

console.log('verifier');
const facts = readFileSync(`${ENGINE_FACTS}/criminal_theft.txt`, 'utf8');
const retrieval = retrieve(facts);
const allowed = retrieval.articles.map((article) => ({
  code: article.code,
  number: article.number,
  citationAr: article.citationAr,
  gazetteVerified: article.gazetteVerified,
  score: article.score,
}));
const baseDraft = {
  suggestedTitle: 'إنذار',
  marginTitle: 'إنذار',
  subjectBody: 'حيث إن الواقعة ثابتة، وتطبق المادة 315 من قانون العقوبات. ' + 'ن'.repeat(120),
  requestsBody: 'إلزام المعلن إليه بالمطلوب.',
  legalArticles: '',
  defenses: [],
  refinementNotes: [],
};
check('a citation outside the retrieved set is caught', () => {
  const violations = verifyDraft({
    draft: { ...baseDraft, subjectBody: baseDraft.subjectBody + ' والمادة 999 من قانون العقوبات.' },
    allowed,
    caseNumbers: [],
    dates: [],
    gender: 'male',
    sourceText: facts,
  });
  assert.ok(violations.some((violation) => violation.code === 'citation_not_retrieved'));
});
check('a case number nobody typed is caught', () => {
  const violations = verifyDraft({
    draft: { ...baseDraft, subjectBody: baseDraft.subjectBody + ' في القضية رقم 9999/2026.' },
    allowed,
    caseNumbers: [],
    dates: [],
    gender: 'male',
    sourceText: facts,
  });
  assert.ok(violations.some((violation) => violation.code === 'invented_case_number'));
});
check('a clean draft passes', () => {
  const violations = verifyDraft({ draft: baseDraft, allowed, caseNumbers: [], dates: [], gender: 'male', sourceText: facts });
  assert.deepEqual(violations, []);
});

console.log('pipeline');
const goodJson = JSON.stringify({
  ...baseDraft,
  subjectBody: `حيث إن الواقعة ثابتة وتنطبق عليها ${allowed[0]?.citationAr || 'المادة 315'}. ` + 'ن'.repeat(150),
});
await acheck('model path: valid grounded answer is accepted on the first attempt', async () => {
  const { trace, result } = await runJudicialPipeline(
    { mode: 'full_draft', facts, plaintiffGender: 'male' },
    { model: async () => goodJson }
  );
  assert.equal(trace.path, 'model');
  assert.equal(trace.attempts, 1);
  assert.equal(trace.violations.length, 0);
  assert.ok(result.subjectBody.includes('حيث إن'));
});
await acheck('repair path: a fake article triggers one repair, then the composer takes over', async () => {
  const bad = JSON.stringify({ ...baseDraft, subjectBody: baseDraft.subjectBody + ' والمادة 999.' });
  const { trace } = await runJudicialPipeline(
    { mode: 'full_draft', facts, plaintiffGender: 'male' },
    { model: async () => bad, maxRepairs: 1 }
  );
  assert.equal(trace.attempts, 2);
  assert.equal(trace.path, 'composer_after_model');
  assert.equal(trace.violations.length, 0);
});
await acheck('no model: the composer still produces a grounded draft', async () => {
  const { trace, result } = await runJudicialPipeline({ mode: 'full_draft', facts, plaintiffGender: 'male' }, {});
  assert.equal(trace.path, 'composer');
  assert.equal(trace.violations.length, 0);
  assert.ok(result.subjectBody.length > 200);
  assert.ok(allowed.length === 0 || result.subjectBody.includes('المادة'));
});
await acheck('model throws: the composer takes over and the error is kept in the trace', async () => {
  const { trace } = await runJudicialPipeline(
    { mode: 'full_draft', facts, plaintiffGender: 'male' },
    {
      model: async () => {
        throw new Error('office hub offline');
      },
    }
  );
  assert.equal(trace.path, 'composer_after_model');
  assert.equal(trace.modelError, 'office hub offline');
});

console.log(`\n${passed} checks passed`);
