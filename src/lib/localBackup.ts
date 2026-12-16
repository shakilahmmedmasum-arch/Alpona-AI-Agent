import type {
  PersistenceStatus,
  Product,
  WorkspaceBackupSnapshot,
} from '../../shared/types';
import { apiFetch, getAuthToken, registerAutoMutationSync } from './api';

const DB_NAME = 'alpona_ai_persistent_v1';
const DB_VERSION = 1;
const STORE_WORKSPACE = 'workspace';
const STORE_MEDIA = 'mediaBlobs';
const WORKSPACE_KEY = 'current';

interface CachedMediaRecord {
  url: string;
  blob: Blob;
  savedAt: string;
}

let cachedDbPromise: Promise<IDBDatabase | null> | null = null;

function openBackupDb(): Promise<IDBDatabase | null> {
  if (typeof window === 'undefined' || !('indexedDB' in window)) {
    return Promise.resolve(null);
  }
  if (cachedDbPromise) return cachedDbPromise;
  cachedDbPromise = new Promise((resolve) => {
    try {
      const req = window.indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_WORKSPACE)) {
          db.createObjectStore(STORE_WORKSPACE);
        }
        if (!db.objectStoreNames.contains(STORE_MEDIA)) {
          db.createObjectStore(STORE_MEDIA, { keyPath: 'url' });
        }
      };
      req.onsuccess = () => {
        req.result.onclose = () => {
          cachedDbPromise = null;
        };
        resolve(req.result);
      };
      req.onerror = () => {
        cachedDbPromise = null;
        resolve(null);
      };
    } catch {
      cachedDbPromise = null;
      resolve(null);
    }
  });
  return cachedDbPromise;
}

function isManageableMediaUrl(url: string): boolean {
  if (!url) return false;
  return (
    url.startsWith('/api/media/') ||
    (url.startsWith('https://') && url.includes('/storage/v1/object/'))
  );
}

function extractBackupFilename(url: string): string | null {
  if (!url) return null;
  const clean = url.split('?')[0];
  const last = clean.split('/').pop() || '';
  return /^[a-zA-Z0-9_.-]+$/.test(last) ? last : null;
}

