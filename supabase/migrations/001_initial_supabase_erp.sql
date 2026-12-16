-- Alpona AI Business ERP - Complete Idempotent Supabase PostgreSQL + Auth + RLS + Storage Schema
-- Standalone SQL: Paste directly into Supabase Dashboard -> SQL Editor -> Run.
-- Safe & Non-Destructive: Preserves ALL legacy users (including password_hash), products,
-- product_images, customers, orders, order_items, inventory_movements, conversations & media_assets.

-- ============================================================================
-- 1. CORE TABLES & FULL IDEMPOTENT COLUMN / CONSTRAINT UPGRADES (11 TABLES)
-- ============================================================================

-- 1.1 public.users
CREATE TABLE IF NOT EXISTS public.users (
  id SERIAL PRIMARY KEY,
  auth_user_id UUID UNIQUE REFERENCES auth.users(id) ON DELETE CASCADE,
  uid TEXT NOT NULL UNIQUE,
  email TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL DEFAULT '',
  role TEXT NOT NULL DEFAULT 'agent' CHECK (role IN ('admin', 'manager', 'agent')),
  password_hash TEXT DEFAULT '',
  created_at TIMESTAMP NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMP NOT NULL DEFAULT NOW()
);

-- Upgrade existing public.users safely without dropping legacy columns or data
ALTER TABLE public.users ADD COLUMN IF NOT EXISTS auth_user_id UUID;
ALTER TABLE public.users ADD COLUMN IF NOT EXISTS uid TEXT;
ALTER TABLE public.users ADD COLUMN IF NOT EXISTS email TEXT;
ALTER TABLE public.users ADD COLUMN IF NOT EXISTS name TEXT NOT NULL DEFAULT '';
ALTER TABLE public.users ADD COLUMN IF NOT EXISTS role TEXT NOT NULL DEFAULT 'agent';
ALTER TABLE public.users ADD COLUMN IF NOT EXISTS password_hash TEXT DEFAULT '';
ALTER TABLE public.users ADD COLUMN IF NOT EXISTS created_at TIMESTAMP NOT NULL DEFAULT NOW();
ALTER TABLE public.users ADD COLUMN IF NOT EXISTS updated_at TIMESTAMP NOT NULL DEFAULT NOW();

-- Ensure legacy password_hash is nullable with empty default so Supabase Auth inserts succeed
DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'users'
      AND column_name = 'password_hash'
      AND is_nullable = 'NO'
  ) THEN
    ALTER TABLE public.users ALTER COLUMN password_hash DROP NOT NULL;
  END IF;
END
$$;

ALTER TABLE public.users ALTER COLUMN password_hash SET DEFAULT '';

-- Backfill any legacy users missing uid before referencing uid
UPDATE public.users
SET uid = COALESCE(auth_user_id::text, 'usr_' || id::text)
WHERE uid IS NULL OR uid = '';

CREATE UNIQUE INDEX IF NOT EXISTS idx_users_auth_user_id_unique
  ON public.users(auth_user_id)
  WHERE auth_user_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_users_email_lower
  ON public.users(lower(email));

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'users_auth_user_id_fkey'
      AND conrelid = 'public.users'::regclass
  ) THEN
    ALTER TABLE public.users
      ADD CONSTRAINT users_auth_user_id_fkey
      FOREIGN KEY (auth_user_id) REFERENCES auth.users(id) ON DELETE CASCADE NOT VALID;
  END IF;
END
$$;

-- 1.2 public.categories
CREATE TABLE IF NOT EXISTS public.categories (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  slug TEXT NOT NULL UNIQUE,
  description TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMP NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMP NOT NULL DEFAULT NOW()
);

ALTER TABLE public.categories ADD COLUMN IF NOT EXISTS name TEXT NOT NULL DEFAULT '';
ALTER TABLE public.categories ADD COLUMN IF NOT EXISTS slug TEXT NOT NULL DEFAULT '';
ALTER TABLE public.categories ADD COLUMN IF NOT EXISTS description TEXT NOT NULL DEFAULT '';
ALTER TABLE public.categories ADD COLUMN IF NOT EXISTS created_at TIMESTAMP NOT NULL DEFAULT NOW();
ALTER TABLE public.categories ADD COLUMN IF NOT EXISTS updated_at TIMESTAMP NOT NULL DEFAULT NOW();

