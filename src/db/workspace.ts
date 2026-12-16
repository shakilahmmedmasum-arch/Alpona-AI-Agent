import crypto from 'node:crypto';
import { desc, eq, inArray, notInArray, or } from 'drizzle-orm';
import { db, pool } from './index.ts';
import {
  categories,
  conversations,
  customers,
  inventoryMovements,
  mediaAssets,
  orderItems,
  orders,
  productImages,
  products,
  users,
  workspaceState,
} from './schema.ts';
import type { Order, Product, UserPublic, UserRole } from '../../shared/types.ts';
import { getStore, saveStore, type AlponaDatabase } from '../../server/store.ts';
import {
  extractStoragePathFromUrl,
  SUPABASE_PRODUCT_BUCKET,
} from '../lib/supabase-storage.ts';

const WORKSPACE_ROW_ID = 'default';
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

let sqlHydrated = false;
let hydrationInFlight: Promise<void> | null = null;

export function isSqlConfigured(): boolean {
  return Boolean(
    process.env['SUPABASE_DB_URL']?.trim() ||
      (process.env['SQL_HOST']?.trim() &&
        process.env['SQL_USER']?.trim() &&
        process.env['SQL_DB_NAME']?.trim())
  );
}

function toValidDate(iso?: string): Date {
  const parsed = iso ? new Date(iso) : new Date();
  return Number.isNaN(parsed.getTime()) ? new Date() : parsed;
}

function buildCategoryRecord(categoryName: string): { id: string; name: string; slug: string } {
  const cleanName = categoryName.trim() || 'থ্রি-পিস';
  const hash = crypto.createHash('md5').update(cleanName).digest('hex');
  const baseSlug = cleanName
    .toLowerCase()
    .replace(/\s+/g, '-')
    .replace(/^-+|-+$/g, '');
  const slug = baseSlug ? `${baseSlug}-${hash.slice(0, 6)}` : `cat-${hash.slice(0, 8)}`;
  return {
    id: `cat_${hash}`,
    name: cleanName,
    slug,
  };
}

function buildCustomerRecordFromOrder(ord: Order): {
  id: string;
  phone: string;
  name: string;
  address: string;
  deliveryZone: string;
  platform: string;
  createdAt: Date;
  updatedAt: Date;
} {
  const cleanPhone = ord.customerPhone.trim();
  const phoneKey = cleanPhone || `conv_${ord.conversationId || ord.id}`;
  const hash = crypto.createHash('md5').update(phoneKey).digest('hex').slice(0, 14);
  return {
    id: `cust_${hash}`,
    phone: phoneKey,
    name: ord.customerName.trim() || 'Customer',
    address: ord.customerAddress.trim() || '',
    deliveryZone: ord.deliveryZone === 'dhaka' ? 'dhaka' : 'outside_dhaka',
    platform: ord.sourcePlatform || 'manual',
    createdAt: toValidDate(ord.createdAt),
    updatedAt: toValidDate(ord.updatedAt),
  };
}

