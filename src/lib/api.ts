import { getFreshSupabaseAccessToken, getSupabaseClient } from './supabase';

// Session token is held strictly in JS memory (never localStorage/sessionStorage)
let memoryAuthToken: string | null = null;

export function setAuthToken(token: string | null): void {
  memoryAuthToken = token;
}

export function getAuthToken(): string | null {
  return memoryAuthToken;
}

export class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

let autoMutationSyncHandler: (() => void) | null = null;
let sessionRecoveryHandler: (() => Promise<boolean>) | null = null;
let unauthorizedHandler: (() => void) | null = null;
let inFlightSessionRecovery: Promise<boolean> | null = null;

export function registerAutoMutationSync(handler: () => void): void {
  autoMutationSyncHandler = handler;
}

export function registerSessionHandlers(handlers: {
  onRecoverSession?: () => Promise<boolean>;
  onUnauthorized?: () => void;
}): void {
  sessionRecoveryHandler = handlers.onRecoverSession || null;
  unauthorizedHandler = handlers.onUnauthorized || null;
}

async function tryRecoverSessionOnce(): Promise<boolean> {
  if (!sessionRecoveryHandler) return false;
  if (!inFlightSessionRecovery) {
    inFlightSessionRecovery = sessionRecoveryHandler()
      .catch(() => false)
      .finally(() => {
        inFlightSessionRecovery = null;
      });
  }
  return inFlightSessionRecovery;
}

function shouldAutoSyncPath(path: string, method: string): boolean {
  const m = method.toUpperCase();
  if (m === 'GET' || m === 'HEAD' || m === 'OPTIONS') return false;
  return (
    path.startsWith('/api/products') ||
    path.startsWith('/api/orders') ||
    path.startsWith('/api/ai-brain') ||
    path.startsWith('/api/settings') ||
    path.startsWith('/api/conversations')
  );
}