-- 1.3 public.products
CREATE TABLE IF NOT EXISTS public.products (
  id TEXT PRIMARY KEY,
  owner_uid TEXT REFERENCES public.users(uid) ON UPDATE CASCADE ON DELETE SET NULL,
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

ALTER TABLE public.products ADD COLUMN IF NOT EXISTS owner_uid TEXT;
ALTER TABLE public.products ADD COLUMN IF NOT EXISTS category_id TEXT;
ALTER TABLE public.products ADD COLUMN IF NOT EXISTS sku TEXT NOT NULL DEFAULT '';
ALTER TABLE public.products ADD COLUMN IF NOT EXISTS name TEXT NOT NULL DEFAULT '';
ALTER TABLE public.products ADD COLUMN IF NOT EXISTS category TEXT NOT NULL DEFAULT '';
ALTER TABLE public.products ADD COLUMN IF NOT EXISTS wholesale_price INTEGER NOT NULL DEFAULT 0;
ALTER TABLE public.products ADD COLUMN IF NOT EXISTS min_order_qty INTEGER NOT NULL DEFAULT 1;
ALTER TABLE public.products ADD COLUMN IF NOT EXISTS stock INTEGER NOT NULL DEFAULT 0;
ALTER TABLE public.products ADD COLUMN IF NOT EXISTS fabric TEXT NOT NULL DEFAULT '';
ALTER TABLE public.products ADD COLUMN IF NOT EXISTS quality TEXT NOT NULL DEFAULT '';
ALTER TABLE public.products ADD COLUMN IF NOT EXISTS design_details TEXT NOT NULL DEFAULT '';
ALTER TABLE public.products ADD COLUMN IF NOT EXISTS color_info TEXT NOT NULL DEFAULT '';
ALTER TABLE public.products ADD COLUMN IF NOT EXISTS offer_info TEXT NOT NULL DEFAULT '';
ALTER TABLE public.products ADD COLUMN IF NOT EXISTS delivery_info TEXT NOT NULL DEFAULT '';
ALTER TABLE public.products ADD COLUMN IF NOT EXISTS description TEXT NOT NULL DEFAULT '';
ALTER TABLE public.products ADD COLUMN IF NOT EXISTS active BOOLEAN NOT NULL DEFAULT TRUE;
ALTER TABLE public.products ADD COLUMN IF NOT EXISTS images JSONB NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE public.products ADD COLUMN IF NOT EXISTS video_url TEXT;
ALTER TABLE public.products ADD COLUMN IF NOT EXISTS created_at TIMESTAMP NOT NULL DEFAULT NOW();
ALTER TABLE public.products ADD COLUMN IF NOT EXISTS updated_at TIMESTAMP NOT NULL DEFAULT NOW();

-- Ensure products.owner_uid cascades UID updates (e.g. when linking legacy user to Supabase Auth UUID)
DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'products_owner_uid_fkey'
      AND conrelid = 'public.products'::regclass
      AND confupdtype <> 'c'
  ) THEN
    ALTER TABLE public.products DROP CONSTRAINT products_owner_uid_fkey;
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'products_owner_uid_fkey'
      AND conrelid = 'public.products'::regclass
  ) THEN
    ALTER TABLE public.products
      ADD CONSTRAINT products_owner_uid_fkey
      FOREIGN KEY (owner_uid) REFERENCES public.users(uid)
      ON UPDATE CASCADE ON DELETE SET NULL NOT VALID;
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conrelid = 'public.products'::regclass
      AND contype = 'f'
      AND confrelid = 'public.categories'::regclass
  ) THEN
    ALTER TABLE public.products
      ADD CONSTRAINT products_category_id_fkey
      FOREIGN KEY (category_id) REFERENCES public.categories(id)
      ON DELETE SET NULL NOT VALID;
  END IF;
END
$$;

CREATE INDEX IF NOT EXISTS idx_products_category_id ON public.products(category_id);
CREATE INDEX IF NOT EXISTS idx_products_sku ON public.products(sku);
CREATE INDEX IF NOT EXISTS idx_products_active ON public.products(active);

-- 1.4 public.product_images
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

ALTER TABLE public.product_images ADD COLUMN IF NOT EXISTS product_id TEXT;
ALTER TABLE public.product_images ADD COLUMN IF NOT EXISTS storage_bucket TEXT NOT NULL DEFAULT 'product-images';
ALTER TABLE public.product_images ADD COLUMN IF NOT EXISTS storage_path TEXT NOT NULL DEFAULT '';
ALTER TABLE public.product_images ADD COLUMN IF NOT EXISTS url TEXT NOT NULL DEFAULT '';
ALTER TABLE public.product_images ADD COLUMN IF NOT EXISTS design_code TEXT NOT NULL DEFAULT '';
ALTER TABLE public.product_images ADD COLUMN IF NOT EXISTS color_name TEXT NOT NULL DEFAULT '';
ALTER TABLE public.product_images ADD COLUMN IF NOT EXISTS caption TEXT NOT NULL DEFAULT '';
ALTER TABLE public.product_images ADD COLUMN IF NOT EXISTS sort_order INTEGER NOT NULL DEFAULT 0;
ALTER TABLE public.product_images ADD COLUMN IF NOT EXISTS created_at TIMESTAMP NOT NULL DEFAULT NOW();

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conrelid = 'public.product_images'::regclass
      AND contype = 'f'
      AND confrelid = 'public.products'::regclass
  ) THEN
    ALTER TABLE public.product_images
      ADD CONSTRAINT product_images_product_id_fkey
      FOREIGN KEY (product_id) REFERENCES public.products(id)
      ON DELETE CASCADE NOT VALID;
  END IF;
END
$$;

CREATE INDEX IF NOT EXISTS idx_product_images_product_order
  ON public.product_images(product_id, sort_order);

-- 1.5 public.customers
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

ALTER TABLE public.customers ADD COLUMN IF NOT EXISTS name TEXT NOT NULL DEFAULT '';
ALTER TABLE public.customers ADD COLUMN IF NOT EXISTS phone TEXT NOT NULL DEFAULT '';
ALTER TABLE public.customers ADD COLUMN IF NOT EXISTS address TEXT NOT NULL DEFAULT '';
ALTER TABLE public.customers ADD COLUMN IF NOT EXISTS delivery_zone TEXT NOT NULL DEFAULT 'outside_dhaka';
ALTER TABLE public.customers ADD COLUMN IF NOT EXISTS platform TEXT NOT NULL DEFAULT 'manual';
ALTER TABLE public.customers ADD COLUMN IF NOT EXISTS external_user_id TEXT;
ALTER TABLE public.customers ADD COLUMN IF NOT EXISTS total_orders INTEGER NOT NULL DEFAULT 0;
ALTER TABLE public.customers ADD COLUMN IF NOT EXISTS total_spent INTEGER NOT NULL DEFAULT 0;
ALTER TABLE public.customers ADD COLUMN IF NOT EXISTS created_at TIMESTAMP NOT NULL DEFAULT NOW();
ALTER TABLE public.customers ADD COLUMN IF NOT EXISTS updated_at TIMESTAMP NOT NULL DEFAULT NOW();

