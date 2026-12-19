import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { BackupBanner, FullBackupPanel } from '../../src/components/FullBackupPanel';
import { JsonBackupCard } from '../../src/components/JsonBackupCard';

const now = new Date().toISOString();
const EMPTY = process.env.PREVIEW_EMPTY === '1';
const counts = { clients: 63, cases: 26, sessions: 43, finance: 13 };
const state: any = {
  config: { localFolder: EMPTY ? '' : 'C:\\Users\\Mohamed\\Documents\\LegalAI-Backups', offsiteFolder: '', offsiteEnabled: false, passphraseSet: true, passphraseWarningSeen: true },
  status: {
    local: { lastOkAt: now, lastRunAt: now, sizeBytes: 118_000_000, counts, error: '' },
    offsite: { lastOkAt: now, lastRunAt: now, sizeBytes: 44_000_000, counts, error: '' },
    portable: EMPTY ? { lastOkAt: '', lastRunAt: '', sizeBytes: 0, counts: null, documents: 0, error: '' } : { lastOkAt: now, lastRunAt: now, sizeBytes: 44_048_898, counts, documents: 20, error: '' },
  },
  destination: EMPTY ? { folder: '', chosen: false, unavailable: false } : { folder: 'C:\\Users\\Mohamed\\Documents\\LegalAI-Backups', chosen: true, unavailable: false },
  busy: false, driveSuggestion: '', sameVolume: false,
  localUnavailable: false, offsiteUnavailable: false, oldLocalCopy: false, oldExternalCopy: false,
  restore: null,
};
const api: any = { state: async () => state, chooseFolder: async () => state, externalEnabled: async () => state, passphrase: async () => state, runNow: async () => state, runPortable: async () => state, inspect: async () => null, restore: async () => ({ queued: false }) };
const html = renderToStaticMarkup(React.createElement('div', { dir: 'rtl', className: 'p-6 space-y-3 bg-slate-950 text-slate-100' },
  React.createElement('h3', { className: 'text-sm font-bold' }, 'النسخ الاحتياطي: نسخة سريعة ونسخة كاملة مشفرة'),
  React.createElement(BackupBanner, { state, onSettings: () => {} }),
  React.createElement(JsonBackupCard, {
    initialFolder: EMPTY ? '' : 'C:\\Users\\Mohamed\\Documents\\LegalAI-Backups',
    initialBackups: [{ id: 'b1', fileName: 'LegalAI-Pro-backup-2026-12-16.json', label: 'manual', createdAt: now, sizeBytes: 284_000, integrityStatus: 'verified', counts: { clients: 63, cases: 26, sessions: 43, financeTransactions: 13 } } as any],
  }),
  React.createElement(FullBackupPanel, { api, initialState: state }),
));
console.log(html);
