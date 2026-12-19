import React from 'react';
import { Check, X, RefreshCw, ClipboardCheck } from 'lucide-react';

/**
 * قائمة الاعتماد: كل تعديل جاي من جهاز بيتعرض هنا بقيمته المكتبية الحالية
 * جنب كل نسخة مستنية، حقل بحقل ومعاه اسم صاحب التعديل. المكتب بيقارن
 * ويختار الأنسب — القيمة المكتبية مش محمية من الاستبدال، هي محمية بس من
 * إنها تتغير في السكوت. الاعتماد بيرجّع نسخة الجهاز، والرفض بيسيب المكتب زي ما هو.
 */
type Candidate = {
  deviceId: string;
  authorName?: string;
  authorUid?: string;
  channel?: string;
  submittedAt?: string;
  row?: Record<string, any>;
  fields?: Array<{ field: string; oldValue: unknown; newValue: unknown }>;
};
type ReviewItem = {
  collection: string;
  id: string;
  status: string;
  openedAt?: string;
  baseRow?: Record<string, any> | null;
  candidates?: Candidate[];
};

const COLLECTION_LABEL: Record<string, string> = {
  clients: 'الموكلون',
  cases: 'القضايا',
  sessions: 'الجلسات',
  financeTransactions: 'المالية',
  notes: 'الملاحظات',
  documents: 'المستندات',
  executions: 'الإعلانات والتنفيذ',
  borrowings: 'الإعارة والتوكيلات',
  archive: 'الأرشيف',
  audio_notes: 'الملاحظات الصوتية',
  reviewCases: 'قضايا قيد الاطلاع',
  hearings: 'الجلسات',
};

const FIELD_LABEL: Record<string, string> = {
  caseType: 'نوع القضية',
  caseNo: 'رقم الدعوى',
  no: 'رقم الدعوى',
  client: 'الموكل',
  clientName: 'اسم الموكل',
  court: 'المحكمة',
  status: 'الحالة',
  decision: 'القرار',
  requiredAction: 'المطلوب',
  date: 'التاريخ',
  amount: 'المبلغ',
  description: 'الوصف',
  title: 'العنوان',
  name: 'الاسم',
  phone: 'التليفون',
  notes: 'ملاحظات',
};

const fieldLabel = (key: string) => FIELD_LABEL[key] || key;
const showValue = (value: unknown) => {
  if (value === null || value === undefined || value === '') return '—';
  if (typeof value === 'object') return JSON.stringify(value);
  return String(value);
};

