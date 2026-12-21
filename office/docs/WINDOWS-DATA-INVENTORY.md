# Every place the Windows app writes, and what uninstall does today

Written 2026-12-16. Evidence is the code, not the installer's behaviour on a machine we have not seen.

## 1. The data root (everything that matters)

`electron/main.cjs` sets `app.setPath('userData', …)` before the single-instance lock and before any
window exists, so the whole application, including the Chromium profile, lives in one folder:

| Folder | What it is |
| --- | --- |
| `%APPDATA%\LegalAIPro-Main` | بيانات المكتب: المخزن والمفتاح والنسخ والسجلات وبروفايل المتصفح |

Inside it:

- `.office_sync_db.json` — the office store: clients, cases, sessions, documents, notes, finance,
  users, lawyerDevices, meshConfig, audit log.
- `db_data_key.json` — the key that encrypts the store, when it is encrypted.
- `.office_sync_backups\` — web backups the server prunes to the last 2 (`BACKUPS_DIR`, server.ts).
- `LegalAIPro_BackupControl\` — restore staging (`incoming-*`), the restore journal, the operation
  lock, `before-restore-*` folders, `restore-result.json`.
- `hub.log`, `mesh-init-error.log` — the hub's own log.
- `ports.json`, `app-mode.json`, `.env` — port overrides, mode, environment.
- The Chromium profile: `Local Storage` (the renderer's `pro_clients`, `pro_finance_transactions`,
  `app_role_profile_cache`, `legalai_device_id`, the hub token), `IndexedDB`, `Session Storage`,
  `Cache`, `Code Cache`, `GPUCache`, `Crashpad`, `Preferences`, `Local State`.
- Any backup folder he configured (`backupDirectory` in `meshConfig`).

## 2. Program files

- `%LOCALAPPDATA%\Programs\Legal AI Pro\` — per-user install (`perMachine: false`), with the app,
  resources and `Uninstall Legal AI Pro.exe`.
- `%LOCALAPPDATA%\Programs\Legal AI Pro Assistant\` — pinned by `build/installer-assistant.nsh`.
- Nothing in `Program Files`, nothing in `ProgramData` by design. The app never writes into its own
  install folder (checked: no writes through `getAppPath()` / `process.resourcesPath`).

## 3. Registry

- `HKCU\Software\Microsoft\Windows\CurrentVersion\Run` — auto-start, written by
  `registerAutoStart()` on **every** launch, with `--hidden`.
- `HKCU` **and** `HKLM` `Software\Microsoft\Windows\CurrentVersion\Uninstall\<appId>` — `InstallLocation`,
  written by the `.nsh` `preInit` macro. A per-user installer writing HKLM needs elevation.

## 4. Shortcuts and temp

- Desktop and Start Menu shortcuts (`createDesktopShortcut`, `createStartMenuShortcut`).
- `%TEMP%` while the installer unpacks.

## 5. Older builds wrote somewhere else

`app.setPath('userData', …)` arrived on 2026-12-14 16:15 (commit d5c5cf5). Before that the app used
Electron's default userData, which is `%APPDATA%\<name>` — for this project `%APPDATA%\legalai-pro`
(and possibly `%APPDATA%\Legal AI Pro` from an earlier product name). Anything created before that
date is still there, with its own store, key and Chromium profile.

## 6. What uninstall does today

`electron-builder.main.json` and `electron-builder.assistant.json` both set
`"deleteAppDataOnUninstall": false`. The uninstaller removes the program files, shortcuts and the
uninstall registry keys. It does **not** touch the data root, the auto-start entry, or the older
`%APPDATA%\legalai-pro` folder. Nothing prints the list of what it is leaving behind.

So a reinstall finds the old store, the old users, the old device bindings and the old renderer
localStorage, because none of them were ever in the path he was told to delete — and the folder name
(`LegalAIPro-Main`) does not match the product name (`Legal AI Pro`) he would search for.

## 7. The rule this breaks

The office PC is currently represented as a *user account* plus a *device id* inside it, created
automatically on first launch (`SessionGate` auto-claims `general_manager`; `claim-owner` stores
`deviceIds: [the browser's device id]`). The machine has no identity of its own. That is why
disconnecting "the device" logs the office out, and why a second general manager is hard to remove:
`DELETE /api/access/users/:uid` refuses to delete your own account and refuses to delete the last
active general manager, and deleting the account that owns the office PC's device id revokes that
device — the office drops back to the login screen.