export async function cacheMediaBlobsBatch(
  entries: { url: string; blob: Blob }[]
): Promise<void> {
  const valid = entries.filter((e) => isManageableMediaUrl(e.url) && e.blob);
  if (valid.length === 0) return;
  const db = await openBackupDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_MEDIA, 'readwrite');
      const store = tx.objectStore(STORE_MEDIA);
      const savedAt = new Date().toISOString();
      for (const entry of valid) {
        store.put({ url: entry.url, blob: entry.blob, savedAt } satisfies CachedMediaRecord);
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

export async function cacheMediaBlob(url: string, blob: Blob): Promise<void> {
  await cacheMediaBlobsBatch([{ url, blob }]);
}

async function getCachedMediaBlob(url: string): Promise<CachedMediaRecord | null> {
  const db = await openBackupDb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_MEDIA, 'readonly');
      const store = tx.objectStore(STORE_MEDIA);
      const req = store.get(url);
      req.onsuccess = () => resolve((req.result as CachedMediaRecord) || null);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function getMediaBlobWithFallback(url: string): Promise<Blob | null> {
  const cached = await getCachedMediaBlob(url);
  if (cached?.blob) return cached.blob;
  try {
    const res = await fetch(url);
    if (!res.ok) return null;
    const blob = await res.blob();
    await cacheMediaBlob(url, blob);
    return blob;
  } catch {
    return null;
  }
}

export async function saveLocalWorkspaceSnapshot(
  snapshot: WorkspaceBackupSnapshot
): Promise<void> {
  const db = await openBackupDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_WORKSPACE, 'readwrite');
      tx.objectStore(STORE_WORKSPACE).put(snapshot, WORKSPACE_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

export async function loadLocalWorkspaceSnapshot(): Promise<WorkspaceBackupSnapshot | null> {
  const db = await openBackupDb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_WORKSPACE, 'readonly');
      const req = tx.objectStore(STORE_WORKSPACE).get(WORKSPACE_KEY);
      req.onsuccess = () => resolve((req.result as WorkspaceBackupSnapshot) || null);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function ensureProductMediaCached(products: Product[]): Promise<void> {
  const urls = new Set<string>();
  for (const prod of products) {
    for (const img of prod.images) {
      if (isManageableMediaUrl(img.url)) urls.add(img.url);
    }
    if (prod.videoUrl && isManageableMediaUrl(prod.videoUrl)) {
      urls.add(prod.videoUrl);
    }
  }

  for (const url of urls) {
    const existing = await getCachedMediaBlob(url);
    if (existing) continue;
    try {
      const res = await fetch(url);
      if (res.ok) {
        const blob = await res.blob();
        await cacheMediaBlob(url, blob);
      }
    } catch {
      // Ignore individual fetch errors during background caching
    }
  }
}

async function restoreMediaFilesFromCache(filenamesOrUrls: string[]): Promise<void> {
  const token = getAuthToken();
  if (!token || filenamesOrUrls.length === 0) return;

  const filesToRestore: File[] = [];
  for (const item of filenamesOrUrls) {
    const cleanFilename = extractBackupFilename(item);
    if (!cleanFilename) continue;
    const directCached = item.startsWith('http') ? await getCachedMediaBlob(item) : null;
    const cached = directCached || (await getCachedMediaBlob(`/api/media/${cleanFilename}`));
    if (cached && cached.blob) {
      filesToRestore.push(
        new File([cached.blob], cleanFilename, {
          type: cached.blob.type || 'image/webp',
        })
      );
    }
  }

  if (filesToRestore.length === 0) return;

  const CHUNK_SIZE = 5;
  for (let i = 0; i < filesToRestore.length; i += CHUNK_SIZE) {
    const chunk = filesToRestore.slice(i, i + CHUNK_SIZE);
    const formData = new FormData();
    for (const file of chunk) {
      formData.append('files', file, file.name);
    }
    try {
      await apiFetch<{ restored: string[] }>('/api/media/restore', {
        method: 'POST',
        body: formData,
      });
    } catch {
      // Continue remaining chunks if one fails
    }
  }
}

let autoSyncTimer: ReturnType<typeof setTimeout> | null = null;
let autoSyncRegistered = false;

export function initAutoBackupListener(): void {
  if (autoSyncRegistered) return;
  autoSyncRegistered = true;
  registerAutoMutationSync(() => {
    if (autoSyncTimer) clearTimeout(autoSyncTimer);
    autoSyncTimer = setTimeout(() => {
      autoSyncTimer = null;
      void syncWorkspaceSnapshotFromServer();
    }, 450);
  });
}

export async function syncWorkspaceSnapshotFromServer(_options?: {
  allowDeleteAllProducts?: boolean;
}): Promise<void> {
  if (autoSyncTimer) {
    clearTimeout(autoSyncTimer);
    autoSyncTimer = null;
  }
  if (!getAuthToken()) return;
  try {
    const res = await apiFetch<{ snapshot: WorkspaceBackupSnapshot }>('/api/system/snapshot');
    if (res.snapshot) {
      await saveLocalWorkspaceSnapshot(res.snapshot);
      ensureProductMediaCached(res.snapshot.products).catch(() => {});
    }
  } catch {
    // Non-fatal local backup sync
  }
}

export async function checkAndRecoverWorkspaceOnBoot(): Promise<{
  restored: boolean;
  restoredProducts: number;
}> {
  if (!getAuthToken()) {
    return { restored: false, restoredProducts: 0 };
  }
  try {
    const [status, serverSnapRes, localSnapshot] = await Promise.all([
      apiFetch<PersistenceStatus>('/api/system/persistence-status'),
      apiFetch<{ snapshot: WorkspaceBackupSnapshot }>('/api/system/snapshot'),
      loadLocalWorkspaceSnapshot(),
    ]);

    const localRevision = localSnapshot?.revision || 0;
    const serverRevision = status.revision || 0;
    const localUpdatedMs = Date.parse(localSnapshot?.updatedAt || '') || 0;
    const serverUpdatedMs = Date.parse(serverSnapRes.snapshot.updatedAt || '') || 0;
    const localHasCatalog = Boolean(
      localSnapshot &&
        localSnapshot.customizedByUser &&
        (localSnapshot.products.length > 0 || serverSnapRes.snapshot.products.length === 0)
    );

    if (
      localHasCatalog &&
      localSnapshot &&
      (!status.customizedByUser ||
        (localRevision > serverRevision && localUpdatedMs > serverUpdatedMs))
    ) {
      const mediaUrls = new Set<string>();
      for (const prod of localSnapshot.products) {
        for (const img of prod.images) {
          if (isManageableMediaUrl(img.url)) mediaUrls.add(img.url);
        }
        if (prod.videoUrl && isManageableMediaUrl(prod.videoUrl)) {
          mediaUrls.add(prod.videoUrl);
        }
      }

      await restoreMediaFilesFromCache(Array.from(mediaUrls));

      const snapshotToRestore: WorkspaceBackupSnapshot = {
        ...localSnapshot,
        revision: Math.max(localRevision, serverRevision) + 1,
      };

      await apiFetch('/api/system/restore-snapshot', {
        method: 'POST',
        body: JSON.stringify(snapshotToRestore),
      });
      await saveLocalWorkspaceSnapshot(snapshotToRestore);

      return {
        restored: true,
        restoredProducts: snapshotToRestore.products.length,
      };
    }

    if (status.missingMediaFiles.length > 0) {
      await restoreMediaFilesFromCache(status.missingMediaFiles);
    }

    await syncWorkspaceSnapshotFromServer();
    return { restored: false, restoredProducts: 0 };
  } catch {
    return { restored: false, restoredProducts: 0 };
  }
}

interface EmbeddedMediaEntry {
  url: string;
  mimeType: string;
  dataUrl: string;
}

interface FullExportPackage {
  format: 'alpona-full-backup-v1';
  exportedAt: string;
  snapshot: WorkspaceBackupSnapshot;
  mediaFiles: EmbeddedMediaEntry[];
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Failed to read media blob'));
    reader.readAsDataURL(blob);
  });
}

