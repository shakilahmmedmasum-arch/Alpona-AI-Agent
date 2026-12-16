import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { GoogleGenAI, ThinkingLevel, Type, type Part } from '@google/genai';
import type { Product, ProductImage } from '../shared/types.js';
import { DATA_DIR, getStore, resolveMediaFilePath, UPLOAD_DIR } from './store.js';
import { getMediaAssetFromPostgres } from '../src/db/workspace.ts';
import {
  downloadProductMediaFromSupabaseStorage,
  extractMediaFilenameFromUrl,
  extractStoragePathFromUrl,
  isAllowedSupabaseStorageUrl,
  isSupabaseStorageConfigured,
} from '../src/lib/supabase-storage.ts';

interface EmbeddingRecord {
  sha256: string;
  vector: number[];
  updatedAt: string;
}

interface EmbeddingsFilePayload {
  version: 1;
  model: string;
  dim: number;
  items: Record<string, EmbeddingRecord>;
}

export interface CatalogImageCandidate {
  product: Product;
  image: ProductImage;
  filename: string;
  filePath: string;
  mimeType: string;
  sha256: string;
}

export interface VerifiedCustomerImageResult {
  matched: boolean;
  productId?: string;
  productName?: string;
  wholesalePrice?: number;
  minOrderQty?: number;
  stock?: number;
  imageId?: string;
  designCode?: string;
  colorName?: string;
  imageUrl?: string;
  reason: string;
}

const EMBEDDING_MODEL = 'gemini-embedding-2';
const EMBEDDING_DIM = 768;
const VISION_VERIFY_MODEL = 'gemini-3.5-flash-lite';
const EMBEDDINGS_FILE = path.resolve(DATA_DIR, 'media-embeddings.json');

let cachedAi: GoogleGenAI | null = null;
let cachedApiKey = '';
let cachedEmbeddings: Record<string, EmbeddingRecord> | null = null;
let warmInFlight: Promise<void> | null = null;

function getAiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY || '';
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY সেট করা নেই।');
  }
  if (!cachedAi || cachedApiKey !== apiKey) {
    cachedAi = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
    cachedApiKey = apiKey;
  }
  return cachedAi;
}

function getMimeTypeFromExt(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase();
  const map: Record<string, string> = {
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.jfif': 'image/jpeg',
    '.png': 'image/png',
    '.webp': 'image/webp',
    '.gif': 'image/gif',
    '.avif': 'image/avif',
    '.bmp': 'image/bmp',
  };
  return map[ext] || 'image/webp';
}

function cacheMediaBufferToDisk(filename: string, buf: Buffer): string | null {
  if (!filename || !/^[a-zA-Z0-9_.-]+$/.test(filename) || buf.length === 0) return null;
  try {
    getStore();
    const targetPath = path.resolve(UPLOAD_DIR, filename);
    if (!targetPath.startsWith(UPLOAD_DIR + path.sep)) return null;
    fs.writeFileSync(targetPath, buf);
    return targetPath;
  } catch {
    return null;
  }
}