export async function apiFetch<T>(
  path: string,
  options: RequestInit = {},
  _retried = false
): Promise<T> {
  const headers = new Headers(options.headers || {});

  let activeToken = memoryAuthToken;
  const isLocalHmacToken = Boolean(activeToken && activeToken.split('.').length === 2);
  if (
    !isLocalHmacToken &&
    !path.startsWith('/api/auth/login') &&
    !path.startsWith('/api/auth/setup') &&
    !path.startsWith('/api/auth/status')
  ) {
    const sbToken = await getFreshSupabaseAccessToken().catch(() => null);
    if (sbToken) {
      activeToken = sbToken;
      memoryAuthToken = sbToken;
    }
  }

  if (activeToken) {
    headers.set('Authorization', `Bearer ${activeToken}`);
  }
  if (!(options.body instanceof FormData) && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const res = await fetch(path, {
    ...options,
    headers,
  });

  if (res.status === 401 && !_retried && !path.startsWith('/api/auth/')) {
    if (!isLocalHmacToken) {
      const sbClient = getSupabaseClient();
      if (sbClient) {
        const refreshed = await sbClient.auth.refreshSession().catch(() => null);
        const nextToken = refreshed?.data.session?.access_token;
        if (nextToken) {
          setAuthToken(nextToken);
          return apiFetch<T>(path, options, true);
        }
      }
    }
    const recovered = await tryRecoverSessionOnce();
    if (recovered) {
      return apiFetch<T>(path, options, true);
    }
    setAuthToken(null);
    unauthorizedHandler?.();
  }

  const contentType = res.headers.get('content-type') || '';
  const data = contentType.includes('application/json') ? await res.json() : await res.text();

  if (!res.ok) {
    const msg =
      typeof data === 'object' && data && 'error' in data
        ? String((data as { error: unknown }).error)
        : `HTTP ${res.status} ত্রুটি`;
    throw new ApiError(msg, res.status);
  }

  if (autoMutationSyncHandler && shouldAutoSyncPath(path, options.method || 'GET')) {
    autoMutationSyncHandler();
  }

  return data as T;
}

export interface UploadedMediaFile {
  url: string;
  filename: string;
  originalName: string;
  mimeType: string;
  size: number;
}

export async function uploadMediaFiles(files: File[]): Promise<UploadedMediaFile[]> {
  const formData = new FormData();
  for (const file of files) {
    formData.append('files', file);
  }
  const res = await apiFetch<{ files: UploadedMediaFile[] }>('/api/media/upload', {
    method: 'POST',
    body: formData,
  });
  return res.files;
}

async function canvasToCompressedFile(
  canvas: HTMLCanvasElement,
  originalFile: File
): Promise<File> {
  const baseName = originalFile.name.replace(/\.[^/.]+$/, '') || 'photo';
  const tryEncode = (mime: string, quality: number) =>
    new Promise<Blob | null>((res) => canvas.toBlob((b) => res(b), mime, quality));

  let blob = await tryEncode('image/webp', 0.8);
  if (!blob || blob.type !== 'image/webp') {
    // Fallback for browsers (e.g. older iOS Safari) that do not encode WebP and return PNG
    blob = await tryEncode('image/jpeg', 0.82);
  }

  const isStandardMime =
    originalFile.type === 'image/jpeg' ||
    originalFile.type === 'image/webp' ||
    originalFile.type === 'image/png';

  if (!blob || (isStandardMime && blob.size >= originalFile.size)) {
    return originalFile;
  }

  const ext = blob.type === 'image/jpeg' ? '.jpg' : '.webp';
  return new File([blob], `${baseName}${ext}`, { type: blob.type });
}

async function optimizeImageForUpload(file: File): Promise<File> {
  const isLightweightStandard =
    file.size <= 160 * 1024 &&
    (file.type === 'image/jpeg' || file.type === 'image/webp' || file.type === 'image/png');
  if (isLightweightStandard) {
    return file;
  }

  const maxDim = 1024;

  // Fast low-memory path using createImageBitmap + immediate .close()
  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await Promise.race([
        createImageBitmap(file),
        new Promise<never>((_, reject) => setTimeout(() => reject(new Error('timeout')), 8000)),
      ]);
      try {
        let { width, height } = bitmap;
        if (width > maxDim || height > maxDim) {
          const ratio = Math.min(maxDim / width, maxDim / height);
          width = Math.max(1, Math.round(width * ratio));
          height = Math.max(1, Math.round(height * ratio));
        }
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) return file;
        ctx.drawImage(bitmap, 0, 0, width, height);
        return await canvasToCompressedFile(canvas, file);
      } finally {
        bitmap.close();
      }
    } catch {
      // Fall back to <img> loader below
    }
  }

  return new Promise<File>((resolve) => {
    const objectUrl = URL.createObjectURL(file);
    const img = new Image();
    const timer = setTimeout(() => {
      URL.revokeObjectURL(objectUrl);
      resolve(file);
    }, 8000);

    img.onload = async () => {
      clearTimeout(timer);
      try {
        let { width, height } = img;
        if (width > maxDim || height > maxDim) {
          const ratio = Math.min(maxDim / width, maxDim / height);
          width = Math.max(1, Math.round(width * ratio));
          height = Math.max(1, Math.round(height * ratio));
        }
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          URL.revokeObjectURL(objectUrl);
          resolve(file);
          return;
        }
        ctx.drawImage(img, 0, 0, width, height);
        URL.revokeObjectURL(objectUrl);
        resolve(await canvasToCompressedFile(canvas, file));
      } catch {
        URL.revokeObjectURL(objectUrl);
        resolve(file);
      }
    };
    img.onerror = () => {
      clearTimeout(timer);
      URL.revokeObjectURL(objectUrl);
      resolve(file);
    };
    img.src = objectUrl;
  });
}

async function uploadBatchWithRetry(
  files: File[]
): Promise<{ uploaded: UploadedMediaFile[]; sourceFiles: File[]; failedCount: number }> {
  try {
    const uploaded = await uploadMediaFiles(files);
    return { uploaded, sourceFiles: files, failedCount: 0 };
  } catch (err) {
    // Do not retry auth/permission errors
    if (err instanceof ApiError && (err.status === 401 || err.status === 403)) {
      throw err;
    }
  }

  // Retry batch once
  try {
    const uploaded = await uploadMediaFiles(files);
    return { uploaded, sourceFiles: files, failedCount: 0 };
  } catch {
    // Isolate any corrupt file by uploading individually
    if (files.length === 1) {
      return { uploaded: [], sourceFiles: [], failedCount: 1 };
    }
    const uploaded: UploadedMediaFile[] = [];
    const sourceFiles: File[] = [];
    let failedCount = 0;
    for (const single of files) {
      try {
        const res = await uploadMediaFiles([single]);
        if (res[0]) {
          uploaded.push(res[0]);
          sourceFiles.push(single);
        } else {
          failedCount += 1;
        }
      } catch (singleErr) {
        if (singleErr instanceof ApiError && (singleErr.status === 401 || singleErr.status === 403)) {
          throw singleErr;
        }
        failedCount += 1;
      }
    }
    return { uploaded, sourceFiles, failedCount };
  }
}

