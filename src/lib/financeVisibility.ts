/**
 * مين يشوف مالية المكتب في السحب من المكتب.
 *
 * القاعدة واحدة: الحساب اللي عنده شاشة «المالية». المدير العام دايمًا عنده،
 * ومش ممكن حد يقيّده. الجهاز المجهول (من غير حساب) ما يشوفش مالية — بس
 * جهاز المكتب نفسه (الطلب المحلي) بيشوف كل حاجة لأنه هو السلطة.
 *
 * لما الشرط ده يبقى false، مفتاح financeTransactions **ما بيتبعتش خالص**؛
 * يعني غياب المفتاح = محجوبة، ومفتاح فاضي = المكتب فعلًا معندوش صفوف.
 */
import { canAccessModule, type RoleProfile } from '../auth/roles';

export function canReadOfficeFinance(profile: RoleProfile | null | undefined): boolean {
  return canAccessModule(profile, 'finance');
}
