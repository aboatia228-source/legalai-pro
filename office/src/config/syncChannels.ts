/**
 * قنوات الفرز الثلاث على المكتب. كل جهاز بيبعت على قناة دوره، والمكتب بيلاقي
 * كل حاجة متفرزة. القناة بتتحدد من التوكن/سجل الجهاز عند المكتب — مش من اللي
 * الجهاز بيقوله. الأسماء هنا هي العرض الوحيد في واجهة المكتب.
 */
export type SyncChannel = 'assistant' | 'general_manager' | 'branch_manager';

export const SYNC_CHANNEL_LABELS: Record<SyncChannel, string> = {
  assistant: 'قناة المحامي المساعد',
  general_manager: 'قناة المدير العام',
  branch_manager: 'قناة مدير الفرع',
};

export function syncChannelLabel(channel?: string | null): string {
  const key = String(channel || '').trim() as SyncChannel;
  return SYNC_CHANNEL_LABELS[key] || '';
}

/** قناة الدور — نفس التقسيم اللي على المكتب. الدور مش معروف = مفيش قناة. */
export function syncChannelOfRole(role?: string | null): SyncChannel | '' {
  const byRole: Record<string, SyncChannel> = {
    assistant_lawyer: 'assistant',
    general_manager: 'general_manager',
    branch_manager: 'branch_manager',
  };
  return byRole[String(role || '').trim()] || '';
}
