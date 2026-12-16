import { relations } from 'drizzle-orm';
import {
  boolean,
  integer,
  jsonb,
  pgTable,
  serial,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';
import type {
  AIBrainConfig,
  AIConversationState,
  BusinessSettings,
  ChatMessage,
  OrderAuditEntry,
  OrderItem,
  ProductImage,
  WebhookErrorLog,
} from '../../shared/types.ts';

export interface StoredIntegrationSecrets {
  metaAppId: string;
  metaAppSecret: string;
  metaVerifyToken: string;
  messengerPageId: string;
  messengerPageName: string;
  messengerAccessToken: string;
  messengerConnected: boolean;
  whatsappPhoneNumberId: string;
  whatsappBusinessAccountId: string;
  whatsappDisplayPhone: string;
  whatsappAccessToken: string;
  whatsappConnected: boolean;
  lastTestedAt?: string;
  lastTestMessage?: string;
}

export const users = pgTable('users', {
  id: serial('id').primaryKey(),
  authUserId: uuid('auth_user_id').unique(),
  uid: text('uid').notNull().unique(),
  email: text('email').notNull().unique(),
  name: text('name').notNull(),
  role: text('role').notNull().default('agent'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const categories = pgTable('categories', {
  id: text('id').primaryKey(),
  name: text('name').notNull().unique(),
  slug: text('slug').notNull().unique(),
  description: text('description').notNull().default(''),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const products = pgTable('products', {
  id: text('id').primaryKey(),
  ownerUid: text('owner_uid').references(() => users.uid, { onDelete: 'set null' }),
  categoryId: text('category_id').references(() => categories.id, { onDelete: 'set null' }),
  sku: text('sku').notNull(),
  name: text('name').notNull(),
  category: text('category').notNull(),
  wholesalePrice: integer('wholesale_price').notNull(),
  minOrderQty: integer('min_order_qty').notNull().default(1),
  stock: integer('stock').notNull().default(0),
  fabric: text('fabric').notNull().default(''),
  quality: text('quality').notNull().default(''),
  designDetails: text('design_details').notNull().default(''),
  colorInfo: text('color_info').notNull().default(''),
  offerInfo: text('offer_info').notNull().default(''),
  deliveryInfo: text('delivery_info').notNull().default(''),
  description: text('description').notNull().default(''),
  active: boolean('active').notNull().default(true),
  images: jsonb('images').$type<ProductImage[]>().notNull().default([]),
  videoUrl: text('video_url'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const productImages = pgTable('product_images', {
  id: text('id').primaryKey(),
  productId: text('product_id')
    .notNull()
    .references(() => products.id, { onDelete: 'cascade' }),
  storageBucket: text('storage_bucket').notNull().default('product-images'),
  storagePath: text('storage_path').notNull().default(''),
  url: text('url').notNull(),
  designCode: text('design_code').notNull().default(''),
  colorName: text('color_name').notNull().default(''),
  caption: text('caption').notNull().default(''),
  sortOrder: integer('sort_order').notNull().default(0),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const customers = pgTable('customers', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  phone: text('phone').notNull().unique(),
  address: text('address').notNull().default(''),
  deliveryZone: text('delivery_zone').notNull().default('outside_dhaka'),
  platform: text('platform').notNull().default('manual'),
  externalUserId: text('external_user_id'),
  totalOrders: integer('total_orders').notNull().default(0),
  totalSpent: integer('total_spent').notNull().default(0),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const orders = pgTable('orders', {
  id: text('id').primaryKey(),
  orderNumber: text('order_number').notNull(),
  customerId: text('customer_id').references(() => customers.id, { onDelete: 'set null' }),
  customerName: text('customer_name').notNull(),
  customerPhone: text('customer_phone').notNull(),
  customerAddress: text('customer_address').notNull(),
  deliveryZone: text('delivery_zone').notNull(),
  items: jsonb('items').$type<OrderItem[]>().notNull(),
  totalQuantity: integer('total_quantity').notNull(),
  subtotal: integer('subtotal').notNull(),
  deliveryCharge: integer('delivery_charge').notNull(),
  totalAmount: integer('total_amount').notNull(),
  status: text('status').notNull(),
  sourcePlatform: text('source_platform').notNull(),
  conversationId: text('conversation_id').notNull(),
  auditLogs: jsonb('audit_logs').$type<OrderAuditEntry[]>().notNull().default([]),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const orderItems = pgTable('order_items', {
  id: text('id').primaryKey(),
  orderId: text('order_id')
    .notNull()
    .references(() => orders.id, { onDelete: 'cascade' }),
  productId: text('product_id').references(() => products.id, { onDelete: 'set null' }),
  productName: text('product_name').notNull(),
  sku: text('sku').notNull(),
  selectedDesignIds: jsonb('selected_design_ids').$type<string[]>().notNull().default([]),
  selectedDesignLabels: jsonb('selected_design_labels').$type<string[]>().notNull().default([]),
  quantity: integer('quantity').notNull(),
  unitPrice: integer('unit_price').notNull(),
  subtotal: integer('subtotal').notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const inventoryMovements = pgTable('inventory_movements', {
  id: text('id').primaryKey(),
  productId: text('product_id')
    .notNull()
    .references(() => products.id, { onDelete: 'cascade' }),
  changeAmount: integer('change_amount').notNull(),
  previousStock: integer('previous_stock').notNull(),
  newStock: integer('new_stock').notNull(),
  reason: text('reason').notNull().default('sync_adjustment'),
  referenceOrderId: text('reference_order_id').references(() => orders.id, {
    onDelete: 'set null',
  }),
  actor: text('actor').notNull().default('system'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const conversations = pgTable('conversations', {
  id: text('id').primaryKey(),
  platform: text('platform').notNull(),
  externalUserId: text('external_user_id').notNull(),
  customerName: text('customer_name').notNull(),
  customerPhone: text('customer_phone'),
  customerHandle: text('customer_handle'),
  aiEnabled: boolean('ai_enabled').notNull().default(true),
  humanTakeoverReason: text('human_takeover_reason'),
  unreadCount: integer('unread_count').notNull().default(0),
  lastMessageText: text('last_message_text').notNull().default(''),
  lastMessageAt: timestamp('last_message_at').defaultNow().notNull(),
  aiState: jsonb('ai_state').$type<AIConversationState>().notNull(),
  messages: jsonb('messages').$type<ChatMessage[]>().notNull().default([]),
});

export const workspaceState = pgTable('workspace_state', {
  id: text('id').primaryKey(),
  aiBrain: jsonb('ai_brain').$type<AIBrainConfig>().notNull(),
  settings: jsonb('settings').$type<BusinessSettings>().notNull(),
  integrations: jsonb('integrations').$type<StoredIntegrationSecrets>().notNull(),
  webhookLogs: jsonb('webhook_logs').$type<WebhookErrorLog[]>().notNull().default([]),
  processedWebhookEventIds: jsonb('processed_webhook_event_ids').$type<string[]>().notNull().default([]),
  aiTelemetry: jsonb('ai_telemetry')
    .$type<{ totalAttempts: number; successfulReplies: number; totalLatencyMs: number }>()
    .notNull(),
  customizedByUser: boolean('customized_by_user').notNull().default(false),
  revision: integer('revision').notNull().default(1),
  lastModifiedAt: timestamp('last_modified_at').defaultNow().notNull(),
});

export const mediaAssets = pgTable('media_assets', {
  filename: text('filename').primaryKey(),
  mimeType: text('mime_type').notNull(),
  dataBase64: text('data_base64').notNull(),
  size: integer('size').notNull().default(0),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const usersRelations = relations(users, ({ many }) => ({
  products: many(products),
}));

export const categoriesRelations = relations(categories, ({ many }) => ({
  products: many(products),
}));

export const productsRelations = relations(products, ({ one, many }) => ({
  owner: one(users, {
    fields: [products.ownerUid],
    references: [users.uid],
  }),
  categoryRef: one(categories, {
    fields: [products.categoryId],
    references: [categories.id],
  }),
  productImages: many(productImages),
  inventoryMovements: many(inventoryMovements),
}));

export const productImagesRelations = relations(productImages, ({ one }) => ({
  product: one(products, {
    fields: [productImages.productId],
    references: [products.id],
  }),
}));

export const customersRelations = relations(customers, ({ many }) => ({
  orders: many(orders),
}));

export const ordersRelations = relations(orders, ({ one, many }) => ({
  customer: one(customers, {
    fields: [orders.customerId],
    references: [customers.id],
  }),
  orderItems: many(orderItems),
}));

export const orderItemsRelations = relations(orderItems, ({ one }) => ({
  order: one(orders, {
    fields: [orderItems.orderId],
    references: [orders.id],
  }),
  product: one(products, {
    fields: [orderItems.productId],
    references: [products.id],
  }),
}));

export const inventoryMovementsRelations = relations(inventoryMovements, ({ one }) => ({
  product: one(products, {
    fields: [inventoryMovements.productId],
    references: [products.id],
  }),
  order: one(orders, {
    fields: [inventoryMovements.referenceOrderId],
    references: [orders.id],
  }),
}));
