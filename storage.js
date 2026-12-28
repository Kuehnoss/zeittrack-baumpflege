/**
 * Dual-Mode Storage Layer + Cookie-Schutz:
 * - Verwendet automatisch den lokalen Node.js-Server (/api/...) zur dauerhaften Speicherung auf der Festplatte.
 * - Nutzt ohne Server IndexedDB (KEINE Cookies!) + fordert Persistent Storage (navigator.storage.persist()) an.
 * - Unterstützt auf Desktop-Browsern (Chrome/Edge) zusätzlich automatische Synchronisation in eine echte lokale Datei
 *   (File System Access API), die selbst beim Löschen aller Cookies & Websitedaten erhalten bleibt.
 * - Vollständige Backups betten alle Übernachtungsbelege (PDF/Fotos) als Base64 mit ein.
 */

const IDB_NAME = 'arbeitszeit_app_db_v1';
const IDB_STORE_STATE = 'app_state';
const IDB_STORE_FILES = 'receipt_files';
const IDB_FILE_HANDLE_KEY = 'linked_backup_file_handle';

function defaultState() {
  return {
    workEntries: [],
    travelEntries: [],
    receipts: [],
    activeSession: null,
    activeTrip: null,
    savedPlaces: ['Zuhause', 'Betriebshof'],
    lastBackupAt: null,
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

function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result || '');
      const comma = result.indexOf(',');
      resolve(comma >= 0 ? result.slice(comma + 1) : result);
    };
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

function base64ToBlob(base64, mimeType = 'application/octet-stream') {
  const binary = atob(base64);
  const len = binary.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Blob([bytes], { type: mimeType });
}

export class StorageAdapter {
  constructor() {
    this.mode = 'idb'; // 'server' or 'idb'
    this.objectUrls = new Map();
    this.isPersisted = false;
    this.storageEstimate = null;
    this.linkedFileHandle = null;
    this.linkedFileName = null;
    this.lastFileSyncAt = null;
    this.lastFileSyncError = null;
  }

  supportsFileSync() {
    return typeof window.showSaveFilePicker === 'function';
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

    // Browser bitten, IndexedDB nicht automatisch zu löschen
    await this.requestPersistentStorage();

    // Vorhandene verknüpfte lokale Datei wiederherstellen (Desktop Chrome/Edge)
    if (this.supportsFileSync()) {
      try {
        const handle = await idbGet(IDB_STORE_STATE, IDB_FILE_HANDLE_KEY);
        if (handle && handle.name) {
          this.linkedFileHandle = handle;
          this.linkedFileName = handle.name;
        }
      } catch (_) {
        // Ignorieren
      }
    }

    return this.mode;
  }

  async requestPersistentStorage() {
    try {
      if (navigator.storage && typeof navigator.storage.persisted === 'function') {
        let persisted = await navigator.storage.persisted();
        if (!persisted && typeof navigator.storage.persist === 'function') {
          persisted = await navigator.storage.persist();
        }
        this.isPersisted = Boolean(persisted);
      }
      if (navigator.storage && typeof navigator.storage.estimate === 'function') {
        this.storageEstimate = await navigator.storage.estimate();
      }
    } catch (_) {
      this.isPersisted = false;
    }
    return this.isPersisted;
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
      savedPlaces: state.savedPlaces || ['Zuhause', 'Betriebshof'],
      lastBackupAt: state.lastBackupAt || null,
    };

    if (this.mode === 'server') {
      const res = await fetch('/api/data', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      if (!res.ok) throw new Error('Speichern auf Server fehlgeschlagen.');
    } else {
      await idbPut(IDB_STORE_STATE, 'main', payload);
    }

    // Automatisch in verknüpfte lokale Datei schreiben (falls aktiv & Berechtigung vorhanden)
    if (this.linkedFileHandle) {
      await this.syncToLinkedFile(payload, false);
    }
  }

  // ==================== LOKALE DATEI AUTO-SPEICHER (CHROME / EDGE DESKTOP) ====================
  async linkLocalFile(state) {
    if (!this.supportsFileSync()) {
      throw new Error('Automatische Dateiverknüpfung wird nur in Desktop-Chrome/Edge unterstützt. Nutze stattdessen das Voll-Backup.');
    }
    const handle = await window.showSaveFilePicker({
      suggestedName: 'ZeitTrack-Daten.json',
      types: [
        {
          description: 'ZeitTrack Sicherungsdatei (JSON)',
          accept: { 'application/json': ['.json'] },
        },
      ],
    });
    this.linkedFileHandle = handle;
    this.linkedFileName = handle.name;
    this.lastFileSyncError = null;
    if (this.mode === 'idb') {
      await idbPut(IDB_STORE_STATE, IDB_FILE_HANDLE_KEY, handle).catch(() => {});
    }
    await this.syncToLinkedFile(state, true);
    return handle.name;
  }

