import { useState } from 'react';
import { Monitor, RefreshCw, ShieldAlert } from 'lucide-react';
import { PairingScanner } from './PairingScanner';
import { DesktopPairingForm } from './DesktopPairingForm';

/**
 * قسم «ربط هذا الجهاز بجهاز المكتب».
 *
 * على نسخة المكتب الرئيسي القسم ده مش موجود خالص: المكتب ما بيرتبطش بنفسه،
 * وكان بيظهر كصندوق فاضي بلا أي محتوى. على نسخة المساعد والتليفون بيظهر
 * وفيه حالته بصراحة: لسه ما اتصلش، بيحاول، أو مربوط.
 */
export function PairingSettingsSection({
  edition,
  hubUrl,
  paired,
  canManageMesh,
  onPaired,
  onOpenMeshPanel,
}: {
  edition: 'main' | 'assistant' | 'phone';
  hubUrl?: string;
  paired?: boolean;
  canManageMesh?: boolean;
  onPaired?: () => void;
  onOpenMeshPanel?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [state, setState] = useState<'idle' | 'connecting' | 'connected'>(paired ? 'connected' : 'idle');
  if (edition === 'main') return null;
  const stateText = state === 'connected' ? 'مربوط بالمكتب' : state === 'connecting' ? 'بيحاول يتصل بالمكتب…' : 'لسه ما اتصلش بالمكتب';
  return (
    <section id="pairing-section" className="p-6 liquid-glass liquid-glass-card rounded-2xl space-y-4 border border-slate-200/70 dark:border-white/10 shadow-xl" dir="rtl">
      <div className="flex items-center justify-between">
        <h3 className="flex items-center gap-2 text-sm font-bold text-slate-100"><RefreshCw className="size-4 text-amber-400" />الربط بجهاز المكتب</h3>
        <span className={`rounded-full border px-2.5 py-0.5 text-[11px] font-bold ${state === 'connected' ? 'border-emerald-500/20 bg-emerald-500/10 text-emerald-300' : 'border-slate-200/70 bg-white/5 text-slate-400'}`}>{stateText}</span>
      </div>
      <p className="text-xs text-slate-500 dark:text-slate-300">العنوان اللي بيتصل بيه الجهاز: <bdi dir="ltr">{hubUrl || 'لسه ما اتحددش'}</bdi></p>
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" onClick={() => { setOpen((v) => !v); setState((v) => (v === 'connected' ? v : 'connecting')); }} className="flex items-center gap-2 rounded-xl bg-gradient-to-r from-amber-500 to-amber-600 px-4 py-2.5 text-xs font-bold text-slate-950 hover:from-amber-400 hover:to-amber-500">
          <Monitor className="size-4" />{open ? 'إخفاء شاشة الربط' : state === 'connected' ? 'تغيير الربط' : 'اربط الجهاز بالمكتب'}
        </button>
        {canManageMesh && onOpenMeshPanel && (
          <button type="button" onClick={onOpenMeshPanel} className="flex items-center gap-2 rounded-xl border border-white/15 px-4 py-2.5 text-xs font-bold text-slate-200 hover:bg-white/5">
            <ShieldAlert className="size-4 text-amber-400" />لوحة الربط الشبكي والمزامنة
          </button>
        )}
      </div>
      {open && (
        <div className="rounded-xl border border-slate-200/70 bg-slate-950/40 p-3 dark:border-white/10">
          {edition === 'assistant'
            ? <DesktopPairingForm onPaired={() => { setState('connected'); setOpen(false); onPaired?.(); }} />
            : <PairingScanner initialHubUrl={hubUrl || ''} onPaired={() => { setState('connected'); setOpen(false); onPaired?.(); }} />}
        </div>
      )}
    </section>
  );
}
