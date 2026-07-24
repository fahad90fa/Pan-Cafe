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

export const config = {
  isProd,
  port: Number(process.env.PORT ?? 4000),
  corsOrigin: process.env.CORS_ORIGIN ?? 'http://localhost:5173',
  jwtAccessSecret: requiredSecret('JWT_ACCESS_SECRET'),
  jwtRefreshSecret: requiredSecret('JWT_REFRESH_SECRET'),
  accessTokenTtlSec: 15 * 60,
  refreshTokenTtlSec: 7 * 24 * 3600,
  /** how often the session engine evaluates active sessions */
  engineTickMs: 5000,
  agentVersionMin: '0.1.0',
};
