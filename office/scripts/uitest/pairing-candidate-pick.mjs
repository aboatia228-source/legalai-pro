/**
 * اختيار عنوان المكتب من مرشحين كود الربط.
 *
 * العيب القديم: كود الربط بيحمل كل عناوين المكتب، والربط كان بياخد أول عنوان
 * وخلاص. على جهاز فيه Hyper-V/WSL/VPN الأول ممكن يكون عنوان مش واصل من
 * التليفون، فيقعد «مستني أول اتصال» للأبد. الاختبار بيثبت إن الاختيار بقى
 * «أول عنوان بيرد»، وإن ده بيختلف عن «أول عنوان في اللستة» في الحالة اللي
 * بتكسر عند المستخدم.
 */
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { officeRoot } from './harness.mjs';

const out = `/tmp/pick-${Date.now()}`;
execFileSync('npx', ['tsc', 'src/lib/hubCandidatePick.ts', '--outDir', out, '--target', 'es2020',
  '--module', 'es2020', '--moduleResolution', 'node', '--skipLibCheck'], { cwd: officeRoot, stdio: 'inherit' });
const mod = await import(path.join(out, 'hubCandidatePick.js'));

const results = [];
const check = (name, ok, detail) => results.push({ name, ok, detail });

const candidates = ['http://192.168.1.9:3000', 'http://100.101.5.7:3000', 'http://10.0.0.4:3000'];
const live = 'http://100.101.5.7:3000';

// 1) الأول مش واصل: لازم يختار اللي بيرد، وده مختلف عن «أول عنوان».
const tried = [];
const picked = await mod.pickReachableHub(candidates, async (url) => { tried.push(url); return url === live; });
check('بيختار أول عنوان بيرد', picked === live, `picked=${picked}`);
check('الاختيار مختلف عن أول عنوان في اللستة', picked !== candidates[0], `first=${candidates[0]}`);
check('بيسأل بالترتيب وبيقف عند أول رد', JSON.stringify(tried) === JSON.stringify([candidates[0], live]), JSON.stringify(tried));

// 2) الأول بيرد: ما يضيعش وقت في الباقي.
const tried2 = [];
const picked2 = await mod.pickReachableHub(candidates, async (url) => { tried2.push(url); return true; });
check('الأول بيرد = ياخده على طول', picked2 === candidates[0] && tried2.length === 1, `picked=${picked2} tried=${tried2.length}`);

// 3) مفيش ولا واحد بيرد: null، مش أول عنوان على الفاضي.
const picked3 = await mod.pickReachableHub(candidates, async () => false);
check('مفيش رد = null', picked3 === null, `picked=${picked3}`);

// 4) مرشح بيرمي استثناء ما يوقفش الاختيار.
const picked4 = await mod.pickReachableHub(candidates, async (url) => {
  if (url === candidates[0]) throw new Error('boom');
  return url === live;
});
check('استثناء مرشح ما يوقفش التجربة', picked4 === live, `picked=${picked4}`);

// 5) تكرار العنوان ما يتسألش مرتين.
const tried5 = [];
await mod.pickReachableHub([live, live, candidates[0]], async (url) => { tried5.push(url); return false; });
check('العنوان المكرر بيتسأل مرة واحدة', tried5.length === 2, JSON.stringify(tried5));

const failed = results.filter((r) => !r.ok);
console.log(JSON.stringify({ results, failed: failed.length }, null, 2));
console.log(failed.length === 0 ? 'PAIRING_PICK_OK' : 'PAIRING_PICK_FAILED');
process.exit(failed.length === 0 ? 0 : 1);
