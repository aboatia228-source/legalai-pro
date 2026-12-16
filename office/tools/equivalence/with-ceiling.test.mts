// السقف: عملية معلّقة بتحرر الشاشة بخطأ مسمّى، وعملية سريعة بترجع عادي.
import { withCeiling } from '../../src/lib/withCeiling';
let failures = 0;
const check = (n: string, ok: boolean, d?: unknown) => { if (!ok) failures++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${n}${ok || d === undefined ? '' : '  -> ' + JSON.stringify(d)}`); };

const never = new Promise<string>(() => {});
const started = Date.now();
try {
  await withCeiling(never, 150, 'عملية النسخ الاحتياطي');
  check('a hanging operation rejects', false);
} catch (e) {
  const ms = Date.now() - started;
  check('a hanging operation rejects at the ceiling', ms >= 140 && ms < 900, ms);
  check('and the message names the operation', /النسخ الاحتياطي/.test((e as Error).message), (e as Error).message);
  check('and says the screen was released, not that work was lost', /الشاشة اتفكت/.test((e as Error).message), (e as Error).message);
}

const fast = await withCeiling(Promise.resolve('ok'), 500, 'عملية');
check('a fast operation returns its value', fast === 'ok');

try {
  await withCeiling(Promise.reject(new Error('BOOM')), 500, 'عملية');
  check('a real failure passes through', false);
} catch (e) {
  check('a real failure passes through unchanged', (e as Error).message === 'BOOM', (e as Error).message);
}

console.log(failures === 0 ? 'ALL PASS' : `${failures} FAILED`);
process.exitCode = failures === 0 ? 0 : 1;
