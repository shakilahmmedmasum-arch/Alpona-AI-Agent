import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import multer from 'multer';
import type {
  AIBrainConfig,
  BusinessSettings,
  ChatMessage,
  Conversation,
  MessageAttachment,
  Order,
  OrderStatus,
  Product,
  UserRole,
  WorkspaceBackupSnapshot,
} from './shared/types.js';
import {
  hashPassword,
  isEnvPasscodeConfigured,
  requireAuth,
  requireRole,
  signSessionToken,
  verifyEnvPasscode,
  verifyPassword,
  type AuthenticatedRequest,
} from './server/auth.js';
import {
  addWebhookLog,
  calculateWholesaleDeliveryCharge,
  computeDashboardAnalytics,
  createUserRecord,
  getMissingMediaFiles,
  getPublicIntegrationStatus,
  getStore,
  markStoreCustomized,
  resolveMediaFilePath,
  saveStore,
  toPublicUser,
  UPLOAD_DIR,
} from './server/store.js';
import { runAIConversationTurn } from './server/aiEngine.js';
import { warmCatalogImageEmbeddings } from './server/visionIndex.js';
import {
  dispatchOutboundPlatformMessage,
  processMetaWebhookPayload,
  testMetaConnections,
  verifyMetaWebhookSignature,
} from './server/metaService.js';

const PORT = Number(process.env.PORT) || 3000;
const app = express();

app.set('trust proxy', 1);

// Unauthenticated health & liveness probes for Google Cloud Run / Load Balancers
app.get(['/healthz', '/api/health'], (_req, res) => {
  res.status(200).json({
    ok: true,
    status: 'healthy',
    service: 'alpona-ai-business',
    uptimeSeconds: Math.floor(process.uptime()),
    timestamp: new Date().toISOString(),
  });
});

function getBaseUrl(req: express.Request): string {
  if (process.env.APP_URL && process.env.APP_URL.trim()) {
    return process.env.APP_URL.trim();
  }
  const proto = req.get('x-forwarded-proto') || req.protocol || 'https';
  const host = req.get('x-forwarded-host') || req.get('host') || `localhost:${PORT}`;
  return `${proto}://${host}`;
}

// ==========================================
// 1. META WEBHOOKS (RAW BODY FOR HMAC CHECK)
// ==========================================
app.get('/api/webhooks/meta', (req, res) => {
  const mode = req.query['hub.mode'];
  const token = req.query['hub.verify_token'];
  const challenge = req.query['hub.challenge'];

  const db = getStore();
  const expectedToken = db.integrations.metaVerifyToken || process.env.META_VERIFY_TOKEN || '';

  if (mode === 'subscribe' && typeof token === 'string' && expectedToken && token === expectedToken) {
    res.status(200).send(String(challenge || ''));
    return;
  }

  addWebhookLog({
    platform: 'system',
    eventType: 'webhook_verify_failed',
    message: 'Webhook verification token mismatch',
  });
  res.sendStatus(403);
});

app.post('/api/webhooks/meta', express.raw({ type: 'application/json', limit: '5mb' }), async (req, res) => {
  const db = getStore();
  const rawBody = Buffer.isBuffer(req.body) ? req.body : Buffer.from(JSON.stringify(req.body || {}));
  const signature = req.get('x-hub-signature-256');
  const appSecret = db.integrations.metaAppSecret || process.env.META_APP_SECRET || '';

  if (db.settings.webhookSignatureRequired) {
    if (!appSecret) {
      addWebhookLog({
        platform: 'system',
        eventType: 'webhook_rejected_no_secret',
        message: 'Meta App Secret কনফিগার না থাকায় ওয়েবহুক রিকোয়েস্ট প্রত্যাখ্যান করা হয়েছে।',
      });
      res.status(403).json({ error: 'Meta App Secret not configured for signature verification' });
      return;
    }
    if (!verifyMetaWebhookSignature(rawBody, signature)) {
      addWebhookLog({
        platform: 'system',
        eventType: 'webhook_signature_invalid',
        message: 'অবৈধ X-Hub-Signature-256 সিগনেচার।',
      });
      res.status(403).json({ error: 'Invalid webhook signature' });
      return;
    }
  }

  let parsedPayload: Record<string, unknown>;
  try {
    parsedPayload = JSON.parse(rawBody.toString('utf8')) as Record<string, unknown>;
  } catch {
    res.status(400).json({ error: 'Invalid JSON payload' });
    return;
  }

  const baseUrl = getBaseUrl(req);
  if (process.env.VERCEL) {
    try {
      await processMetaWebhookPayload(parsedPayload, baseUrl);
    } catch (err) {
      addWebhookLog({
        platform: 'system',
        eventType: 'webhook_processing_error',
        message: err instanceof Error ? err.message : String(err),
      });
    }
    res.status(200).send('EVENT_RECEIVED');
    return;
  }

  res.status(200).send('EVENT_RECEIVED');

  processMetaWebhookPayload(parsedPayload, baseUrl).catch((err) => {
    addWebhookLog({
      platform: 'system',
      eventType: 'webhook_processing_error',
      message: err instanceof Error ? err.message : String(err),
    });
  });
});

// Standard JSON middleware for all other API routes
app.use(express.json({ limit: '10mb' }));

// ==========================================
// 2. AUTHENTICATION & RBAC
// ==========================================
app.get('/api/auth/status', (_req, res) => {
  const db = getStore();
  res.json({
    needsInitialSetup: db.users.length === 0 && !isEnvPasscodeConfigured(),
    envPasscodeActive: isEnvPasscodeConfigured(),
  });
});

app.post('/api/auth/setup', (req, res) => {
  const db = getStore();
  if (db.users.length > 0 || isEnvPasscodeConfigured()) {
    res.status(409).json({ error: 'অ্যাডমিন অ্যাকাউন্ট ইতোমধ্যে সেটআপ করা হয়েছে।' });
    return;
  }

  const { name, email, password } = req.body as {
    name?: string;
    email?: string;
    password?: string;
  };
  if (!name?.trim() || !email?.trim() || !password || password.length < 6) {
    res.status(400).json({ error: 'নাম, ইমেইল এবং কমপক্ষে ৬ অক্ষরের পাসওয়ার্ড দিন।' });
    return;
  }

  const user = createUserRecord({
    name,
    email,
    passwordHash: hashPassword(password),
    role: 'admin',
  });

  const publicUser = toPublicUser(user);
  const token = signSessionToken(publicUser);
  res.status(201).json({ token, user: publicUser });
});

