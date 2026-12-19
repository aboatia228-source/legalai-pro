import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

/** تصميم فقط: الشريط الجانبي الجديد + تبويبات المستخدمين/المزامنة. بيانات تجريبية. */
// أيقونة عامة بسيطة بدل الإيموجي: الخط في المتصفح المجهّد مش بيرسم الإيموجي.
const Icon = ({ kind }: { kind?: string }) => <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
  {kind === 'users' ? <><circle cx="9" cy="8" r="3" /><path d="M3 20c0-3 2.7-5 6-5s6 2 6 5" /><path d="M16 6h5M16 10h5" /></>
   : kind === 'backup' ? <><ellipse cx="12" cy="6" rx="7" ry="3" /><path d="M5 6v12c0 1.7 3.1 3 7 3s7-1.3 7-3V6" /><path d="M5 12c0 1.7 3.1 3 7 3s7-1.3 7-3" /></>
   : <><circle cx="12" cy="12" r="5" fill="currentColor" stroke="none" opacity="0.55" /></>}
</svg>;
const items: [string, string, boolean?][] = [
  ['الرئيسية وبطاقة المحامي', '🏠'],
  ['الموكلون والملفات الشاملة', '👥'],
  ['التقويم الرقمي ورول الجلسات', '📅'],
  ['ملفات القضايا والدعاوى', '🗂'],
  ['مسح مستندات القضايا', '🔍'],
  ['قضايا قيد الاطلاع', '📄'],
  ['المالية وحسابات الموكلين', '💰'],
  ['المصروفات الميدانية', '🧾'],
  ['المفكرة وملاحظات القضايا', '📝'],
  ['الإعلانات والتنفيذ والخبراء', '📌'],
  ['تتبع إعارة المستندات والتوكيلات', '✍'],
  ['الذكاء الصناعي القضائي المتطور', '🧠'],
  ['المتصفح الحكومي والنيابة', '🏛'],
  ['مفاتيح الإجراءات والموسوعة', '📚'],
  ['المستخدمون والمزامنة', 'users', true],
  ['النسخ الاحتياطي', 'backup'],
  ['إعدادات المستخدم والواجهة', '⚙'],
];

function Sidebar() {
  return <aside className="w-64 shrink-0 border-l border-white/10 bg-slate-950/80 p-3 text-slate-100">
    <div className="mb-3 px-2 text-xs font-bold text-amber-300">مكتب المحامي الرقمي</div>
    <nav className="space-y-1">
      {items.map(([label, icon, active]) => <div key={label} className={`flex items-center gap-2 rounded-lg px-3 py-2 text-[12px] ${active ? 'bg-amber-500/20 font-bold text-amber-200 ring-1 ring-amber-400/40' : 'text-slate-300 hover:bg-white/5'}`}>
        <Icon kind={icon} /><span className="truncate">{label}</span>
        {active && <span className="ms-auto text-[10px] text-amber-300">مفتوح</span>}
      </div>)}
    </nav>
    <p className="mt-3 px-2 text-[10px] leading-5 text-slate-500">العنصر الواحد «المستخدمون والمزامنة» بيفتح الشاشتين بتبويبين فوق، والشريط بيفضل مضوّي في الاتنين.</p>
  </aside>;
}

function Tabs({ open }: { open: 'users' | 'sync' }) {
  const base = 'rounded-t-lg px-4 py-2 text-xs font-bold';
  return <div dir="rtl" className="flex items-end gap-1 border-b border-white/10" role="tablist">
    <div role="tab" aria-selected={open === 'users'} className={`${base} ${open === 'users' ? 'bg-white/10 text-amber-200 ring-1 ring-amber-400/40' : 'text-slate-400'}`}>المستخدمون والصلاحيات</div>
    <div role="tab" aria-selected={open === 'sync'} className={`${base} ${open === 'sync' ? 'bg-white/10 text-amber-200 ring-1 ring-amber-400/40' : 'text-slate-400'}`}>الربط والمزامنة</div>
  </div>;
}

function Users() {
  return <div className="space-y-3 p-4">
    <div className="flex items-center justify-between">
      <p className="text-xs text-slate-300">حسابات المكتب وأدوارها. الجهاز مربوط بحساب واحد، والدور بيحدد اللي بيظهر له.</p>
      <span className="rounded-lg bg-amber-500/20 px-3 py-1.5 text-[11px] font-bold text-amber-200">إضافة حساب</span>
    </div>
    <table className="w-full text-right text-[11px] text-slate-300">
      <thead className="text-slate-400"><tr><th className="p-2">الاسم</th><th className="p-2">الحساب</th><th className="p-2">الدور</th><th className="p-2">الأجهزة</th><th className="p-2">الحالة</th></tr></thead>
      <tbody>
        {[['محمد عطية', 'mohamed', 'المدير العام', '1', 'شغّال'], ['محامي مساعد', 'lawyer1', 'محامي مساعد', '1', 'شغّال'], ['محامي تاني', 'lawyer2', 'محامي', '0', 'موقوف']].map((row) => <tr key={row[1]} className="border-t border-white/5">
          {row.map((cell, i) => <td key={i} className={`p-2 ${i === 4 ? (cell === 'شغّال' ? 'text-emerald-300' : 'text-rose-300') : ''}`}>{cell}</td>)}
        </tr>)}
      </tbody>
    </table>
  </div>;
}

function Sync() {
  return <div className="space-y-3 p-4 text-[11px] text-slate-300">
    <div className="grid gap-2 sm:grid-cols-3">
      {[['حالة المكتب', 'شغّال على 192.168.1.20:4711'], ['آخر مزامنة', '16/12/2026 03:40'], ['أجهزة مربوطة', '2']].map(([k, v]) => <div key={k} className="rounded-lg border border-white/10 bg-white/5 p-2"><div className="text-slate-400">{k}</div><div className="mt-1 font-semibold text-slate-100" dir="auto">{v}</div></div>)}
    </div>
    <div className="flex flex-wrap gap-2">
      <span className="rounded-lg bg-amber-500/20 px-3 py-1.5 font-bold text-amber-200">ربط جهاز جديد (QR)</span>
      <span className="rounded-lg border border-white/15 px-3 py-1.5">مزامنة الآن</span>
      <span className="rounded-lg border border-white/15 px-3 py-1.5">الاعتمادات المعلّقة (3)</span>
    </div>
    <p className="text-slate-400">كل اللي كان في شاشة الربط موجود هنا: الأجهزة، ربط جهاز، الاعتمادات، وسجل المزامنة.</p>
  </div>;
}

function Screen({ open }: { open: 'users' | 'sync' }) {
  return <main className="flex-1 p-4">
    <div className="rounded-2xl border border-white/10 bg-slate-900/70 p-4 text-slate-100">
      <h2 className="mb-3 text-sm font-bold">المستخدمون والمزامنة</h2>
      <Tabs open={open} />
      {open === 'users' ? <Users /> : <Sync />}
    </div>
  </main>;
}

const open = (process.env.OPEN_TAB === 'sync' ? 'sync' : 'users') as 'users' | 'sync';
const html = renderToStaticMarkup(<div dir="rtl" className="flex min-h-[640px] w-full bg-slate-950 text-slate-100"><Sidebar /><Screen open={open} /></div>);
console.log(html);