CREATE INDEX IF NOT EXISTS idx_customers_phone ON public.customers(phone);

-- 1.6 public.orders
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

ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS order_number TEXT NOT NULL DEFAULT '';
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS customer_id TEXT;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS customer_name TEXT NOT NULL DEFAULT '';
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS customer_phone TEXT NOT NULL DEFAULT '';
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS customer_address TEXT NOT NULL DEFAULT '';
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS delivery_zone TEXT NOT NULL DEFAULT 'outside_dhaka';
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS items JSONB NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS total_quantity INTEGER NOT NULL DEFAULT 0;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS subtotal INTEGER NOT NULL DEFAULT 0;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS delivery_charge INTEGER NOT NULL DEFAULT 0;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS total_amount INTEGER NOT NULL DEFAULT 0;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'Pending';
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS source_platform TEXT NOT NULL DEFAULT 'manual';
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS conversation_id TEXT NOT NULL DEFAULT '';
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS audit_logs JSONB NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS created_at TIMESTAMP NOT NULL DEFAULT NOW();
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS updated_at TIMESTAMP NOT NULL DEFAULT NOW();

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conrelid = 'public.orders'::regclass
      AND contype = 'f'
      AND confrelid = 'public.customers'::regclass
  ) THEN
    ALTER TABLE public.orders
      ADD CONSTRAINT orders_customer_id_fkey
      FOREIGN KEY (customer_id) REFERENCES public.customers(id)
      ON DELETE SET NULL NOT VALID;
  END IF;
END
$$;

CREATE INDEX IF NOT EXISTS idx_orders_customer_id ON public.orders(customer_id);
CREATE INDEX IF NOT EXISTS idx_orders_created_at ON public.orders(created_at DESC);

-- 1.7 public.order_items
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

ALTER TABLE public.order_items ADD COLUMN IF NOT EXISTS order_id TEXT;
ALTER TABLE public.order_items ADD COLUMN IF NOT EXISTS product_id TEXT;
ALTER TABLE public.order_items ADD COLUMN IF NOT EXISTS product_name TEXT NOT NULL DEFAULT '';
ALTER TABLE public.order_items ADD COLUMN IF NOT EXISTS sku TEXT NOT NULL DEFAULT '';
ALTER TABLE public.order_items ADD COLUMN IF NOT EXISTS selected_design_ids JSONB NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE public.order_items ADD COLUMN IF NOT EXISTS selected_design_labels JSONB NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE public.order_items ADD COLUMN IF NOT EXISTS quantity INTEGER NOT NULL DEFAULT 1;
ALTER TABLE public.order_items ADD COLUMN IF NOT EXISTS unit_price INTEGER NOT NULL DEFAULT 0;
ALTER TABLE public.order_items ADD COLUMN IF NOT EXISTS subtotal INTEGER NOT NULL DEFAULT 0;
ALTER TABLE public.order_items ADD COLUMN IF NOT EXISTS created_at TIMESTAMP NOT NULL DEFAULT NOW();

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conrelid = 'public.order_items'::regclass
      AND contype = 'f'
      AND confrelid = 'public.orders'::regclass
  ) THEN
    ALTER TABLE public.order_items
      ADD CONSTRAINT order_items_order_id_fkey
      FOREIGN KEY (order_id) REFERENCES public.orders(id)
      ON DELETE CASCADE NOT VALID;
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conrelid = 'public.order_items'::regclass
      AND contype = 'f'
      AND confrelid = 'public.products'::regclass
  ) THEN
    ALTER TABLE public.order_items
      ADD CONSTRAINT order_items_product_id_fkey
      FOREIGN KEY (product_id) REFERENCES public.products(id)
      ON DELETE SET NULL NOT VALID;
  END IF;
END
$$;

CREATE INDEX IF NOT EXISTS idx_order_items_order_id ON public.order_items(order_id);
CREATE INDEX IF NOT EXISTS idx_order_items_product_id ON public.order_items(product_id);

-- 1.8 public.inventory_movements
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

ALTER TABLE public.inventory_movements ADD COLUMN IF NOT EXISTS product_id TEXT;
ALTER TABLE public.inventory_movements ADD COLUMN IF NOT EXISTS change_amount INTEGER NOT NULL DEFAULT 0;
ALTER TABLE public.inventory_movements ADD COLUMN IF NOT EXISTS previous_stock INTEGER NOT NULL DEFAULT 0;
ALTER TABLE public.inventory_movements ADD COLUMN IF NOT EXISTS new_stock INTEGER NOT NULL DEFAULT 0;
ALTER TABLE public.inventory_movements ADD COLUMN IF NOT EXISTS reason TEXT NOT NULL DEFAULT 'sync_adjustment';
ALTER TABLE public.inventory_movements ADD COLUMN IF NOT EXISTS reference_order_id TEXT;
ALTER TABLE public.inventory_movements ADD COLUMN IF NOT EXISTS actor TEXT NOT NULL DEFAULT 'system';
ALTER TABLE public.inventory_movements ADD COLUMN IF NOT EXISTS created_at TIMESTAMP NOT NULL DEFAULT NOW();

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conrelid = 'public.inventory_movements'::regclass
      AND contype = 'f'
      AND confrelid = 'public.products'::regclass
  ) THEN
    ALTER TABLE public.inventory_movements
      ADD CONSTRAINT inventory_movements_product_id_fkey
      FOREIGN KEY (product_id) REFERENCES public.products(id)
      ON DELETE CASCADE NOT VALID;
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conrelid = 'public.inventory_movements'::regclass
      AND contype = 'f'
      AND confrelid = 'public.orders'::regclass
  ) THEN
    ALTER TABLE public.inventory_movements
      ADD CONSTRAINT inventory_movements_reference_order_id_fkey
      FOREIGN KEY (reference_order_id) REFERENCES public.orders(id)
      ON DELETE SET NULL NOT VALID;
  END IF;
