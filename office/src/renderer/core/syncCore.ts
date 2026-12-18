/**
 * ==============================================================================
 * LegalAI Pro - Local Sync Engine & Optimistic Locking Coordinator
 * ==============================================================================
 * Solves the Data Overwrite bug and prevents resurrection of deleted items:
 * 1. Tracks local deletions via Tombstones (deleted_at timestamps).
 * 2. Compares per-item `updated_at` timestamps: newer always overrides older.
 * 3. Never allows synchronized data to resurrect items deleted locally.
 * 4. Keeps desktop SQLite and paired-phone records consistent.
 */

import { toEpochMs } from '../../utils/syncNormalizer';

export interface Tombstone {
  id: string;
  type:
    | 'case'
    | 'session'
    | 'client'
    | 'execution'
    | 'borrow'
    | 'note'
    | 'finance'
    | 'field_expense'
    | 'document'
    | 'archive'
    | 'audio_note'
    | 'review_case'
    | 'record';
  deletedAt: string;
}

const TOMBSTONES_STORAGE_KEY = 'legal_ai_tombstones_v1';

function tombstoneMatchesEntity(tombstone: Tombstone | undefined, entityType: Tombstone['type']): boolean {
  if (!tombstone || !tombstone.type || tombstone.type === 'record') return true;
  const aliases: Record<string, string[]> = {
    execution: ['execution', 'legal_action'],
    borrow: ['borrow', 'document_loan'],
    note: ['note', 'notebook_note'],
    finance: ['finance', 'expense', 'field_expense', 'field_expenses'],
    field_expense: ['finance', 'expense', 'field_expense', 'field_expenses'],
  };
  const accepted = aliases[entityType] || [entityType];
  return accepted.includes(tombstone.type);
}

/**
 * Loads the tombstone registry from local storage
 */
