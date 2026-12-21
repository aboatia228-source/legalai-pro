import React from 'react';
import { ShieldCheck } from 'lucide-react';
import { PairingForm } from './PairingForm';

/**
 * شاشة الربط قبل الربط (بوابة الدخول). النموذج نفسه هو PairingForm — نفس
 * المكوّن اللي في قسم «الربط والمزامنة» جوّه الإعدادات، فمفيش مكانين للنموذج.
 */
interface Props {
  onLinked: () => void;
}

export const DevicePairingScreen: React.FC<Props> = ({ onLinked }) => (
  <div className="space-y-4 p-4" dir="rtl">
    <PairingForm
      onPaired={onLinked}
      intro={
        <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-[11px] leading-relaxed text-amber-100">
          الجهاز ده تابع للمكتب الرئيسي. اطلب من المكتب كود ربط من شاشة «المستخدمون والمزامنة»،
          وامسحه بالكاميرا أو اكتبه مع عنوان جهاز المكتب. المكتب هو اللي بيحدد دورك وصلاحياتك.
        </div>
      }
    />
    <p className="flex items-center gap-1.5 text-[10px] text-slate-500">
      <ShieldCheck className="h-3 w-3" /> الربط بيتم على المكتب، والتوكن بيتحفظ مشفّر على التليفون.
    </p>
  </div>
);
