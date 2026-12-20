/**
 * الشاشات اللي بتظهر في القائمة: صلاحية الشاشة، وقاعدة شاشات الكمبيوتر.
 * نفس الترشيح كان مكتوب في الشريط الجانبي وفي قائمة «المزيد» على التليفون.
 */
import { canAccessModule, isFullAccessRole, type RoleProfile } from '../auth/roles';

export function visibleNavItems<T extends { id: string }>(
  items: T[],
  profile: RoleProfile | null,
  opts: { hidePcOnly?: boolean; pcOnlyModules?: string[] } = {}
): T[] {
  const { hidePcOnly = false, pcOnlyModules = [] } = opts;
  return (items || []).filter((item) => {
    if (!canAccessModule(profile, item.id)) return false;
    if (hidePcOnly && pcOnlyModules.includes(item.id)) return isFullAccessRole(profile?.role);
    return true;
  });
}
