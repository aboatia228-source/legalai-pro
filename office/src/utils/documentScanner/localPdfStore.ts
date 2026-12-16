// Local IndexedDB binary PDF store — keeps generated PDFs strictly local in browser storage
// alongside on-disk Case/Client folders in Electron. Completely isolated from sync queues.

const DB_NAME = 'legalai_local_pdfs_db';
const DB_VERSION = 1;
const STORE_NAME = 'pdf_blobs';

export interface StoredLocalPdfRecord {
  id: string;
  blob: Blob;
  filename: string;
  sizeBytes: number;
  savedAt: number;
}

function openPdfDb(): Promise<IDBDatabase | null> {
  if (typeof window === 'undefined' || !('indexedDB' in window)) {
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    try {
      const request = window.indexedDB.open(DB_NAME, DB_VERSION);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME, { keyPath: 'id' });
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function saveLocalPdfBlob(id: string, blob: Blob, filename: string): Promise<boolean> {
  if (!id || !blob) return false;
  const db = await openPdfDb();
  if (!db) return false;

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      const record: StoredLocalPdfRecord = {
        id,
        blob,
        filename,
        sizeBytes: blob.size,
        savedAt: Date.now(),
      };
      store.put(record);
      tx.oncomplete = () => {
        db.close();
        resolve(true);
      };
      tx.onerror = () => {
        db.close();
        resolve(false);
      };
    } catch {
      db.close();
      resolve(false);
    }
  });
}

export async function getLocalPdfBlob(id: string): Promise<StoredLocalPdfRecord | null> {
  if (!id) return null;
  const db = await openPdfDb();
  if (!db) return null;

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.get(id);
      req.onsuccess = () => {
        const result = (req.result as StoredLocalPdfRecord | undefined) || null;
        db.close();
        resolve(result);
      };
      req.onerror = () => {
        db.close();
        resolve(null);
      };
    } catch {
      db.close();
      resolve(null);
    }
  });
}

export async function deleteLocalPdfBlob(id: string): Promise<boolean> {
  if (!id) return false;
  const db = await openPdfDb();
  if (!db) return false;

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      store.delete(id);
      tx.oncomplete = () => {
        db.close();
        resolve(true);
      };
      tx.onerror = () => {
        db.close();
        resolve(false);
      };
    } catch {
      db.close();
      resolve(false);
    }
  });
}

export async function clearAllLocalPdfBlobs(): Promise<boolean> {
  const db = await openPdfDb();
  if (!db) return false;

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      store.clear();
      tx.oncomplete = () => {
        db.close();
        resolve(true);
      };
      tx.onerror = () => {
        db.close();
        resolve(false);
      };
    } catch {
      db.close();
      resolve(false);
    }
  });
}
