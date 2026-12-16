import fs from 'node:fs';
import { diff } from './canonical.mjs';
const [aPath, bPath] = process.argv.slice(2);
const a = JSON.parse(fs.readFileSync(aPath, 'utf8'));
const b = JSON.parse(fs.readFileSync(bPath, 'utf8'));
const out = [];
for (let i = 0; i < Math.max(a.steps.length, b.steps.length); i++) {
  const sa = a.steps[i], sb = b.steps[i];
  if (!sa || !sb) { out.push({ step: (sa || sb).step, differences: ['step missing on one side'] }); continue; }
  const diffs = diff(sa.store, sb.store);
  const statusDiffs = JSON.stringify(sa.responses) === JSON.stringify(sb.responses) ? [] : [{ a: sa.responses, b: sb.responses }];
  if (diffs.length || statusDiffs.length) out.push({ step: sa.step, differences: diffs.slice(0, 12), total: diffs.length, responses: statusDiffs });
}
console.log(JSON.stringify({ stepsCompared: Math.max(a.steps.length, b.steps.length), differingSteps: out.length, out }, null, 2));