async function syncNormalizedCatalogAndOrders(
  store: AlponaDatabase,
  options?: {
    ownerUid?: string;
    previousStockMap?: Map<string, number>;
    reason?: string;
  }
): Promise<void> {
  // 1. Upsert Categories and map category name -> id
  const categoryMap = new Map<string, string>();
  const uniqueCategoryNames = new Set<string>();
  for (const prod of store.products) {
    uniqueCategoryNames.add((prod.category || 'থ্রি-পিস').trim() || 'থ্রি-পিস');
  }
  for (const catName of uniqueCategoryNames) {
    const rec = buildCategoryRecord(catName);
    categoryMap.set(rec.name, rec.id);
    await db
      .insert(categories)
      .values({
        id: rec.id,
        name: rec.name,
        slug: rec.slug,
        description: '',
      })
      .onConflictDoUpdate({
        target: categories.id,
        set: {
          name: rec.name,
          updatedAt: new Date(),
        },
      });
  }

  // 2. Remove deleted products (cascades product_images & inventory_movements via FK)
  const prodIds = store.products.map((p) => p.id);
  if (prodIds.length > 0) {
    await db.delete(products).where(notInArray(products.id, prodIds));
  } else {
    await db.delete(products);
  }

  // 3. Upsert Products, Product Images (1..100), and log stock changes
  for (const prod of store.products) {
    const catName = (prod.category || 'থ্রি-পিস').trim() || 'থ্রি-পিস';
    const categoryId = categoryMap.get(catName) || null;
    const nextStock = Math.max(0, Math.round(prod.stock));
    const cappedImages = Array.isArray(prod.images) ? prod.images.slice(0, 100) : [];

    await db
      .insert(products)
      .values({
        id: prod.id,
        ownerUid: options?.ownerUid || null,
        categoryId,
        sku: prod.sku,
        name: prod.name,
        category: catName,
        wholesalePrice: Math.max(0, Math.round(prod.wholesalePrice)),
        minOrderQty: Math.max(1, Math.round(prod.minOrderQty)),
        stock: nextStock,
        fabric: prod.fabric,
        quality: prod.quality,
        designDetails: prod.designDetails,
        colorInfo: prod.colorInfo,
        offerInfo: prod.offerInfo,
        deliveryInfo: prod.deliveryInfo,
        description: prod.description,
        active: prod.active,
        images: cappedImages,
        videoUrl: prod.videoUrl || null,
        createdAt: toValidDate(prod.createdAt),
        updatedAt: toValidDate(prod.updatedAt),
      })
      .onConflictDoUpdate({
        target: products.id,
        set: {
          categoryId,
          sku: prod.sku,
          name: prod.name,
          category: catName,
          wholesalePrice: Math.max(0, Math.round(prod.wholesalePrice)),
          minOrderQty: Math.max(1, Math.round(prod.minOrderQty)),
          stock: nextStock,
          fabric: prod.fabric,
          quality: prod.quality,
          designDetails: prod.designDetails,
          colorInfo: prod.colorInfo,
          offerInfo: prod.offerInfo,
          deliveryInfo: prod.deliveryInfo,
          description: prod.description,
          active: prod.active,
          images: cappedImages,
          videoUrl: prod.videoUrl || null,
          updatedAt: toValidDate(prod.updatedAt),
        },
      });

    // Replace normalized product_images for this product (max 100 enforced here & via DB trigger)
    await db.delete(productImages).where(eq(productImages.productId, prod.id));
    if (cappedImages.length > 0) {
      await db.insert(productImages).values(
        cappedImages.map((img, idx) => ({
          id: `${prod.id}::${img.id || idx}`,
          productId: prod.id,
          storageBucket: SUPABASE_PRODUCT_BUCKET,
          storagePath: extractStoragePathFromUrl(img.url) || '',
          url: img.url,
          designCode: img.designCode || `D-${idx + 1}`,
          colorName: img.colorName || '',
          caption: img.caption || '',
          sortOrder: idx,
        }))
      );
    }

    if (options?.previousStockMap) {
      const prevStock = options.previousStockMap.get(prod.id);
      if (typeof prevStock === 'number' && prevStock !== nextStock) {
        await db.insert(inventoryMovements).values({
          id: `inv_${crypto.randomUUID().slice(0, 12)}`,
          productId: prod.id,
          changeAmount: nextStock - prevStock,
          previousStock: prevStock,
          newStock: nextStock,
          reason: options.reason || 'sync_adjustment',
          actor: options.ownerUid || 'system',
        });
      }
    }
  }

  // 4. Aggregate & Upsert Customers from Orders + Conversations
  const customerAgg = new Map<
    string,
    ReturnType<typeof buildCustomerRecordFromOrder> & {
      totalOrders: number;
      totalSpent: number;
      externalUserId: string | null;
    }
  >();

  for (const ord of store.orders) {
    const rec = buildCustomerRecordFromOrder(ord);
    const existing = customerAgg.get(rec.phone);
    if (!existing) {
      customerAgg.set(rec.phone, {
        ...rec,
        totalOrders: 1,
        totalSpent: ord.status === 'Cancelled' ? 0 : Math.round(ord.totalAmount),
        externalUserId: null,
      });
    } else {
      existing.name = rec.name || existing.name;
      existing.address = rec.address || existing.address;
      existing.totalOrders += 1;
      if (ord.status !== 'Cancelled') {
        existing.totalSpent += Math.round(ord.totalAmount);
      }
      if (rec.updatedAt > existing.updatedAt) {
        existing.updatedAt = rec.updatedAt;
      }
    }
  }

  for (const conv of store.conversations) {
    if (conv.platform === 'testing') continue;
    const phoneKey = conv.customerPhone?.trim() || `conv_${conv.externalUserId}`;
    if (!phoneKey) continue;
    const existing = customerAgg.get(phoneKey);
    if (existing) {
      if (!existing.externalUserId) {
        existing.externalUserId = conv.externalUserId;
      }
    } else {
      const hash = crypto.createHash('md5').update(phoneKey).digest('hex').slice(0, 14);
      customerAgg.set(phoneKey, {
        id: `cust_${hash}`,
        phone: phoneKey,
        name: conv.customerName || 'Customer',
        address: conv.aiState?.deliveryAddress || '',
        deliveryZone: conv.aiState?.deliveryZone || 'outside_dhaka',
        platform: conv.platform,
        externalUserId: conv.externalUserId,
        totalOrders: 0,
        totalSpent: 0,
        createdAt: toValidDate(conv.lastMessageAt),
        updatedAt: toValidDate(conv.lastMessageAt),
      });
    }
  }

  for (const cust of customerAgg.values()) {
    await db
      .insert(customers)
      .values({
        id: cust.id,
        name: cust.name,
        phone: cust.phone,
        address: cust.address,
        deliveryZone: cust.deliveryZone,
        platform: cust.platform,
        externalUserId: cust.externalUserId,
        totalOrders: cust.totalOrders,
        totalSpent: cust.totalSpent,
        createdAt: cust.createdAt,
        updatedAt: cust.updatedAt,
      })
      .onConflictDoUpdate({
        target: customers.phone,
        set: {
          name: cust.name,
          address: cust.address,
          deliveryZone: cust.deliveryZone,
          externalUserId: cust.externalUserId,
          totalOrders: cust.totalOrders,
          totalSpent: cust.totalSpent,
          updatedAt: cust.updatedAt,
        },
      });
  }

  // 5. Remove deleted orders & Upsert Orders + Order Items
  const orderIds = store.orders.map((o) => o.id);
  if (orderIds.length > 0) {
    await db.delete(orders).where(notInArray(orders.id, orderIds));
  } else {
    await db.delete(orders);
  }

  const validProductIdSet = new Set(prodIds);
  for (const ord of store.orders) {
    const custInfo = buildCustomerRecordFromOrder(ord);
    const matchedCustomer = await db
      .select({ id: customers.id })
      .from(customers)
      .where(eq(customers.phone, custInfo.phone))
      .limit(1);
    const customerId = matchedCustomer[0]?.id || null;

    await db
      .insert(orders)
      .values({
        id: ord.id,
        orderNumber: ord.orderNumber,
        customerId,
        customerName: ord.customerName,
        customerPhone: ord.customerPhone,
        customerAddress: ord.customerAddress,
        deliveryZone: ord.deliveryZone,
        items: ord.items,
        totalQuantity: Math.round(ord.totalQuantity),
        subtotal: Math.round(ord.subtotal),
        deliveryCharge: Math.round(ord.deliveryCharge),
        totalAmount: Math.round(ord.totalAmount),
        status: ord.status,
        sourcePlatform: ord.sourcePlatform,
        conversationId: ord.conversationId,
        auditLogs: ord.auditLogs,
        createdAt: toValidDate(ord.createdAt),
        updatedAt: toValidDate(ord.updatedAt),
      })
      .onConflictDoUpdate({
        target: orders.id,
        set: {
          customerId,
          customerName: ord.customerName,
          customerPhone: ord.customerPhone,
          customerAddress: ord.customerAddress,
          deliveryZone: ord.deliveryZone,
          items: ord.items,
          totalQuantity: Math.round(ord.totalQuantity),
          subtotal: Math.round(ord.subtotal),
          deliveryCharge: Math.round(ord.deliveryCharge),
          totalAmount: Math.round(ord.totalAmount),
          status: ord.status,
          auditLogs: ord.auditLogs,
          updatedAt: toValidDate(ord.updatedAt),
        },
      });

    await db.delete(orderItems).where(eq(orderItems.orderId, ord.id));
    if (Array.isArray(ord.items) && ord.items.length > 0) {
      await db.insert(orderItems).values(
        ord.items.map((item, idx) => ({
          id: `${ord.id}::item_${idx}`,
          orderId: ord.id,
          productId: item.productId && validProductIdSet.has(item.productId) ? item.productId : null,
          productName: item.productName,
          sku: item.sku,
          selectedDesignIds: Array.isArray(item.selectedDesignIds) ? item.selectedDesignIds : [],
          selectedDesignLabels: Array.isArray(item.selectedDesignLabels)
            ? item.selectedDesignLabels
            : [],
          quantity: Math.max(1, Math.round(item.quantity)),
          unitPrice: Math.max(0, Math.round(item.unitPrice)),
          subtotal: Math.max(0, Math.round(item.subtotal)),
          createdAt: toValidDate(ord.createdAt),
        }))
      );
    }
  }
}

