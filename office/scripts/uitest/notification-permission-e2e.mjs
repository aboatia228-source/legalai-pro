/**
 * إذن إشعارات سطح المكتب: لما فيه جلسة قريبة، البرنامج بيطلب الإذن؛ ولما الإذن
 * يكون مرفوض بيظهر سطر بالنص على الشاشة — مش فشل صامت. بنشوف الشاشة في الحالتين.
 */
import { startOffice, openApp, sleep } from './harness.mjs';

const PORT = 4773;
const soon = new Date(Date.now() + 3 * 3600 * 1000).toISOString().slice(0, 10);
const office = await startOffice({ port: PORT,
  clients: [{ id: 'c1', clientId: 'c1', name: 'موكل', lawyerId: 'u_ui', branchId: 'main', status: 'active' }],
  cases: [{ id: 'k1', caseId: 'k1', no: '91002', title: 'قضية', client: 'موكل', clientId: 'c1', court: 'محكمة', branchId: 'main', status: 'متداولة', updatedAt: new Date().toISOString() }],
  sessions: [{ id: 's1', sessionId: 's1', caseId: 'k1', no: '91002', title: 'جلسة', client: 'موكل', clientId: 'c1', date: soon, court: 'محكمة', branchId: 'main', updatedAt: new Date().toISOString() }],
});

const cells = [];
const cell = (what, expected, actual) => cells.push({ what, expected, actual, ok: JSON.stringify(expected) === JSON.stringify(actual) });

const ctxDenied = await openApp(office.base, { viewport: { width: 1280, height: 900 } });
await ctxDenied.page.context().clearPermissions?.();
await ctxDenied.page.reload({ waitUntil: 'domcontentloaded' }).catch(() => {});
await sleep(2500);
const deniedLine = await ctxDenied.page.getByText('إشعارات سطح المكتب مقفولة من إعدادات المتصفح').count();
cell('الإذن مرفوض: سطر ظاهر على الشاشة', true, deniedLine > 0);
await ctxDenied.page.screenshot({ path: '/downloads/notif-denied.png', fullPage: false });
console.log('SHOT denied -> /downloads/notif-denied.png');
await ctxDenied.page.context().close().catch(() => {});

const ctxGranted = await openApp(office.base, { viewport: { width: 1280, height: 900 } });
// headless Chromium بيمنع grantPermissions للإشعارات، فبنحاكي الحالة المقبولة
// على مستوى الصفحة نفسها: Notification.permission = granted.
await ctxGranted.page.addInitScript(() => {
  try {
    Object.defineProperty(Notification, 'permission', { get: () => 'granted', configurable: true });
    Notification.requestPermission = async () => 'granted';
  } catch { /* ignore */ }
});
await ctxGranted.page.reload({ waitUntil: 'domcontentloaded' }).catch(() => {});
await sleep(2500);
const grantedLine = await ctxGranted.page.getByText('إشعارات سطح المكتب مقفولة من إعدادات المتصفح').count();
cell('الإذن مقبول: مفيش سطر رفض', 0, grantedLine);
const perm = await ctxGranted.page.evaluate(() => (typeof Notification !== 'undefined' ? Notification.permission : 'none'));
cell('المتصفح بيقول الإذن مقبول', 'granted', perm);
await ctxGranted.page.screenshot({ path: '/downloads/notif-granted.png', fullPage: false });
console.log('SHOT granted -> /downloads/notif-granted.png');
await ctxGranted.page.context().close().catch(() => {});

console.log(JSON.stringify({ cells, failed: cells.filter((c) => !c.ok).length, of: cells.length }, null, 2));
office.child.kill();
process.exitCode = cells.some((c) => !c.ok) ? 1 : 0;
if (!cells.some((c) => !c.ok)) console.log('NOTIFICATION_PERMISSION_OK');
else console.log('NOTIFICATION_PERMISSION_FAILED');
