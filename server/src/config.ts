import crypto from 'node:crypto';

const isProd = process.env.NODE_ENV === 'production';

function requiredSecret(name: string): string {
  const v = process.env[name];
  if (v && v.length >= 32) return v;
  if (isProd) {
    // Refuse to boot in production with a weak or missing signing secret.
    console.error(
      `FATAL: ${name} must be set to a random string of at least 32 characters in production.`
    );
    process.exit(1);
  }
  // Dev convenience: ephemeral per-boot secret (invalidates tokens on restart).
  return crypto.randomBytes(48).toString('hex');
}

/**
 * Trust proxy setting for Express. When the server runs behind a reverse proxy
 * (nginx/Caddy for TLS), set TRUST_PROXY to the number of proxy hops (e.g. 1)
 * so req.ip is the real client IP — without it, per-IP rate limiting collapses
 * to a single bucket and the audit log records the proxy's address. Left off
 * (false) for the default direct-on-LAN cafe deployment, where trusting a
 * spoofable X-Forwarded-For header would be a downgrade.
 */
function parseTrustProxy(): boolean | number {
  const raw = process.env.TRUST_PROXY;
  if (!raw) return false;
  const n = Number(raw);
  return Number.isFinite(n) ? n : raw === 'true';
}

export const config = {
  isProd,
  port: Number(process.env.PORT ?? 4000),
  trustProxy: parseTrustProxy(),
  corsOrigin: process.env.CORS_ORIGIN ?? 'http://localhost:5173',
  jwtAccessSecret: requiredSecret('JWT_ACCESS_SECRET'),
  jwtRefreshSecret: requiredSecret('JWT_REFRESH_SECRET'),
  accessTokenTtlSec: 15 * 60,
  refreshTokenTtlSec: 7 * 24 * 3600,
  /** how often the session engine evaluates active sessions */
  engineTickMs: 5000,
  agentVersionMin: '0.1.0',
};