export async function upsertExternalAuthUser(
  uid: string,
  email: string,
  displayName?: string,
  emailConfirmed = true
): Promise<UserPublic & { uid: string }> {
  const cleanEmail = email.trim().toLowerCase();
  const cleanName = displayName?.trim() || cleanEmail.split('@')[0] || 'User';
  const authUserId = UUID_RE.test(uid) ? uid : null;

  if (!isSqlConfigured()) {
    const store = getStore();
    const adminExists = store.users.some((u) => u.role === 'admin');
    let existing = store.users.find((u) => u.email === cleanEmail || u.id === uid);
    if (!existing) {
      const nextRole: UserRole = !adminExists && emailConfirmed ? 'admin' : 'agent';
      existing = {
        id: uid,
        name: cleanName,
        email: cleanEmail,
        passwordHash: '',
        role: nextRole,
        createdAt: new Date().toISOString(),
      };
      store.users.push(existing);
      saveStore(store);
    } else if (!adminExists && emailConfirmed && existing.role !== 'admin') {
      existing.role = 'admin';
      saveStore(store);
    }
    return {
      id: existing.id,
      uid,
      name: existing.name,
      email: existing.email,
      role: existing.role,
      createdAt: existing.createdAt,
    };
  }

  try {
    const [existingAdmins, matchedUsers] = await Promise.all([
      db.select({ id: users.id }).from(users).where(eq(users.role, 'admin')).limit(1),
      db
        .select()
        .from(users)
        .where(
          authUserId
            ? or(eq(users.authUserId, authUserId), eq(users.uid, uid), eq(users.email, cleanEmail))
            : or(eq(users.uid, uid), eq(users.email, cleanEmail))
        )
        .limit(1),
    ]);

    const adminExists = existingAdmins.length > 0;
    const existing = matchedUsers[0];

    if (existing) {
      const preservedRole: UserRole =
        existing.role === 'admin' || existing.role === 'manager' || existing.role === 'agent'
          ? existing.role
          : 'agent';
      const nextRole: UserRole = !adminExists && emailConfirmed ? 'admin' : preservedRole;
      const updated = await db
        .update(users)
        .set({
          authUserId: authUserId ?? existing.authUserId,
          uid,
          email: cleanEmail,
          name: existing.name || cleanName,
          role: nextRole,
          updatedAt: new Date(),
        })
        .where(eq(users.id, existing.id))
        .returning();
      const row = updated[0];
      return {
        id: String(row.id),
        uid: row.uid,
        name: row.name,
        email: row.email,
        role: (row.role as UserRole) || 'agent',
        createdAt: row.createdAt.toISOString(),
      };
    }

    const initialRole: UserRole = !adminExists && emailConfirmed ? 'admin' : 'agent';
    const upserted = await db
      .insert(users)
      .values({
        authUserId,
        uid,
        email: cleanEmail,
        name: cleanName,
        role: initialRole,
      })
      .onConflictDoUpdate({
        target: users.email,
        set: {
          authUserId,
          uid,
          name: cleanName,
          updatedAt: new Date(),
        },
      })
      .returning();

    const row = upserted[0];
    return {
      id: String(row.id),
      uid: row.uid,
      name: row.name,
      email: row.email,
      role: (row.role as UserRole) || 'agent',
      createdAt: row.createdAt.toISOString(),
    };
  } catch (error) {
    console.error('Database user upsert failed:', error);
    throw new Error('Database operation failed. Please try again later.', { cause: error });
  }
}