app.post('/api/auth/login', (req, res) => {
  const { email, password } = req.body as { email?: string; password?: string };
  if (!password) {
    res.status(400).json({ error: 'পাসওয়ার্ড প্রদান করুন।' });
    return;
  }

  const db = getStore();

  // Check ADMIN_PASSCODE override if configured
  if (isEnvPasscodeConfigured() && verifyEnvPasscode(password)) {
    const adminUser = db.users.find((u) => u.role === 'admin');
    const publicUser = adminUser
      ? toPublicUser(adminUser)
      : {
          id: 'env-admin',
          name: 'প্রধান অ্যাডমিন',
          email: email?.trim() || 'admin@alpona.local',
          role: 'admin' as UserRole,
          createdAt: new Date().toISOString(),
        };
    const token = signSessionToken(publicUser);
    res.json({ token, user: publicUser });
    return;
  }

  if (!email?.trim()) {
    res.status(400).json({ error: 'ইমেইল এবং পাসওয়ার্ড দিন।' });
    return;
  }

  const found = db.users.find((u) => u.email === email.trim().toLowerCase());
  if (!found || !verifyPassword(password, found.passwordHash)) {
    res.status(401).json({ error: 'ইমেইল বা পাসওয়ার্ড সঠিক নয়।' });
    return;
  }

  const publicUser = toPublicUser(found);
  const token = signSessionToken(publicUser);
  res.json({ token, user: publicUser });
});

app.get('/api/auth/me', requireAuth, (req: AuthenticatedRequest, res) => {
  res.json({ user: req.user });
});

app.get('/api/users', requireAuth, requireRole('admin'), (_req, res) => {
  const db = getStore();
  res.json({ users: db.users.map(toPublicUser) });
});

app.post('/api/users', requireAuth, requireRole('admin'), (req, res) => {
  const { name, email, password, role } = req.body as {
    name?: string;
    email?: string;
    password?: string;
    role?: UserRole;
  };
  if (!name?.trim() || !email?.trim() || !password || password.length < 6) {
    res.status(400).json({ error: 'সঠিক নাম, ইমেইল ও কমপক্ষে ৬ অক্ষরের পাসওয়ার্ড দিন।' });
    return;
  }
  const validRole: UserRole = role === 'admin' || role === 'manager' || role === 'agent' ? role : 'agent';
  const db = getStore();
  if (db.users.some((u) => u.email === email.trim().toLowerCase())) {
    res.status(409).json({ error: 'এই ইমেইল দিয়ে ইতোমধ্যে অ্যাকাউন্ট রয়েছে।' });
    return;
  }
  const user = createUserRecord({
    name,
    email,
    passwordHash: hashPassword(password),
    role: validRole,
  });
  res.status(201).json({ user: toPublicUser(user) });
});

app.delete('/api/users/:id', requireAuth, requireRole('admin'), (req: AuthenticatedRequest, res) => {
  const targetId = String(req.params.id);
  if (req.user?.userId === targetId) {
    res.status(400).json({ error: 'নিজের অ্যাডমিন অ্যাকাউন্ট মুছে ফেলা যাবে না।' });
    return;
  }
  const db = getStore();
  const idx = db.users.findIndex((u) => u.id === targetId);
  if (idx === -1) {
    res.status(404).json({ error: 'ব্যবহারকারী পাওয়া যায়নি।' });
    return;
  }
  db.users.splice(idx, 1);
  saveStore(db);
  res.json({ ok: true });
});

// ==========================================
// 3. MEDIA UPLOAD & SECURE FILE SERVING
// ==========================================
const ALLOWED_MIME = new Set([
  'image/jpeg',
  'image/jpg',
  'image/pjpeg',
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
]);

const ALLOWED_EXT_RE = /\.(jpe?g|jfif|png|webp|avif|gif|bmp|heic|heif|mp4|webm|mov)$/i;

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => {
    getStore(); // ensures UPLOAD_DIR exists
    cb(null, UPLOAD_DIR);
  },
  filename: (_req, file, cb) => {
    const extMap: Record<string, string> = {
      'image/jpeg': '.jpg',
      'image/jpg': '.jpg',
      'image/pjpeg': '.jpg',
      'image/png': '.png',
      'image/webp': '.webp',
      'image/avif': '.avif',
      'image/gif': '.gif',
      'image/bmp': '.bmp',
      'image/heic': '.heic',
      'image/heif': '.heif',
      'video/mp4': '.mp4',
      'video/webm': '.webm',
      'video/quicktime': '.mov',
    };
    const origExt = path.extname(file.originalname || '').toLowerCase();
    const ext = extMap[file.mimetype] || (ALLOWED_EXT_RE.test(origExt) ? origExt : '.webp');
    cb(null, `media_${Date.now()}_${crypto.randomUUID().slice(0, 8)}${ext}`);
  },
});

const upload = multer({
  storage,
  limits: {
    files: 100,
    fileSize: 25 * 1024 * 1024, // 25MB per file
  },
  fileFilter: (_req, file, cb) => {
    const mimeOk = ALLOWED_MIME.has(file.mimetype) || file.mimetype.startsWith('image/');
    const extOk = ALLOWED_EXT_RE.test(file.originalname || '');
    if (!mimeOk && !extOk) {
      cb(new Error('শুধুমাত্র ছবি (JPG, PNG, WebP) অথবা ভিডিও (MP4, WebM) আপলোড করা যাবে।'));
      return;
    }
    cb(null, true);
  },
});

app.post(
  '/api/media/upload',
  requireAuth,
  requireRole('admin', 'manager'),
  upload.array('files', 100),
  (req, res) => {
    const files = (req.files as Express.Multer.File[]) || [];
    const uploaded = files.map((f) => ({
      url: `/api/media/${f.filename}`,
      filename: f.filename,
      originalName: f.originalname,
      mimeType: f.mimetype,
      size: f.size,
    }));
    res.status(201).json({ files: uploaded });
  }
);

