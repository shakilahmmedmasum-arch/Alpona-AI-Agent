-- Alpona AI Business ERP - Complete Supabase PostgreSQL + Auth + RLS + Storage Schema
-- Standalone SQL: Copy & paste directly into Supabase Dashboard -> SQL Editor -> Run.
-- Safe & Idempotent: Does NOT drop tables or delete existing data.

-- ============================================================================
-- 1. CORE TABLES
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.users (
  id SERIAL PRIMARY KEY,
  uid TEXT NOT NULL UNIQUE,
  email TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'agent' CHECK (role IN ('admin', 'manager', 'agent')),
  password_hash TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMP NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.categories (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  slug TEXT NOT NULL UNIQUE,
  description TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMP NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMP NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.products (
  id TEXT PRIMARY KEY,
  owner_uid TEXT REFERENCES public.users(uid) ON DELETE SET NULL,
  category_id TEXT REFERENCES public.categories(id) ON DELETE SET NULL,
  sku TEXT NOT NULL,
  name TEXT NOT NULL,
  category TEXT NOT NULL,
  wholesale_price INTEGER NOT NULL CHECK (wholesale_price >= 0),
  min_order_qty INTEGER NOT NULL DEFAULT 1 CHECK (min_order_qty >= 1),
  stock INTEGER NOT NULL DEFAULT 0 CHECK (stock >= 0),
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

ALTER TABLE public.products
  ADD COLUMN IF NOT EXISTS category_id TEXT REFERENCES public.categories(id) ON DELETE SET NULL;

CREATE TABLE IF NOT EXISTS public.product_images (
  id TEXT PRIMARY KEY,
  product_id TEXT NOT NULL REFERENCES public.products(id) ON DELETE CASCADE,
  storage_bucket TEXT NOT NULL DEFAULT 'product-images',
  storage_path TEXT NOT NULL DEFAULT '',
  url TEXT NOT NULL,
  design_code TEXT NOT NULL DEFAULT '',
  color_name TEXT NOT NULL DEFAULT '',
  caption TEXT NOT NULL DEFAULT '',
  sort_order INTEGER NOT NULL DEFAULT 0 CHECK (sort_order >= 0 AND sort_order < 100),
  created_at TIMESTAMP NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_product_images_product_order
  ON public.product_images(product_id, sort_order);

CREATE TABLE IF NOT EXISTS public.customers (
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

CREATE TABLE IF NOT EXISTS public.orders (
  id TEXT PRIMARY KEY,
  order_number TEXT NOT NULL,
  customer_id TEXT REFERENCES public.customers(id) ON DELETE SET NULL,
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

ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS customer_id TEXT REFERENCES public.customers(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_orders_customer_id
  ON public.orders(customer_id);

CREATE TABLE IF NOT EXISTS public.order_items (
  id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL REFERENCES public.orders(id) ON DELETE CASCADE,
  product_id TEXT REFERENCES public.products(id) ON DELETE SET NULL,
  product_name TEXT NOT NULL,
  sku TEXT NOT NULL,
  selected_design_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
  selected_design_labels JSONB NOT NULL DEFAULT '[]'::jsonb,
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  unit_price INTEGER NOT NULL CHECK (unit_price >= 0),
  subtotal INTEGER NOT NULL CHECK (subtotal >= 0),
  created_at TIMESTAMP NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_order_items_order_id
  ON public.order_items(order_id);

CREATE TABLE IF NOT EXISTS public.inventory_movements (
  id TEXT PRIMARY KEY,
  product_id TEXT NOT NULL REFERENCES public.products(id) ON DELETE CASCADE,
  change_amount INTEGER NOT NULL,
  previous_stock INTEGER NOT NULL,
  new_stock INTEGER NOT NULL,
  reason TEXT NOT NULL DEFAULT 'sync_adjustment',
  reference_order_id TEXT REFERENCES public.orders(id) ON DELETE SET NULL,
  actor TEXT NOT NULL DEFAULT 'system',
  created_at TIMESTAMP NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_inventory_movements_product_date
  ON public.inventory_movements(product_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.conversations (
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

CREATE TABLE IF NOT EXISTS public.workspace_state (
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

CREATE TABLE IF NOT EXISTS public.media_assets (
  filename TEXT PRIMARY KEY,
  mime_type TEXT NOT NULL,
  data_base64 TEXT NOT NULL,
  size INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMP NOT NULL DEFAULT NOW()
);

-- ============================================================================
-- 2. MAX 100 IMAGES PER PRODUCT ENFORCEMENT TRIGGER
-- ============================================================================

CREATE OR REPLACE FUNCTION public.enforce_max_100_product_images()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
  img_count INTEGER;
BEGIN
  SELECT COUNT(*) INTO img_count
  FROM public.product_images
  WHERE product_id = NEW.product_id
    AND id <> NEW.id;

  IF img_count >= 100 THEN
    RAISE EXCEPTION 'Maximum 100 images allowed per product (product_id=%)', NEW.product_id;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_enforce_max_100_product_images ON public.product_images;
CREATE TRIGGER trg_enforce_max_100_product_images
BEFORE INSERT OR UPDATE OF product_id ON public.product_images
FOR EACH ROW
EXECUTE FUNCTION public.enforce_max_100_product_images();

-- ============================================================================
-- 3. SUPABASE AUTH ROLE HELPERS & ROW LEVEL SECURITY (RLS)
-- ============================================================================

CREATE OR REPLACE FUNCTION public.current_erp_role()
RETURNS TEXT
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT u.role
  FROM public.users u
  WHERE u.uid = auth.uid()::text
     OR lower(u.email) = lower(coalesce(auth.jwt() ->> 'email', ''))
  ORDER BY CASE u.role WHEN 'admin' THEN 1 WHEN 'manager' THEN 2 ELSE 3 END
  LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION public.is_erp_admin()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT coalesce(public.current_erp_role() = 'admin', FALSE);
$$;

CREATE OR REPLACE FUNCTION public.is_erp_manager_or_admin()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT coalesce(public.current_erp_role() IN ('admin', 'manager'), FALSE);
$$;

CREATE OR REPLACE FUNCTION public.is_erp_staff()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT coalesce(public.current_erp_role() IN ('admin', 'manager', 'agent'), FALSE);
$$;

ALTER TABLE public.users ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.categories ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.products ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.product_images ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.customers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.order_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.inventory_movements ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.conversations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.workspace_state ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.media_assets ENABLE ROW LEVEL SECURITY;

-- Users policies
DROP POLICY IF EXISTS users_select_self_or_admin ON public.users;
CREATE POLICY users_select_self_or_admin ON public.users
FOR SELECT USING (
  uid = auth.uid()::text
  OR lower(email) = lower(coalesce(auth.jwt() ->> 'email', ''))
  OR public.is_erp_admin()
);

DROP POLICY IF EXISTS users_manage_admin_only ON public.users;
CREATE POLICY users_manage_admin_only ON public.users
FOR ALL USING (public.is_erp_admin())
WITH CHECK (public.is_erp_admin());

-- Categories policies
DROP POLICY IF EXISTS categories_staff_read ON public.categories;
CREATE POLICY categories_staff_read ON public.categories
FOR SELECT USING (public.is_erp_staff());

DROP POLICY IF EXISTS categories_manager_write ON public.categories;
CREATE POLICY categories_manager_write ON public.categories
FOR ALL USING (public.is_erp_manager_or_admin())
WITH CHECK (public.is_erp_manager_or_admin());

-- Products policies
DROP POLICY IF EXISTS products_staff_read ON public.products;
CREATE POLICY products_staff_read ON public.products
FOR SELECT USING (public.is_erp_staff());

DROP POLICY IF EXISTS products_manager_write ON public.products;
CREATE POLICY products_manager_write ON public.products
FOR ALL USING (public.is_erp_manager_or_admin())
WITH CHECK (public.is_erp_manager_or_admin());

-- Product Images policies
DROP POLICY IF EXISTS product_images_staff_read ON public.product_images;
CREATE POLICY product_images_staff_read ON public.product_images
FOR SELECT USING (public.is_erp_staff());

DROP POLICY IF EXISTS product_images_manager_write ON public.product_images;
CREATE POLICY product_images_manager_write ON public.product_images
FOR ALL USING (public.is_erp_manager_or_admin())
WITH CHECK (public.is_erp_manager_or_admin());

-- Customers policies
DROP POLICY IF EXISTS customers_staff_read ON public.customers;
CREATE POLICY customers_staff_read ON public.customers
FOR SELECT USING (public.is_erp_staff());

DROP POLICY IF EXISTS customers_manager_write ON public.customers;
CREATE POLICY customers_manager_write ON public.customers
FOR ALL USING (public.is_erp_manager_or_admin())
WITH CHECK (public.is_erp_manager_or_admin());

-- Orders & Order Items policies
DROP POLICY IF EXISTS orders_staff_read ON public.orders;
CREATE POLICY orders_staff_read ON public.orders
FOR SELECT USING (public.is_erp_staff());

DROP POLICY IF EXISTS orders_manager_write ON public.orders;
CREATE POLICY orders_manager_write ON public.orders
FOR ALL USING (public.is_erp_manager_or_admin())
WITH CHECK (public.is_erp_manager_or_admin());

DROP POLICY IF EXISTS order_items_staff_read ON public.order_items;
CREATE POLICY order_items_staff_read ON public.order_items
FOR SELECT USING (public.is_erp_staff());

DROP POLICY IF EXISTS order_items_manager_write ON public.order_items;
CREATE POLICY order_items_manager_write ON public.order_items
FOR ALL USING (public.is_erp_manager_or_admin())
WITH CHECK (public.is_erp_manager_or_admin());

-- Inventory Movements policies
DROP POLICY IF EXISTS inventory_movements_staff_read ON public.inventory_movements;
CREATE POLICY inventory_movements_staff_read ON public.inventory_movements
FOR SELECT USING (public.is_erp_staff());

DROP POLICY IF EXISTS inventory_movements_manager_write ON public.inventory_movements;
CREATE POLICY inventory_movements_manager_write ON public.inventory_movements
FOR ALL USING (public.is_erp_manager_or_admin())
WITH CHECK (public.is_erp_manager_or_admin());

-- Conversations policies
DROP POLICY IF EXISTS conversations_staff_rw ON public.conversations;
CREATE POLICY conversations_staff_rw ON public.conversations
FOR ALL USING (public.is_erp_staff())
WITH CHECK (public.is_erp_staff());

-- Workspace state & media assets policies
DROP POLICY IF EXISTS workspace_state_admin_only ON public.workspace_state;
CREATE POLICY workspace_state_admin_only ON public.workspace_state
FOR ALL USING (public.is_erp_admin())
WITH CHECK (public.is_erp_admin());

DROP POLICY IF EXISTS media_assets_staff_read ON public.media_assets;
CREATE POLICY media_assets_staff_read ON public.media_assets
FOR SELECT USING (public.is_erp_staff());

DROP POLICY IF EXISTS media_assets_manager_write ON public.media_assets;
CREATE POLICY media_assets_manager_write ON public.media_assets
FOR ALL USING (public.is_erp_manager_or_admin())
WITH CHECK (public.is_erp_manager_or_admin());

-- ============================================================================
-- 4. SUPABASE STORAGE BUCKET & STORAGE RLS POLICIES (product-images)
-- ============================================================================

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'product-images',
  'product-images',
  TRUE,
  26214400,
  ARRAY[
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
    'video/quicktime'
  ]
)
ON CONFLICT (id) DO UPDATE SET
  public = EXCLUDED.public,
  file_size_limit = EXCLUDED.file_size_limit,
  allowed_mime_types = EXCLUDED.allowed_mime_types;

DROP POLICY IF EXISTS "Public read product images" ON storage.objects;
CREATE POLICY "Public read product images" ON storage.objects
FOR SELECT USING (bucket_id = 'product-images');

DROP POLICY IF EXISTS "Admin or Manager upload product images" ON storage.objects;
CREATE POLICY "Admin or Manager upload product images" ON storage.objects
FOR INSERT WITH CHECK (
  bucket_id = 'product-images'
  AND public.is_erp_manager_or_admin()
);

DROP POLICY IF EXISTS "Admin or Manager update product images" ON storage.objects;
CREATE POLICY "Admin or Manager update product images" ON storage.objects
FOR UPDATE USING (
  bucket_id = 'product-images'
  AND public.is_erp_manager_or_admin()
)
WITH CHECK (
  bucket_id = 'product-images'
  AND public.is_erp_manager_or_admin()
);

DROP POLICY IF EXISTS "Admin or Manager delete product images" ON storage.objects;
CREATE POLICY "Admin or Manager delete product images" ON storage.objects
FOR DELETE USING (
  bucket_id = 'product-images'
  AND public.is_erp_manager_or_admin()
);

-- ============================================================================
-- 5. NON-DESTRUCTIVE BACKFILL FROM EXISTING JSONB DATA (IF PRESENT)
-- ============================================================================

INSERT INTO public.categories (id, name, slug, description)
SELECT DISTINCT
  'cat_' || md5(trim(p.category)),
  trim(p.category),
  regexp_replace(lower(trim(p.category)), '\s+', '-', 'g') || '-' || substr(md5(trim(p.category)), 1, 6),
  ''
FROM public.products p
WHERE trim(coalesce(p.category, '')) <> ''
ON CONFLICT (name) DO NOTHING;

UPDATE public.products p
SET category_id = c.id
FROM public.categories c
WHERE p.category_id IS NULL
  AND trim(p.category) = c.name;