export async function listSqlUsers(): Promise<UserPublic[]> {
  if (!isSqlConfigured()) {
    return getStore().users.map((u) => ({
      id: u.id,
      name: u.name,
      email: u.email,
      role: u.role,
      createdAt: u.createdAt,
    }));
  }
  try {
    const rows = await db.select().from(users).orderBy(users.id);
    return rows.map((r) => ({
      id: String(r.id),
      name: r.name,
      email: r.email,
      role: (r.role as UserRole) || 'agent',
      createdAt: r.createdAt.toISOString(),
    }));
  } catch (error) {
    console.error('Failed to list SQL users:', error);
    throw new Error('Database operation failed. Please try again later.', { cause: error });
  }
}

export async function upsertManagedSqlUser(input: {
  authUserId?: string | null;
  uid: string;
  name: string;
  email: string;
  role: UserRole;
}): Promise<UserPublic> {
  try {
    const cleanEmail = input.email.trim().toLowerCase();
    const cleanName = input.name.trim();
    const validAuthUserId =
      input.authUserId && UUID_RE.test(input.authUserId) ? input.authUserId : null;
    const upserted = await db
      .insert(users)
      .values({
        authUserId: validAuthUserId,
        uid: input.uid,
        name: cleanName,
        email: cleanEmail,
        role: input.role,
      })
      .onConflictDoUpdate({
        target: users.email,
        set: {
          authUserId: validAuthUserId,
          uid: input.uid,
          name: cleanName,
          role: input.role,
          updatedAt: new Date(),
        },
      })
      .returning();
    const row = upserted[0];
    return {
      id: String(row.id),
      name: row.name,
      email: row.email,
      role: (row.role as UserRole) || 'agent',
      createdAt: row.createdAt.toISOString(),
    };
  } catch (error) {
    console.error('Failed to upsert managed SQL user:', error);
    throw new Error('Database operation failed. Please try again later.', { cause: error });
  }
}

export async function deleteSqlUserById(idStr: string): Promise<{
  deleted: boolean;
  uid?: string;
  authUserId?: string | null;
}> {
  const numId = Number(idStr);
  if (!Number.isFinite(numId)) return { deleted: false };
  try {
    const deleted = await db.delete(users).where(eq(users.id, numId)).returning();
    if (deleted.length === 0) return { deleted: false };
    return {
      deleted: true,
      uid: deleted[0].uid,
      authUserId: deleted[0].authUserId,
    };
  } catch (error) {
    console.error('Failed to delete SQL user:', error);
    throw new Error('Database operation failed. Please try again later.', { cause: error });
  }
}

