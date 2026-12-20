# Dead code that needs a human

`desloppify` counted 182 dead-code items when this cleanup started. Two batches went in without
a human:

- **Batch 1** — 75 unused names inside `import { ... } from` statements, 21 files.
- **Batch 2** — the dead backup and device code in `src/components/P2pSettingsPanel.tsx`: 46 items
  plus what only they used (`describeRestoreFailure`, `formatBytes`, and mesh/backup client imports),
  430 lines. The panel does not render on the office edition, and the features it used to hold live in
  «المستخدمون والصلاحيات» and «النسخ الاحتياطي» in the sidebar.

Both batches: `tsc --noEmit` clean, `npm run build` succeeds.

## Why the rest is not automatic

- A **local** may be a deliberate placeholder or the only thing keeping a side effect alive: the first
  one in the list is `const store = ensureStoreInitialized();` at `server.ts:1427`. Delete it and it
  still compiles, and it changes behaviour.
- A **destructured parameter or property** documents the shape the caller passes, or is there to skip
  a value.
- Unused **function declarations** (`buildLocalProfile`, `resolveIncomingWebFileTransfers`,
  `promoteCompetingProposalsToReview`) may be routes or channel handlers reached through string keys
  the type checker cannot see. The rule for this cleanup was: never remove an export, a function, a
  route, or a string-keyed thing.

## The list (54 items)

| file | line | name |
| --- | --- | --- |
| `server.ts` | 1427 | `store` |
| `server.ts` | 2572 | `resolveIncomingWebFileTransfers` |
| `server.ts` | 2624 | `extractTypedDeletionsFromPayload` |
| `server.ts` | 2957 | `ingestWebDirectAudioAndExpenses` |
| `server.ts` | 4026 | `req` |
| `server.ts` | 4947 | `writeOpponentShortcut` |
| `server.ts` | 5790 | `req` |
| `server.ts` | 6154 | `VERSIONED_COLLECTIONS` |
| `server.ts` | 6685 | `ROLE_BY_CHANNEL_NUMBER` |
| `server.ts` | 8171 | `promoteCompetingProposalsToReview` |
| `server.ts` | 8416 | `req` |
| `src/App.tsx` | 99 | `officePairedDevices` |
| `src/auth/session.ts` | 88 | `buildLocalProfile` |
| `src/auth/usersRepo.ts` | 46 | `EMAIL_PATTERN` |
| `src/components/DashboardTab.tsx` | 58 | `financeRemaining` |
| `src/components/FinanceTab.tsx` | 62 | `profile` |
| `src/components/FinanceTab.tsx` | 68 | `onSaveTransaction` |
| `src/components/FinanceTab.tsx` | 79 | `onOpenClientDossier` |
| `src/components/FloatingLegalRobot.tsx` | 417 | `income` |
| `src/components/FloatingLegalRobot.tsx` | 418 | `expense` |
| `src/components/JudicialAIStudio.tsx` | 224 | `setDistrict` |
| `src/components/PushNotificationSystem.tsx` | 179 | `browserPermission` |
| `src/components/PushNotificationSystem.tsx` | 199 | `requestBrowserPermission` |
| `src/components/SessionGate.tsx` | 23 | `setShowPairing` |
| `src/components/SessionGate.tsx` | 23 | `showPairing` |
| `src/components/SettingsTab.tsx` | 92 | `themeMode` |
| `src/components/SettingsTab.tsx` | 101 | `onUpdateThemeMode` |
| `src/components/SettingsTab.tsx` | 111 | `pairing` |
| `src/components/SettingsTab.tsx` | 114 | `onNotify` |
| `src/components/SettingsTab.tsx` | 117 | `backupApi` |
| `src/components/SettingsTab.tsx` | 159 | `setShowPairing` |
| `src/components/SettingsTab.tsx` | 159 | `showPairing` |
| `src/components/TopNavbar.tsx` | 85 | `onOpenClientModal` |
| `src/components/TopNavbar.tsx` | 86 | `onOpenCaseModal` |
| `src/components/TopNavbar.tsx` | 87 | `onOpenSessionModal` |
| `src/components/TopNavbar.tsx` | 88 | `onOpenExecutionModal` |
| `src/components/TopNavbar.tsx` | 89 | `onOpenBorrowModal` |
| `src/components/TopNavbar.tsx` | 90 | `onOpenNoteModal` |
| `src/components/TopNavbar.tsx` | 91 | `onOpenTransactionModal` |
| `src/components/TopNavbar.tsx` | 105 | `roleProfile` |
| `src/components/TopNavbar.tsx` | 131 | `isQuickOpen` |
| `src/hooks/useOfficeDataStore.ts` | 113 | `desktopStorageHydratedRef` |
| `src/hooks/useOfficeSyncEngine.ts` | 147 | `readSyncRecord` |
| `src/hooks/useOfficeSyncEngine.ts` | 1278 | `isElectronDesktop` |
| `src/hooks/useOfficeSyncEngine.ts` | 1338 | `outgoingCount` |
| `src/lib/docx/letterhead.ts` | 47 | `PAGE_WIDTH_PT` |
| `src/lib/docx/letterhead.ts` | 48 | `PAGE_HEIGHT_PT` |
| `src/lib/printPdfUtils.ts` | 690 | `financialRows` |
| `src/lib/printPdfUtils.ts` | 698 | `clientExpenseTotal` |
| `src/lib/printPdfUtils.ts` | 700 | `remainingFee` |
| `src/lib/printPdfUtils.ts` | 722 | `sessionsRows` |
| `src/lib/printPdfUtils.ts` | 1068 | `orderedSessions` |
| `src/lib/printPdfUtils.ts` | 1072 | `rollToday` |
| `src/lib/sessionReminders.ts` | 29 | `CHANNEL_ID` |