END
$$;

CREATE INDEX IF NOT EXISTS idx_inventory_movements_product_date
  ON public.inventory_movements(product_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_inventory_movements_order_id
  ON public.inventory_movements(reference_order_id);

-- 1.9 public.conversations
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

ALTER TABLE public.conversations ADD COLUMN IF NOT EXISTS platform TEXT NOT NULL DEFAULT 'messenger';
ALTER TABLE public.conversations ADD COLUMN IF NOT EXISTS external_user_id TEXT NOT NULL DEFAULT '';
ALTER TABLE public.conversations ADD COLUMN IF NOT EXISTS customer_name TEXT NOT NULL DEFAULT '';
ALTER TABLE public.conversations ADD COLUMN IF NOT EXISTS customer_phone TEXT;
ALTER TABLE public.conversations ADD COLUMN IF NOT EXISTS customer_handle TEXT;
ALTER TABLE public.conversations ADD COLUMN IF NOT EXISTS ai_enabled BOOLEAN NOT NULL DEFAULT TRUE;
ALTER TABLE public.conversations ADD COLUMN IF NOT EXISTS human_takeover_reason TEXT;
ALTER TABLE public.conversations ADD COLUMN IF NOT EXISTS unread_count INTEGER NOT NULL DEFAULT 0;
ALTER TABLE public.conversations ADD COLUMN IF NOT EXISTS last_message_text TEXT NOT NULL DEFAULT '';
ALTER TABLE public.conversations ADD COLUMN IF NOT EXISTS last_message_at TIMESTAMP NOT NULL DEFAULT NOW();
ALTER TABLE public.conversations ADD COLUMN IF NOT EXISTS ai_state JSONB NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE public.conversations ADD COLUMN IF NOT EXISTS messages JSONB NOT NULL DEFAULT '[]'::jsonb;

CREATE INDEX IF NOT EXISTS idx_conversations_last_message_at
  ON public.conversations(last_message_at DESC);
CREATE INDEX IF NOT EXISTS idx_conversations_external_user
  ON public.conversations(platform, external_user_id);

-- 1.10 public.workspace_state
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

ALTER TABLE public.workspace_state ADD COLUMN IF NOT EXISTS ai_brain JSONB NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE public.workspace_state ADD COLUMN IF NOT EXISTS settings JSONB NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE public.workspace_state ADD COLUMN IF NOT EXISTS integrations JSONB NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE public.workspace_state ADD COLUMN IF NOT EXISTS webhook_logs JSONB NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE public.workspace_state ADD COLUMN IF NOT EXISTS processed_webhook_event_ids JSONB NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE public.workspace_state ADD COLUMN IF NOT EXISTS ai_telemetry JSONB NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE public.workspace_state ADD COLUMN IF NOT EXISTS customized_by_user BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE public.workspace_state ADD COLUMN IF NOT EXISTS revision INTEGER NOT NULL DEFAULT 1;
ALTER TABLE public.workspace_state ADD COLUMN IF NOT EXISTS last_modified_at TIMESTAMP NOT NULL DEFAULT NOW();

-- 1.11 public.media_assets
CREATE TABLE IF NOT EXISTS public.media_assets (
  filename TEXT PRIMARY KEY,
  mime_type TEXT NOT NULL,
  data_base64 TEXT NOT NULL,
  size INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMP NOT NULL DEFAULT NOW()
);

ALTER TABLE public.media_assets ADD COLUMN IF NOT EXISTS mime_type TEXT NOT NULL DEFAULT 'application/octet-stream';
ALTER TABLE public.media_assets ADD COLUMN IF NOT EXISTS data_base64 TEXT NOT NULL DEFAULT '';
ALTER TABLE public.media_assets ADD COLUMN IF NOT EXISTS size INTEGER NOT NULL DEFAULT 0;
ALTER TABLE public.media_assets ADD COLUMN IF NOT EXISTS created_at TIMESTAMP NOT NULL DEFAULT NOW();

-- ============================================================================
-- 2. CONCURRENCY-SAFE MAX 100 IMAGES PER PRODUCT ENFORCEMENT TRIGGERS
-- ============================================================================

CREATE OR REPLACE FUNCTION public.enforce_max_100_product_images()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  img_count INTEGER;
BEGIN
  IF NEW.product_id IS NULL THEN
    RAISE EXCEPTION 'product_id cannot be NULL on product_images';
  END IF;

  -- Serialize concurrent uploads/reassignments per product inside the current transaction
  PERFORM pg_advisory_xact_lock(hashtext('product_images_limit_' || NEW.product_id));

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

CREATE OR REPLACE FUNCTION public.enforce_max_100_product_json_images()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF jsonb_typeof(NEW.images) = 'array' AND jsonb_array_length(NEW.images) > 100 THEN
    RAISE EXCEPTION 'Maximum 100 images allowed per product in products.images (product_id=%)', NEW.id;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_enforce_max_100_product_json_images ON public.products;
CREATE TRIGGER trg_enforce_max_100_product_json_images
BEFORE INSERT OR UPDATE OF images ON public.products
FOR EACH ROW
EXECUTE FUNCTION public.enforce_max_100_product_json_images();

-- ============================================================================
-- 3. SUPABASE AUTH ROLE HELPERS (BOUND STRICTLY TO auth.uid())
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
  WHERE auth.uid() IS NOT NULL
    AND (
      u.auth_user_id = auth.uid()
      OR u.uid = auth.uid()::text
    )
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

CREATE OR REPLACE FUNCTION public.has_erp_admin()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (SELECT 1 FROM public.users WHERE role = 'admin');
$$;

-- ============================================================================
-- 4. ANTI-PRIVILEGE-ESCALATION & SAFE FIRST-ADMIN BOOTSTRAP
-- ============================================================================

CREATE OR REPLACE FUNCTION public.protect_user_role_escalation()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  jwt_role TEXT := coalesce(current_setting('request.jwt.claim.role', true), '');
  bootstrap_flag TEXT := coalesce(current_setting('app.allow_admin_bootstrap', true), '');
BEGIN
  IF jwt_role = 'service_role'
     OR bootstrap_flag = 'true'
     OR current_user IN ('postgres', 'supabase_admin', 'supabase_auth_admin') THEN
    IF TG_OP = 'UPDATE' THEN
      NEW.updated_at := NOW();
    END IF;
    RETURN NEW;
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF NEW.role <> 'agent' AND NOT public.is_erp_admin() THEN
      RAISE EXCEPTION 'Unauthorized: Only an existing Admin can assign manager or admin roles.';
    END IF;
    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE' THEN
    IF (
      NEW.role IS DISTINCT FROM OLD.role
      OR NEW.auth_user_id IS DISTINCT FROM OLD.auth_user_id
      OR NEW.uid IS DISTINCT FROM OLD.uid
      OR lower(NEW.email) IS DISTINCT FROM lower(OLD.email)
    ) AND NOT public.is_erp_admin() THEN
      RAISE EXCEPTION 'Unauthorized: Only an Admin can modify user roles or identity links.';
    END IF;
    NEW.updated_at := NOW();
    RETURN NEW;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_protect_user_role_escalation ON public.users;
CREATE TRIGGER trg_protect_user_role_escalation
BEFORE INSERT OR UPDATE ON public.users
FOR EACH ROW
EXECUTE FUNCTION public.protect_user_role_escalation();

-- Sync new Supabase Auth signups to public.users automatically.
-- Always ignores client-editable user_metadata role claims.
-- Preserves existing user role if a legacy record already exists with that email.
CREATE OR REPLACE FUNCTION public.handle_new_auth_user()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  admin_exists BOOLEAN;
  is_confirmed BOOLEAN;
  assigned_role TEXT;
  clean_email TEXT;
  clean_name TEXT;
  existing_id INTEGER;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('alpona_admin_bootstrap_lock'));

  clean_email := lower(coalesce(NEW.email, ''));
  IF clean_email = '' THEN
    RETURN NEW;
  END IF;

  clean_name := coalesce(
    NULLIF(trim(NEW.raw_user_meta_data ->> 'full_name'), ''),
    NULLIF(trim(NEW.raw_user_meta_data ->> 'name'), ''),
    split_part(clean_email, '@', 1),
    'User'
  );

  SELECT id INTO existing_id
  FROM public.users
  WHERE lower(email) = clean_email
  LIMIT 1;

  PERFORM set_config('app.allow_admin_bootstrap', 'true', true);

  IF existing_id IS NOT NULL THEN
    UPDATE public.users
    SET auth_user_id = NEW.id,
        uid = NEW.id::text,
        name = CASE WHEN name = '' THEN clean_name ELSE name END,
        updated_at = NOW()
    WHERE id = existing_id;
    RETURN NEW;
  END IF;

  SELECT EXISTS (SELECT 1 FROM public.users WHERE role = 'admin') INTO admin_exists;
  is_confirmed := (NEW.email_confirmed_at IS NOT NULL OR NEW.confirmed_at IS NOT NULL);

  IF NOT admin_exists AND is_confirmed THEN
    assigned_role := 'admin';
  ELSE
    assigned_role := 'agent';
  END IF;

  INSERT INTO public.users (auth_user_id, uid, email, name, role, password_hash)
  VALUES (NEW.id, NEW.id::text, clean_email, clean_name, assigned_role, '')
  ON CONFLICT (email) DO UPDATE SET
    auth_user_id = EXCLUDED.auth_user_id,
    uid = EXCLUDED.uid,
    name = CASE
      WHEN public.users.name = '' THEN EXCLUDED.name
      ELSE public.users.name
    END,
    updated_at = NOW();

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
AFTER INSERT ON auth.users
FOR EACH ROW
EXECUTE FUNCTION public.handle_new_auth_user();