let supabaseSchemaBootstrapped = false;

async function ensureSupabaseTablesIfNeeded(): Promise<void> {
  if (!process.env['SUPABASE_DB_URL']?.trim() || supabaseSchemaBootstrapped) return;
  await pool.query(`
    CREATE TABLE IF NOT EXISTS users (
      id SERIAL PRIMARY KEY,
      auth_user_id UUID UNIQUE,
      uid TEXT NOT NULL UNIQUE,
      email TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL DEFAULT '',
      role TEXT NOT NULL DEFAULT 'agent',
      password_hash TEXT DEFAULT '',
      created_at TIMESTAMP NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMP NOT NULL DEFAULT NOW()
    );
    ALTER TABLE users
      ADD COLUMN IF NOT EXISTS auth_user_id UUID;
    ALTER TABLE users
      ADD COLUMN IF NOT EXISTS password_hash TEXT DEFAULT '';
    ALTER TABLE users
      ADD COLUMN IF NOT EXISTS updated_at TIMESTAMP NOT NULL DEFAULT NOW();
    ALTER TABLE users
      ALTER COLUMN password_hash DROP NOT NULL;
    CREATE TABLE IF NOT EXISTS categories (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL UNIQUE,
      slug TEXT NOT NULL UNIQUE,
      description TEXT NOT NULL DEFAULT '',
      created_at TIMESTAMP NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMP NOT NULL DEFAULT NOW()
    );
    CREATE TABLE IF NOT EXISTS products (
      id TEXT PRIMARY KEY,
      owner_uid TEXT REFERENCES users(uid) ON DELETE SET NULL,
      category_id TEXT REFERENCES categories(id) ON DELETE SET NULL,
      sku TEXT NOT NULL,
      name TEXT NOT NULL,
      category TEXT NOT NULL,
      wholesale_price INTEGER NOT NULL,
      min_order_qty INTEGER NOT NULL DEFAULT 1,
      stock INTEGER NOT NULL DEFAULT 0,
      fabric TEXT NOT NULL DEFAULT '',
      quality TEXT NOT NULL DEFAULT '',
      design_details TEXT NOT NULL DEFAULT '',
      color_info TEXT NOT NULL DEFAULT '',
      offer_info TEXT NOT NULL DEFAULT '',
      delivery_info TEXT NOT NULL DEFAULT '',
      description TEXT NOT NULL DEFAULT '',
      active BOOLEAN NOT NULL DEFAULT TRUE,
      images JSONB NOT NULL DEFAULT '[]'::jsonb,
      video_url TEXT,
      created_at TIMESTAMP NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMP NOT NULL DEFAULT NOW()
    );
    ALTER TABLE products
      ADD COLUMN IF NOT EXISTS category_id TEXT REFERENCES categories(id) ON DELETE SET NULL;
    CREATE TABLE IF NOT EXISTS product_images (
      id TEXT PRIMARY KEY,
      product_id TEXT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
      storage_bucket TEXT NOT NULL DEFAULT 'product-images',
      storage_path TEXT NOT NULL DEFAULT '',
      url TEXT NOT NULL,
      design_code TEXT NOT NULL DEFAULT '',
      color_name TEXT NOT NULL DEFAULT '',
      caption TEXT NOT NULL DEFAULT '',
      sort_order INTEGER NOT NULL DEFAULT 0,
      created_at TIMESTAMP NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS idx_product_images_product_order
      ON product_images(product_id, sort_order);
    CREATE TABLE IF NOT EXISTS customers (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      phone TEXT NOT NULL UNIQUE,
      address TEXT NOT NULL DEFAULT '',
      delivery_zone TEXT NOT NULL DEFAULT 'outside_dhaka',
      platform TEXT NOT NULL DEFAULT 'manual',
      external_user_id TEXT,
      total_orders INTEGER NOT NULL DEFAULT 0,
      total_spent INTEGER NOT NULL DEFAULT 0,
      created_at TIMESTAMP NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMP NOT NULL DEFAULT NOW()
    );
    CREATE TABLE IF NOT EXISTS orders (
      id TEXT PRIMARY KEY,
      order_number TEXT NOT NULL,
      customer_id TEXT REFERENCES customers(id) ON DELETE SET NULL,
      customer_name TEXT NOT NULL,
      customer_phone TEXT NOT NULL,
      customer_address TEXT NOT NULL,
      delivery_zone TEXT NOT NULL,
      items JSONB NOT NULL,
      total_quantity INTEGER NOT NULL,
      subtotal INTEGER NOT NULL,
      delivery_charge INTEGER NOT NULL,
      total_amount INTEGER NOT NULL,
      status TEXT NOT NULL,
      source_platform TEXT NOT NULL,
      conversation_id TEXT NOT NULL,
      audit_logs JSONB NOT NULL DEFAULT '[]'::jsonb,
      created_at TIMESTAMP NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMP NOT NULL DEFAULT NOW()
    );
    ALTER TABLE orders
      ADD COLUMN IF NOT EXISTS customer_id TEXT REFERENCES customers(id) ON DELETE SET NULL;
    CREATE TABLE IF NOT EXISTS order_items (
      id TEXT PRIMARY KEY,
      order_id TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
      product_id TEXT REFERENCES products(id) ON DELETE SET NULL,
      product_name TEXT NOT NULL,
      sku TEXT NOT NULL,
      selected_design_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
      selected_design_labels JSONB NOT NULL DEFAULT '[]'::jsonb,
      quantity INTEGER NOT NULL,
      unit_price INTEGER NOT NULL,
      subtotal INTEGER NOT NULL,
      created_at TIMESTAMP NOT NULL DEFAULT NOW()
    );
    CREATE TABLE IF NOT EXISTS inventory_movements (
      id TEXT PRIMARY KEY,
      product_id TEXT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
      change_amount INTEGER NOT NULL,
      previous_stock INTEGER NOT NULL,
      new_stock INTEGER NOT NULL,
      reason TEXT NOT NULL DEFAULT 'sync_adjustment',
      reference_order_id TEXT REFERENCES orders(id) ON DELETE SET NULL,
      actor TEXT NOT NULL DEFAULT 'system',
      created_at TIMESTAMP NOT NULL DEFAULT NOW()
    );
    CREATE TABLE IF NOT EXISTS conversations (
      id TEXT PRIMARY KEY,
      platform TEXT NOT NULL,
      external_user_id TEXT NOT NULL,
      customer_name TEXT NOT NULL,
      customer_phone TEXT,
      customer_handle TEXT,
      ai_enabled BOOLEAN NOT NULL DEFAULT TRUE,
      human_takeover_reason TEXT,
      unread_count INTEGER NOT NULL DEFAULT 0,
      last_message_text TEXT NOT NULL DEFAULT '',
      last_message_at TIMESTAMP NOT NULL DEFAULT NOW(),
      ai_state JSONB NOT NULL,
      messages JSONB NOT NULL DEFAULT '[]'::jsonb
    );
    CREATE TABLE IF NOT EXISTS workspace_state (
      id TEXT PRIMARY KEY,
      ai_brain JSONB NOT NULL,
      settings JSONB NOT NULL,
      integrations JSONB NOT NULL,
      webhook_logs JSONB NOT NULL DEFAULT '[]'::jsonb,
      processed_webhook_event_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
      ai_telemetry JSONB NOT NULL,
      customized_by_user BOOLEAN NOT NULL DEFAULT FALSE,
      revision INTEGER NOT NULL DEFAULT 1,
      last_modified_at TIMESTAMP NOT NULL DEFAULT NOW()
    );
    CREATE TABLE IF NOT EXISTS media_assets (
      filename TEXT PRIMARY KEY,
      mime_type TEXT NOT NULL,
      data_base64 TEXT NOT NULL,
      size INTEGER NOT NULL DEFAULT 0,
      created_at TIMESTAMP NOT NULL DEFAULT NOW()
    );
  `);
  supabaseSchemaBootstrapped = true;
}