async function resolveCatalogImagePath(
  url: string
): Promise<{ filename: string; filePath: string } | null> {
  if (!url) return null;
  if (url.startsWith('/api/media/')) {
    const filename = url.slice('/api/media/'.length).split('?')[0];
    if (!/^[a-zA-Z0-9_.-]+$/.test(filename)) return null;
    const filePath = resolveMediaFilePath(filename);
    if (filePath) return { filename, filePath };

    const pgAsset = await getMediaAssetFromPostgres(filename);
    if (pgAsset) {
      const cached = cacheMediaBufferToDisk(filename, pgAsset.buffer);
      if (cached) return { filename, filePath: cached };
    }
    if (isSupabaseStorageConfigured()) {
      const sbAsset = await downloadProductMediaFromSupabaseStorage(filename).catch(() => null);
      if (sbAsset) {
        const cached = cacheMediaBufferToDisk(filename, sbAsset.buffer);
        if (cached) return { filename, filePath: cached };
      }
    }
    return null;
  }
  if (url.startsWith('/src/assets/')) {
    const cleanRel = url.replace(/^\/+/, '');
    const filePath = path.resolve(process.cwd(), cleanRel);
    if (!filePath.startsWith(process.cwd() + path.sep) || !fs.existsSync(filePath)) return null;
    return { filename: cleanRel, filePath };
  }
  if (isAllowedSupabaseStorageUrl(url)) {
    const storagePath = extractStoragePathFromUrl(url);
    const filename = extractMediaFilenameFromUrl(url);
    if (!filename) return null;

    const existing = resolveMediaFilePath(filename);
    if (existing) return { filename, filePath: existing };

    if (isSupabaseStorageConfigured() && storagePath) {
      const sbAsset = await downloadProductMediaFromSupabaseStorage(storagePath).catch(() => null);
      if (sbAsset) {
        const cached = cacheMediaBufferToDisk(filename, sbAsset.buffer);
        if (cached) return { filename, filePath: cached };
      }
    }

    try {
      const resp = await fetch(url, { signal: AbortSignal.timeout(8000) });
      if (resp.ok) {
        const arrBuf = await resp.arrayBuffer();
        if (arrBuf.byteLength > 0 && arrBuf.byteLength <= 25 * 1024 * 1024) {
          const cached = cacheMediaBufferToDisk(filename, Buffer.from(arrBuf));
          if (cached) return { filename, filePath: cached };
        }
      }
    } catch {
      // Skip transient remote download error
    }
  }
  return null;
}

function loadEmbeddingsMap(): Record<string, EmbeddingRecord> {
  if (cachedEmbeddings) return cachedEmbeddings;
  try {
    if (fs.existsSync(EMBEDDINGS_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(EMBEDDINGS_FILE, 'utf8')) as EmbeddingsFilePayload;
      if (parsed && parsed.model === EMBEDDING_MODEL && parsed.dim === EMBEDDING_DIM && parsed.items) {
        cachedEmbeddings = parsed.items;
        return cachedEmbeddings;
      }
    }
  } catch {
    // Ignore corrupt cache and regenerate incrementally
  }
  cachedEmbeddings = {};
  return cachedEmbeddings;
}

function saveEmbeddingsMap(items: Record<string, EmbeddingRecord>): void {
  cachedEmbeddings = items;
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    const payload: EmbeddingsFilePayload = {
      version: 1,
      model: EMBEDDING_MODEL,
      dim: EMBEDDING_DIM,
      items,
    };
    const tmpFile = `${EMBEDDINGS_FILE}.${process.pid}.tmp`;
    fs.writeFileSync(tmpFile, JSON.stringify(payload), 'utf8');
    fs.renameSync(tmpFile, EMBEDDINGS_FILE);
  } catch {
    // Non-fatal cache write failure
  }
}

function cosineSimilarity(a: number[], b: number[]): number {
  const len = Math.min(a.length, b.length);
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < len; i++) {
    const av = a[i];
    const bv = b[i];
    dot += av * bv;
    normA += av * av;
    normB += bv * bv;
  }
  if (normA === 0 || normB === 0) return 0;
  return dot / (Math.sqrt(normA) * Math.sqrt(normB));
}

async function computeImageEmbedding(mimeType: string, dataBase64: string): Promise<number[]> {
  const ai = getAiClient();
  const res = await ai.models.embedContent({
    model: EMBEDDING_MODEL,
    contents: [
      {
        inlineData: {
          mimeType,
          data: dataBase64,
        },
      },
    ],
    config: {
      outputDimensionality: EMBEDDING_DIM,
    },
  });
  return res.embeddings?.[0]?.values || [];
}

async function collectActiveCatalogImages(products: Product[]): Promise<CatalogImageCandidate[]> {
  const results: CatalogImageCandidate[] = [];
  for (const product of products) {
    if (!product.active) continue;
    for (const image of product.images) {
      const resolved = await resolveCatalogImagePath(image.url);
      if (!resolved) continue;
      try {
        const buf = fs.readFileSync(resolved.filePath);
        if (buf.length === 0) continue;
        const sha256 = crypto.createHash('sha256').update(buf).digest('hex');
        results.push({
          product,
          image,
          filename: resolved.filename,
          filePath: resolved.filePath,
          mimeType: getMimeTypeFromExt(resolved.filePath),
          sha256,
        });
      } catch {
        // Skip unreadable image file
      }
    }
  }
  return results;
}

