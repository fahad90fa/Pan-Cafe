import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import type { StaffRole } from '@pancafe/shared';
import { config } from '../config';

export interface AccessTokenPayload {
  sub: string;
  username: string;
  role: StaffRole;
}

export function signAccessToken(payload: AccessTokenPayload): string {
  return jwt.sign(payload, config.jwtAccessSecret, {
    expiresIn: config.accessTokenTtlSec,
    issuer: 'pancafe-server',
    audience: 'pancafe-dashboard',
  });
}

export function verifyAccessToken(token: string): AccessTokenPayload {
  const decoded = jwt.verify(token, config.jwtAccessSecret, {
    issuer: 'pancafe-server',
    audience: 'pancafe-dashboard',
  });
  if (typeof decoded === 'string') throw new Error('malformed token');
  return decoded as unknown as AccessTokenPayload;
}

/** Opaque random token; only its SHA-256 hash is stored server-side. */
export function newOpaqueToken(): string {
  return crypto.randomBytes(48).toString('base64url');
}

export function sha256(value: string): string {
  return crypto.createHash('sha256').update(value).digest('hex');
}

/** Constant-time comparison of two hex/base64 strings of equal purpose. */
export function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  if (ab.length !== bb.length) return false;
  return crypto.timingSafeEqual(ab, bb);
}