export async function ensureSqlWorkspaceLoaded(): Promise<void> {
  if (!isSqlConfigured() || sqlHydrated) return;
  if (hydrationInFlight) {
    await hydrationInFlight;
    return;
  }

  hydrationInFlight = (async () => {
    try {
      await ensureSupabaseTablesIfNeeded();
      const store = getStore();
      const stateRows = await db
        .select()
        .from(workspaceState)
        .where(eq(workspaceState.id, WORKSPACE_ROW_ID))
        .limit(1);

      if (stateRows.length === 0) {
        // Seed PostgreSQL once from current initial/local store (including normalized tables)
        await db
          .insert(workspaceState)
          .values({
            id: WORKSPACE_ROW_ID,
            aiBrain: store.aiBrain,
            settings: store.settings,
            integrations: store.integrations,
            webhookLogs: store.webhookLogs,
            processedWebhookEventIds: store.processedWebhookEventIds,
            aiTelemetry: store.aiTelemetry,
            customizedByUser: Boolean(store.customizedByUser),
            revision: store.revision || 1,
            lastModifiedAt: toValidDate(store.lastModifiedAt),
          })
          .onConflictDoNothing();

        await syncNormalizedCatalogAndOrders(store, { reason: 'initial_seed' });
        sqlHydrated = true;
        return;
      }

      const state = stateRows[0];
      const [dbProducts, dbOrders, dbConversations, dbUsers] = await Promise.all([
        db.select().from(products).orderBy(desc(products.createdAt)),
        db.select().from(orders).orderBy(desc(orders.createdAt)),
        db.select().from(conversations).orderBy(desc(conversations.lastMessageAt)),
        db.select().from(users).orderBy(users.id),
      ]);

      store.aiBrain = state.aiBrain;
      store.settings = state.settings;
      store.integrations = state.integrations;
      store.webhookLogs = Array.isArray(state.webhookLogs) ? state.webhookLogs : [];
      store.processedWebhookEventIds = Array.isArray(state.processedWebhookEventIds)
        ? state.processedWebhookEventIds
        : [];
      store.aiTelemetry = state.aiTelemetry;
      store.customizedByUser = state.customizedByUser;
      store.revision = state.revision;
      store.lastModifiedAt = state.lastModifiedAt.toISOString();

      store.products = dbProducts.map((p) => ({
        id: p.id,
        sku: p.sku,
        name: p.name,
        category: p.category,
        wholesalePrice: p.wholesalePrice,
        minOrderQty: p.minOrderQty,
        stock: p.stock,
        fabric: p.fabric,
        quality: p.quality,
        designDetails: p.designDetails,
        colorInfo: p.colorInfo,
        offerInfo: p.offerInfo,
        deliveryInfo: p.deliveryInfo,
        description: p.description,
        active: p.active,
        images: Array.isArray(p.images) ? p.images : [],
        videoUrl: p.videoUrl || undefined,
        createdAt: p.createdAt.toISOString(),
        updatedAt: p.updatedAt.toISOString(),
      }));

      store.orders = dbOrders.map((o) => ({
        id: o.id,
        orderNumber: o.orderNumber,
        customerName: o.customerName,
        customerPhone: o.customerPhone,
        customerAddress: o.customerAddress,
        deliveryZone: o.deliveryZone === 'dhaka' ? 'dhaka' : 'outside_dhaka',
        items: Array.isArray(o.items) ? o.items : [],
        totalQuantity: o.totalQuantity,
        subtotal: o.subtotal,
        deliveryCharge: o.deliveryCharge,
        totalAmount: o.totalAmount,
        status: o.status as AlponaDatabase['orders'][number]['status'],
        sourcePlatform: o.sourcePlatform as AlponaDatabase['orders'][number]['sourcePlatform'],
        conversationId: o.conversationId,
        auditLogs: Array.isArray(o.auditLogs) ? o.auditLogs : [],
        createdAt: o.createdAt.toISOString(),
        updatedAt: o.updatedAt.toISOString(),
      }));

      store.conversations = dbConversations.map((c) => ({
        id: c.id,
        platform: c.platform as AlponaDatabase['conversations'][number]['platform'],
        externalUserId: c.externalUserId,
        customerName: c.customerName,
        customerPhone: c.customerPhone || undefined,
        customerHandle: c.customerHandle || undefined,
        aiEnabled: c.aiEnabled,
        humanTakeoverReason: c.humanTakeoverReason || undefined,
        unreadCount: c.unreadCount,
        lastMessageText: c.lastMessageText,
        lastMessageAt: c.lastMessageAt.toISOString(),
        aiState: c.aiState,
        messages: Array.isArray(c.messages) ? c.messages : [],
      }));

      if (dbUsers.length > 0) {
        store.users = dbUsers.map((u) => ({
          id: String(u.id),
          name: u.name,
          email: u.email,
          passwordHash: '',
          role: (u.role as UserRole) || 'agent',
          createdAt: u.createdAt.toISOString(),
        }));
      }

      saveStore(store);

      // Non-destructive backfill of normalized tables when upgrading an existing database
      const [existingCats, existingImgs, existingCusts, existingOrdItems] = await Promise.all([
        db.select({ id: categories.id }).from(categories).limit(1),
        db.select({ id: productImages.id }).from(productImages).limit(1),
        db.select({ id: customers.id }).from(customers).limit(1),
        db.select({ id: orderItems.id }).from(orderItems).limit(1),
      ]);
      const needsBackfill =
        (store.products.length > 0 && (existingCats.length === 0 || existingImgs.length === 0)) ||
        (store.orders.length > 0 && (existingCusts.length === 0 || existingOrdItems.length === 0));
      if (needsBackfill) {
        await syncNormalizedCatalogAndOrders(store, { reason: 'non_destructive_backfill' }).catch((e) => {
          console.warn('Non-destructive normalized backfill warning:', e);
        });
      }

      sqlHydrated = true;
    } catch (error) {
      console.error('Failed to load workspace from PostgreSQL:', error);
      throw new Error('Database initialization failed. Please try again later.', { cause: error });
    } finally {
      hydrationInFlight = null;
    }
  })();

  await hydrationInFlight;
}