-- Automatically promote the very first confirmed user if zero admins exist when email confirmation completes
CREATE OR REPLACE FUNCTION public.handle_auth_user_confirmed()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  admin_exists BOOLEAN;
BEGIN
  IF (NEW.email_confirmed_at IS NULL AND NEW.confirmed_at IS NULL) THEN
    RETURN NEW;
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('alpona_admin_bootstrap_lock'));

  SELECT EXISTS (SELECT 1 FROM public.users WHERE role = 'admin') INTO admin_exists;
  IF admin_exists THEN
    RETURN NEW;
  END IF;

  PERFORM set_config('app.allow_admin_bootstrap', 'true', true);

  UPDATE public.users
  SET role = 'admin',
      auth_user_id = NEW.id,
      uid = NEW.id::text,
      updated_at = NOW()
  WHERE auth_user_id = NEW.id
     OR uid = NEW.id::text
     OR lower(email) = lower(coalesce(NEW.email, ''));

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_auth_user_confirmed ON auth.users;
CREATE TRIGGER on_auth_user_confirmed
AFTER UPDATE OF email_confirmed_at ON auth.users
FOR EACH ROW
WHEN (OLD.email_confirmed_at IS NULL AND NEW.email_confirmed_at IS NOT NULL)
EXECUTE FUNCTION public.handle_auth_user_confirmed();

