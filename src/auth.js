'use strict';
const crypto = require('crypto');

const SECRET = () => process.env.JWT_SECRET || 'dev-only-secret-change-me';
const b64 = (buf) => Buffer.from(buf).toString('base64url');

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${hash}`;
}
function verifyPassword(password, stored) {
  const [salt, hash] = String(stored || '').split(':');
  if (!salt || !hash) return false;
  const candidate = crypto.scryptSync(password, salt, 64);
  return crypto.timingSafeEqual(candidate, Buffer.from(hash, 'hex'));
}
/** Minimal HS256 JWT (no dependency): header.payload.signature */
function signToken(user) {
  const header = b64(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const payload = b64(JSON.stringify({
    sub: user.id, email: user.email, name: user.name, role: user.role, viewRole: user.viewRole || 'viewer',
    exp: Math.floor(Date.now() / 1000) + 7 * 24 * 3600,
  }));
  const sig = crypto.createHmac('sha256', SECRET()).update(`${header}.${payload}`).digest('base64url');
  return `${header}.${payload}.${sig}`;
}
function verifyToken(token) {
  const parts = String(token || '').split('.');
  if (parts.length !== 3) return null;
  const [header, payload, sig] = parts;
  const expected = crypto.createHmac('sha256', SECRET()).update(`${header}.${payload}`).digest('base64url');
  if (sig.length !== expected.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) return null;
  try {
    const claims = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    if (claims.exp < Math.floor(Date.now() / 1000)) return null;
    return claims;
  } catch { return null; }
}
const publicUser = (u) => ({ id: u.id, email: u.email, name: u.name, role: u.role, viewRole: u.viewRole || 'viewer' });
module.exports = { hashPassword, verifyPassword, signToken, verifyToken, publicUser };