export async function syncStoreToPostgres(target?: AlponaDatabase, ownerUid?: string): Promise<void> {
  if (!isSqlConfigured()) return;
  const store = target ?? getStore();
  try {
    const existingStocks = await db.select({ id: products.id, stock: products.stock }).from(products);
    const previousStockMap = new Map(existingStocks.map((row) => [row.id, row.stock]));

    await db
      .insert(workspaceState)
      .values({
        id: WORKSPACE_ROW_ID,
        aiBrain: store.aiBrain,
        settings: store.settings,
        integrations: store.integrations,
        webhookLogs: store.webhookLogs,
        processedWebhookEventIds: store.processedWebhookEventIds,
        aiTelemetry: store.aiTelemetry,
        customizedByUser: Boolean(store.customizedByUser),
        revision: store.revision || 1,
        lastModifiedAt: toValidDate(store.lastModifiedAt),
      })
      .onConflictDoUpdate({
        target: workspaceState.id,
        set: {
          aiBrain: store.aiBrain,
          settings: store.settings,
          integrations: store.integrations,
          webhookLogs: store.webhookLogs,
          processedWebhookEventIds: store.processedWebhookEventIds,
          aiTelemetry: store.aiTelemetry,
          customizedByUser: Boolean(store.customizedByUser),
          revision: store.revision || 1,
          lastModifiedAt: toValidDate(store.lastModifiedAt),
        },
      });

    await syncNormalizedCatalogAndOrders(store, {
      ownerUid,
      previousStockMap,
      reason: 'workspace_sync',
    });

    for (const conv of store.conversations) {
      await db
        .insert(conversations)
        .values({
          id: conv.id,
          platform: conv.platform,
          externalUserId: conv.externalUserId,
          customerName: conv.customerName,
          customerPhone: conv.customerPhone || null,
          customerHandle: conv.customerHandle || null,
          aiEnabled: conv.aiEnabled,
          humanTakeoverReason: conv.humanTakeoverReason || null,
          unreadCount: conv.unreadCount,
          lastMessageText: conv.lastMessageText,
          lastMessageAt: toValidDate(conv.lastMessageAt),
          aiState: conv.aiState,
          messages: conv.messages,
        })
        .onConflictDoUpdate({
          target: conversations.id,
          set: {
            customerName: conv.customerName,
            customerPhone: conv.customerPhone || null,
            customerHandle: conv.customerHandle || null,
            aiEnabled: conv.aiEnabled,
            humanTakeoverReason: conv.humanTakeoverReason || null,
            unreadCount: conv.unreadCount,
            lastMessageText: conv.lastMessageText,
            lastMessageAt: toValidDate(conv.lastMessageAt),
            aiState: conv.aiState,
            messages: conv.messages,
          },
        });
    }
  } catch (error) {
    console.error('Failed to sync workspace to PostgreSQL:', error);
    throw new Error('Database save failed. Please try again later.', { cause: error });
  }
}