-- Explicit one-time First Admin Bootstrap RPC (fails permanently once an admin exists)
CREATE OR REPLACE FUNCTION public.bootstrap_first_admin()
RETURNS public.users
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  caller_uid UUID := auth.uid();
  caller_email TEXT;
  caller_name TEXT;
  caller_confirmed BOOLEAN := FALSE;
  admin_exists BOOLEAN := FALSE;
  existing_id INTEGER;
  result_row public.users;
BEGIN
  IF caller_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required to bootstrap initial admin.';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('alpona_admin_bootstrap_lock'));

  SELECT EXISTS (SELECT 1 FROM public.users WHERE role = 'admin') INTO admin_exists;
  IF admin_exists THEN
    RAISE EXCEPTION 'An Admin already exists. Additional admins must be promoted by an existing Admin.';
  END IF;

  SELECT
    lower(u.email),
    coalesce(
      NULLIF(trim(u.raw_user_meta_data ->> 'full_name'), ''),
      NULLIF(trim(u.raw_user_meta_data ->> 'name'), ''),
      split_part(u.email, '@', 1),
      'Admin'
    ),
    (u.email_confirmed_at IS NOT NULL OR u.confirmed_at IS NOT NULL)
  INTO caller_email, caller_name, caller_confirmed
  FROM auth.users u
  WHERE u.id = caller_uid;

  IF caller_email IS NULL OR caller_email = '' THEN
    RAISE EXCEPTION 'Authenticated Supabase user email not found.';
  END IF;

  IF NOT caller_confirmed THEN
    RAISE EXCEPTION 'Verify your email address before claiming initial Admin access.';
  END IF;

  PERFORM set_config('app.allow_admin_bootstrap', 'true', true);

  SELECT id INTO existing_id
  FROM public.users
  WHERE auth_user_id = caller_uid
     OR uid = caller_uid::text
     OR lower(email) = caller_email
  LIMIT 1;

  IF existing_id IS NOT NULL THEN
    UPDATE public.users
    SET auth_user_id = caller_uid,
        uid = caller_uid::text,
        role = 'admin',
        name = CASE WHEN name = '' THEN caller_name ELSE name END,
        updated_at = NOW()
    WHERE id = existing_id
    RETURNING * INTO result_row;
    RETURN result_row;
  END IF;

  INSERT INTO public.users (auth_user_id, uid, email, name, role, password_hash)
  VALUES (caller_uid, caller_uid::text, caller_email, caller_name, 'admin', '')
  ON CONFLICT (email) DO UPDATE SET
    auth_user_id = caller_uid,
    uid = caller_uid::text,
    role = 'admin',
    updated_at = NOW()
  RETURNING * INTO result_row;

  RETURN result_row;
END;
$$;

REVOKE ALL ON FUNCTION public.bootstrap_first_admin() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.bootstrap_first_admin() TO authenticated, service_role;

-- ============================================================================
-- 5. ROW LEVEL SECURITY (RLS) POLICIES FOR ADMIN, MANAGER & AGENT (ALL 11 TABLES)
-- ============================================================================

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

-- Users: Staff can view only their own profile; Admin can view and manage all users
DROP POLICY IF EXISTS users_select_self_or_admin ON public.users;
CREATE POLICY users_select_self_or_admin ON public.users
FOR SELECT USING (
  auth.uid() IS NOT NULL
  AND (
    auth_user_id = auth.uid()
    OR uid = auth.uid()::text
    OR public.is_erp_admin()
  )
);

DROP POLICY IF EXISTS users_manage_admin_only ON public.users;
DROP POLICY IF EXISTS users_insert_admin_only ON public.users;
CREATE POLICY users_insert_admin_only ON public.users
FOR INSERT WITH CHECK (public.is_erp_admin());

DROP POLICY IF EXISTS users_update_self_or_admin ON public.users;
CREATE POLICY users_update_self_or_admin ON public.users
FOR UPDATE USING (
  auth.uid() IS NOT NULL
  AND (
    auth_user_id = auth.uid()
    OR uid = auth.uid()::text
    OR public.is_erp_admin()
  )
)
WITH CHECK (
  auth.uid() IS NOT NULL
  AND (
    public.is_erp_admin()
    OR (
      (auth_user_id = auth.uid() OR uid = auth.uid()::text)
      AND role = public.current_erp_role()
    )
  )
);

DROP POLICY IF EXISTS users_delete_admin_only ON public.users;
CREATE POLICY users_delete_admin_only ON public.users
FOR DELETE USING (public.is_erp_admin());

-- Categories: Staff Read; Admin & Manager Write
DROP POLICY IF EXISTS categories_staff_read ON public.categories;
CREATE POLICY categories_staff_read ON public.categories
FOR SELECT USING (public.is_erp_staff());

DROP POLICY IF EXISTS categories_manager_write ON public.categories;
CREATE POLICY categories_manager_write ON public.categories
FOR ALL USING (public.is_erp_manager_or_admin())
WITH CHECK (public.is_erp_manager_or_admin());

-- Products: Staff Read; Admin & Manager Write
DROP POLICY IF EXISTS products_staff_read ON public.products;
CREATE POLICY products_staff_read ON public.products
FOR SELECT USING (public.is_erp_staff());

DROP POLICY IF EXISTS products_manager_write ON public.products;
CREATE POLICY products_manager_write ON public.products
FOR ALL USING (public.is_erp_manager_or_admin())
WITH CHECK (public.is_erp_manager_or_admin());

-- Product Images: Staff Read; Admin & Manager Write (1..100 enforced by trigger)
DROP POLICY IF EXISTS product_images_staff_read ON public.product_images;
CREATE POLICY product_images_staff_read ON public.product_images
FOR SELECT USING (public.is_erp_staff());

