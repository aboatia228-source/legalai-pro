#!/usr/bin/env node
/**
 * بوابة: قرار الإقلاع (مخزن المكتب هو المصدر) لازم يفضل متغطي باختبار بيتشغّل.
 * لو الحدس ده اتكسر، الشاشة ترجع تقرا المخزن المحلي ومخزن المكتب يفضل فاضي —
 * وده بالظبط اللي ضيّع ليلة كاملة.
 */
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const testFile = path.join(root, 'scripts/tests/office-bootstrap.test.ts');
// ويندوز ما بيلاقيش `npx` من غير .cmd — كان ده بيخلي البوابة تفشل على الـrunner
// وهي شغالة على الجهاز. بنختار الاسم الصح حسب النظام.
const npx = process.platform === 'win32' ? 'npx.cmd' : 'npx';
const run = spawnSync(npx, ['tsx', testFile], { cwd: root, encoding: 'utf8', shell: process.platform === 'win32' });
if (run.stdout) process.stdout.write(run.stdout);
if (run.stderr) process.stderr.write(run.stderr);
if (run.status !== 0) {
  console.log('FAIL  اختبار قرار الإقلاع');
  process.exit(1);
}
console.log('PASS  قرار الإقلاع: مخزن المكتب هو المصدر، والمحلي بيتقري مرة واحدة بس لو المكتب فاضي');