export async function saveMediaAssetToPostgres(
  filename: string,
  mimeType: string,
  buffer: Buffer
): Promise<void> {
  if (!isSqlConfigured()) return;
  try {
    const dataBase64 = buffer.toString('base64');
    await db
      .insert(mediaAssets)
      .values({
        filename,
        mimeType,
        dataBase64,
        size: buffer.length,
      })
      .onConflictDoUpdate({
        target: mediaAssets.filename,
        set: {
          mimeType,
          dataBase64,
          size: buffer.length,
        },
      });
  } catch (error) {
    console.error('Failed to save media asset to PostgreSQL:', error);
    throw new Error('Failed to persist media file.', { cause: error });
  }
}

export async function getMediaAssetFromPostgres(
  filename: string
): Promise<{ mimeType: string; buffer: Buffer } | null> {
  if (!isSqlConfigured()) return null;
  try {
    const rows = await db
      .select()
      .from(mediaAssets)
      .where(eq(mediaAssets.filename, filename))
      .limit(1);
    const row = rows[0];
    if (!row) return null;
    return {
      mimeType: row.mimeType,
      buffer: Buffer.from(row.dataBase64, 'base64'),
    };
  } catch (error) {
    console.error('Failed to read media asset from PostgreSQL:', error);
    return null;
  }
}

export async function deleteMediaAssetFromPostgres(filename: string): Promise<void> {
  if (!isSqlConfigured() || !filename) return;
  try {
    await db.delete(mediaAssets).where(eq(mediaAssets.filename, filename));
  } catch (error) {
    console.error('Failed to delete media asset from PostgreSQL:', error);
  }
}

export async function getExistingMediaFilenamesInPostgres(filenames: string[]): Promise<Set<string>> {
  if (!isSqlConfigured() || filenames.length === 0) return new Set();
  try {
    const rows = await db
      .select({ filename: mediaAssets.filename })
      .from(mediaAssets)
      .where(inArray(mediaAssets.filename, filenames));
    return new Set(rows.map((r) => r.filename));
  } catch {
    return new Set();
  }
}