const restoreStorage = multer.diskStorage({
  destination: (_req, _file, cb) => {
    getStore();
    cb(null, UPLOAD_DIR);
  },
  filename: (_req, file, cb) => {
    const safeName = path.basename(file.originalname || '').replace(/[^a-zA-Z0-9_.-]/g, '');
    if (/^[a-zA-Z0-9_.-]+$/.test(safeName) && ALLOWED_EXT_RE.test(safeName)) {
      cb(null, safeName);
      return;
    }
    const extMap: Record<string, string> = {
      'image/jpeg': '.jpg',
      'image/jpg': '.jpg',
      'image/pjpeg': '.jpg',
      'image/png': '.png',
      'image/webp': '.webp',
      'image/avif': '.avif',
      'image/gif': '.gif',
      'image/bmp': '.bmp',
      'image/heic': '.heic',
      'image/heif': '.heif',
      'video/mp4': '.mp4',
      'video/webm': '.webm',
      'video/quicktime': '.mov',
    };
    const origExt = path.extname(file.originalname || '').toLowerCase();
    const ext = extMap[file.mimetype] || (ALLOWED_EXT_RE.test(origExt) ? origExt : '.webp');
    cb(null, `media_${Date.now()}_${crypto.randomUUID().slice(0, 8)}${ext}`);
  },
});

const restoreUpload = multer({
  storage: restoreStorage,
  limits: {
    files: 50,
    fileSize: 25 * 1024 * 1024,
  },
  fileFilter: (_req, file, cb) => {
    const mimeOk = ALLOWED_MIME.has(file.mimetype) || file.mimetype.startsWith('image/');
    const extOk = ALLOWED_EXT_RE.test(file.originalname || '');
    if (!mimeOk && !extOk) {
      cb(new Error('Unsupported media format for restore.'));
      return;
    }
    cb(null, true);
  },
});

app.post(
  '/api/media/restore',
  requireAuth,
  requireRole('admin', 'manager'),
  restoreUpload.array('files', 50),
  (req, res) => {
    const files = (req.files as Express.Multer.File[]) || [];
    res.status(201).json({
      restored: files.map((f) => `/api/media/${f.filename}`),
    });
  }
);

app.post('/api/media/check-missing', requireAuth, (req, res) => {
  getStore();
  const body = req.body as { urls?: string[] };
  const urls = Array.isArray(body.urls) ? body.urls : [];
  const missing: string[] = [];
  const prefix = '/api/media/';
  for (const rawUrl of urls) {
    if (typeof rawUrl !== 'string' || !rawUrl.startsWith(prefix)) continue;
    const filename = rawUrl.slice(prefix.length).split('?')[0];
    if (!filename || !/^[a-zA-Z0-9_.-]+$/.test(filename)) continue;
    if (!resolveMediaFilePath(filename)) {
      missing.push(filename);
    }
  }
  res.json({ missing: Array.from(new Set(missing)) });
});

app.get('/api/media/:filename', (req, res) => {
  const filename = String(req.params.filename || '');
  if (!/^[a-zA-Z0-9_.-]+$/.test(filename)) {
    res.status(400).send('Invalid filename');
    return;
  }
  const resolved = resolveMediaFilePath(filename);
  if (!resolved) {
    res.status(404).send('Not found');
    return;
  }
  res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
  res.sendFile(resolved);
});

// ==========================================
// 4. PRODUCT CENTER
// ==========================================
app.get('/api/products', requireAuth, (_req, res) => {
  const db = getStore();
  res.json({ products: db.products });
});

app.post('/api/products', requireAuth, requireRole('admin', 'manager'), (req, res) => {
  const body = req.body as Partial<Product>;
  if (!body.name?.trim() || typeof body.wholesalePrice !== 'number' || body.wholesalePrice < 0) {
    res.status(400).json({ error: 'পণ্যের নাম এবং সঠিক পাইকারি দাম প্রদান করুন।' });
    return;
  }
  const db = getStore();
  const now = new Date().toISOString();
  const images = Array.isArray(body.images) ? body.images.slice(0, 100) : [];

  const product: Product = {
    id: `prod_${crypto.randomUUID().slice(0, 10)}`,
    sku: body.sku?.trim() || `ALP-${Math.floor(100 + Math.random() * 900)}`,
    name: body.name.trim(),
    category: body.category?.trim() || 'থ্রি-পিস',
    wholesalePrice: Number(body.wholesalePrice),
    minOrderQty: Math.max(1, Number(body.minOrderQty || db.settings.globalMinOrderQty || 1)),
    stock: Math.max(0, Number(body.stock || 0)),
    fabric: body.fabric?.trim() || '',
    quality: body.quality?.trim() || '',
    designDetails: body.designDetails?.trim() || '',
    colorInfo: body.colorInfo?.trim() || '',
    offerInfo: body.offerInfo?.trim() || '',
    deliveryInfo: body.deliveryInfo?.trim() || '',
    description: body.description?.trim() || '',
    active: body.active !== false,
    images: images.map((img, i) => ({
      id: img.id || `img_${crypto.randomUUID().slice(0, 8)}`,
      url: img.url,
      designCode: img.designCode || `D-${i + 1}`,
      colorName: img.colorName || '',
      caption: img.caption || '',
      order: i,
    })),
    videoUrl: body.videoUrl?.trim() || undefined,
    createdAt: now,
    updatedAt: now,
  };

  db.products.unshift(product);
  markStoreCustomized(db);
  warmCatalogImageEmbeddings();
  res.status(201).json({ product });
});

