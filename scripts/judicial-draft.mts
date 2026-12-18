/**
 * Run the judicial-AI pipeline from the terminal.
 *
 *   npx tsx scripts/judicial-draft.mts --facts facts.txt [--category civil] [--title "صحيفة دعوى"]
 *                                      [--json] [--model]
 *
 * Without --model it uses the grounded composer, which is exactly what the app falls back to when
 * the office hub model is down, so the output here is the worst case he would ever see.
 */

import { readFileSync } from 'node:fs';
import { runJudicialPipeline } from '../src/lib/judicial/pipeline';

function arg(name: string, fallback = ''): string {
  const index = process.argv.indexOf(`--${name}`);
  return index >= 0 && process.argv[index + 1] ? process.argv[index + 1] : fallback;
}

const factsPath = arg('facts');
if (!factsPath) {
  console.error('usage: npx tsx scripts/judicial-draft.mts --facts <file> [--category civil] [--title "..."] [--json]');
  process.exit(1);
}

const facts = readFileSync(factsPath, 'utf8');
const { result, trace } = await runJudicialPipeline({
  mode: 'full_draft',
  facts,
  category: arg('category', ''),
  lawsuitType: arg('title', ''),
  plaintiff: arg('plaintiff', '......'),
  defendant: arg('defendant', '......'),
  plaintiffGender: arg('gender', 'male') === 'female' ? 'female' : 'male',
});

if (process.argv.includes('--json')) {
  console.log(JSON.stringify({ result, trace }, null, 2));
} else {
  console.log(`== ${result.suggestedTitle}`);
  console.log(`-- path: ${trace.path}  (${trace.timingsMs.retrieve} ms retrieve, ${trace.timingsMs.draft} ms draft)`);
  console.log(`-- branch: ${trace.branch}  issues: ${trace.issues.map((i) => i.ar).join(' | ')}`);
  console.log(`-- citations:\n${trace.citations.map((c) => `   ${c.citation}${c.verified ? ' [gazette]' : ''}`).join('\n')}`);
  console.log(`-- violations: ${trace.violations.length}`);
  console.log('\n[المتن]\n' + result.subjectBody);
  console.log('\n[الطلبات]\n' + result.requestsBody);
  console.log('\n[المواد]\n' + result.legalArticles);
  console.log('\n[ملاحظات]\n' + result.refinementNotes.map((note) => `- ${note}`).join('\n'));
}
