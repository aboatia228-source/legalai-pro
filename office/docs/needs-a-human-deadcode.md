# Dead code that needs a human

`desloppify` counts 182 dead-code items. Only the safe, mechanical slice is removed automatically:
unused names in `import { ... } from` statements. Everything else is listed here for a person to
decide, because removing it can change behaviour rather than just delete a line.

Batch 1 removed 75 unused import specifiers across 21 files. `tsc --noEmit` is clean and
`npm run build` succeeds on the result.

## Why the rest is not automatic

- A **local** may be a deliberate placeholder (`const store = ...` kept for an API that arrives later),
  or the only thing keeping a side effect alive.
- A **destructured parameter or property** can be there to *skip* a value, or to document a shape
  other code reads.
- Names in **`server.ts`** may be reachable through routes, channel maps or string keys that the
  type checker cannot see.
- `src/components/P2pSettingsPanel.tsx` is deliberately untouched: it holds 46 of these items and is
  the subject of its own investigation (are the backup/device buttons missing from the screen, or is
  the code obsolete?). Do not delete anything there until that question is answered.

## The list (54 items outside P2pSettingsPanel)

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

Plus 46 items inside `src/components/P2pSettingsPanel.tsx`, held for the investigation above.