export function getLocalTombstones(): Record<string, Tombstone> {
  try {
    const raw = localStorage.getItem(TOMBSTONES_STORAGE_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

/**
 * Persists incoming remote tombstones (from another paired device) without triggering redundant IPC deletes.
 */
export function recordRemoteTombstones(
  incomingDeletedIds: Record<string, any> | undefined | null
): { tombstones: Record<string, Tombstone>; addedOrUpdatedCount: number } {
  const current = getLocalTombstones();
  if (!incomingDeletedIds || typeof incomingDeletedIds !== 'object') {
    return { tombstones: current, addedOrUpdatedCount: 0 };
  }

  let addedOrUpdatedCount = 0;
  for (const [id, rawVal] of Object.entries(incomingDeletedIds)) {
    if (!id) continue;
    const deletedAtRaw =
      typeof rawVal === 'object' && rawVal !== null
        ? rawVal.deletedAt || rawVal.deleted_at || rawVal.timestamp || new Date().toISOString()
        : typeof rawVal === 'number'
        ? new Date(rawVal).toISOString()
        : String(rawVal || new Date().toISOString());
    const typeVal: Tombstone['type'] =
      typeof rawVal === 'object' && rawVal !== null && rawVal.type
        ? rawVal.type
        : 'record';

    const existing = current[id];
    const nextMs = toEpochMs(deletedAtRaw, Date.now());
    const existingMs = existing ? toEpochMs(existing.deletedAt, 0) : -1;

    if (!existing || nextMs > existingMs) {
      current[id] = {
        id,
        type: typeVal,
        deletedAt: new Date(nextMs).toISOString(),
      };
      addedOrUpdatedCount++;
    }
  }

  if (addedOrUpdatedCount > 0) {
    try {
      localStorage.setItem(TOMBSTONES_STORAGE_KEY, JSON.stringify(current));
    } catch (e) {
      console.warn('Failed to persist remote tombstones to localStorage:', e);
    }
  }

  return { tombstones: current, addedOrUpdatedCount };
}

export function replaceLocalTombstones(
  incomingDeletedIds: Record<string, any> | undefined | null
): Record<string, Tombstone> {
  const next: Record<string, Tombstone> = {};
  if (incomingDeletedIds && typeof incomingDeletedIds === 'object') {
    for (const [id, rawVal] of Object.entries(incomingDeletedIds)) {
      if (!id || !rawVal) continue;
      const deletedAtRaw =
        typeof rawVal === 'object'
          ? rawVal.deletedAt || rawVal.deleted_at || rawVal.updated_at || rawVal.timestamp || new Date().toISOString()
          : typeof rawVal === 'number'
          ? new Date(rawVal).toISOString()
          : String(rawVal);
      const nextMs = toEpochMs(deletedAtRaw, Date.now());
      next[id] = {
        id,
        type: typeof rawVal === 'object' && rawVal.type ? rawVal.type : 'record',
        deletedAt: new Date(nextMs).toISOString(),
      };
    }
  }
  try {
    localStorage.setItem(TOMBSTONES_STORAGE_KEY, JSON.stringify(next));
  } catch (e) {
    console.warn('Failed to replace tombstones in localStorage:', e);
  }
  return next;
}

/**
 * Removes restored record IDs from the local tombstone registry so backup recovery
 * is not shadowed or silently dropped during sync/storage persistence.
 */
export function clearLocalTombstonesForIds(ids: string[]): Record<string, Tombstone> {
  const current = getLocalTombstones();
  if (!Array.isArray(ids) || ids.length === 0) return current;

  let changed = false;
  for (const rawId of ids) {
    const id = String(rawId || '').trim();
    if (id && Object.prototype.hasOwnProperty.call(current, id)) {
      delete current[id];
      changed = true;
    }
  }

  if (changed) {
    try {
      localStorage.setItem(TOMBSTONES_STORAGE_KEY, JSON.stringify(current));
    } catch (e) {
      console.warn('Failed to clear restored tombstones in localStorage:', e);
    }
  }
  return current;
}

/**
 * Records a local deletion so synchronized data cannot restore it.
 */
export function recordLocalDeletion(
  id: string,
  type: Tombstone['type']
): void {
  const current = getLocalTombstones();
  current[id] = {
    id,
    type,
    deletedAt: new Date().toISOString(),
  };

  try {
    localStorage.setItem(TOMBSTONES_STORAGE_KEY, JSON.stringify(current));
  } catch (e) {
    console.warn('Failed to save tombstone to localStorage:', e);
  }

  // Also notify desktop IPC if in Electron environment
  if (typeof window !== 'undefined' && (window as any).electronAPI) {
    const api = (window as any).electronAPI;
    if (type === 'case' && api.deleteCase) {
      api.deleteCase(id).catch(() => {});
    } else if (type === 'session') {
      if (api.deleteHearing) {
        api.deleteHearing(id).catch(() => {});
      } else if (api.deleteSession) {
        api.deleteSession(id).catch(() => {});
      }
    } else if (type === 'client' && api.deleteClient) {
      api.deleteClient(id).catch(() => {});
    } else if (type === 'document' && api.deleteDocumentItem) {
      api.deleteDocumentItem(id).catch(() => {});
    } else if (type === 'audio_note' && api.deleteAudioNote) {
      api.deleteAudioNote(id).catch(() => {});
    } else if ((type === 'finance' || type === 'field_expense') && api.deleteExpense) {
      api.deleteExpense(id).catch(() => {});
    }
  }
}

/**
 * Merge an array of local items with remote items using Optimistic Locking (updated_at)
 * and Tombstone filtering (both preventing resurrection AND removing locally cached items deleted remotely).
 */
export function mergeWithOptimisticLocking<
  T extends { id: string; updated_at?: string; updatedAt?: number | string; isDeleted?: boolean; is_deleted?: boolean }
>(
  localItems: T[],
  remoteItems: T[] | undefined,
  type: Tombstone['type']
): { merged: T[]; hasChanges: boolean } {
  const tombstones = getLocalTombstones();
  const localMap = new Map<string, T>();
  localItems.forEach((item) => {
    if (item && item.id) localMap.set(item.id, item);
  });

  let hasChanges = false;
  const mergedMap = new Map<string, T>(localMap);

  if (Array.isArray(remoteItems)) {
    for (const remote of remoteItems) {
      if (!remote || !remote.id) continue;

      const remoteTime = toEpochMs(remote.updatedAt ?? remote.updated_at, 0);
      const isRemoteDeleted = Boolean(remote.isDeleted ?? remote.is_deleted ?? false);

      if (isRemoteDeleted) {
        recordRemoteTombstones({
          [remote.id]: { id: remote.id, type, deletedAt: new Date(remoteTime || Date.now()).toISOString() },
        });
        const local = mergedMap.get(remote.id);
        const localTime = local ? toEpochMs(local.updatedAt ?? local.updated_at, 0) : 0;
        if (local && remoteTime >= localTime) {
          mergedMap.delete(remote.id);
          hasChanges = true;
        }
        continue;
      }

      // Check if item was deleted locally/remotely
      const tombstone = tombstones[remote.id];
      if (!tombstoneMatchesEntity(tombstone, type)) {
        const local = localMap.get(remote.id);
        if (!local) {
          mergedMap.set(remote.id, remote);
          hasChanges = true;
        }
        continue;
      }
      if (tombstone) {
        const deleteTime = toEpochMs(tombstone.deletedAt, 0);
        if (remoteTime <= deleteTime) {
          if (mergedMap.has(remote.id)) {
            mergedMap.delete(remote.id);
            hasChanges = true;
          }
          continue; // Do not resurrect
        }
      }

      const local = localMap.get(remote.id);
      if (!local) {
        mergedMap.set(remote.id, remote);
        hasChanges = true;
      } else {
        const localTime = toEpochMs(local.updatedAt ?? local.updated_at, 0);
        if (remoteTime > localTime) {
          mergedMap.set(remote.id, { ...local, ...remote, isDeleted: false });
          hasChanges = true;
        }
      }
    }
  }

  // Explicitly prune any locally cached items that are shadowed by an active tombstone or marked isDeleted
  const latestTombstones = getLocalTombstones();
  for (const [id, existing] of mergedMap.entries()) {
    if (existing.isDeleted || existing.is_deleted) {
      mergedMap.delete(id);
      hasChanges = true;
      continue;
    }
    const tombstone = latestTombstones[id];
    if (!tombstoneMatchesEntity(tombstone, type)) continue;
    if (!tombstone) continue;
    const existingTime = toEpochMs(existing.updatedAt ?? existing.updated_at, 0);
    const deleteTime = toEpochMs(tombstone.deletedAt, 0);
    if (deleteTime >= existingTime) {
      mergedMap.delete(id);
      hasChanges = true;
    }
  }

  return {
    merged: Array.from(mergedMap.values()),
    hasChanges,
  };
}