export const ApprovalListTab: React.FC<{ onNotify?: (message: string) => void }> = ({ onNotify }) => {
  const [items, setItems] = React.useState<ReviewItem[]>([]);
  const [decided, setDecided] = React.useState<ReviewItem[]>([]);
  const [status, setStatus] = React.useState<'reading' | 'ok' | 'failed'>('reading');
  const [failure, setFailure] = React.useState('');
  const [busy, setBusy] = React.useState('');

  const load = React.useCallback(() => {
    setStatus('reading');
    fetch('/api/sync/reviews', { headers: { 'Cache-Control': 'no-store' } })
      .then((r) => {
        if (!r.ok) throw new Error(`المكتب رد ${r.status}`);
        return r.json();
      })
      .then((body) => {
        setItems(Array.isArray(body?.reviews) ? body.reviews : []);
        setDecided(Array.isArray(body?.decided) ? body.decided : []);
        setStatus('ok');
      })
      .catch((err) => {
        setItems([]);
        setDecided([]);
        setStatus('failed');
        setFailure(String((err as Error)?.message || err));
      });
  }, []);
  React.useEffect(load, [load]);

  const decide = async (item: ReviewItem, body: Record<string, unknown>) => {
    setBusy(`${item.collection}:${item.id}`);
    try {
      const res = await fetch('/api/sync/reviews/decide', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ collection: item.collection, id: item.id, ...body }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok || json?.success !== true) {
        onNotify?.(String(json?.message || json?.error || 'القرار ما اتسجلش'));
        return;
      }
      onNotify?.(body.rejectBoth ? 'اترفض التعديل، والمكتب فضل بنسخته' : 'اتعتمد التعديل وبقى هو المعتمد');
      load();
    } finally {
      setBusy('');
    }
  };

  return (
    <div className="space-y-3 p-1">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-sm font-bold text-slate-200 flex items-center gap-2">
          <ClipboardCheck className="w-4 h-4 text-amber-400" />
          قائمة الاعتماد
          <span className="text-xs font-bold px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-300 border border-amber-400/40">
            {items.length}
          </span>
        </h2>
        <button
          type="button"
          onClick={load}
          className="px-2 py-1 rounded-lg border border-slate-200/70 dark:border-white/10 text-slate-400 text-[11px] flex items-center gap-1"
          title="اقرأ القائمة من المكتب من جديد"
        >
          <RefreshCw className="w-3.5 h-3.5" /> تحديث
        </button>
      </div>

      {status === 'reading' && <p className="text-xs text-slate-400">بقرأ التعديلات المستنية من المكتب…</p>}
      {status === 'failed' && (
        <p className="text-xs text-rose-300">مش قادر أقرأ القائمة: {failure || 'سبب غير معروف'}.</p>
      )}
      {status === 'ok' && items.length === 0 && (
        <p className="text-xs text-slate-400">مفيش تعديلات مستنية الاعتماد.</p>
      )}

      {items.map((item) => {
        const candidates = Array.isArray(item.candidates) ? item.candidates : [];
        const officeRow = item.baseRow || {};
        return (
          <div
            key={`${item.collection}:${item.id}`}
            data-approval-item={`${item.collection}:${item.id}`}
            className="rounded-xl border border-slate-200/70 dark:border-white/10 bg-white/[0.03] p-3 space-y-2"
          >
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="px-2 py-0.5 rounded-full bg-sky-500/15 text-sky-200 border border-sky-400/30 font-bold">
                {COLLECTION_LABEL[item.collection] || item.collection}
              </span>
              <span className="font-bold text-slate-100">
                {showValue(officeRow.caseNo || officeRow.no || officeRow.name || officeRow.clientName || officeRow.title || item.id)}
              </span>
              {officeRow.clientName && officeRow.clientName !== officeRow.name && (
                <span className="text-slate-400">— {officeRow.clientName}</span>
              )}
            </div>

            {/* الحقل المتعارض: قيمتين جنب بعض — مش سجلين كاملين */}
            {Array.isArray((item as any).conflictFields) && (item as any).conflictFields.length > 0 && (
              <div data-conflict-fields="1" className="rounded-lg border border-amber-400/40 bg-amber-400/5 p-2">
                <div className="text-[11px] font-bold text-amber-200 mb-1">الحقل اللي اختلف عليه:</div>
                <table className="w-full text-[11px] text-slate-200">
                  <thead>
                    <tr className="text-slate-400">
                      <th className="text-right font-normal py-0.5">الحقل</th>
                      <th className="text-right font-normal py-0.5">قيمة المكتب</th>
                      {candidates.map((candidate) => (
                        <th key={`h-${candidate.deviceId}`} className="text-right font-normal py-0.5">
                          {candidate.authorName || candidate.deviceId}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {((item as any).conflictFields as string[]).map((field) => (
                      <tr key={`cf-${field}`} className="border-t border-white/10">
                        <td className="py-1 font-bold">{fieldLabel(field)}</td>
                        <td className="py-1 text-slate-300">{showValue((officeRow as any)[field])}</td>
                        {candidates.map((candidate) => {
                          const found = (candidate.fields || []).find((f) => f.field === field);
                          return (
                            <td key={`cf-${field}-${candidate.deviceId}`} className="py-1 font-bold text-emerald-300">
                              {showValue(found ? found.newValue : (candidate.row as any)?.[field])}
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            <div className="grid gap-2 sm:grid-cols-2">
              {candidates.map((candidate) => (
                <div
                  key={candidate.deviceId}
                  className="rounded-lg border border-slate-200/60 dark:border-white/10 p-2 space-y-1"
                >
                  <div className="text-[11px] font-bold text-amber-300">
                    {candidate.authorName || candidate.authorUid || candidate.deviceId}
                    {candidate.channel ? <span className="text-slate-500 font-normal"> — {candidate.channel}</span> : null}
                  </div>
                  <ul className="space-y-1">
                    {(candidate.fields && candidate.fields.length ? candidate.fields : []).map((f) => (
                      <li key={f.field} className="text-[11px] leading-5 text-slate-300">
                        <span className="text-slate-400">{fieldLabel(f.field)}: </span>
                        <span className="text-slate-500 line-through">{showValue(officeRow[f.field])}</span>
                        <span className="mx-1 text-slate-500">←</span>
                        <span className="font-bold text-emerald-300">{showValue(f.newValue)}</span>
                      </li>
                    ))}
                    {(!candidate.fields || candidate.fields.length === 0) && (
                      <li className="text-[11px] text-slate-400">مفيش فرق في الحقول (تعديل إداري بس).</li>
                    )}
                  </ul>
                  <div className="flex items-center gap-2 pt-1">
                    <button
                      type="button"
                      disabled={busy === `${item.collection}:${item.id}`}
                      onClick={() => void decide(item, { approveDeviceId: candidate.deviceId })}
                      className="px-2 py-1 rounded-lg bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-400/30 text-emerald-200 text-[11px] font-bold disabled:opacity-60 flex items-center gap-1"
                    >
                      <Check className="w-3.5 h-3.5" /> اعتمد ده
                    </button>
                  </div>
                </div>
              ))}
            </div>

            <button
              type="button"
              disabled={busy === `${item.collection}:${item.id}`}
              onClick={() => void decide(item, { rejectBoth: true })}
              className="px-2 py-1 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 border border-rose-400/30 text-rose-200 text-[11px] font-bold disabled:opacity-60 flex items-center gap-1"
            >
              <X className="w-3.5 h-3.5" /> ارفض التعديلات والمكتب يفضل زي ما هو
            </button>
          </div>
        );
      })}

      {/* المكتب عدّل بنفسه: بيتطبق فورًا وبيظهر هنا كبند معتمد باسم صاحبه ووقته،
          عشان سجل القرارات يبقى كامل حتى في التعديلات اللي محتاجتش انتظار. */}
      {decided.length > 0 && (
        <div className="pt-2 space-y-2" data-approval-decided="1">
          <h3 className="text-xs font-bold text-slate-300">اتعتمد من المكتب</h3>
          <p className="text-[11px] text-slate-500">
            دي تعديلات اتعملت على جهاز المكتب نفسه: بتتطبق فورًا، وبتفضل مسجّلة هنا بمين عملها وامتى.
          </p>
          <ul className="space-y-1">
            {decided.map((item) => {
              const candidate = (item.candidates || [])[0];
              const officeRow = item.baseRow || candidate?.row || {};
              const name = showValue(officeRow.caseNo || officeRow.no || officeRow.name || officeRow.clientName || officeRow.title || item.id);
              const when = candidate?.submittedAt || (item as any).decidedAt || '';
              return (
                <li key={`decided-${item.collection}:${item.id}`} className="rounded-lg border border-emerald-400/20 bg-emerald-400/5 px-2 py-1.5 text-[11px] text-slate-300">
                  <span className="px-1.5 py-0.5 rounded-full bg-sky-500/15 text-sky-200 border border-sky-400/30 font-bold ml-1">
                    {COLLECTION_LABEL[item.collection] || item.collection}
                  </span>
                  <b className="text-slate-100">{name}</b>
                  <span className="text-slate-400"> — {candidate?.authorName || 'المكتب'}</span>
                  {when ? <span className="text-slate-500"> — {String(when).slice(0, 16).replace('T', ' ')}</span> : null}
                  <span className="mx-1 px-1.5 py-0.5 rounded-full bg-emerald-500/15 text-emerald-200 border border-emerald-400/30 font-bold">
                    {item.status === 'approved' ? 'معتمد' : 'مرفوض'}
                  </span>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </div>
  );
};

export default ApprovalListTab;
