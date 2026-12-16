export type UserRole = 'admin' | 'manager' | 'agent';

export interface UserPublic {
  id: string;
  name: string;
  email: string;
  role: UserRole;
  createdAt: string;
}

export interface ProductImage {
  id: string;
  url: string;
  designCode: string;
  colorName: string;
  caption: string;
  order: number;
}

export interface Product {
  id: string;
  sku: string;
  name: string;
  category: string;
  wholesalePrice: number;
  minOrderQty: number;
  stock: number;
  fabric: string;
  quality: string;
  designDetails: string;
  colorInfo: string;
  offerInfo: string;
  deliveryInfo: string;
  description: string;
  active: boolean;
  images: ProductImage[];
  videoUrl?: string;
  createdAt: string;
  updatedAt: string;
}

export type OrderStatus =
  | 'New'
  | 'Pending Confirmation'
  | 'Confirmed'
  | 'Processing'
  | 'Shipped'
  | 'Delivered'
  | 'Cancelled';

export interface OrderItem {
  productId: string;
  productName: string;
  sku: string;
  selectedDesignIds: string[];
  selectedDesignLabels: string[];
  quantity: number;
  unitPrice: number;
  subtotal: number;
}

export interface OrderAuditEntry {
  id: string;
  timestamp: string;
  actor: string;
  action: string;
  previousStatus?: OrderStatus;
  newStatus?: OrderStatus;
  note?: string;
}

export interface Order {
  id: string;
  orderNumber: string;
  customerName: string;
  customerPhone: string;
  customerAddress: string;
  deliveryZone: 'dhaka' | 'outside_dhaka';
  items: OrderItem[];
  totalQuantity: number;
  subtotal: number;
  deliveryCharge: number;
  totalAmount: number;
  status: OrderStatus;
  sourcePlatform: 'messenger' | 'whatsapp' | 'testing' | 'manual';
  conversationId: string;
  auditLogs: OrderAuditEntry[];
  createdAt: string;
  updatedAt: string;
}

export interface ToolTrace {
  toolName: string;
  args: Record<string, unknown>;
  resultSummary: string;
  sourceRecordIds?: string[];
}

export interface MessageAttachment {
  type: 'image' | 'video' | 'audio';
  url: string;
  imageId?: string;
  productId?: string;
  caption?: string;
  catalogMatched?: boolean;
  matchedDesignCode?: string;
}

export interface ChatMessage {
  id: string;
  conversationId: string;
  sender: 'customer' | 'ai' | 'agent';
  text: string;
  attachments?: MessageAttachment[];
  timestamp: string;
  aiStatus?: 'completed' | 'failed' | 'skipped';
  toolTraces?: ToolTrace[];
}

export interface AIConversationState {
  selectedProductId?: string;
  selectedProductName?: string;
  selectedDesignIds: string[];
  selectedDesignLabels: string[];
  quantity?: number;
  customerName?: string;
  customerPhone?: string;
  deliveryAddress?: string;
  deliveryZone?: 'dhaka' | 'outside_dhaka';
  awaitingConfirmation?: boolean;
  lastBatchOffset?: number;
  orderCreatedId?: string;
}

export interface Conversation {
  id: string;
  platform: 'messenger' | 'whatsapp' | 'testing';
  externalUserId: string;
  customerName: string;
  customerPhone?: string;
  customerHandle?: string;
  aiEnabled: boolean;
  humanTakeoverReason?: string;
  unreadCount: number;
  lastMessageText: string;
  lastMessageAt: string;
  aiState: AIConversationState;
  messages: ChatMessage[];
}

export interface FAQItem {
  id: string;
  question: string;
  answer: string;
}

export interface AIBrainConfig {
  personaName: string;
  toneInstructions: string;
  salesInstructions: string;
  wholesalePolicies: string;
  deliveryPolicies: string;
  customRules: string;
  faqs: FAQItem[];
  imageBatchSize: number;
  autoCreateOrderAfterConfirm: boolean;
  updatedAt: string;
}

export interface IntegrationPublicStatus {
  metaAppId: string;
  metaAppSecretConfigured: boolean;
  metaVerifyToken: string;
  webhookUrl: string;
  messengerPageId: string;
  messengerPageName: string;
  messengerConnected: boolean;
  messengerTokenConfigured: boolean;
  whatsappPhoneNumberId: string;
  whatsappBusinessAccountId: string;
  whatsappDisplayPhone: string;
  whatsappConnected: boolean;
  whatsappTokenConfigured: boolean;
  lastTestedAt?: string;
  lastTestMessage?: string;
}

export interface WebhookErrorLog {
  id: string;
  timestamp: string;
  platform: 'messenger' | 'whatsapp' | 'system';
  eventType: string;
  message: string;
  details?: string;
}

export interface BusinessSettings {
  language: 'bn' | 'en';
  businessName: string;
  businessPhone: string;
  businessAddress: string;
  defaultDeliveryChargeInsideDhaka: number;
  defaultDeliveryChargeOutsideDhaka: number;
  freeDeliveryMinQty: number;
  deliveryPoliciesText: string;
  globalMinOrderQty: number;
  aiGlobalEnabled: boolean;
  autoHumanTakeoverOnUncertain: boolean;
  notifyOnNewOrder: boolean;
  notifyOnHumanTakeover: boolean;
  webhookSignatureRequired: boolean;
  updatedAt: string;
}

export interface SalesChartPoint {
  label: string;
  amount: number;
}

export interface AIActivityItem {
  id: string;
  type: 'reply' | 'image' | 'order';
  title: string;
  subtitle: string;
  timestamp: string;
  targetTab: 'inbox' | 'orders';
}

export interface DashboardAnalytics {
  totalMessages: number;
  totalConversations: number;
  aiHandledConversations: number;
  humanHandledConversations: number;
  totalOrders: number;
  confirmedOrders: number;
  pendingOrders: number;
  totalSalesAmount: number;
  aiResponseSuccessRate: number;
  avgResponseTimeMs: number;
  unreadInboxCount: number;
  salesSeries: {
    '7d': SalesChartPoint[];
    '30d': SalesChartPoint[];
    '90d': SalesChartPoint[];
    '1y': SalesChartPoint[];
  };
  aiActivities: AIActivityItem[];
  bestSellingProducts: {
    productId: string;
    productName: string;
    totalQty: number;
    totalRevenue: number;
    stock: number;
    imageUrl?: string;
  }[];
  recentOrders: Order[];
  platformBreakdown: {
    messenger: number;
    whatsapp: number;
    testing: number;
  };
}

export interface WorkspaceBackupSnapshot {
  version: 1;
  customizedByUser: boolean;
  revision: number;
  updatedAt: string;
  products: Product[];
  orders: Order[];
  aiBrain: AIBrainConfig;
  settings: BusinessSettings;
}

export interface PersistenceStatus {
  customizedByUser: boolean;
  revision: number;
  missingMediaFiles: string[];
}
