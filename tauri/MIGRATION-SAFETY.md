# Office data cutover

The Windows proof uses synthetic data in the hub JSON. It does not prove that an existing installation's encrypted desktop store is covered by that JSON. Electron may have both files. Leave both unchanged during preflight. Do not upload either file, its key, or row-level differences.

`office/electron/tauriMigrationPreflight.cjs` is a read-only comparison for use by a future local migration flow. The encrypted source must be read under the same Windows account that owns the existing key. It checks that legacy records are covered by the hub by ID **and contents**. It reports collection counts and remaining differences, never row data. Unknown data, duplicates, unreadable sources, and changed source files block cutover. Extra hub rows are not treated as lost data; they still need preservation in any eventual backup.

A green comparison does not approve migration. Before replacing the working app, verify a full backup by restoring it into an isolated folder and opening that copy. Keep the legacy files intact. Do not merge silently when records differ, and do not rename live files until the authorized cutover and rollback plan are settled. No migration, rename, or change to the owner's installations is performed by this preflight.
