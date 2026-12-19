// فحص القوائم: كل عنصر في الشريط بيفتح شاشة واحدة، وكل شاشة ليها عنصر واحد،
// ومفيش شاشة بتظهر من مكانين. بيفشل البناء لو اتكسر أي شرط.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const nav = fs.readFileSync(path.join(ROOT, 'src/config/navigation.ts'), 'utf8');
const app = fs.readFileSync(path.join(ROOT, 'src/App.tsx'), 'utf8');

// ١) عناصر القائمة الواحدة (مصدر الشريط وشريط المزيد وخريطة المساعد)
const navStart = nav.indexOf('NAV_ITEMS');
const navEnd = nav.indexOf('];', navStart);
const navBlock = nav.slice(navStart, navEnd);
const menuIds = [...navBlock.matchAll(/id:\s*'([a-z0-9-]+)'/g)].map((m) => m[1]);
const problems = [];

const dupMenu = menuIds.filter((id, i) => menuIds.indexOf(id) !== i);
if (dupMenu.length) problems.push(`عنصر متكرر في الشريط: ${[...new Set(dupMenu)].join(', ')}`);

// ٢) شاشات App: بلوك لكل معرّف
const renders = [...app.matchAll(/activeTab === '([a-z0-9-]+)'\s*&&\s*(?:canAccess\('[a-z0-9-]+'\)\s*&&\s*)?\(/g)];
const rendered = new Map(); // id -> [component]
for (const match of renders) {
  const id = match[1];
  const after = app.slice(match.index, match.index + 900);
  const component = (after.match(/<([A-Z][\w]*)/) || [])[1] || '(بدون مكوّن)';
  if (!rendered.has(id)) rendered.set(id, []);
  rendered.get(id).push(component);
}

for (const id of menuIds) {
  if (!rendered.has(id)) problems.push(`عنصر بلا شاشة: ${id}`);
}
// شاشات بتتفتح من جوه شاشة تانية مش من الشريط — كل واحدة لازم تتكتب هنا
// بسببها، عشان ما يبقاش الاستثناء صامت.
const SCREENS_WITHOUT_NAV = new Map([
  ['folder-tree', 'بتتفتح من شاشة القضايا على موكل واحد (initialClient) وليها زر رجوع'],
]);
for (const id of rendered.keys()) {
  if (!menuIds.includes(id) && !SCREENS_WITHOUT_NAV.has(id)) problems.push(`شاشة بلا عنصر في الشريط: ${id}`);
}
for (const id of SCREENS_WITHOUT_NAV.keys()) {
  if (!rendered.has(id)) problems.push(`استثناء لقائمة مش موجودة أصلًا: ${id}`);
}

// ٣) مفيش شاشة من مكانين: نفس المكوّن تحت معرّفين
const componentHomes = new Map();
for (const [id, components] of rendered) {
  for (const component of components) {
    if (!componentHomes.has(component)) componentHomes.set(component, new Set());
    componentHomes.get(component).add(id);
  }
}
for (const [component, ids] of componentHomes) {
  if (ids.size > 1) problems.push(`شاشة واحدة من أكتر من عنصر: ${component} -> ${[...ids].join(' + ')}`);
}

// ٤) الشاشات المدمجة بتبويبات: كل تبويب فرعي بيتحدد بشرطه
const subTabs = [...app.matchAll(/activeTab === '([a-z0-9-]+)' && usersSyncTab === '([a-z]+)'/g)].map((m) => `${m[1]}/${m[2]}`);
const subScreens = new Set(subTabs.map((s) => s.split('/')[1]));

if (problems.length) {
  console.log('FAIL  القوائم مكسورة:');
  for (const problem of problems) console.log('   ' + problem);
  process.exit(1);
}
console.log(`PASS  ${menuIds.length} عنصر في الشريط، ${rendered.size} شاشة، كل عنصر بيفتح شاشته، ومفيش شاشة من مكانين.`);
if (subScreens.size) console.log(`      تبويبات جوّه «المستخدمون والمزامنة»: ${[...subScreens].join(' + ')}`);
