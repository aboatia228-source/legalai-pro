import { registerPlugin, type PluginListenerHandle } from '@capacitor/core';

export type NoticeTarget = { kind: 'session'; sessionId: string; date: string } | { kind: 'approvals' };
export type OfficeNoticeItem = NoticeTarget & { id: string; title: string; count?: number };
export type FeedResult = { state: string; items: OfficeNoticeItem[]; checkedAt: number; allowed: boolean };
export type LocalAgendaRow = { sessionId: string; date: string; clock: string; morning: boolean };
export type LocalAgendaStatus = { count: number; exact: boolean; allowed: boolean; truncated?: boolean };
type NoticePlugin = {
  scheduleLocalAgenda(input: { rows: LocalAgendaRow[]; diag?: string }): Promise<LocalAgendaStatus>;
  localAgendaStatus(): Promise<LocalAgendaStatus>;
  openExactAlarmSettings(): Promise<void>;
  configure(input: { hub: string; token: string; deviceId: string; reminders?: boolean; nightBefore?: string; sameDay?: string }): Promise<{ state: string }>;
  refresh(input: { post: boolean }): Promise<FeedResult>;
  permissionStatus(): Promise<{ allowed: boolean }>;
  askPermission(): Promise<{ allowed: boolean }>;
  openSettings(): Promise<void>;
  takeLaunchTarget(): Promise<NoticeTarget | Record<string, never>>;
  addListener(event: string, callback: () => void): Promise<PluginListenerHandle>;
};
export const OfficeNotices = registerPlugin<NoticePlugin>('OfficeNotices');
