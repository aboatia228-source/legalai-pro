import { BellRing, RefreshCw } from 'lucide-react';
import { formatNumber } from '../lib/format';
import { noticeStates, type OfficeNoticesUI } from '../lib/officeNotices';

export function AndroidNoticeDrawer({ notices, close }: { notices: OfficeNoticesUI; close: () => void }) {
  const { feed } = notices;
  const state = feed.state;
  const action = 'rounded-lg border border-amber-400/60 px-2.5 py-1.5 text-xs font-semibold text-amber-800 hover:bg-amber-50 dark:text-amber-200 dark:hover:bg-white/10';
  return <div className="max-h-[70vh] overflow-auto p-3.5 space-y-3" dir="rtl">
    <div className="flex items-start gap-2"><BellRing className="size-5 text-amber-500" /><div className="flex-1"><h4 className="text-sm font-bold text-slate-900 dark:text-slate-100">إشعارات المكتب</h4><p className="text-xs text-slate-700 dark:text-slate-300">{noticeStates[state] || noticeStates.unreachable}</p></div><button type="button" className={action} title="افحص المكتب دلوقتي" onClick={() => void notices.sync(true)}><RefreshCw className="size-4" /></button></div>
    {!feed.allowed && <div className="space-y-2 rounded-lg bg-amber-50/80 p-2.5 text-xs text-amber-950 dark:bg-amber-500/10 dark:text-amber-100">
      <p>{notices.permissionAnswered ? 'إذن إشعارات أندرويد مش متاح. الإشعارات هتظهر هنا بس لحد ما تفعّله من إعدادات التليفون.' : 'إشعارات شريط أندرويد لسه مش مفعّلة.'}</p>
      <div className="flex flex-col items-stretch gap-2">
      {!notices.permissionAnswered && <button type="button" className={action} onClick={() => notices.setPermissionExplainer(true)}>فعّل إشعارات أندرويد</button>}
      <button type="button" className={action} onClick={() => void notices.openSettings()}>إعدادات إشعارات التليفون</button>
      </div>
      {notices.permissionExplainer && <div className="space-y-2 border-t border-amber-300 pt-2"><p>{notices.permissionCopy}</p><button className={action} type="button" onClick={() => void notices.ask()}>متابعة لطلب الإذن</button><button className="me-2 underline" type="button" onClick={() => notices.setPermissionExplainer(false)}>مش دلوقتي</button></div>}
    </div>}
    {state === 'connected' && (feed.items.length ? <ul className="space-y-2">{feed.items.map((item) => <li key={item.id}><button type="button" onClick={() => { close(); notices.open(item); }} className="w-full rounded-lg border border-slate-200 p-2.5 text-right text-xs text-slate-800 dark:border-white/10 dark:text-slate-100"><strong>{item.title}</strong>{item.kind === 'approvals' && item.count ? <span className="me-2">({formatNumber(item.count)})</span> : null}</button></li>)}</ul> : <p className="rounded-lg bg-slate-100 p-3 text-center text-xs dark:bg-slate-800">مفيش إشعارات متاحة من المكتب دلوقتي.</p>)}
    <p className="text-[11px] text-slate-700 dark:text-slate-300">أندرويد بيحاول يفحص في الخلفية كل ربع ساعة تقريبًا، وممكن يأخّر الفحص. الإشعار الجديد محتاج اتصال بالمكتب؛ الإيقاف الإجباري للتطبيق يوقف الفحص لحد ما تفتحه تاني.</p>
  </div>;
}
