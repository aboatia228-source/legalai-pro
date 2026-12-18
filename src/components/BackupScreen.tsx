import type { ChangeEvent } from 'react';
import { FullBackupPanel } from './FullBackupPanel';
import { JsonBackupCard } from './JsonBackupCard';

/**
 * شاشة النسخ الاحتياطي: مكان واحد للنسخة السريعة (JSON) والنسخة الكاملة
 * المشفرة والاستعادة. نفس المكوّن بيستخدم في تبويب الإعدادات وفي عنصر
 * «النسخ الاحتياطي» في الشريط، عشان ما يبقاش فيه نسختين من الشاشة.
 */
export function BackupScreen({ onNotify, jsonBackup }: {
  onNotify?: (message: string) => void;
  jsonBackup?: {
    onBeforeCreateBackup?: () => Promise<unknown> | unknown;
    onExport?: () => void;
    onImport?: (event: ChangeEvent<HTMLInputElement>) => void;
  };
}) {
  const backupApi = window.electronAPI?.platform === 'win32' ? window.electronAPI.backup : undefined;
  return <section id="backup-screen" className="p-4 liquid-glass liquid-glass-card rounded-2xl space-y-3 border border-slate-200/70 dark:border-white/10 shadow-xl">
    <h3 className="text-sm font-bold text-slate-100">النسخ الاحتياطي: نسخة سريعة ونسخة كاملة مشفرة</h3>
    <p className="text-xs text-slate-500 dark:text-slate-300">مكان واحد للاتنين: تعمل نسخة، تشوف آخر نسخة راحت فين وامتى وحجمها، وتستعيد من أي واحدة فيهم.</p>
    <JsonBackupCard {...(jsonBackup || {})} onNotify={onNotify} />
    {backupApi && <FullBackupPanel api={backupApi} />}
  </section>;
}
