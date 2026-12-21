// مشغّل الفحص: الفحص نفسه مكتوب TypeScript عشان يستورد نفس الكود اللي
// بيشتغل في التطبيق، والبوابة بتشغّل node على الملف ده.
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const tsx = path.join(here, '..', '..', 'node_modules', '.bin', process.platform === 'win32' ? 'tsx.cmd' : 'tsx');
const result = spawnSync(tsx, [path.join(here, 'sync-echo-proof.ts')], { encoding: 'utf8' });
process.stdout.write(result.stdout || '');
process.stderr.write(result.stderr || '');
process.exit(result.status ?? 1);
