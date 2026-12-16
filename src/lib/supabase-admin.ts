import { createClient, type SupabaseClient } from '@supabase/supabase-js';

let supabaseAdminClient: SupabaseClient | null = null;
let supabaseServiceClient: SupabaseClient | null = null;
let cachedKeySignature = '';
let cachedServiceSignature = '';

function getSupabaseEnv(): { url: string; serviceKey: string; serverKey: string; anonKey: string } {
  const url = (process.env['SUPABASE_URL'] || process.env['VITE_SUPABASE_URL'] || '').trim();
  const anonKey = (process.env['SUPABASE_ANON_KEY'] || process.env['VITE_SUPABASE_ANON_KEY'] || '').trim();
  const serviceKey = (process.env['SUPABASE_SERVICE_ROLE_KEY'] || '').trim();
  return {
    url,
    serviceKey,
    serverKey: serviceKey || anonKey,
    anonKey,
  };
}

export function isSupabaseAuthConfigured(): boolean {
  const { url, serverKey } = getSupabaseEnv();
  return Boolean(url && serverKey);
}

export function isSupabaseServiceRoleConfigured(): boolean {
  const { url, serviceKey } = getSupabaseEnv();
  return Boolean(url && serviceKey);
}

export function getSupabaseUrl(): string {
  return getSupabaseEnv().url;
}

export function getPublicSupabaseConfig(): {
  supabaseEnabled: boolean;
  supabaseUrl: string | null;
  supabaseAnonKey: string | null;
} {
  const { url, anonKey } = getSupabaseEnv();
  if (!url || !anonKey) {
    return {
      supabaseEnabled: false,
      supabaseUrl: null,
      supabaseAnonKey: null,
    };
  }
  return {
    supabaseEnabled: true,
    supabaseUrl: url,
    supabaseAnonKey: anonKey,
  };
}

function getSupabaseAdminClient(): SupabaseClient | null {
  const { url, serverKey } = getSupabaseEnv();
  if (!url || !serverKey) return null;
  const sig = `${url}|${serverKey.slice(0, 12)}`;
  if (!supabaseAdminClient || cachedKeySignature !== sig) {
    cachedKeySignature = sig;
    supabaseAdminClient = createClient(url, serverKey, {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
      },
    });
  }
  return supabaseAdminClient;
}

export function getSupabaseServiceRoleClient(): SupabaseClient | null {
  const { url, serviceKey } = getSupabaseEnv();
  if (!url || !serviceKey) return null;
  const sig = `${url}|${serviceKey.slice(0, 12)}`;
  if (!supabaseServiceClient || cachedServiceSignature !== sig) {
    cachedServiceSignature = sig;
    supabaseServiceClient = createClient(url, serviceKey, {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
      },
    });
  }
  return supabaseServiceClient;
}

export async function verifySupabaseAccessToken(token: string): Promise<{
  uid: string;
  email: string;
  name?: string;
} | null> {
  const client = getSupabaseAdminClient();
  if (!client) return null;
  const { data, error } = await client.auth.getUser(token);
  if (error || !data.user || !data.user.email) {
    return null;
  }
  const meta = (data.user.user_metadata || {}) as Record<string, unknown>;
  const name =
    typeof meta.full_name === 'string'
      ? meta.full_name
      : typeof meta.name === 'string'
        ? meta.name
        : undefined;
  return {
    uid: data.user.id,
    email: data.user.email,
    name,
  };
}
