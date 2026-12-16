import { createClient, type Session, type SupabaseClient, type User } from '@supabase/supabase-js';

const memoryStorageMap = new Map<string, string>();
const inMemoryStorage = {
  getItem: (key: string): string | null => memoryStorageMap.get(key) ?? null,
  setItem: (key: string, value: string): void => {
    memoryStorageMap.set(key, value);
  },
  removeItem: (key: string): void => {
    memoryStorageMap.delete(key);
  },
};

let clientInstance: SupabaseClient | null = null;
let configuredUrl = '';
let configuredAnonKey = '';
const authListeners = new Set<(session: Session | null, user: User | null) => void>();

export function configureSupabaseClient(url?: string | null, anonKey?: string | null): SupabaseClient | null {
  const resolvedUrl = (url || import.meta.env.VITE_SUPABASE_URL || '').trim();
  const resolvedAnon = (anonKey || import.meta.env.VITE_SUPABASE_ANON_KEY || '').trim();

  if (!resolvedUrl || !resolvedAnon) {
    return null;
  }

  if (clientInstance && configuredUrl === resolvedUrl && configuredAnonKey === resolvedAnon) {
    return clientInstance;
  }

  configuredUrl = resolvedUrl;
  configuredAnonKey = resolvedAnon;
  clientInstance = createClient(resolvedUrl, resolvedAnon, {
    auth: {
      storage: inMemoryStorage,
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: true,
      flowType: 'implicit',
    },
  });

  clientInstance.auth.onAuthStateChange((_event, session) => {
    if (typeof window !== 'undefined' && window.location.hash.includes('access_token=')) {
      window.history.replaceState({}, document.title, window.location.pathname + window.location.search);
    }
    for (const listener of authListeners) {
      listener(session, session?.user ?? null);
    }
  });

  return clientInstance;
}

export function getSupabaseClient(): SupabaseClient | null {
  if (!clientInstance) {
    return configureSupabaseClient();
  }
  return clientInstance;
}

export function isSupabaseClientReady(): boolean {
  return Boolean(getSupabaseClient());
}

export function subscribeSupabaseAuthState(
  cb: (state: { session: Session | null; user: User | null }) => void
): () => void {
  const listener = (session: Session | null, user: User | null) => cb({ session, user });
  authListeners.add(listener);
  const client = getSupabaseClient();
  if (client) {
    void client.auth.getSession().then(({ data }) => {
      cb({ session: data.session, user: data.session?.user ?? null });
    });
  }
  return () => {
    authListeners.delete(listener);
  };
}

export async function signInWithSupabasePassword(
  email: string,
  password: string
): Promise<{ accessToken: string; user: User }> {
  const client = getSupabaseClient();
  if (!client) {
    throw new Error('Supabase ক্লায়েন্ট কনফিগার করা হয়নি।');
  }
  const { data, error } = await client.auth.signInWithPassword({
    email: email.trim(),
    password,
  });
  if (error || !data.session?.access_token || !data.user) {
    throw new Error(error?.message || 'Supabase লগইন ব্যর্থ হয়েছে।');
  }
  return { accessToken: data.session.access_token, user: data.user };
}

export async function signUpWithSupabasePassword(
  name: string,
  email: string,
  password: string
): Promise<{ accessToken: string | null; emailConfirmationRequired: boolean }> {
  const client = getSupabaseClient();
  if (!client) {
    throw new Error('Supabase ক্লায়েন্ট কনফিগার করা হয়নি।');
  }
  const { data, error } = await client.auth.signUp({
    email: email.trim(),
    password,
    options: {
      data: { full_name: name.trim() },
    },
  });
  if (error) {
    throw new Error(error.message || 'Supabase অ্যাকাউন্ট তৈরি ব্যর্থ হয়েছে।');
  }
  return {
    accessToken: data.session?.access_token ?? null,
    emailConfirmationRequired: !data.session,
  };
}

export async function signInWithSupabaseGoogle(): Promise<void> {
  const client = getSupabaseClient();
  if (!client) {
    throw new Error('Supabase ক্লায়েন্ট কনফিগার করা হয়নি।');
  }
  const { error } = await client.auth.signInWithOAuth({
    provider: 'google',
    options: {
      redirectTo: window.location.origin,
    },
  });
  if (error) {
    throw new Error(error.message || 'Google দিয়ে Supabase লগইন ব্যর্থ হয়েছে।');
  }
}

export async function getFreshSupabaseAccessToken(): Promise<string | null> {
  const client = getSupabaseClient();
  if (!client) return null;
  const { data } = await client.auth.getSession();
  return data.session?.access_token ?? null;
}

export async function supabaseSignOut(): Promise<void> {
  const client = getSupabaseClient();
  if (!client) return;
  await client.auth.signOut().catch(() => {});
}