app.put('/api/products/:id', requireAuth, requireRole('admin', 'manager'), (req, res) => {
  const id = String(req.params.id);
  const db = getStore();
  const idx = db.products.findIndex((p) => p.id === id);
  if (idx === -1) {
    res.status(404).json({ error: 'পণ্যটি পাওয়া যায়নি।' });
    return;
  }
  const existing = db.products[idx];
  const body = req.body as Partial<Product>;
  const images = Array.isArray(body.images) ? body.images.slice(0, 100) : existing.images;

  const updated: Product = {
    ...existing,
    sku: body.sku !== undefined ? body.sku.trim() : existing.sku,
    name: body.name !== undefined ? body.name.trim() : existing.name,
    category: body.category !== undefined ? body.category.trim() : existing.category,
    wholesalePrice:
      typeof body.wholesalePrice === 'number' ? body.wholesalePrice : existing.wholesalePrice,
    minOrderQty:
      typeof body.minOrderQty === 'number' ? Math.max(1, body.minOrderQty) : existing.minOrderQty,
    stock: typeof body.stock === 'number' ? Math.max(0, body.stock) : existing.stock,
    fabric: body.fabric !== undefined ? body.fabric.trim() : existing.fabric,
    quality: body.quality !== undefined ? body.quality.trim() : existing.quality,
    designDetails:
      body.designDetails !== undefined ? body.designDetails.trim() : existing.designDetails,
    colorInfo: body.colorInfo !== undefined ? body.colorInfo.trim() : existing.colorInfo,
    offerInfo: body.offerInfo !== undefined ? body.offerInfo.trim() : existing.offerInfo,
    deliveryInfo:
      body.deliveryInfo !== undefined ? body.deliveryInfo.trim() : existing.deliveryInfo,
    description: body.description !== undefined ? body.description.trim() : existing.description,
    active: typeof body.active === 'boolean' ? body.active : existing.active,
    images: images.map((img, i) => ({
      id: img.id || `img_${crypto.randomUUID().slice(0, 8)}`,
      url: img.url,
      designCode: img.designCode || `D-${i + 1}`,
      colorName: img.colorName || '',
      caption: img.caption || '',
      order: i,
    })),
    videoUrl: body.videoUrl !== undefined ? body.videoUrl.trim() || undefined : existing.videoUrl,
    updatedAt: new Date().toISOString(),
  };

  db.products[idx] = updated;
  markStoreCustomized(db);
  warmCatalogImageEmbeddings();
  res.json({ product: updated });
});

app.delete('/api/products/:id', requireAuth, requireRole('admin', 'manager'), (req, res) => {
  const id = String(req.params.id);
  const db = getStore();
  const idx = db.products.findIndex((p) => p.id === id);
  if (idx === -1) {
    res.status(404).json({ error: 'পণ্যটি পাওয়া যায়নি।' });
    return;
  }
  db.products.splice(idx, 1);
  markStoreCustomized(db);
  res.json({ ok: true });
});

// ==========================================
// 5. AI BRAIN & AI TESTING CHAT
// ==========================================
app.get('/api/ai-brain', requireAuth, (_req, res) => {
  const db = getStore();
  res.json({ aiBrain: db.aiBrain });
});

app.put('/api/ai-brain', requireAuth, requireRole('admin', 'manager'), (req, res) => {
  const db = getStore();
  const body = req.body as Partial<AIBrainConfig>;
  db.aiBrain = {
    ...db.aiBrain,
    ...body,
    imageBatchSize: Math.min(100, Math.max(1, Number(body.imageBatchSize || db.aiBrain.imageBatchSize || 30))),
    updatedAt: new Date().toISOString(),
  };
  markStoreCustomized(db);
  res.json({ aiBrain: db.aiBrain });
});

function getOrCreateTestingConversation(): Conversation {
  const db = getStore();
  let conv = db.conversations.find((c) => c.id === 'conv_testing_sandbox');
  if (!conv) {
    conv = {
      id: 'conv_testing_sandbox',
      platform: 'testing',
      externalUserId: 'sandbox_tester',
      customerName: 'টেস্ট ক্রেতা (স্যান্ডবক্স)',
      aiEnabled: true,
      unreadCount: 0,
      lastMessageText: '',
      lastMessageAt: new Date().toISOString(),
      aiState: {
        selectedDesignIds: [],
        selectedDesignLabels: [],
      },
      messages: [],
    };
    db.conversations.push(conv);
    saveStore(db);
  }
  return conv;
}

app.get('/api/testing-chat', requireAuth, (_req, res) => {
  const conv = getOrCreateTestingConversation();
  res.json({ conversation: conv });
});

app.post('/api/testing-chat/reset', requireAuth, (_req, res) => {
  const db = getStore();
  const idx = db.conversations.findIndex((c) => c.id === 'conv_testing_sandbox');
  if (idx !== -1) {
    db.conversations.splice(idx, 1);
    saveStore(db);
  }
  const fresh = getOrCreateTestingConversation();
  res.json({ conversation: fresh });
});

