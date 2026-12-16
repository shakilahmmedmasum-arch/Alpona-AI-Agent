import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { Request, Response, NextFunction } from 'express';
import type { UserPublic, UserRole } from '../shared/types.js';
import { DATA_DIR, getStore } from './store.js';
import { isSupabaseAuthConfigured, verifySupabaseAccessToken } from '../src/lib/supabase-admin.ts';
import { upsertExternalAuthUser } from '../src/db/workspace.ts';

function resolveSessionSecret(): string {
  if (process.env.SESSION_SECRET && process.env.SESSION_SECRET.trim()) {
    return process.env.SESSION_SECRET.trim();
  }
  const secretFile = path.resolve(DATA_DIR, '.session-secret');
  try {
    if (fs.existsSync(secretFile)) {
      const existing = fs.readFileSync(secretFile, 'utf8').trim();
      if (existing.length >= 32) return existing;
    }
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    const generated = crypto.randomBytes(32).toString('hex');
    fs.writeFileSync(secretFile, generated, { encoding: 'utf8', mode: 0o600 });
    return generated;
  } catch {
    return crypto.randomBytes(32).toString('hex');
  }
}

const SESSION_SECRET = resolveSessionSecret();
const TOKEN_TTL_MS = 1000 * 60 * 60 * 24 * 7; // 7 days

export interface SessionPayload {
  userId: string;
  uid?: string;
  email: string;
  name: string;
  role: UserRole;
  exp: number;
}

export interface AuthenticatedRequest extends Request {
  user?: SessionPayload;
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, keyHex] = parts;
  if (!salt || !keyHex) return false;
  const derived = crypto.scryptSync(password, salt, 64);
  const keyBuf = Buffer.from(keyHex, 'hex');
  if (derived.length !== keyBuf.length) return false;
  return crypto.timingSafeEqual(derived, keyBuf);
}

export function signSessionToken(user: UserPublic): string {
  const payload: SessionPayload = {
    userId: user.id,
    email: user.email,
    name: user.name,
    role: user.role,
    exp: Date.now() + TOKEN_TTL_MS,
  };
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', SESSION_SECRET).update(encoded).digest('base64url');
  return `${encoded}.${sig}`;
}

export function verifySessionToken(token: string): SessionPayload | null {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;
  if (!encoded || !sig) return null;
  const expectedSig = crypto.createHmac('sha256', SESSION_SECRET).update(encoded).digest('base64url');
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }
  try {
    const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as SessionPayload;
    if (!parsed.userId || !parsed.role || typeof parsed.exp !== 'number') return null;
    if (Date.now() > parsed.exp) return null;
    return parsed;
  } catch {
    return null;
  }
}

export async function requireAuth(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'অনুমোদিত অ্যাক্সেস প্রয়োজন। অনুগ্রহ করে লগইন করুন।' });
    return;
  }
  const token = authHeader.slice('Bearer '.length).trim();
  if (!token) {
    res.status(401).json({ error: 'অনুমোদিত অ্যাক্সেস প্রয়োজন। অনুগ্রহ করে লগইন করুন।' });
    return;
  }

  // 1. Primary: Verify Supabase JWT access token when Supabase Auth is configured
  if (token.split('.').length === 3 && isSupabaseAuthConfigured()) {
    let verified: { uid: string; email: string; name?: string; emailConfirmed: boolean } | null = null;
    try {
      verified = await verifySupabaseAccessToken(token);
    } catch (error) {
      console.error('Error verifying Supabase access token:', error);
      res.status(401).json({ error: 'সেশন মেয়াদ উত্তীর্ণ বা অবৈধ। পুনরায় Supabase দিয়ে লগইন করুন।' });
      return;
    }

    if (!verified) {
      res.status(401).json({ error: 'সেশন মেয়াদ উত্তীর্ণ বা অবৈধ। পুনরায় লগইন করুন।' });
      return;
    }

    try {
      const syncedUser = await upsertExternalAuthUser(
        verified.uid,
        verified.email,
        verified.name,
        verified.emailConfirmed
      );
      req.user = {
        userId: syncedUser.id,
        uid: syncedUser.uid,
        email: syncedUser.email,
        name: syncedUser.name,
        role: syncedUser.role,
        exp: Date.now() + TOKEN_TTL_MS,
      };
      next();
      return;
    } catch (error) {
      console.error('Error syncing Supabase user to database:', error);
      res.status(500).json({ error: 'ব্যবহারকারী তথ্য ডাটাবেজে সংরক্ষণ করা যায়নি।' });
      return;
    }
  }

  // 2. Secondary: Verify HMAC session token (legacy / ADMIN_PASSCODE / team login)
  const session = verifySessionToken(token);
  if (!session) {
    res.status(401).json({ error: 'সেশন মেয়াদ উত্তীর্ণ বা অবৈধ। পুনরায় লগইন করুন।' });
    return;
  }

  const db = getStore();
  const normalizedSessionEmail = session.email?.trim().toLowerCase();
  let stillExists =
    session.userId === 'env-admin' ||
    db.users.some(
      (u) =>
        u.id === session.userId ||
        (normalizedSessionEmail ? u.email === normalizedSessionEmail : false)
    );
  if (!stillExists && process.env.VERCEL && db.users.length === 0 && session.email) {
    db.users.push({
      id: session.userId,
      name: session.name,
      email: session.email.trim().toLowerCase(),
      passwordHash: '',
      role: session.role,
      createdAt: new Date().toISOString(),
    });
    stillExists = true;
  }
  if (!stillExists) {
    res.status(401).json({ error: 'ব্যবহারকারী অ্যাকাউন্ট পাওয়া যায়নি।' });
    return;
  }

  req.user = session;
  next();
}

export function requireRole(...allowedRoles: UserRole[]) {
  return (req: AuthenticatedRequest, res: Response, next: NextFunction): void => {
    if (!req.user) {
      res.status(401).json({ error: 'লগইন প্রয়োজন।' });
      return;
    }
    if (!allowedRoles.includes(req.user.role)) {
      res.status(403).json({
        error: 'এই কাজটি করার জন্য আপনার পর্যাপ্ত অনুমতি (Role Permission) নেই।',
      });
      return;
    }
    next();
  };
}

export function isEnvPasscodeConfigured(): boolean {
  return Boolean(process.env.ADMIN_PASSCODE && process.env.ADMIN_PASSCODE.trim().length > 0);
}

export function verifyEnvPasscode(passcode: string): boolean {
  const configured = process.env.ADMIN_PASSCODE?.trim();
  if (!configured) return false;
  const a = Buffer.from(passcode);
  const b = Buffer.from(configured);
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}
