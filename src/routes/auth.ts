import { Hono } from 'hono';
import { Env } from '../types';
import { hashPassword, signJWT } from '../middleware/auth';

const auth = new Hono<{ Bindings: Env }>();

const SALT = 'ekho-salt-2026';

// Simple in-memory rate limiter for login attempts
// Cloudflare Workers are stateless, so this resets per isolate.
// For stronger protection, use Cloudflare's rate limiting rules in the dashboard.
const loginAttempts = new Map<string, { count: number; resetAt: number }>();
const MAX_ATTEMPTS = 5;
const WINDOW_MS = 15 * 60 * 1000; // 15 minutes

function isRateLimited(ip: string): boolean {
  const now = Date.now();
  const record = loginAttempts.get(ip);
  if (!record || now > record.resetAt) {
    loginAttempts.set(ip, { count: 1, resetAt: now + WINDOW_MS });
    return false;
  }
  record.count++;
  return record.count > MAX_ATTEMPTS;
}

auth.post('/login', async (c) => {
  const ip = c.req.header('CF-Connecting-IP') || c.req.header('X-Forwarded-For') || 'unknown';

  if (isRateLimited(ip)) {
    return c.json({ error: 'Too many login attempts. Try again in 15 minutes.' }, 429);
  }

  const body = await c.req.json<{ password: string }>();
  if (!body.password) {
    return c.json({ error: 'Password required' }, 400);
  }

  const hash = await hashPassword(body.password, SALT);

  // Constant-time comparison to prevent timing attacks
  const expected = c.env.PASSWORD_HASH;
  if (hash.length !== expected.length) {
    return c.json({ error: 'Invalid password' }, 401);
  }
  let mismatch = 0;
  for (let i = 0; i < hash.length; i++) {
    mismatch |= hash.charCodeAt(i) ^ expected.charCodeAt(i);
  }
  if (mismatch !== 0) {
    return c.json({ error: 'Invalid password' }, 401);
  }

  // Reset rate limit on successful login
  loginAttempts.delete(ip);

  const token = await signJWT({ sub: 'ekho-user' }, c.env.JWT_SECRET);

  return c.json({ ok: true }, 200, {
    'Set-Cookie': `ekho_token=${token}; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=${30 * 24 * 60 * 60}`,
  });
});

auth.post('/logout', (c) => {
  return c.json({ ok: true }, 200, {
    'Set-Cookie': 'ekho_token=; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=0',
  });
});

export { auth, SALT };