app.post('/api/testing-chat/message', requireAuth, async (req, res) => {
  const { text, audioBase64, audioMimeType, selectedAttachments, uploadedImages } = req.body as {
    text?: string;
    audioBase64?: string;
    audioMimeType?: string;
    selectedAttachments?: MessageAttachment[];
    uploadedImages?: { mimeType?: string; dataBase64?: string; name?: string }[];
  };
  const hasAudio = Boolean(audioBase64 && audioMimeType);

  const imageAttachments: MessageAttachment[] = [];
  const rawImagesForAI: { mimeType: string; dataBase64: string }[] = [];

  if (Array.isArray(selectedAttachments)) {
    const activeDb = getStore();
    for (const att of selectedAttachments.slice(0, 20)) {
      if (att && att.type === 'image' && typeof att.url === 'string' && att.url) {
        const matchedProd = att.productId
          ? activeDb.products.find((p) => p.id === att.productId && p.active)
          : undefined;
        const matchedImg = matchedProd && att.imageId
          ? matchedProd.images.find((img) => img.id === att.imageId)
          : undefined;
        imageAttachments.push({
          type: 'image',
          url: att.url,
          imageId: matchedImg?.id,
          productId: matchedImg ? matchedProd?.id : undefined,
          caption: att.caption,
        });
      }
    }
  }

  if (Array.isArray(uploadedImages)) {
    getStore(); // ensures UPLOAD_DIR exists
    for (const img of uploadedImages.slice(0, 10)) {
      if (!img?.dataBase64 || !img?.mimeType) continue;
      const extMap: Record<string, string> = {
        'image/jpeg': '.jpg',
        'image/jpg': '.jpg',
        'image/png': '.png',
        'image/webp': '.webp',
        'image/gif': '.gif',
      };
      const ext = extMap[img.mimeType.toLowerCase()] || '.jpg';
      const fname = `chat_${Date.now()}_${crypto.randomUUID().slice(0, 8)}${ext}`;
      try {
        const cleanB64 = img.dataBase64.replace(/^data:[^;]+;base64,/, '');
        fs.writeFileSync(path.resolve(UPLOAD_DIR, fname), Buffer.from(cleanB64, 'base64'));
        imageAttachments.push({
          type: 'image',
          url: `/api/media/${fname}`,
          caption: img.name || 'পছন্দকৃত ছবি',
        });
        rawImagesForAI.push({ mimeType: img.mimeType, dataBase64: cleanB64 });
      } catch {
        rawImagesForAI.push({
          mimeType: img.mimeType,
          dataBase64: img.dataBase64.replace(/^data:[^;]+;base64,/, ''),
        });
      }
    }
  }

  const hasImages = imageAttachments.length > 0 || rawImagesForAI.length > 0;
  const cleanText =
    text?.trim() ||
    (hasImages
      ? `📷 এই ${imageAttachments.length || rawImagesForAI.length}টি ছবি নিবো।`
      : hasAudio
        ? '🎤 ভয়েস মেসেজ পাঠানো হয়েছে'
        : '');
  if (!cleanText) {
    res.status(400).json({ error: 'মেসেজ লিখুন অথবা ছবি বা ভয়েস মেসেজ পাঠান।' });
    return;
  }

  const db = getStore();
  const conv = getOrCreateTestingConversation();
  const now = new Date().toISOString();
  const attachments: MessageAttachment[] = [
    ...imageAttachments,
    ...(hasAudio ? [{ type: 'audio' as const, url: '', caption: 'ভয়েস মেসেজ' }] : []),
  ];

  const userMessage: ChatMessage = {
    id: `msg_${crypto.randomUUID().slice(0, 10)}`,
    conversationId: conv.id,
    sender: 'customer',
    text: cleanText,
    attachments: attachments.length > 0 ? attachments : undefined,
    timestamp: now,
  };
  conv.messages.push(userMessage);
  conv.lastMessageText = userMessage.text;
  conv.lastMessageAt = now;
  saveStore(db);

  try {
    const turn = await runAIConversationTurn(conv.id, userMessage.text, {
      audio:
        hasAudio && audioBase64 && audioMimeType
          ? { mimeType: audioMimeType, dataBase64: audioBase64 }
          : undefined,
      images: rawImagesForAI.length > 0 ? rawImagesForAI : undefined,
    });
    const updatedConv = getOrCreateTestingConversation();
    res.json({
      userMessage,
      replyMessage: turn.replyMessage,
      replyMessages: turn.sentMessages,
      toolTraces: turn.toolTraces,
      createdOrder: turn.createdOrder,
      latencyMs: turn.latencyMs,
      conversation: updatedConv,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    res.status(502).json({ error: msg, conversation: getOrCreateTestingConversation() });
  }
});

// ==========================================
// 6. UNIFIED INBOX (MESSENGER & WHATSAPP)
// ==========================================
app.get('/api/conversations', requireAuth, (_req, res) => {
  const db = getStore();
  const inboxConvs = db.conversations
    .filter((c) => c.platform !== 'testing')
    .sort((a, b) => new Date(b.lastMessageAt).getTime() - new Date(a.lastMessageAt).getTime());
  res.json({ conversations: inboxConvs });
});

app.get('/api/conversations/:id', requireAuth, (req, res) => {
  const id = String(req.params.id);
  const db = getStore();
  const conv = db.conversations.find((c) => c.id === id);
  if (!conv) {
    res.status(404).json({ error: 'কথোপকথন পাওয়া যায়নি।' });
    return;
  }
  if (conv.unreadCount > 0) {
    conv.unreadCount = 0;
    saveStore(db);
  }
  res.json({ conversation: conv });
});

app.post('/api/conversations/:id/toggle-ai', requireAuth, (req, res) => {
  const id = String(req.params.id);
  const { aiEnabled, reason } = req.body as { aiEnabled?: boolean; reason?: string };
  const db = getStore();
  const conv = db.conversations.find((c) => c.id === id);
  if (!conv) {
    res.status(404).json({ error: 'কথোপকথন পাওয়া যায়নি।' });
    return;
  }
  conv.aiEnabled = typeof aiEnabled === 'boolean' ? aiEnabled : !conv.aiEnabled;
  conv.humanTakeoverReason = conv.aiEnabled
    ? undefined
    : reason || 'অ্যাডমিন ম্যানুয়ালি এআই পজ করেছেন';
  saveStore(db);
  res.json({ conversation: conv });
});

app.post('/api/conversations/:id/send', requireAuth, async (req: AuthenticatedRequest, res) => {
  const id = String(req.params.id);
  const { text, productId, imageIds } = req.body as {
    text?: string;
    productId?: string;
    imageIds?: string[];
  };

  const db = getStore();
  const conv = db.conversations.find((c) => c.id === id);
  if (!conv) {
    res.status(404).json({ error: 'কথোপকথন পাওয়া যায়নি।' });
    return;
  }

  const attachments: MessageAttachment[] = [];
  if (productId && Array.isArray(imageIds) && imageIds.length > 0) {
    const product = db.products.find((p) => p.id === productId);
    if (product) {
      for (const imgId of imageIds) {
        const img = product.images.find((x) => x.id === imgId);
        if (img) {
          attachments.push({
            type: 'image',
            url: img.url,
            imageId: img.id,
            productId: product.id,
            caption: `${img.designCode} · ${img.colorName}`,
          });
        }
      }
    }
  }

  if (!text?.trim() && attachments.length === 0) {
    res.status(400).json({ error: 'বার্তা অথবা ছবি নির্বাচন করুন।' });
    return;
  }

  const now = new Date().toISOString();
  const agentMsg: ChatMessage = {
    id: `msg_${crypto.randomUUID().slice(0, 10)}`,
    conversationId: conv.id,
    sender: 'agent',
    text: text?.trim() || 'নির্বাচিত পণ্যের ডিজাইন ছবি পাঠানো হয়েছে।',
    attachments: attachments.length > 0 ? attachments : undefined,
    timestamp: now,
  };

  conv.messages.push(agentMsg);
  conv.lastMessageText = agentMsg.text;
  conv.lastMessageAt = now;
  saveStore(db);

  const delivery = await dispatchOutboundPlatformMessage(conv, agentMsg, getBaseUrl(req));
  res.json({ message: agentMsg, conversation: conv, platformDelivery: delivery });
});

// ==========================================
// 7. ORDER MANAGEMENT & AUDIT LOGS
// ==========================================
app.get('/api/orders', requireAuth, (_req, res) => {
  const db = getStore();
  res.json({ orders: db.orders });
});

app.post('/api/orders', requireAuth, requireRole('admin', 'manager'), (req: AuthenticatedRequest, res) => {
  const {
    customerName,
    customerPhone,
    customerAddress,
    deliveryZone,
    productId,
    quantity,
    selectedDesignIds,
  } = req.body as {
    customerName?: string;
    customerPhone?: string;
    customerAddress?: string;
    deliveryZone?: 'dhaka' | 'outside_dhaka';
    productId?: string;
    quantity?: number;
    selectedDesignIds?: string[];
  };

  if (!customerName?.trim() || !customerPhone?.trim() || !customerAddress?.trim() || !productId || !quantity) {
    res.status(400).json({ error: 'ক্রেতার নাম, ফোন, ঠিকানা, পণ্য ও পরিমাণ আবশ্যক।' });
    return;
  }

  const db = getStore();
  const product = db.products.find((p) => p.id === productId);
  if (!product) {
    res.status(404).json({ error: 'পণ্যটি পাওয়া যায়নি।' });
    return;
  }
  if (quantity > product.stock) {
    res.status(400).json({ error: `স্টকে মাত্র ${product.stock} পিস রয়েছে।` });
    return;
  }

  const zone = deliveryZone === 'dhaka' ? 'dhaka' : 'outside_dhaka';
  const subtotal = product.wholesalePrice * quantity;
  const deliveryCharge = calculateWholesaleDeliveryCharge(quantity, zone, db.settings);

  const chosenIds = Array.isArray(selectedDesignIds) ? selectedDesignIds : [];
  const chosenLabels = chosenIds.map((id) => {
    const found = product.images.find((img) => img.id === id);
    return found ? `${found.designCode} (${found.colorName})` : id;
  });

  const now = new Date().toISOString();
  const order: Order = {
    id: `ord_${crypto.randomUUID().slice(0, 10)}`,
    orderNumber: `ALP-${new Date().getFullYear()}-${1001 + db.orders.length}`,
    customerName: customerName.trim(),
    customerPhone: customerPhone.trim(),
    customerAddress: customerAddress.trim(),
    deliveryZone: zone,
    items: [
      {
        productId: product.id,
        productName: product.name,
        sku: product.sku,
        selectedDesignIds: chosenIds,
        selectedDesignLabels: chosenLabels,
        quantity,
        unitPrice: product.wholesalePrice,
        subtotal,
      },
    ],
    totalQuantity: quantity,
    subtotal,
    deliveryCharge,
    totalAmount: subtotal + deliveryCharge,
    status: 'Confirmed',
    sourcePlatform: 'manual',
    conversationId: 'manual',
    auditLogs: [
      {
        id: `aud_${crypto.randomUUID().slice(0, 8)}`,
        timestamp: now,
        actor: req.user?.name || 'Admin',
        action: 'ম্যানুয়াল পাইকারি অর্ডার তৈরি হয়েছে',
        newStatus: 'Confirmed',
      },
    ],
    createdAt: now,
    updatedAt: now,
  };

  product.stock -= quantity;
  db.orders.unshift(order);
  markStoreCustomized(db);
  res.status(201).json({ order });
});

app.patch('/api/orders/:id/status', requireAuth, (req: AuthenticatedRequest, res) => {
  const id = String(req.params.id);
  const { status, note } = req.body as { status?: OrderStatus; note?: string };
  const validStatuses: OrderStatus[] = [
    'New',
    'Pending Confirmation',
    'Confirmed',
    'Processing',
    'Shipped',
    'Delivered',
    'Cancelled',
  ];
  if (!status || !validStatuses.includes(status)) {
    res.status(400).json({ error: 'অবৈধ অর্ডার স্ট্যাটাস।' });
    return;
  }

  const db = getStore();
  const order = db.orders.find((o) => o.id === id);
  if (!order) {
    res.status(404).json({ error: 'অর্ডার পাওয়া যায়নি।' });
    return;
  }

  const prevStatus = order.status;
  if (prevStatus !== 'Cancelled' && status === 'Cancelled') {
    for (const item of order.items) {
      const prod = db.products.find((p) => p.id === item.productId);
      if (prod) prod.stock += item.quantity;
    }
  } else if (prevStatus === 'Cancelled' && status !== 'Cancelled') {
    for (const item of order.items) {
      const prod = db.products.find((p) => p.id === item.productId);
      if (prod) prod.stock = Math.max(0, prod.stock - item.quantity);
    }
  }

  const now = new Date().toISOString();
  order.status = status;
  order.updatedAt = now;
  order.auditLogs.unshift({
    id: `aud_${crypto.randomUUID().slice(0, 8)}`,
    timestamp: now,
    actor: req.user?.name || 'Admin',
    action: 'অর্ডার স্ট্যাটাস পরিবর্তন',
    previousStatus: prevStatus,
    newStatus: status,
    note: note?.trim() || undefined,
  });

  markStoreCustomized(db);
  res.json({ order });
});

app.put('/api/orders/:id', requireAuth, requireRole('admin', 'manager'), (req: AuthenticatedRequest, res) => {
  const id = String(req.params.id);
  const body = req.body as {
    customerName?: string;
    customerPhone?: string;
    customerAddress?: string;
    deliveryZone?: 'dhaka' | 'outside_dhaka';
    deliveryCharge?: number;
    status?: OrderStatus;
    note?: string;
    items?: {
      productId: string;
      quantity: number;
      unitPrice?: number;
      selectedDesignLabels?: string[];
      selectedDesignIds?: string[];
    }[];
  };

  if (!body.customerName?.trim() || !body.customerPhone?.trim() || !body.customerAddress?.trim()) {
    res.status(400).json({ error: 'ক্রেতার নাম, ফোন নম্বর এবং ডেলিভারি ঠিকানা আবশ্যক।' });
    return;
  }

  const validStatuses: OrderStatus[] = [
    'New',
    'Pending Confirmation',
    'Confirmed',
    'Processing',
    'Shipped',
    'Delivered',
    'Cancelled',
  ];
  const db = getStore();
  const order = db.orders.find((o) => o.id === id);
  if (!order) {
    res.status(404).json({ error: 'অর্ডার পাওয়া যায়নি।' });
    return;
  }

  const prevStatus = order.status;
  const nextStatus: OrderStatus =
    body.status && validStatuses.includes(body.status) ? body.status : order.status;

  // Validate incoming items or keep existing
  const rawItems = Array.isArray(body.items) && body.items.length > 0 ? body.items : order.items;
  const nextItems: Order['items'] = [];

  // Compute simulated stock map so we can validate safely before mutating
  const simulatedStock = new Map<string, number>();
  for (const prod of db.products) {
    simulatedStock.set(prod.id, prod.stock);
  }
  if (prevStatus !== 'Cancelled') {
    for (const oldItem of order.items) {
      if (simulatedStock.has(oldItem.productId)) {
        simulatedStock.set(
          oldItem.productId,
          (simulatedStock.get(oldItem.productId) ?? 0) + oldItem.quantity
        );
      }
    }
  }

  for (const item of rawItems) {
    const qty = Math.max(1, Math.floor(Number(item.quantity) || 1));
    const prod = db.products.find((p) => p.id === item.productId);
    const existingItem = order.items.find((x) => x.productId === item.productId);
    const unitPrice =
      typeof item.unitPrice === 'number' && item.unitPrice >= 0
        ? item.unitPrice
        : prod
          ? prod.wholesalePrice
          : existingItem?.unitPrice || 0;

    if (nextStatus !== 'Cancelled' && prod) {
      const avail = simulatedStock.get(prod.id) ?? 0;
      if (qty > avail) {
        res.status(400).json({
          error: `${prod.name} এর স্টকে মাত্র ${avail} পিস রয়েছে।`,
        });
        return;
      }
      simulatedStock.set(prod.id, avail - qty);
    }

    const designLabels = Array.isArray(item.selectedDesignLabels)
      ? item.selectedDesignLabels.map((s) => String(s).trim()).filter(Boolean)
      : existingItem?.selectedDesignLabels || [];

    nextItems.push({
      productId: prod?.id || item.productId,
      productName: prod?.name || existingItem?.productName || 'পণ্য',
      sku: prod?.sku || existingItem?.sku || 'SKU',
      selectedDesignIds: Array.isArray(item.selectedDesignIds)
        ? item.selectedDesignIds
        : existingItem?.selectedDesignIds || [],
      selectedDesignLabels: designLabels,
      quantity: qty,
      unitPrice,
      subtotal: unitPrice * qty,
    });
  }

  // Apply committed stock changes
  for (const prod of db.products) {
    const nextStock = simulatedStock.get(prod.id);
    if (typeof nextStock === 'number') {
      prod.stock = Math.max(0, nextStock);
    }
  }

  const nextZone = body.deliveryZone === 'dhaka' ? 'dhaka' : 'outside_dhaka';
  const totalQuantity = nextItems.reduce((sum, i) => sum + i.quantity, 0);
  const subtotal = nextItems.reduce((sum, i) => sum + i.subtotal, 0);
  const deliveryCharge =
    typeof body.deliveryCharge === 'number' && body.deliveryCharge >= 0
      ? body.deliveryCharge
      : calculateWholesaleDeliveryCharge(totalQuantity, nextZone, db.settings);

  const now = new Date().toISOString();
  order.customerName = body.customerName.trim();
  order.customerPhone = body.customerPhone.trim();
  order.customerAddress = body.customerAddress.trim();
  order.deliveryZone = nextZone;
  order.items = nextItems;
  order.totalQuantity = totalQuantity;
  order.subtotal = subtotal;
  order.deliveryCharge = deliveryCharge;
  order.totalAmount = subtotal + deliveryCharge;
  order.status = nextStatus;
  order.updatedAt = now;

  order.auditLogs.unshift({
    id: `aud_${crypto.randomUUID().slice(0, 8)}`,
    timestamp: now,
    actor: req.user?.name || 'Admin',
    action: 'অর্ডার তথ্য সংশোধন করা হয়েছে',
    previousStatus: prevStatus !== nextStatus ? prevStatus : undefined,
    newStatus: prevStatus !== nextStatus ? nextStatus : undefined,
    note: body.note?.trim() || undefined,
  });

  markStoreCustomized(db);
  res.json({ order });
});

app.delete('/api/orders/:id', requireAuth, requireRole('admin', 'manager'), (req, res) => {
  const id = String(req.params.id);
  const db = getStore();
  const idx = db.orders.findIndex((o) => o.id === id);
  if (idx === -1) {
    res.status(404).json({ error: 'অর্ডার পাওয়া যায়নি।' });
    return;
  }

  const order = db.orders[idx];
  if (order.status !== 'Cancelled') {
    for (const item of order.items) {
      const prod = db.products.find((p) => p.id === item.productId);
      if (prod) prod.stock += item.quantity;
    }
  }

  db.orders.splice(idx, 1);
  markStoreCustomized(db);
  res.json({ ok: true, deletedId: id });
});

// ==========================================
// 8. ANALYTICS, INTEGRATIONS & SETTINGS
// ==========================================
app.get('/api/analytics', requireAuth, (_req, res) => {
  res.json({ analytics: computeDashboardAnalytics() });
});

app.get('/api/integrations', requireAuth, (req, res) => {
  const db = getStore();
  res.json({
    integration: getPublicIntegrationStatus(getBaseUrl(req)),
    logs: db.webhookLogs,
  });
});

app.put('/api/integrations', requireAuth, requireRole('admin'), (req, res) => {
  const body = req.body as {
    metaAppId?: string;
    metaAppSecret?: string;
    metaVerifyToken?: string;
    messengerPageId?: string;
    messengerAccessToken?: string;
    whatsappPhoneNumberId?: string;
    whatsappBusinessAccountId?: string;
    whatsappAccessToken?: string;
  };

  const db = getStore();
  if (body.metaAppId !== undefined) db.integrations.metaAppId = body.metaAppId.trim();
  if (body.metaAppSecret && body.metaAppSecret.trim()) {
    db.integrations.metaAppSecret = body.metaAppSecret.trim();
  }
  if (body.metaVerifyToken !== undefined && body.metaVerifyToken.trim()) {
    db.integrations.metaVerifyToken = body.metaVerifyToken.trim();
  }
  if (body.messengerPageId !== undefined) {
    db.integrations.messengerPageId = body.messengerPageId.trim();
  }
  if (body.messengerAccessToken && body.messengerAccessToken.trim()) {
    db.integrations.messengerAccessToken = body.messengerAccessToken.trim();
    db.integrations.messengerConnected = false; // Require live test verification
  }
  if (body.whatsappPhoneNumberId !== undefined) {
    db.integrations.whatsappPhoneNumberId = body.whatsappPhoneNumberId.trim();
  }
  if (body.whatsappBusinessAccountId !== undefined) {
    db.integrations.whatsappBusinessAccountId = body.whatsappBusinessAccountId.trim();
  }
  if (body.whatsappAccessToken && body.whatsappAccessToken.trim()) {
    db.integrations.whatsappAccessToken = body.whatsappAccessToken.trim();
    db.integrations.whatsappConnected = false; // Require live test verification
  }

  saveStore(db);
  res.json({
    integration: getPublicIntegrationStatus(getBaseUrl(req)),
    logs: db.webhookLogs,
  });
});

app.post('/api/integrations/test', requireAuth, requireRole('admin'), async (req, res) => {
  const results = await testMetaConnections();
  const db = getStore();
  res.json({
    results,
    integration: getPublicIntegrationStatus(getBaseUrl(req)),
    logs: db.webhookLogs,
  });
});

app.get('/api/settings', requireAuth, (_req, res) => {
  const db = getStore();
  res.json({ settings: db.settings });
});

app.put('/api/settings', requireAuth, requireRole('admin'), (req, res) => {
  const db = getStore();
  const body = req.body as Partial<BusinessSettings>;
  db.settings = {
    ...db.settings,
    ...body,
    language: body.language === 'en' ? 'en' : body.language === 'bn' ? 'bn' : db.settings.language,
    updatedAt: new Date().toISOString(),
  };
  markStoreCustomized(db);
  res.json({ settings: db.settings });
});

app.patch('/api/settings/language', requireAuth, (req, res) => {
  const { language } = req.body as { language?: unknown };
  if (language !== 'bn' && language !== 'en') {
    res.status(400).json({ error: 'Invalid language selection.' });
    return;
  }
  const db = getStore();
  db.settings.language = language;
  db.settings.updatedAt = new Date().toISOString();
  markStoreCustomized(db);
  res.json({ language: db.settings.language, settings: db.settings });
});

// ==========================================
// 9. WORKSPACE SNAPSHOT PERSISTENCE & RECOVERY
// ==========================================
app.get('/api/system/persistence-status', requireAuth, (_req, res) => {
  const db = getStore();
  res.json({
    customizedByUser: Boolean(db.customizedByUser),
    revision: db.revision || 0,
    missingMediaFiles: getMissingMediaFiles(db),
  });
});

app.get('/api/system/snapshot', requireAuth, (_req, res) => {
  const db = getStore();
  const snapshot: WorkspaceBackupSnapshot = {
    version: 1,
    customizedByUser: Boolean(db.customizedByUser),
    revision: db.revision || 0,
    updatedAt: db.lastModifiedAt || db.settings.updatedAt || new Date().toISOString(),
    products: db.products,
    orders: db.orders,
    aiBrain: db.aiBrain,
    settings: db.settings,
  };
  res.json({ snapshot });
});

app.post('/api/system/restore-snapshot', requireAuth, requireRole('admin', 'manager'), (req, res) => {
  const body = req.body as Partial<WorkspaceBackupSnapshot>;
  if (!Array.isArray(body.products)) {
    res.status(400).json({ error: 'Invalid workspace snapshot payload.' });
    return;
  }

  const db = getStore();
  db.products = body.products;
  if (Array.isArray(body.orders)) {
    db.orders = body.orders;
  }
  if (body.aiBrain && typeof body.aiBrain === 'object') {
    db.aiBrain = {
      ...db.aiBrain,
      ...body.aiBrain,
      imageBatchSize: Math.min(100, Math.max(1, Number(body.aiBrain.imageBatchSize || db.aiBrain.imageBatchSize || 30))),
    };
  }
  if (body.settings && typeof body.settings === 'object') {
    db.settings = {
      ...db.settings,
      ...body.settings,
    };
  }
  db.customizedByUser = true;
  db.revision =
    typeof body.revision === 'number' && body.revision > 0
      ? body.revision
      : (db.revision || 0) + 1;
  db.lastModifiedAt = typeof body.updatedAt === 'string' && body.updatedAt ? body.updatedAt : new Date().toISOString();
  saveStore(db);
  warmCatalogImageEmbeddings();

  res.json({
    ok: true,
    revision: db.revision,
    productsCount: db.products.length,
    missingMediaFiles: getMissingMediaFiles(db),
  });
});

// Global error handler for multer / JSON / unhandled route errors
app.use((err: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  const msg = err instanceof Error ? err.message : 'সার্ভার ত্রুটি হয়েছে।';
  res.status(400).json({ error: msg });
});

async function startServer() {
  getStore(); // Initialize database & upload folders on boot
  setTimeout(() => warmCatalogImageEmbeddings(), 1500).unref();

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(
      '/assets',
      express.static(path.resolve(distDir, 'assets'), {
        maxAge: '1y',
        immutable: true,
      })
    );
    app.use(
      express.static(distDir, {
        index: false,
        maxAge: '1h',
      })
    );
    app.use('/api', (_req, res) => {
      res.status(404).json({ error: 'API endpoint not found' });
    });
    app.get('*', (_req, res) => {
      res.setHeader('Cache-Control', 'no-cache');
      res.sendFile(path.resolve(distDir, 'index.html'));
    });
  }

  const httpServer = app.listen(PORT, '0.0.0.0', () => {
    console.log(`Alpona AI Business server running on http://0.0.0.0:${PORT} (${process.env.NODE_ENV || 'development'})`);
  });

  const gracefulShutdown = (signal: string) => {
    console.log(`Received ${signal}, flushing store and shutting down gracefully...`);
    try {
      saveStore();
    } catch (err) {
      console.error('Error saving store during shutdown:', err);
    }
    httpServer.close(() => {
      process.exit(0);
    });
    setTimeout(() => process.exit(0), 5000).unref();
  };

  process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
  process.on('SIGINT', () => gracefulShutdown('SIGINT'));
}

export { app };
export default app;

if (!process.env.VERCEL) {
  startServer();
} else {
  getStore();
}