async function ensureCatalogEmbeddings(candidates: CatalogImageCandidate[]): Promise<Record<string, EmbeddingRecord>> {
  const map = loadEmbeddingsMap();
  const missing = candidates.filter((c) => {
    const existing = map[c.filename];
    return !existing || existing.sha256 !== c.sha256 || !Array.isArray(existing.vector) || existing.vector.length === 0;
  });

  if (missing.length === 0) {
    return map;
  }

  let updatedCount = 0;
  const concurrency = 8;
  for (let i = 0; i < missing.length; i += concurrency) {
    const batch = missing.slice(i, i + concurrency);
    await Promise.all(
      batch.map(async (item) => {
        try {
          const b64 = fs.readFileSync(item.filePath).toString('base64');
          const vector = await computeImageEmbedding(item.mimeType, b64);
          if (vector.length > 0) {
            map[item.filename] = {
              sha256: item.sha256,
              vector,
              updatedAt: new Date().toISOString(),
            };
            updatedCount += 1;
          }
        } catch {
          // Skip transient embedding errors for individual files
        }
      })
    );
  }

  if (updatedCount > 0) {
    saveEmbeddingsMap(map);
  }
  return map;
}

export function warmCatalogImageEmbeddings(): void {
  if (!process.env.GEMINI_API_KEY) return;
  if (warmInFlight) return;
  warmInFlight = (async () => {
    try {
      const db = getStore();
      const candidates = await collectActiveCatalogImages(db.products);
      await ensureCatalogEmbeddings(candidates);
    } catch {
      // Non-fatal background warm-up
    } finally {
      warmInFlight = null;
    }
  })();
}