export async function uploadMediaFilesFast(
  files: File[],
  options?: {
    onProgress?: (completed: number, total: number) => void;
    onBatchUploaded?: (batch: UploadedMediaFile[]) => void;
    onPartialFailures?: (failedCount: number) => void;
  }
): Promise<UploadedMediaFile[]> {
  const total = files.length;
  if (total === 0) return [];

  const CHUNK_SIZE = 4;
  const CONCURRENCY = 4;
  const chunks: File[][] = [];
  for (let i = 0; i < files.length; i += CHUNK_SIZE) {
    chunks.push(files.slice(i, i + CHUNK_SIZE));
  }

  let completedCount = 0;
  let totalFailed = 0;
  const allUploaded: UploadedMediaFile[] = [];
  let cursor = 0;
  let fatalError: unknown = null;

  async function worker() {
    while (cursor < chunks.length && !fatalError) {
      const idx = cursor++;
      const rawChunk = chunks[idx];

      // Optimize sequentially/2-at-a-time per worker to keep browser RAM low on 100 photos
      const optimizedChunk: File[] = [];
      for (const f of rawChunk) {
        optimizedChunk.push(await optimizeImageForUpload(f));
      }

      try {
        const { uploaded, sourceFiles, failedCount } = await uploadBatchWithRetry(optimizedChunk);
        totalFailed += failedCount;
        if (uploaded.length > 0) {
          allUploaded.push(...uploaded);
          options?.onBatchUploaded?.(uploaded);
          import('./localBackup')
            .then((mod) =>
              mod.cacheMediaBlobsBatch(
                uploaded.map((u, i) => ({
                  url: u.url,
                  blob: sourceFiles[i] || optimizedChunk[i],
                }))
              )
            )
            .catch(() => {});
        }
      } catch (err) {
        fatalError = err;
        throw err;
      } finally {
        completedCount += rawChunk.length;
        options?.onProgress?.(Math.min(total, completedCount), total);
      }
    }
  }

  const workers = Array.from({ length: Math.min(CONCURRENCY, chunks.length) }, () => worker());
  await Promise.all(workers);

  if (totalFailed > 0) {
    options?.onPartialFailures?.(totalFailed);
  }
  if (allUploaded.length === 0 && totalFailed > 0) {
    throw new Error('ছবিগুলো আপলোড করা যায়নি। অনুগ্রহ করে ফাইলের ফরম্যাট ও নেটওয়ার্ক যাচাই করুন।');
  }

  return allUploaded;
}

export function formatBDT(amount: number): string {
  return `৳${new Intl.NumberFormat('en-US').format(Math.round(amount))}`;
}

export function formatDateTimeBn(iso: string): string {
  try {
    const d = new Date(iso);
    return d.toLocaleString('bn-BD', {
      day: '2-digit',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return iso;
  }
}

export const ORDER_STATUS_BN: Record<string, string> = {
  New: 'নতুন অর্ডার',
  'Pending Confirmation': 'নিশ্চিতকরণ অপেক্ষমাণ',
  Confirmed: 'নিশ্চিতকৃত',
  Processing: 'প্রক্রিয়াধীন',
  Shipped: 'পাঠানো হয়েছে',
  Delivered: 'ডেলিভারি সম্পন্ন',
  Cancelled: 'বাতিল',
};

export const PLATFORM_LABEL_BN: Record<string, string> = {
  messenger: 'মেসেঞ্জার',
  whatsapp: 'হোয়াটসঅ্যাপ',
  testing: 'এআই টেস্টিং',
  manual: 'ম্যানুয়াল',
};
