import {
  getSupabaseServiceRoleClient,
  getSupabaseUrl,
  isSupabaseServiceRoleConfigured,
} from './supabase-admin.ts';

export const SUPABASE_PRODUCT_BUCKET =
  (process.env['SUPABASE_STORAGE_BUCKET'] || 'product-images').trim() || 'product-images';

let bucketVerified = false;

export function isSupabaseStorageConfigured(): boolean {
  return isSupabaseServiceRoleConfigured();
}

export function isAllowedSupabaseStorageUrl(url: string): boolean {
  const supabaseUrl = getSupabaseUrl();
  if (!supabaseUrl || !url) return false;
  try {
    const base = new URL(supabaseUrl);
    const parsed = new URL(url);
    return (
      parsed.protocol === 'https:' &&
      parsed.hostname === base.hostname &&
      parsed.pathname.includes('/storage/v1/object/')
    );
  } catch {
    return false;
  }
}

export function extractStoragePathFromUrl(url: string): string | null {
  if (!url) return null;
  const marker = `/storage/v1/object/public/${SUPABASE_PRODUCT_BUCKET}/`;
  const idx = url.indexOf(marker);
  if (idx !== -1) {
    const rawPath = url.slice(idx + marker.length).split('?')[0];
    return decodeURIComponent(rawPath);
  }
  const genericMarker = '/storage/v1/object/public/';
  const genericIdx = url.indexOf(genericMarker);
  if (genericIdx !== -1) {
    const rest = url.slice(genericIdx + genericMarker.length).split('?')[0];
    const slashIdx = rest.indexOf('/');
    if (slashIdx !== -1) {
      return decodeURIComponent(rest.slice(slashIdx + 1));
    }
  }
  if (url.startsWith('/api/media/')) {
    const fname = url.slice('/api/media/'.length).split('?')[0];
    if (fname && /^[a-zA-Z0-9_.-]+$/.test(fname)) {
      return `catalog/${fname}`;
    }
  }
  return null;
}

export function extractMediaFilenameFromUrl(url: string): string | null {
  if (!url) return null;
  if (url.startsWith('/api/media/')) {
    const fname = url.slice('/api/media/'.length).split('?')[0];
    return fname && /^[a-zA-Z0-9_.-]+$/.test(fname) ? fname : null;
  }
  const storagePath = extractStoragePathFromUrl(url);
  if (storagePath) {
    const base = storagePath.split('/').pop() || '';
    return /^[a-zA-Z0-9_.-]+$/.test(base) ? base : null;
  }
  return null;
}

export async function ensureProductImagesBucket(): Promise<void> {
  if (!isSupabaseStorageConfigured() || bucketVerified) return;
  const client = getSupabaseServiceRoleClient();
  if (!client) return;

  const { data: buckets, error: listErr } = await client.storage.listBuckets();
  if (!listErr && Array.isArray(buckets)) {
    const exists = buckets.some((b) => b.name === SUPABASE_PRODUCT_BUCKET);
    if (!exists) {
      const { error: createErr } = await client.storage.createBucket(SUPABASE_PRODUCT_BUCKET, {
        public: true,
        fileSizeLimit: 25 * 1024 * 1024,
        allowedMimeTypes: [
          'image/jpeg',
          'image/jpg',
          'image/png',
          'image/webp',
          'image/avif',
          'image/gif',
          'image/bmp',
          'image/heic',
          'image/heif',
          'video/mp4',
          'video/webm',
          'video/quicktime',
        ],
      });
      if (createErr && !createErr.message.toLowerCase().includes('already exists')) {
        throw new Error(`Supabase Storage bucket setup failed: ${createErr.message}`);
      }
    }
    bucketVerified = true;
  }
}

export async function uploadProductMediaToSupabaseStorage(input: {
  filename: string;
  mimeType: string;
  buffer: Buffer;
  folder?: string;
}): Promise<{ publicUrl: string; storagePath: string; bucket: string }> {
  const client = getSupabaseServiceRoleClient();
  if (!client) {
    throw new Error('SUPABASE_SERVICE_ROLE_KEY কনফিগার করা নেই।');
  }

  await ensureProductImagesBucket();

  const safeFilename = input.filename.replace(/[^a-zA-Z0-9_.-]/g, '');
  const cleanFolder = (input.folder || 'catalog').replace(/[^a-zA-Z0-9_-]/g, '') || 'catalog';
  const storagePath = `${cleanFolder}/${safeFilename}`;

  const { error } = await client.storage.from(SUPABASE_PRODUCT_BUCKET).upload(storagePath, input.buffer, {
    contentType: input.mimeType || 'image/webp',
    cacheControl: '31536000',
    upsert: true,
  });

  if (error) {
    throw new Error(`Supabase Storage আপলোড ব্যর্থ: ${error.message}`);
  }

  const { data } = client.storage.from(SUPABASE_PRODUCT_BUCKET).getPublicUrl(storagePath);
  return {
    publicUrl: data.publicUrl,
    storagePath,
    bucket: SUPABASE_PRODUCT_BUCKET,
  };
}

export async function downloadProductMediaFromSupabaseStorage(
  filenameOrPath: string
): Promise<{ buffer: Buffer; mimeType: string } | null> {
  const client = getSupabaseServiceRoleClient();
  if (!client) return null;

  const clean = filenameOrPath.replace(/^\/+/, '');
  const candidates = clean.includes('/') ? [clean] : [`catalog/${clean}`, clean];

  for (const candidate of candidates) {
    const { data, error } = await client.storage.from(SUPABASE_PRODUCT_BUCKET).download(candidate);
    if (!error && data) {
      const arrayBuf = await data.arrayBuffer();
      return {
        buffer: Buffer.from(arrayBuf),
        mimeType: data.type || 'image/webp',
      };
    }
  }
  return null;
}

export async function deleteProductMediaFromSupabaseStorage(urlsOrPaths: string[]): Promise<number> {
  const client = getSupabaseServiceRoleClient();
  if (!client || urlsOrPaths.length === 0) return 0;

  const paths = new Set<string>();
  for (const item of urlsOrPaths) {
    const extracted = extractStoragePathFromUrl(item);
    if (extracted) {
      paths.add(extracted);
    } else if (/^[a-zA-Z0-9_.-]+$/.test(item)) {
      paths.add(`catalog/${item}`);
    }
  }

  const list = Array.from(paths);
  if (list.length === 0) return 0;

  const { data, error } = await client.storage.from(SUPABASE_PRODUCT_BUCKET).remove(list);
  if (error) {
    console.error('Supabase Storage delete failed:', error.message);
    return 0;
  }
  return Array.isArray(data) ? data.length : list.length;
}