async function verifySingleCustomerImage(
  customerImage: { mimeType: string; dataBase64: string },
  candidates: CatalogImageCandidate[],
  embeddingsMap: Record<string, EmbeddingRecord>
): Promise<VerifiedCustomerImageResult> {
  if (candidates.length === 0) {
    return {
      matched: false,
      reason: 'Product Center-এ কোনো সক্রিয় পণ্যের ছবি আপলোড করা নেই।',
    };
  }

  const cleanBase64 = customerImage.dataBase64.replace(/^data:[^;]+;base64,/, '');
  const imgBuf = Buffer.from(cleanBase64, 'base64');
  const targetSha = crypto.createHash('sha256').update(imgBuf).digest('hex');

  // 1. Instant 0ms exact-file match
  const exactHit = candidates.find((c) => c.sha256 === targetSha);
  if (exactHit) {
    return {
      matched: true,
      productId: exactHit.product.id,
      productName: exactHit.product.name,
      wholesalePrice: exactHit.product.wholesalePrice,
      minOrderQty: exactHit.product.minOrderQty,
      stock: exactHit.product.stock,
      imageId: exactHit.image.id,
      designCode: exactHit.image.designCode,
      colorName: exactHit.image.colorName,
      imageUrl: exactHit.image.url,
      reason: `Product Center-এর "${exactHit.product.name}" (${exactHit.image.designCode}) ছবির সাথে হুবহু মিলেছে।`,
    };
  }

  // 2. Rank catalog candidates using visual embeddings (unless catalog already has <= 6 images)
  let topCandidates: CatalogImageCandidate[];
  if (candidates.length <= 6) {
    topCandidates = candidates;
  } else {
    const qVec = await computeImageEmbedding(customerImage.mimeType, cleanBase64);
    const scored = candidates
      .map((c) => {
        const rec = embeddingsMap[c.filename];
        const score = rec?.vector ? cosineSimilarity(qVec, rec.vector) : -1;
        return { c, score };
      })
      .sort((a, b) => b.score - a.score);
    topCandidates = scored.slice(0, 6).map((x) => x.c);
  }

  // 3. Strict visual verification against Top 6 candidates side-by-side
  const ai = getAiClient();
  const parts: Part[] = [
    {
      text: [
        'STRICT VISUAL CATALOG VERIFICATION:',
        'Compare CUSTOMER_IMAGE against TOP_CATALOG_CANDIDATES.',
        'Set matched=true ONLY IF CUSTOMER_IMAGE shows the EXACT SAME dress design/print as one of TOP_CATALOG_CANDIDATES (matching kameez body print, neckline/gola pattern, daman/lower border motif, and dupatta design—allowing screenshot UI bars, cropping, WhatsApp/Messenger compression, or minor lighting differences).',
        'Set matched=false if the print, paisley/floral layout, neckline work, or border pattern is DIFFERENT—even if it is also a three-piece dress, pastel colorway, or similar studio style.',
        'Never guess or force a match. When unsure, set matched=false.',
      ].join(' '),
    },
    { text: 'CUSTOMER_IMAGE:' },
    {
      inlineData: {
        mimeType: customerImage.mimeType,
        data: cleanBase64,
      },
    },
    { text: 'TOP_CATALOG_CANDIDATES:' },
  ];

  for (const cand of topCandidates) {
    try {
      const b64 = fs.readFileSync(cand.filePath).toString('base64');
      parts.push({
        text: `CANDIDATE id="${cand.image.id}" product="${cand.product.name}" design="${cand.image.designCode}"`,
      });
      parts.push({
        inlineData: {
          mimeType: cand.mimeType,
          data: b64,
        },
      });
    } catch {
      // Skip unreadable file
    }
  }

  const resp = await ai.models.generateContent({
    model: VISION_VERIFY_MODEL,
    contents: [{ role: 'user', parts }],
    config: {
      thinkingConfig: { thinkingLevel: ThinkingLevel.MINIMAL },
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          matched: { type: Type.BOOLEAN },
          matchedImageId: { type: Type.STRING },
          reason: { type: Type.STRING },
        },
        required: ['matched', 'reason'],
      },
    },
  });

  try {
    const parsed = JSON.parse((resp.text || '').trim()) as {
      matched?: boolean;
      matchedImageId?: string;
      reason?: string;
    };
    if (parsed.matched && parsed.matchedImageId) {
      const hit = topCandidates.find((c) => c.image.id === parsed.matchedImageId);
      if (hit) {
        return {
          matched: true,
          productId: hit.product.id,
          productName: hit.product.name,
          wholesalePrice: hit.product.wholesalePrice,
          minOrderQty: hit.product.minOrderQty,
          stock: hit.product.stock,
          imageId: hit.image.id,
          designCode: hit.image.designCode,
          colorName: hit.image.colorName,
          imageUrl: hit.image.url,
          reason: parsed.reason || `Matched ${hit.product.name} (${hit.image.designCode})`,
        };
      }
    }
    return {
      matched: false,
      reason:
        parsed.reason ||
        'ক্রেতার পাঠানো ছবিটি Product Center-এর কোনো সক্রিয় পণ্যের ডিজাইনের সাথে মেলেনি।',
    };
  } catch {
    return {
      matched: false,
      reason: 'ছবিটি Product Center-এর কোনো ডিজাইনের সাথে নিশ্চিতভাবে মেলেনি।',
    };
  }
}

export async function verifyCustomerImagesAgainstCatalog(
  images: { mimeType: string; dataBase64: string }[],
  products: Product[]
): Promise<VerifiedCustomerImageResult[]> {
  if (images.length === 0) return [];
  const candidates = await collectActiveCatalogImages(products);
  if (candidates.length === 0) {
    return images.map(() => ({
      matched: false,
      reason: 'Product Center-এ কোনো সক্রিয় পণ্যের ছবি আপলোড করা নেই।',
    }));
  }

  const embeddingsMap = candidates.length > 6 ? await ensureCatalogEmbeddings(candidates) : {};
  return Promise.all(
    images.map((img) => verifySingleCustomerImage(img, candidates, embeddingsMap))
  );
}