DROP POLICY IF EXISTS product_images_manager_write ON public.product_images;
CREATE POLICY product_images_manager_write ON public.product_images
FOR ALL USING (public.is_erp_manager_or_admin())
WITH CHECK (public.is_erp_manager_or_admin());

-- Customers: Staff Read; Admin & Manager Write
DROP POLICY IF EXISTS customers_staff_read ON public.customers;
CREATE POLICY customers_staff_read ON public.customers
FOR SELECT USING (public.is_erp_staff());

DROP POLICY IF EXISTS customers_manager_write ON public.customers;
CREATE POLICY customers_manager_write ON public.customers
FOR ALL USING (public.is_erp_manager_or_admin())
WITH CHECK (public.is_erp_manager_or_admin());

-- Orders & Order Items: Staff Read; Admin & Manager Write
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

-- Inventory Movements: Staff Read; Admin & Manager Write
DROP POLICY IF EXISTS inventory_movements_staff_read ON public.inventory_movements;
CREATE POLICY inventory_movements_staff_read ON public.inventory_movements
FOR SELECT USING (public.is_erp_staff());

DROP POLICY IF EXISTS inventory_movements_manager_write ON public.inventory_movements;
CREATE POLICY inventory_movements_manager_write ON public.inventory_movements
FOR ALL USING (public.is_erp_manager_or_admin())
WITH CHECK (public.is_erp_manager_or_admin());

-- Conversations: Staff Read/Insert/Update; Delete restricted to Admin only
DROP POLICY IF EXISTS conversations_staff_rw ON public.conversations;
DROP POLICY IF EXISTS conversations_staff_select ON public.conversations;
CREATE POLICY conversations_staff_select ON public.conversations
FOR SELECT USING (public.is_erp_staff());

DROP POLICY IF EXISTS conversations_staff_insert ON public.conversations;
CREATE POLICY conversations_staff_insert ON public.conversations
FOR INSERT WITH CHECK (public.is_erp_staff());

DROP POLICY IF EXISTS conversations_staff_update ON public.conversations;
CREATE POLICY conversations_staff_update ON public.conversations
FOR UPDATE USING (public.is_erp_staff())
WITH CHECK (public.is_erp_staff());

DROP POLICY IF EXISTS conversations_admin_delete ON public.conversations;
CREATE POLICY conversations_admin_delete ON public.conversations
FOR DELETE USING (public.is_erp_admin());

-- Workspace State (contains Meta/WhatsApp tokens & AI config): Strictly Admin only
DROP POLICY IF EXISTS workspace_state_admin_only ON public.workspace_state;
CREATE POLICY workspace_state_admin_only ON public.workspace_state
FOR ALL USING (public.is_erp_admin())
WITH CHECK (public.is_erp_admin());

-- Media Assets backup table: Staff Read; Admin & Manager Write
DROP POLICY IF EXISTS media_assets_staff_read ON public.media_assets;
CREATE POLICY media_assets_staff_read ON public.media_assets
FOR SELECT USING (public.is_erp_staff());

DROP POLICY IF EXISTS media_assets_manager_write ON public.media_assets;
CREATE POLICY media_assets_manager_write ON public.media_assets
FOR ALL USING (public.is_erp_manager_or_admin())
WITH CHECK (public.is_erp_manager_or_admin());

-- ============================================================================
-- 6. SUPABASE STORAGE BUCKET & STORAGE RLS POLICIES (product-images)
-- ============================================================================
-- Public Read so product photos render across ERP UI, WhatsApp & Messenger.
-- Upload (INSERT), Update (UPDATE) and Delete (DELETE) strictly require authenticated Admin or Manager.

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
  AND auth.role() = 'authenticated'
  AND public.is_erp_manager_or_admin()
);

DROP POLICY IF EXISTS "Admin or Manager update product images" ON storage.objects;
CREATE POLICY "Admin or Manager update product images" ON storage.objects
FOR UPDATE USING (
  bucket_id = 'product-images'
  AND auth.role() = 'authenticated'
  AND public.is_erp_manager_or_admin()
)
WITH CHECK (
  bucket_id = 'product-images'
  AND auth.role() = 'authenticated'
  AND public.is_erp_manager_or_admin()
);

DROP POLICY IF EXISTS "Admin or Manager delete product images" ON storage.objects;
CREATE POLICY "Admin or Manager delete product images" ON storage.objects
FOR DELETE USING (
  bucket_id = 'product-images'
  AND auth.role() = 'authenticated'
  AND public.is_erp_manager_or_admin()
);

-- ============================================================================
-- 7. NON-DESTRUCTIVE IDEMPOTENT BACKFILL (PRESERVES ALL EXISTING DATA)
-- ============================================================================

-- Link unlinked public.users rows to auth.users(id) only when no conflicting link exists
UPDATE public.users u
SET auth_user_id = a.id,
    uid = a.id::text,
    updated_at = NOW()
FROM auth.users a
WHERE u.auth_user_id IS NULL
  AND (u.uid = a.id::text OR lower(u.email) = lower(a.email))
  AND NOT EXISTS (
    SELECT 1
    FROM public.users u2
    WHERE u2.id <> u.id
      AND (u2.auth_user_id = a.id OR u2.uid = a.id::text)
  );

-- Backfill categories from existing products without overwriting existing rows
INSERT INTO public.categories (id, name, slug, description)
SELECT DISTINCT
  'cat_' || md5(trim(p.category)),
  trim(p.category),
  regexp_replace(lower(trim(p.category)), '\s+', '-', 'g') || '-' || substr(md5(trim(p.category)), 1, 6),
  ''
FROM public.products p
WHERE trim(coalesce(p.category, '')) <> ''
ON CONFLICT DO NOTHING;

