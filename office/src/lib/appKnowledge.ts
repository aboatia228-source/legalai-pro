/**
 * خريطة التطبيق للمساعد القضائي.
 *
 * المساعد العائم لازم يعرف برنامج المكتب نفسه: الشاشات، صلاحياتها، وخطوات
 * العمل في كل واحدة — مش معلومات عامة عن المحاماة. الخريطة دي مصدر واحد
 * مبني على مفاتيح الوحدات المستخدمة فعلاً في التنقل (TabId / ModuleKey)،
 * فلو شاشة اتغير اسمها أو اتقفلت بصلاحية، الجواب بيتغير معاها.
 */
import { PERMISSION_MATRIX, ROLE_LABELS, type ModuleKey, type RoleProfile, canAccessModule } from '../auth/roles';
import { NAV_ITEMS } from '../config/navigation';

export interface AppModuleGuide {
  id: ModuleKey;
  label: string;
  purpose: string;
  steps: string[];
}

// خريطة الشاشات من قائمة التنقل الواحدة: نفس الاسم ونفس الشرح ونفس الخطوات.
export const APP_MODULE_GUIDE: AppModuleGuide[] = NAV_ITEMS.map(({ id, label, purpose, steps }) => ({
  id,
  label,
  purpose,
  steps,
}));

const ROLE_NAMES = ROLE_LABELS;

/** نص مختصر يدخل في تعليمات المساعد: الشاشات المسموحة لهذا الحساب وخطواتها. */
export function buildAssistantAppGuide(profile: RoleProfile | null | undefined): string {
  const allowed = APP_MODULE_GUIDE.filter((module) => canAccessModule(profile, module.id));
  const roleName = profile && profile.role ? ROLE_NAMES[profile.role] : 'مستخدم';
  const lines = [
    `التطبيق: LegalAI Pro لإدارة مكاتب المحاماة (نسخة المكتب والتليفون). الدور الحالي: ${roleName}.`,
    'الشاشات المتاحة لهذا الحساب الآن، وما تفعله، وكيف تُستخدم:',
    ...allowed.map((module) => `- ${module.label} (المعرّف: ${module.id}): ${module.purpose} الخطوات: ${module.steps.join(' ')}`),
  ];
  const denied = APP_MODULE_GUIDE.filter((module) => !allowed.some((a) => a.id === module.id));
  if (denied.length) {
    lines.push(
      `شاشات غير متاحة لهذا الدور (لو سأل عنها قل إنها مش متاحة لصلاحياته ولا تشرح خطواتها): ${denied
        .map((module) => module.label)
        .join('، ')}.`
    );
  }
  lines.push(
    'قواعد الرد: اربط كل جواب بشاشة موجودة في القائمة أعلاه، واستخدم اسم الشاشة كما هو مكتوب، وضع معرّفها في suggestedTab. ممنوع اختراع شاشة أو زر أو خاصية غير مذكورة.'
  );
  return lines.join('\n');
}

/** عدد الشاشات لكل دور — يستخدمه الاختبار والتشخيص. */
export function modulesPerRole(): Record<string, number> {
  const out: Record<string, number> = {};
  (Object.keys(PERMISSION_MATRIX) as ModuleKey[]).forEach(() => undefined);
  (['general_manager', 'branch_manager', 'assistant_lawyer'] as const).forEach((role) => {
    out[role] = APP_MODULE_GUIDE.filter((module) => (PERMISSION_MATRIX[module.id] || []).includes(role)).length;
  });
  return out;
}
