import React from 'react';
import { ClipboardCheck, Check, X } from 'lucide-react';
import type { PendingApprovalItem } from '../types';
import { syncChannelLabel } from '../config/syncChannels';

/**
 * طابور الاعتماد على التليفون: المدير العام ومدير الفرع بس.
 * نفس دالة الاعتماد اللي على المكتب (approvePendingSubmission / reject) —
 * هنا الشكل بس، والقرار نفسه في محرك المزامنة والنواة.
 */
interface PhoneApprovalsCardProps {
  items: PendingApprovalItem[];
  canDecide: boolean;
  onApprove: (item: PendingApprovalItem) => Promise<void> | void;
  onReject: (item: PendingApprovalItem) => Promise<void> | void;
}

export const PhoneApprovalsCard: React.FC<PhoneApprovalsCardProps> = ({ items, canDecide, onApprove, onReject }) => {
  const pending = (items || []).filter((item) => item && item.status === 'pending_review');
  if (!canDecide || pending.length === 0) return null;
  return (
    <section className="liquid-glass liquid-glass-card rounded-xl border border-amber-400/30 p-4 space-y-3 text-right" dir="rtl">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <ClipboardCheck className="w-4 h-4 text-amber-400" />
          <h3 className="text-sm font-bold text-slate-100">مستني اعتمادك ({pending.length})</h3>
        </div>
      </div>
      <ul className="space-y-2">
        {pending.map((item) => (
          <li key={item.id} className="rounded-lg border border-slate-200/70 dark:border-white/10 bg-white/[0.03] p-2.5 space-y-1.5">
            <div className="flex flex-wrap items-center gap-1.5">
              {syncChannelLabel(item.channel) && (
                <span className="px-1.5 py-0.5 rounded bg-sky-500/15 text-sky-300 border border-sky-500/30 text-[10px] font-bold">
                  {syncChannelLabel(item.channel)}
                </span>
              )}
              <span className="text-xs font-bold text-slate-100">{item.summary}</span>
            </div>
            <div className="text-[11px] text-slate-500 dark:text-slate-400">
              من: {item.lawyerName || '—'}
            </div>
            <div className="flex items-center gap-2 pt-1">
              <button
                type="button"
                onClick={() => void onApprove(item)}
                className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-emerald-500 text-slate-950 text-[11px] font-bold cursor-pointer"
              >
                <Check className="w-3.5 h-3.5" /> اعتماد
              </button>
              <button
                type="button"
                onClick={() => void onReject(item)}
                className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-rose-500/90 text-white text-[11px] font-bold cursor-pointer"
              >
                <X className="w-3.5 h-3.5" /> رفض
              </button>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
};