  async unlinkLocalFile() {
    this.linkedFileHandle = null;
    this.linkedFileName = null;
    this.lastFileSyncAt = null;
    this.lastFileSyncError = null;
    if (this.mode === 'idb') {
      await idbDelete(IDB_STORE_STATE, IDB_FILE_HANDLE_KEY).catch(() => {});
    }
  }

  async syncToLinkedFile(state, requestPermission = false) {
    if (!this.linkedFileHandle) return false;
    try {
      const opts = { mode: 'readwrite' };
      let perm = await this.linkedFileHandle.queryPermission(opts);
      if (perm !== 'granted' && requestPermission) {
        perm = await this.linkedFileHandle.requestPermission(opts);
      }
      if (perm !== 'granted') {
        this.lastFileSyncError = 'Schreibrecht bitte kurz neu bestätigen.';
        return false;
      }
      const snapshot = await this.buildFullBackupSnapshot(state);
      const writable = await this.linkedFileHandle.createWritable();
      await writable.write(JSON.stringify(snapshot, null, 2));
      await writable.close();
      this.lastFileSyncAt = new Date().toISOString();
      this.lastFileSyncError = null;
      return true;
    } catch (err) {
      this.lastFileSyncError = err.message || 'Schreiben in lokale Datei fehlgeschlagen.';
      return false;
    }
  }

  async buildFullBackupSnapshot(state) {
    const receiptFiles = {};
    for (const r of state.receipts || []) {
      if (!r || !r.storedName) continue;
      try {
        if (this.mode === 'server' && r.url) {
          const res = await fetch(r.url);
          if (res.ok) {
            const blob = await res.blob();
            receiptFiles[r.storedName] = {
              fileName: r.fileName || 'beleg',
              mimeType: r.mimeType || blob.type || 'application/octet-stream',
              size: blob.size,
              dataBase64: await blobToBase64(blob),
            };
          }
        } else {
          const rec = await idbGet(IDB_STORE_FILES, r.storedName);
          if (rec && rec.blob) {
            receiptFiles[r.storedName] = {
              fileName: rec.fileName || r.fileName || 'beleg',
              mimeType: rec.mimeType || r.mimeType || rec.blob.type || 'application/octet-stream',
              size: rec.size || rec.blob.size,
              dataBase64: await blobToBase64(rec.blob),
            };
          }
        }
      } catch (_) {
        // Ein fehlender Einzelbeleg blockiert das Gesamt-Backup nicht
      }
    }

    return {
      exportedAt: new Date().toISOString(),
      version: 2,
      workEntries: state.workEntries || [],
      travelEntries: state.travelEntries || [],
      receipts: state.receipts || [],
      savedPlaces: state.savedPlaces || ['Zuhause', 'Betriebshof'],
      activeSession: state.activeSession || null,
      activeTrip: state.activeTrip || null,
      receiptFiles,
    };
  }

  async restoreReceiptFiles(receipts = [], receiptFiles = {}) {
    if (!receiptFiles || typeof receiptFiles !== 'object') return [];
    const updatedReceipts = [];
    for (const r of receipts) {
      const copy = { ...r };
      const embedded = copy.storedName ? receiptFiles[copy.storedName] : null;
      if (embedded && embedded.dataBase64) {
        if (this.mode === 'server') {
          try {
            const res = await fetch('/api/receipts/upload', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                fileName: embedded.fileName || copy.fileName || 'beleg',
                mimeType: embedded.mimeType || copy.mimeType || 'application/octet-stream',
                dataBase64: embedded.dataBase64,
              }),
            });
            if (res.ok) {
              const uploaded = await res.json();
              copy.storedName = uploaded.storedName;
              copy.url = uploaded.url;
              copy.size = uploaded.size;
            }
          } catch (_) {
            // Ignorieren
          }
        } else {
          const blob = base64ToBlob(embedded.dataBase64, embedded.mimeType || copy.mimeType);
          await idbPut(IDB_STORE_FILES, copy.storedName, {
            blob,
            fileName: embedded.fileName || copy.fileName || 'beleg',
            mimeType: embedded.mimeType || copy.mimeType || 'application/octet-stream',
            size: embedded.size || blob.size,
          });
          copy.url = null;
        }
      }
      updatedReceipts.push(copy);
    }
    return updatedReceipts;
  }

  // ==================== BELEG-DATEIEN ====================
  async uploadReceiptFile(file) {
    if (this.mode === 'server') {
      const dataBase64 = await blobToBase64(file);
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