function dataUrlToBlob(dataUrl: string, fallbackMime = 'image/webp'): Blob {
  const [header, base64] = dataUrl.split(',');
  const mimeMatch = header?.match(/data:([^;]+)/);
  const mime = mimeMatch?.[1] || fallbackMime;
  const bin = atob(base64 || '');
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    bytes[i] = bin.charCodeAt(i);
  }
  return new Blob([bytes], { type: mime });
}

export async function exportFullBackupPackage(): Promise<FullExportPackage> {
  const res = await apiFetch<{ snapshot: WorkspaceBackupSnapshot }>('/api/system/snapshot');
  const snapshot = res.snapshot;
  await saveLocalWorkspaceSnapshot(snapshot);

  const mediaUrls = new Set<string>();
  for (const prod of snapshot.products) {
    for (const img of prod.images) {
      if (isManageableMediaUrl(img.url)) mediaUrls.add(img.url);
    }
    if (prod.videoUrl && isManageableMediaUrl(prod.videoUrl)) {
      mediaUrls.add(prod.videoUrl);
    }
  }

  const mediaFiles: EmbeddedMediaEntry[] = [];
  for (const url of mediaUrls) {
    try {
      let blob: Blob | null = null;
      const cached = await getCachedMediaBlob(url);
      if (cached?.blob) {
        blob = cached.blob;
      } else {
        const resp = await fetch(url);
        if (resp.ok) blob = await resp.blob();
      }
      if (blob) {
        const dataUrl = await blobToDataUrl(blob);
        mediaFiles.push({
          url,
          mimeType: blob.type || 'image/webp',
          dataUrl,
        });
      }
    } catch {
      // Skip individual unreachable media
    }
  }

  return {
    format: 'alpona-full-backup-v1',
    exportedAt: new Date().toISOString(),
    snapshot,
    mediaFiles,
  };
}

export async function importFullBackupPackage(rawJson: string): Promise<{
  productsCount: number;
  mediaRestored: number;
}> {
  const parsed = JSON.parse(rawJson) as Partial<FullExportPackage>;
  if (parsed.format !== 'alpona-full-backup-v1' || !parsed.snapshot) {
    throw new Error('সঠিক আলপনা ব্যাকআপ ফাইল (.json) নির্বাচন করুন।');
  }

  const mediaFiles = Array.isArray(parsed.mediaFiles) ? parsed.mediaFiles : [];
  const filesToUpload: File[] = [];
  const cacheEntries: { url: string; blob: Blob }[] = [];

  for (const entry of mediaFiles) {
    if (!entry?.url || !isManageableMediaUrl(entry.url) || !entry.dataUrl) continue;
    const cleanName = extractBackupFilename(entry.url);
    if (!cleanName) continue;
    const blob = dataUrlToBlob(entry.dataUrl, entry.mimeType);
    filesToUpload.push(new File([blob], cleanName, { type: blob.type }));
    cacheEntries.push({ url: entry.url, blob });
  }

  if (cacheEntries.length > 0) {
    await cacheMediaBlobsBatch(cacheEntries);
  }

  let mediaRestored = 0;
  const CHUNK_SIZE = 5;
  for (let i = 0; i < filesToUpload.length; i += CHUNK_SIZE) {
    const chunk = filesToUpload.slice(i, i + CHUNK_SIZE);
    const formData = new FormData();
    for (const file of chunk) {
      formData.append('files', file, file.name);
    }
    const upRes = await apiFetch<{ restored: string[] }>('/api/media/restore', {
      method: 'POST',
      body: formData,
    });
    mediaRestored += upRes.restored.length;
  }

  const restoreRes = await apiFetch<{ productsCount: number }>('/api/system/restore-snapshot', {
    method: 'POST',
    body: JSON.stringify(parsed.snapshot),
  });
  await syncWorkspaceSnapshotFromServer();

  return {
    productsCount: restoreRes.productsCount,
    mediaRestored,
  };
}
