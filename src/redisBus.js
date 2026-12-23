'use strict';
/**
 * G1 scale-out bus: optional Redis pub/sub with NO hard dependency.
 *
 * - REDIS_URL unset  -> in-memory bus (single instance, the default deploy).
 * - REDIS_URL set    -> minimal RESP client over node:net / node:tls
 *   (AUTH + SELECT + PUBLISH/SUBSCRIBE), so 2+ hub instances behind a load
 *   balancer each forward every ball/chat to their own connected fans.
 * - Redis unreachable -> publish() is a no-op for remote delivery and local
 *   fan-out keeps working; reconnect is retried with backoff. The live link
 *   never breaks because Redis is down.
 *
 * Messages carry the publishing instance id; an instance ignores its own
 * messages coming back from Redis (it already delivered them locally).
 */
const net = require('net');
const tls = require('tls');
const crypto = require('crypto');

/** Encode a Redis command as a RESP array of bulk strings. */
function encodeCommand(parts) {
  let out = `*${parts.length}\r\n`;
  for (const p of parts) {
    const s = String(p);
    out += `$${Buffer.byteLength(s)}\r\n${s}\r\n`;
  }
  return out;
}

/**
 * Incremental RESP parser for pub/sub replies:
 * arrays of bulk/integer/simple strings -> JS arrays/strings/numbers.
 * Returns { value, rest } or null when more bytes are needed.
 */
function parseResp(buf) {
  if (!buf.length) return null;
  const type = String.fromCharCode(buf[0]);
  const lineEnd = buf.indexOf('\r\n');
  if (lineEnd === -1) return null;
  const line = buf.slice(1, lineEnd).toString('utf8');
  if (type === '+' || type === '-') return { value: line, rest: buf.slice(lineEnd + 2) };
  if (type === ':') return { value: Number(line), rest: buf.slice(lineEnd + 2) };
  if (type === '$') {
    const len = Number(line);
    if (len === -1) return { value: null, rest: buf.slice(lineEnd + 2) };
    if (buf.length < lineEnd + 2 + len + 2) return null;
    return { value: buf.slice(lineEnd + 2, lineEnd + 2 + len).toString('utf8'), rest: buf.slice(lineEnd + 2 + len + 2) };
  }
  if (type === '*') {
    const count = Number(line);
    if (count === -1) return { value: null, rest: buf.slice(lineEnd + 2) };
    const items = [];
    let rest = buf.slice(lineEnd + 2);
    for (let i = 0; i < count; i++) {
      const parsed = parseResp(rest);
      if (!parsed) return null;
      items.push(parsed.value);
      rest = parsed.rest;
    }
    return { value: items, rest };
  }
  return { value: line, rest: buf.slice(lineEnd + 2) };
}

function parseRedisUrl(url) {
  const u = new URL(url);
  return {
    secure: u.protocol === 'rediss:',
    host: u.hostname || '127.0.0.1',
    port: Number(u.port || 6379),
    username: u.username ? decodeURIComponent(u.username) : '',
    password: u.password ? decodeURIComponent(u.password) : '',
    db: Number((u.pathname || '/0').slice(1) || 0),
  };
}

/**
 * createBus({ redisUrl, channel, onMessage, logger })
 * -> { mode: 'memory'|'redis', instanceId, publish(matchId, msg), close() }
 * onMessage(matchId, msg) fires only for messages from OTHER instances.
 */
function createBus(options = {}) {
  const channel = options.channel || 'krikbuzz:events';
  const instanceId = options.instanceId || crypto.randomUUID();
  const onMessage = options.onMessage || (() => {});
  const log = options.logger || (() => {});
  const redisUrl = options.redisUrl !== undefined ? options.redisUrl : process.env.REDIS_URL;

  if (!redisUrl) {
    return { mode: 'memory', instanceId, publish() {}, close() {} };
  }

  let cfg;
  try { cfg = parseRedisUrl(redisUrl); } catch {
    log('REDIS_URL is not a valid URL; falling back to in-memory bus');
    return { mode: 'memory', instanceId, publish() {}, close() {} };
  }

  let closed = false;
  let pub = null; let sub = null;
  let retryMs = 1000;
  let retryTimer = null;

  function connect(isSub) {
    const sock = cfg.secure
      ? tls.connect({ host: cfg.host, port: cfg.port, servername: cfg.host })
      : net.connect({ host: cfg.host, port: cfg.port });
    let buffer = Buffer.alloc(0);
    sock.on('connect', () => {
      retryMs = 1000;
      if (cfg.password) {
        sock.write(encodeCommand(cfg.username
          ? ['AUTH', cfg.username, cfg.password] : ['AUTH', cfg.password]));
      }
      if (cfg.db) sock.write(encodeCommand(['SELECT', cfg.db]));
      if (isSub) sock.write(encodeCommand(['SUBSCRIBE', channel]));
      log(`redis ${isSub ? 'subscriber' : 'publisher'} connected`);
    });
    sock.on('data', (chunk) => {
      if (!isSub) return; // publisher replies (+OK / :n) need no handling
      buffer = Buffer.concat([buffer, chunk]);
      for (;;) {
        const parsed = parseResp(buffer);
        if (!parsed) break;
        buffer = parsed.rest;
        const v = parsed.value;
        if (Array.isArray(v) && v[0] === 'message' && v[1] === channel) {
          try {
            const envelope = JSON.parse(v[2]);
            if (envelope.origin !== instanceId) onMessage(envelope.matchId, envelope.msg);
          } catch { /* ignore malformed remote message */ }
        }
      }
    });
    const onDown = () => {
      if (isSub) sub = null; else pub = null;
      if (closed) return;
      log('redis connection lost; local fan-out continues, retrying');
      clearTimeout(retryTimer);
      retryTimer = setTimeout(connectAll, retryMs);
      retryTimer.unref?.();
      retryMs = Math.min(retryMs * 2, 30000);
    };
    sock.on('error', () => { try { sock.destroy(); } catch {} });
    sock.on('close', onDown);
    return sock;
  }
  function connectAll() {
    if (closed) return;
    if (!pub) pub = connect(false);
    if (!sub) sub = connect(true);
  }
  connectAll();

  return {
    mode: 'redis',
    instanceId,
    publish(matchId, msg) {
      if (!pub || pub.destroyed || !pub.writable) return; // local delivery already done
      try {
        pub.write(encodeCommand(['PUBLISH', channel,
          JSON.stringify({ origin: instanceId, matchId, msg })]));
      } catch { /* never break the feed for Redis */ }
    },
    close() {
      closed = true;
      clearTimeout(retryTimer);
      for (const s of [pub, sub]) { try { s?.destroy(); } catch {} }
      pub = sub = null;
    },
  };
}

module.exports = { createBus, encodeCommand, parseResp, parseRedisUrl };
