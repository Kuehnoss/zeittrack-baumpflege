/**
 * Dual-Mode Storage Layer:
 * - Verwendet automatisch den lokalen Node.js-Server (/api/...) zur dauerhaften Speicherung auf der Festplatte (data/store.json + data/uploads/).
 * - Fällt nahtlos auf IndexedDB zurück, falls public/index.html direkt ohne Server geöffnet wird.
 */

const IDB_NAME = 'arbeitszeit_app_db_v1';
const IDB_STORE_STATE = 'app_state';
const IDB_STORE_FILES = 'receipt_files';

function defaultState() {
  return {
    workEntries: [],
    travelEntries: [],
    receipts: [],
    activeSession: null,
    activeTrip: null,
    savedPlaces: ['Zuhause', 'Betriebshof'],
  };
}

function openIdb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(IDB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(IDB_STORE_STATE)) {
        db.createObjectStore(IDB_STORE_STATE);
      }
      if (!db.objectStoreNames.contains(IDB_STORE_FILES)) {
        db.createObjectStore(IDB_STORE_FILES);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function idbGet(storeName, key) {
  const db = await openIdb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readonly');
    const req = tx.objectStore(storeName).get(key);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function idbPut(storeName, key, value) {
  const db = await openIdb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readwrite');
    tx.objectStore(storeName).put(value, key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

async function idbDelete(storeName, key) {
  const db = await openIdb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readwrite');
    tx.objectStore(storeName).delete(key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

function fileToBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result || '');
      const comma = result.indexOf(',');
      resolve(comma >= 0 ? result.slice(comma + 1) : result);
    };
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

export class StorageAdapter {
  constructor() {
    this.mode = 'idb'; // 'server' or 'idb'
    this.objectUrls = new Map();
  }

  async init() {
    if (window.location.protocol.startsWith('http')) {
      try {
        const res = await fetch('/api/health', { cache: 'no-store' });
        if (res.ok) {
          this.mode = 'server';
          return this.mode;
        }
      } catch (_) {
        // Fallback to IndexedDB
      }
    }
    this.mode = 'idb';
    return this.mode;
  }

  async loadState() {
    if (this.mode === 'server') {
      const res = await fetch('/api/data', { cache: 'no-store' });
      if (!res.ok) throw new Error('Daten konnten nicht vom Server geladen werden.');
      const data = await res.json();
      return { ...defaultState(), ...data };
    }
    const saved = await idbGet(IDB_STORE_STATE, 'main');
    return { ...defaultState(), ...(saved || {}) };
  }

  async saveState(state) {
    const payload = {
      workEntries: state.workEntries || [],
      travelEntries: state.travelEntries || [],
      receipts: state.receipts || [],
      activeSession: state.activeSession || null,
      activeTrip: state.activeTrip || null,
      savedPlaces: state.savedPlaces || ['Zuhause', 'Büro'],
    };

    if (this.mode === 'server') {
      const res = await fetch('/api/data', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      if (!res.ok) throw new Error('Speichern auf Server fehlgeschlagen.');
      return;
    }

    await idbPut(IDB_STORE_STATE, 'main', payload);
  }

  async uploadReceiptFile(file) {
    if (this.mode === 'server') {
      const dataBase64 = await fileToBase64(file);
      const res = await fetch('/api/receipts/upload', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fileName: file.name,
          mimeType: file.type,
          dataBase64,
        }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.error || 'Beleg-Upload fehlgeschlagen.');
      }
      return await res.json();
    }

    // IndexedDB mode: store the Blob directly
    const storedName = `idb_${Date.now()}_${Math.random().toString(36).slice(2, 8)}_${file.name}`;
    await idbPut(IDB_STORE_FILES, storedName, {
      blob: file,
      fileName: file.name,
      mimeType: file.type || 'application/octet-stream',
      size: file.size,
    });

    return {
      storedName,
      fileName: file.name,
      mimeType: file.type || 'application/octet-stream',
      size: file.size,
      url: null,
    };
  }

  async getReceiptFileUrl(receipt) {
    if (this.mode === 'server' && receipt.url) {
      return receipt.url;
    }
    if (receipt.storedName && this.objectUrls.has(receipt.storedName)) {
      return this.objectUrls.get(receipt.storedName);
    }
    if (receipt.storedName) {
      const record = await idbGet(IDB_STORE_FILES, receipt.storedName);
      if (record && record.blob) {
        const objUrl = URL.createObjectURL(record.blob);
        this.objectUrls.set(receipt.storedName, objUrl);
        return objUrl;
      }
    }
    return receipt.url || null;
  }

  async deleteReceiptFile(receipt) {
    if (!receipt || !receipt.storedName) return;
    if (this.objectUrls.has(receipt.storedName)) {
      URL.revokeObjectURL(this.objectUrls.get(receipt.storedName));
      this.objectUrls.delete(receipt.storedName);
    }
    if (this.mode === 'server') {
      await fetch(`/api/receipts/file/${encodeURIComponent(receipt.storedName)}`, {
        method: 'DELETE',
      }).catch(() => {});
      return;
    }
    await idbDelete(IDB_STORE_FILES, receipt.storedName).catch(() => {});
  }
}
