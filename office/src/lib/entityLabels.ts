/**
 * اسم نوع السجل بالعربي في الإشعارات وقائمة الاعتماد.
 *
 * كان مكرّر في ثلاث شاشات، وواحدة منهم بس كانت عارفة «مصروف ميداني» — يعني
 * إشعار عن مصروف ميداني كان بيطلع بالاسم الإنجليزي في الاتنين التانيين.
 * النسخة دي هي الأشمل.
 */
import { UI } from './uiText';

export const ENTITY_LABELS: Record<string, string> = {
  client: 'موكل',
  case: 'قضية',
  session: 'جلسة',
  document: 'مستند',
  archive: 'أرشيف',
  execution: UI.t05,
  borrow: 'إعارة مستند',
  note: 'ملاحظة',
  audio_note: 'تسجيل صوتي',
  field_expense: 'مصروف ميداني',
};