-- Attach category_id on existing products where missing
UPDATE public.products p
SET category_id = c.id
FROM public.categories c
WHERE p.category_id IS NULL
  AND trim(p.category) = c.name;

-- Backfill normalized product_images safely without exceeding 100 images per product
WITH existing_counts AS (
  SELECT product_id, COUNT(*)::integer AS cnt
  FROM public.product_images
  GROUP BY product_id
),
candidate_images AS (
  SELECT
    p.id || '::' || coalesce(NULLIF(elem.value ->> 'id', ''), (elem.ordinality - 1)::text) AS img_id,
    p.id AS product_id,
    CASE
      WHEN (elem.value ->> 'url') LIKE '%/storage/v1/object/public/product-images/%'
        THEN split_part(split_part(elem.value ->> 'url', '/storage/v1/object/public/product-images/', 2), '?', 1)
      WHEN (elem.value ->> 'url') LIKE '/api/media/%'
        THEN 'catalog/' || split_part(substr(elem.value ->> 'url', 12), '?', 1)
      ELSE ''
    END AS storage_path,
    coalesce(elem.value ->> 'url', '') AS url,
    coalesce(elem.value ->> 'designCode', 'D-' || elem.ordinality::text) AS design_code,
    coalesce(elem.value ->> 'colorName', '') AS color_name,
    coalesce(elem.value ->> 'caption', '') AS caption,
    LEAST(99, GREATEST(0, (elem.ordinality - 1)::integer)) AS sort_order,
    ROW_NUMBER() OVER (PARTITION BY p.id ORDER BY elem.ordinality) AS rn,
    coalesce(ec.cnt, 0) AS existing_cnt
  FROM public.products p
  LEFT JOIN existing_counts ec ON ec.product_id = p.id
  CROSS JOIN LATERAL jsonb_array_elements(
    CASE WHEN jsonb_typeof(p.images) = 'array' THEN p.images ELSE '[]'::jsonb END
  ) WITH ORDINALITY AS elem(value, ordinality)
  WHERE coalesce(elem.value ->> 'url', '') <> ''
    AND NOT EXISTS (
      SELECT 1
      FROM public.product_images existing_pi
      WHERE existing_pi.id = p.id || '::' || coalesce(NULLIF(elem.value ->> 'id', ''), (elem.ordinality - 1)::text)
    )
)
INSERT INTO public.product_images (
  id,
  product_id,
  storage_bucket,
  storage_path,
  url,
  design_code,
  color_name,
  caption,
  sort_order
)
SELECT
  img_id,
  product_id,
  'product-images',
  storage_path,
  url,
  design_code,
  color_name,
  caption,
  sort_order
FROM candidate_images
WHERE existing_cnt + rn <= 100
ON CONFLICT (id) DO NOTHING;

-- Backfill customers from existing orders without overwriting existing records
INSERT INTO public.customers (
  id,
  name,
  phone,
  address,
  delivery_zone,
  platform,
  total_orders,
  total_spent,
  created_at,
  updated_at
)
SELECT
  'cust_' || substr(md5(phone_key), 1, 14),
  max_name,
  phone_key,
  max_address,
  max_zone,
  max_platform,
  ord_count,
  spent_sum,
  min_created,
  max_updated
FROM (
  SELECT
    coalesce(NULLIF(trim(o.customer_phone), ''), 'conv_' || coalesce(NULLIF(o.conversation_id, ''), o.id)) AS phone_key,
    MAX(o.customer_name) AS max_name,
    MAX(o.customer_address) AS max_address,
    MAX(o.delivery_zone) AS max_zone,
    MAX(o.source_platform) AS max_platform,
    COUNT(*)::integer AS ord_count,
    COALESCE(SUM(CASE WHEN o.status <> 'Cancelled' THEN o.total_amount ELSE 0 END), 0)::integer AS spent_sum,
    MIN(o.created_at) AS min_created,
    MAX(o.updated_at) AS max_updated
  FROM public.orders o
  GROUP BY 1
) agg
ON CONFLICT DO NOTHING;

-- Attach customer_id on existing orders where missing
UPDATE public.orders o
SET customer_id = c.id
FROM public.customers c
WHERE o.customer_id IS NULL
  AND c.phone = coalesce(NULLIF(trim(o.customer_phone), ''), 'conv_' || coalesce(NULLIF(o.conversation_id, ''), o.id));

-- Backfill normalized order_items without overwriting existing rows
INSERT INTO public.order_items (
  id,
  order_id,
  product_id,
  product_name,
  sku,
  selected_design_ids,
  selected_design_labels,
  quantity,
  unit_price,
  subtotal,
  created_at
)
SELECT
  o.id || '::item_' || (elem.ordinality - 1)::text,
  o.id,
  p.id,
  coalesce(elem.value ->> 'productName', 'পণ্য'),
  coalesce(elem.value ->> 'sku', 'SKU'),
  coalesce(elem.value -> 'selectedDesignIds', '[]'::jsonb),
  coalesce(elem.value -> 'selectedDesignLabels', '[]'::jsonb),
  GREATEST(1, coalesce((elem.value ->> 'quantity')::integer, 1)),
  GREATEST(0, coalesce((elem.value ->> 'unitPrice')::integer, 0)),
  GREATEST(0, coalesce((elem.value ->> 'subtotal')::integer, 0)),
  o.created_at
FROM public.orders o
CROSS JOIN LATERAL jsonb_array_elements(
  CASE WHEN jsonb_typeof(o.items) = 'array' THEN o.items ELSE '[]'::jsonb END
) WITH ORDINALITY AS elem(value, ordinality)
LEFT JOIN public.products p ON p.id = (elem.value ->> 'productId')
ON CONFLICT (id) DO NOTHING;
