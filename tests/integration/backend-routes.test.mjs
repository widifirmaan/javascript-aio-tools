/**
 * Integration tests exercising functions/api/auth/[[route]].ts and
 * functions/api/cloud/[[route]].ts with an in-memory D1 + R2 double.
 */

import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { registerHooks } from 'node:module';
import { pathToFileURL } from 'node:url';

// Resolve extensionless TypeScript relative imports used by Cloudflare Pages Functions.
registerHooks({
  resolve(specifier, context, nextResolve) {
    if ((specifier.startsWith('./') || specifier.startsWith('../')) && !/\.[a-z0-9]+$/i.test(specifier)) {
      const candidateUrl = new URL(`${specifier}.ts`, context.parentURL);
      if (fs.existsSync(candidateUrl)) {
        return nextResolve(candidateUrl.href, context);
      }
    }
    return nextResolve(specifier, context);
  },
});

const { onRequest: authHandler } = await import(
  pathToFileURL(new URL('../../functions/api/auth/[[route]].ts', import.meta.url).pathname).href
);
const { onRequest: cloudHandler } = await import(
  pathToFileURL(new URL('../../functions/api/cloud/[[route]].ts', import.meta.url).pathname).href
);

function createMemoryCloudEnv() {
  const users = new Map();
  const sessions = new Map();
  const userPreferences = new Map();
  const cloudFiles = new Map();
  const pendingUploads = new Map();
  const r2Objects = new Map();
  const r2Multipart = new Map();

  function stmtRun(sql, args) {
    const q = sql.replace(/\s+/g, ' ').trim();

    if (q.startsWith('CREATE TABLE IF NOT EXISTS user_preferences')) {
      return { meta: { changes: 0 } };
    }
    if (q.startsWith('INSERT INTO user_preferences')) {
      const [user_id, springboard_json, updated_at] = args;
      userPreferences.set(user_id, { user_id, springboard_json, updated_at });
      return { meta: { changes: 1 } };
    }

    if (q.startsWith('INSERT INTO users')) {
      const [id, email, display_name, password_hash, quota_bytes, created_at, updated_at] = args;
      for (const u of users.values()) {
        if (u.email === email) throw new Error('UNIQUE constraint failed: users.email');
      }
      users.set(id, { id, email, display_name, password_hash, quota_bytes, used_bytes: 0, created_at, updated_at });
      return { meta: { changes: 1 } };
    }
    if (q.startsWith('DELETE FROM sessions WHERE id = ?')) {
      const existed = sessions.delete(args[0]);
      return { meta: { changes: existed ? 1 : 0 } };
    }
    if (q.startsWith('DELETE FROM sessions WHERE user_id = ? AND expires_at <= ?')) {
      const [userId, now] = args;
      let changes = 0;
      for (const [id, s] of sessions.entries()) {
        if (s.user_id === userId && s.expires_at <= now) { sessions.delete(id); changes++; }
      }
      return { meta: { changes } };
    }
    if (q.startsWith('DELETE FROM sessions WHERE expires_at <= ?')) {
      let changes = 0;
      for (const [id, s] of sessions.entries()) {
        if (s.expires_at <= args[0]) { sessions.delete(id); changes++; }
      }
      return { meta: { changes } };
    }
    if (q.startsWith('INSERT INTO sessions')) {
      const [id, user_id, expires_at, created_at] = args;
      sessions.set(id, { id, user_id, expires_at, created_at });
      return { meta: { changes: 1 } };
    }
    if (q.startsWith('INSERT INTO pending_uploads')) {
      const [id, user_id, file_id, app_slug, filename, folder, mime_type, kind, expected_bytes, r2_key, r2_upload_id, expires_at, created_at] = args;
      pendingUploads.set(id, {
        id, user_id, file_id, app_slug, filename, folder, mime_type, kind, expected_bytes,
        r2_key, r2_upload_id, parts_json: '[]', expires_at, created_at,
      });
      return { meta: { changes: 1 } };
    }
    if (q.startsWith('UPDATE pending_uploads SET parts_json = ? WHERE id = ? AND user_id = ? AND parts_json = ? AND expires_at > ?')) {
      const [parts_json, id, user_id, expectedPrev, now] = args;
      const row = pendingUploads.get(id);
      if (row && row.user_id === user_id && row.parts_json === expectedPrev && row.expires_at > now) {
        row.parts_json = parts_json;
        return { meta: { changes: 1 } };
      }
      return { meta: { changes: 0 } };
    }
    if (q.startsWith('UPDATE pending_uploads SET parts_json = ? WHERE id = ? AND user_id = ? AND parts_json = ?')) {
      const [parts_json, id, user_id, expectedPrev] = args;
      const row = pendingUploads.get(id);
      if (row && row.user_id === user_id && row.parts_json === expectedPrev) {
        row.parts_json = parts_json;
        return { meta: { changes: 1 } };
      }
      return { meta: { changes: 0 } };
    }
    if (q.startsWith('UPDATE pending_uploads SET parts_json = ?')) {
      const [parts_json, id, user_id] = args;
      const row = pendingUploads.get(id);
      if (row && row.user_id === user_id) {
        row.parts_json = parts_json;
        return { meta: { changes: 1 } };
      }
      return { meta: { changes: 0 } };
    }
    if (q.startsWith('DELETE FROM pending_uploads WHERE id = ? AND user_id = ?')) {
      const row = pendingUploads.get(args[0]);
      if (row && row.user_id === args[1]) {
        pendingUploads.delete(args[0]);
        return { meta: { changes: 1 } };
      }
      return { meta: { changes: 0 } };
    }
    if (q.startsWith('UPDATE users SET used_bytes = used_bytes + ?, updated_at = ? WHERE id = ? AND used_bytes + ? <= quota_bytes')) {
      const [delta, now, userId, checkDelta] = args;
      const u = users.get(userId);
      if (u && u.used_bytes + checkDelta <= u.quota_bytes) {
        u.used_bytes += delta;
        u.updated_at = now;
        return { meta: { changes: 1 } };
      }
      return { meta: { changes: 0 } };
    }
    if (q.startsWith('UPDATE users SET used_bytes = (SELECT COALESCE(SUM(size_bytes), 0) FROM cloud_files WHERE user_id = ?), updated_at = ? WHERE id = ?')) {
      const [sumUserId, now, targetUserId] = args;
      const u = users.get(targetUserId);
      if (u) {
        let total = 0;
        for (const f of cloudFiles.values()) {
          if (f.user_id === sumUserId) total += Number(f.size_bytes || 0);
        }
        u.used_bytes = total;
        u.updated_at = now;
        return { meta: { changes: 1 } };
      }
      return { meta: { changes: 0 } };
    }
    if (q.startsWith('UPDATE users SET used_bytes = MAX(0, used_bytes - ?)')) {
      const [delta, now, userId] = args;
      const u = users.get(userId);
      if (u) {
        u.used_bytes = Math.max(0, u.used_bytes - delta);
        u.updated_at = now;
        return { meta: { changes: 1 } };
      }
      return { meta: { changes: 0 } };
    }
    if (q.startsWith('INSERT INTO cloud_files') && q.includes('SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ? WHERE EXISTS')) {
      const [id, user_id, app_slug, filename, folder, mime_type, size_bytes, r2_key, etag, kind, created_at, updated_at, uploadId, pUserId, now, qUserId, actualSize, qUserId2] = args;
      const pend = pendingUploads.get(uploadId);
      const u = users.get(qUserId2);
      if (!pend || pend.user_id !== pUserId || pend.expires_at <= now || !u) {
        return { meta: { changes: 0 } };
      }
      let currentUsed = 0;
      for (const f of cloudFiles.values()) {
        if (f.user_id === qUserId) currentUsed += Number(f.size_bytes || 0);
      }
      if (currentUsed + actualSize > u.quota_bytes) {
        return { meta: { changes: 0 } };
      }
      for (const f of cloudFiles.values()) {
        if (f.r2_key === r2_key) throw new Error('UNIQUE constraint failed: cloud_files.r2_key');
      }
      cloudFiles.set(id, { id, user_id, app_slug, filename, folder, mime_type, size_bytes, r2_key, etag, kind, created_at, updated_at });
      return { meta: { changes: 1 } };
    }
    if (q.startsWith('INSERT INTO cloud_files')) {
      const [id, user_id, app_slug, filename, folder, mime_type, size_bytes, r2_key, etag, kind, created_at, updated_at] = args;
      for (const f of cloudFiles.values()) {
        if (f.r2_key === r2_key) throw new Error('UNIQUE constraint failed: cloud_files.r2_key');
      }
      cloudFiles.set(id, { id, user_id, app_slug, filename, folder, mime_type, size_bytes, r2_key, etag, kind, created_at, updated_at });
      return { meta: { changes: 1 } };
    }
    if (q.startsWith('UPDATE cloud_files SET filename = ?, mime_type = ?, size_bytes = ?, r2_key = ?, etag = ?, kind = ?, updated_at = ? WHERE id = ? AND user_id = ? AND EXISTS')) {
      const [filename, mime_type, size_bytes, r2_key, etag, kind, updated_at, id, user_id, uploadId, pUserId, now, qUserId, oldBytes, actualSize, qUserId2] = args;
      const row = cloudFiles.get(id);
      const pend = pendingUploads.get(uploadId);
      const u = users.get(qUserId2);
      if (!row || row.user_id !== user_id || !pend || pend.user_id !== pUserId || pend.expires_at <= now || !u) {
        return { meta: { changes: 0 } };
      }
      let currentUsed = 0;
      for (const f of cloudFiles.values()) {
        if (f.user_id === qUserId) currentUsed += Number(f.size_bytes || 0);
      }
      if (currentUsed - oldBytes + actualSize > u.quota_bytes) {
        return { meta: { changes: 0 } };
      }
      for (const f of cloudFiles.values()) {
        if (f.id !== id && f.r2_key === r2_key) throw new Error('UNIQUE constraint failed: cloud_files.r2_key');
      }
      Object.assign(row, { filename, mime_type, size_bytes, r2_key, etag, kind, updated_at });
      return { meta: { changes: 1 } };
    }
    if (q.startsWith('UPDATE cloud_files SET filename = ?, mime_type = ?, size_bytes = ?, r2_key = ?, etag = ?, kind = ?, updated_at = ? WHERE id = ? AND user_id = ?')) {
      const [filename, mime_type, size_bytes, r2_key, etag, kind, updated_at, id, user_id] = args;
      const row = cloudFiles.get(id);
      if (row && row.user_id === user_id) {
        Object.assign(row, { filename, mime_type, size_bytes, r2_key, etag, kind, updated_at });
        return { meta: { changes: 1 } };
      }
      return { meta: { changes: 0 } };
    }
    if (q.startsWith('UPDATE cloud_files SET filename = ?, folder = ?, updated_at = ? WHERE id = ? AND user_id = ?')) {
      const [filename, folder, updated_at, id, user_id] = args;
      const row = cloudFiles.get(id);
      if (row && row.user_id === user_id) {
        Object.assign(row, { filename, folder, updated_at });
        return { meta: { changes: 1 } };
      }
      return { meta: { changes: 0 } };
    }
    if (q.startsWith('DELETE FROM cloud_files WHERE id = ? AND user_id = ?')) {
      const row = cloudFiles.get(args[0]);
      if (row && row.user_id === args[1]) {
        cloudFiles.delete(args[0]);
        return { meta: { changes: 1 } };
      }
      return { meta: { changes: 0 } };
    }
    throw new Error('Unhandled SQL run: ' + q);
  }

  function stmtFirst(sql, args) {
    const q = sql.replace(/\s+/g, ' ').trim();
    if (q.includes('FROM users WHERE email = ?')) {
      return [...users.values()].find((u) => u.email === args[0]) || null;
    }
    if (q.includes('FROM user_preferences WHERE user_id = ?')) {
      return userPreferences.get(args[0]) || null;
    }
    if (q.includes('FROM sessions s INNER JOIN users u ON u.id = s.user_id')) {
      const [sessId, now] = args;
      const s = sessions.get(sessId);
      if (!s || s.expires_at <= now) return null;
      return users.get(s.user_id) || null;
    }
    if (q.startsWith('SELECT quota_bytes, used_bytes FROM users WHERE id = ?')) {
      const u = users.get(args[0]);
      return u ? { quota_bytes: u.quota_bytes, used_bytes: u.used_bytes } : null;
    }
    if (q.includes('AS reserved_bytes FROM pending_uploads')) {
      const [userId, now] = args;
      let reserved_bytes = 0;
      for (const p of pendingUploads.values()) {
        if (p.user_id === userId && p.expires_at > now) reserved_bytes += p.expected_bytes;
      }
      return { reserved_bytes };
    }
    if (q.startsWith('SELECT id FROM pending_uploads WHERE user_id = ? AND app_slug = ? AND folder = ? AND LOWER(filename) = LOWER(?) AND expires_at > ? LIMIT 1')) {
      const [userId, appSlug, folder, filename, now] = args;
      const row = [...pendingUploads.values()].find(
        (p) => p.user_id === userId && p.app_slug === appSlug && p.folder === folder &&
          p.filename.toLowerCase() === filename.toLowerCase() && p.expires_at > now
      );
      return row ? { id: row.id } : null;
    }
    if (q.startsWith('SELECT * FROM pending_uploads WHERE id = ? AND user_id = ? AND expires_at > ?')) {
      const row = pendingUploads.get(args[0]);
      return row && row.user_id === args[1] && row.expires_at > args[2] ? row : null;
    }
    if (q.startsWith('SELECT * FROM pending_uploads WHERE id = ? AND user_id = ?')) {
      const row = pendingUploads.get(args[0]);
      return row && row.user_id === args[1] ? row : null;
    }
    if (q.startsWith('SELECT id FROM pending_uploads WHERE id = ? AND user_id = ?')) {
      const row = pendingUploads.get(args[0]);
      return row && row.user_id === args[1] ? { id: row.id } : null;
    }
    if (q.startsWith('SELECT id FROM cloud_files WHERE r2_key = ?')) {
      const row = [...cloudFiles.values()].find((f) => f.r2_key === args[0]);
      return row ? { id: row.id } : null;
    }
    if (q.startsWith('SELECT * FROM cloud_files WHERE id = ? AND user_id = ?')) {
      const row = cloudFiles.get(args[0]);
      return row && row.user_id === args[1] ? row : null;
    }
    if (q.startsWith('SELECT id FROM cloud_files WHERE user_id = ? AND app_slug = ? AND folder = ? AND LOWER(filename) = LOWER(?) AND id != ?')) {
      const [userId, appSlug, folder, filename, excludeId] = args;
      const row = [...cloudFiles.values()].find(
        (f) => f.user_id === userId && f.app_slug === appSlug && f.folder === folder &&
          f.filename.toLowerCase() === filename.toLowerCase() && f.id !== excludeId
      );
      return row ? { id: row.id } : null;
    }
    throw new Error('Unhandled SQL first: ' + q);
  }

  function stmtAll(sql, args) {
    const q = sql.replace(/\s+/g, ' ').trim();
    if (q.startsWith('SELECT * FROM cloud_files WHERE user_id = ? AND app_slug = ? AND folder = ? AND LOWER(filename) = LOWER(?)')) {
      const [userId, appSlug, folder, filename] = args;
      return {
        results: [...cloudFiles.values()].filter(
          (f) => f.user_id === userId && f.app_slug === appSlug && f.folder === folder &&
            f.filename.toLowerCase() === filename.toLowerCase()
        ),
      };
    }
    if (q.startsWith('SELECT filename FROM cloud_files WHERE user_id = ? AND app_slug = ? AND folder = ?')) {
      const [userId, appSlug, folder] = args;
      return {
        results: [...cloudFiles.values()]
          .filter((f) => f.user_id === userId && f.app_slug === appSlug && f.folder === folder)
          .map((f) => ({ filename: f.filename })),
      };
    }
    if (q.startsWith('SELECT id, filename FROM pending_uploads WHERE user_id = ? AND app_slug = ? AND folder = ? AND expires_at > ?')) {
      const [userId, appSlug, folder, now] = args;
      return {
        results: [...pendingUploads.values()]
          .filter((p) => p.user_id === userId && p.app_slug === appSlug && p.folder === folder && p.expires_at > now)
          .map((p) => ({ id: p.id, filename: p.filename })),
      };
    }
    if (q.startsWith('SELECT id, r2_key, r2_upload_id FROM pending_uploads WHERE user_id = ? AND expires_at <= ?')) {
      const [userId, now] = args;
      return {
        results: [...pendingUploads.values()].filter((p) => p.user_id === userId && p.expires_at <= now),
      };
    }
    if (q.startsWith('SELECT * FROM cloud_files WHERE user_id = ?')) {
      let argIdx = 1;
      const userId = args[0];
      let res = [...cloudFiles.values()].filter((f) => f.user_id === userId);
      if (q.includes('AND app_slug = ?')) {
        const appSlug = args[argIdx++];
        res = res.filter((f) => f.app_slug === appSlug);
      }
      if (q.includes('AND folder = ?')) {
        const folderVal = args[argIdx++];
        res = res.filter((f) => f.folder === folderVal);
      }
      if (q.includes('LOWER(filename) LIKE ?')) {
        const rawPat = String(args[argIdx++]);
        // Compile genuine SQL LIKE ... ESCAPE '\' semantics (% -> .*, _ -> ., \x -> literal x)
        let rx = '^';
        for (let i = 0; i < rawPat.length; i++) {
          const ch = rawPat[i];
          if (ch === '\\' && i + 1 < rawPat.length) {
            rx += rawPat[++i].replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
          } else if (ch === '%') {
            rx += '.*';
          } else if (ch === '_') {
            rx += '.';
          } else {
            rx += ch.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
          }
        }
        rx += '$';
        const likeRe = new RegExp(rx, 's');
        res = res.filter((f) => likeRe.test(f.filename.toLowerCase()));
      }
      const offset = Number(args[argIdx] || 0);
      res = res.sort((a, b) => (b.updated_at - a.updated_at) || a.filename.localeCompare(b.filename));
      return { results: res.slice(offset, offset + 501) };
    }
    throw new Error('Unhandled SQL all: ' + q);
  }

  const DB = {
    prepare(sql) {
      let boundArgs = [];
      return {
        _sql: sql,
        _args: () => boundArgs,
        bind(...args) { boundArgs = args; return this; },
        async run() { await Promise.resolve(); return stmtRun(sql, boundArgs); },
        async first() { await Promise.resolve(); return stmtFirst(sql, boundArgs); },
        async all() { await Promise.resolve(); return stmtAll(sql, boundArgs); },
      };
    },
    async batch(stmts) {
      await Promise.resolve();
      const snap = (m) => new Map([...m.entries()].map(([k, v]) => [k, structuredClone(v)]));
      const restore = (dst, src) => { dst.clear(); for (const [k, v] of src.entries()) dst.set(k, v); };
      const uSnap = snap(users), sSnap = snap(sessions), cSnap = snap(cloudFiles), pSnap = snap(pendingUploads);
      try {
        const out = [];
        for (const s of stmts) out.push(await s.run());
        return out;
      } catch (err) {
        restore(users, uSnap);
        restore(sessions, sSnap);
        restore(cloudFiles, cSnap);
        restore(pendingUploads, pSnap);
        throw err;
      }
    },
  };

  const CLOUD_BUCKET = {
    async createMultipartUpload(key, opts) {
      const uploadId = `r2-${r2Multipart.size + 1}`;
      r2Multipart.set(`${key}::${uploadId}`, { key, opts, parts: new Map() });
      return { uploadId };
    },
    resumeMultipartUpload(key, uploadId) {
      const rec = r2Multipart.get(`${key}::${uploadId}`);
      return {
        async uploadPart(partNumber, buf) {
          await new Promise((r) => setTimeout(r, 2));
          const etag = `etag-p${partNumber}-${buf.byteLength}`;
          if (rec) rec.parts.set(partNumber, { bytes: new Uint8Array(buf), etag });
          return { partNumber, etag };
        },
        async complete(parts) {
          await new Promise((r) => setTimeout(r, 2));
          if (!rec) throw new Error('Multipart upload session missing in R2');
          const sorted = parts.slice().sort((a, b) => a.partNumber - b.partNumber);
          if (sorted.length > 1) {
            for (const p of sorted.slice(0, -1)) {
              const entry = rec.parts.get(p.partNumber);
              if (entry && entry.bytes.byteLength < 5 * 1024 * 1024) {
                throw new Error('EntityTooSmall: Proposed upload part is smaller than 5 MiB minimum');
              }
            }
          }
          const chunks = sorted
            .map((p) => {
              const entry = rec.parts.get(p.partNumber);
              if (!entry || entry.etag !== p.etag) {
                throw new Error(`Invalid part or etag for part ${p.partNumber}`);
              }
              return entry.bytes;
            });
          const total = chunks.reduce((s, c) => s + c.byteLength, 0);
          const merged = new Uint8Array(total);
          let off = 0;
          for (const c of chunks) { merged.set(c, off); off += c.byteLength; }
          const etag = `etag-obj-${total}`;
          r2Objects.set(key, { bytes: merged, etag, size: total, httpMetadata: rec.opts?.httpMetadata || {} });
          r2Multipart.delete(`${key}::${uploadId}`);
          return { etag };
        },
        async abort() {
          r2Multipart.delete(`${key}::${uploadId}`);
        },
      };
    },
    async get(key) {
      const obj = r2Objects.get(key);
      if (!obj) return null;
      return {
        body: new Blob([obj.bytes]).stream(),
      };
    },
    async delete(key) {
      r2Objects.delete(key);
    },
  };

  return {
    DB,
    CLOUD_BUCKET,
    _users: users,
    _sessions: sessions,
    _cloudFiles: cloudFiles,
    _pendingUploads: pendingUploads,
    _r2Objects: r2Objects,
    _r2Multipart: r2Multipart,
  };
}

function callRoute(handler, env, pathUrl, opts = {}) {
  const url = `https://tools.widifirmaan.web.id${pathUrl}`;
  const req = new Request(url, {
    method: opts.method || 'GET',
    headers: {
      Origin: opts.origin ?? 'https://tools.widifirmaan.web.id',
      ...(opts.cookie ? { Cookie: opts.cookie } : {}),
      ...(opts.headers || {}),
    },
    body: opts.body,
  });
  const segments = pathUrl.split('?')[0].replace(/^\/api\/(?:auth|cloud)\/?/, '').split('/').filter(Boolean);
  return handler({ request: req, env, params: { route: segments } });
}

function extractCookie(res) {
  const raw = res.headers.get('Set-Cookie');
  if (!raw) return '';
  return raw.split(';')[0];
}

describe('Backend Auth & Cloud Routes Integration', () => {
  let env;

  beforeEach(() => {
    env = createMemoryCloudEnv();
  });

  it('registers, logs in, reads session (/me), and logs out cleanly', async () => {
    // Reject bad email / password
    const badReg = await callRoute(authHandler, env, '/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'bad', password: 'short' }),
    });
    assert.equal(badReg.status, 400);

    // Register user
    const regRes = await callRoute(authHandler, env, '/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'Alice@Example.com', password: 'Password123!', displayName: 'Alice' }),
    });
    assert.equal(regRes.status, 201);
    const cookie = extractCookie(regRes);
    assert.ok(cookie.startsWith('craft_session='));

    // Duplicate register returns 409
    const dupRes = await callRoute(authHandler, env, '/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'alice@example.com', password: 'Password123!' }),
    });
    assert.equal(dupRes.status, 409);

    // Wrong login password returns 401
    const badLogin = await callRoute(authHandler, env, '/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'alice@example.com', password: 'WrongPassword' }),
    });
    assert.equal(badLogin.status, 401);

    // Authenticated /me returns user
    const meRes = await callRoute(authHandler, env, '/api/auth/me', { cookie });
    const meData = await meRes.json();
    assert.equal(meData.user.email, 'alice@example.com');
    assert.equal(meData.user.displayName, 'Alice');

    // Logout clears session
    const outRes = await callRoute(authHandler, env, '/api/auth/logout', { method: 'POST', cookie });
    assert.equal(outRes.status, 200);
    const meAfter = await callRoute(authHandler, env, '/api/auth/me', { cookie });
    assert.equal((await meAfter.json()).user, null);
  });

  it('completes full multipart upload, download, conflict handling, rename, cross-user isolation, and delete', async () => {
    // Unauthenticated blocked
    assert.equal((await callRoute(cloudHandler, env, '/api/cloud/files')).status, 401);

    // Register User A and User B
    const regA = await callRoute(authHandler, env, '/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'usera@test.com', password: 'Password123!' }),
    });
    const cookieA = extractCookie(regA);

    const regB = await callRoute(authHandler, env, '/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'userb@test.com', password: 'Password123!' }),
    });
    const cookieB = extractCookie(regB);

    // Cross-origin blocked (403)
    const csrfRes = await callRoute(cloudHandler, env, '/api/cloud/files/multipart/init', {
      method: 'POST',
      cookie: cookieA,
      origin: 'https://evil.attacker',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ appSlug: 'wordcraft', filename: 'x.docx', sizeBytes: 5 }),
    });
    assert.equal(csrfRes.status, 403);

    // Upload a 5 MiB + 4-byte file in 2 real multipart parts, enforcing R2's 5 MiB non-final part rule
    const part1 = new Uint8Array(5 * 1024 * 1024);
    part1.fill(0x2a);
    part1[0] = 1;
    part1[part1.length - 1] = 6;
    const part2 = new Uint8Array([7, 8, 9, 10]);
    const totalExpected = part1.byteLength + part2.byteLength;

    const initRes = await callRoute(cloudHandler, env, '/api/cloud/files/multipart/init', {
      method: 'POST',
      cookie: cookieA,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        appSlug: 'wordcraft',
        filename: 'Laporan Uji.docx',
        mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        sizeBytes: totalExpected,
        conflictMode: 'keep_both',
      }),
    });
    assert.equal(initRes.status, 201);
    const { uploadId } = await initRes.json();

    const p1Res = await callRoute(cloudHandler, env, `/api/cloud/files/multipart/${uploadId}/part?partNumber=1`, {
      method: 'PUT',
      cookie: cookieA,
      body: part1,
    });
    assert.equal(p1Res.status, 200);

    const p2Res = await callRoute(cloudHandler, env, `/api/cloud/files/multipart/${uploadId}/part?partNumber=2`, {
      method: 'PUT',
      cookie: cookieA,
      body: part2,
    });
    assert.equal(p2Res.status, 200);

    const compRes = await callRoute(cloudHandler, env, '/api/cloud/files/multipart/complete', {
      method: 'POST',
      cookie: cookieA,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ uploadId, conflictMode: 'keep_both' }),
    });
    assert.equal(compRes.status, 201);
    const compJson = await compRes.json();
    assert.equal(compJson.file.filename, 'Laporan Uji.docx');
    assert.equal(compJson.quota.usedBytes, totalExpected);

    // Verify exact byte content via GET /content, HEAD /content, and ?inline=1
    const headContentRes = await callRoute(cloudHandler, env, `/api/cloud/files/${compJson.file.id}/content`, {
      method: 'HEAD',
      cookie: cookieA,
    });
    assert.equal(headContentRes.status, 200);
    assert.equal(headContentRes.headers.get('Cross-Origin-Resource-Policy'), 'same-origin');
    assert.equal(headContentRes.headers.get('X-Frame-Options'), 'DENY');
    assert.equal(headContentRes.headers.get('Content-Length'), String(totalExpected));
    assert.equal(await headContentRes.text(), '');

    const contentRes = await callRoute(cloudHandler, env, `/api/cloud/files/${compJson.file.id}/content`, {
      cookie: cookieA,
    });
    assert.equal(contentRes.status, 200);
    assert.ok(contentRes.headers.get('Content-Disposition').startsWith('attachment;'));
    const downloaded = new Uint8Array(await contentRes.arrayBuffer());
    assert.equal(downloaded.byteLength, totalExpected);
    assert.equal(downloaded[0], 1);
    assert.equal(downloaded[part1.length - 1], 6);
    assert.deepEqual(downloaded.slice(part1.length), part2);

    const inlineRes = await callRoute(cloudHandler, env, `/api/cloud/files/${compJson.file.id}/content?inline=1`, {
      cookie: cookieA,
    });
    assert.equal(inlineRes.status, 200);
    assert.ok(inlineRes.headers.get('Content-Disposition').startsWith('inline;'));

    // Conflict mode 'error' rejects second same filename with 409
    const dupInit = await callRoute(cloudHandler, env, '/api/cloud/files/multipart/init', {
      method: 'POST',
      cookie: cookieA,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ appSlug: 'wordcraft', filename: 'Laporan Uji.docx', sizeBytes: 5, conflictMode: 'error' }),
    });
    assert.equal(dupInit.status, 409);

    // Conflict mode 'replace' near 512 MiB quota ACTUALLY completes replacement instead of hitting 413
    const userARec = [...env._users.values()].find((u) => u.email === 'usera@test.com');
    const existingA = env._cloudFiles.get(compJson.file.id);
    const origExistingSize = existingA.size_bytes;
    existingA.size_bytes = 512 * 1024 * 1024 - 2;
    userARec.used_bytes = 512 * 1024 * 1024 - 2;
    const keepBothOverRes = await callRoute(cloudHandler, env, '/api/cloud/files/multipart/init', {
      method: 'POST',
      cookie: cookieA,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ appSlug: 'wordcraft', filename: 'Laporan Uji.docx', sizeBytes: 8, conflictMode: 'keep_both' }),
    });
    assert.equal(keepBothOverRes.status, 413);

    const replaceNearQuotaRes = await callRoute(cloudHandler, env, '/api/cloud/files/multipart/init', {
      method: 'POST',
      cookie: cookieA,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ appSlug: 'wordcraft', filename: 'Laporan Uji.docx', sizeBytes: 8, conflictMode: 'replace' }),
    });
    assert.equal(replaceNearQuotaRes.status, 201);
    const { uploadId: repUploadId } = await replaceNearQuotaRes.json();
    const repPartRes = await callRoute(cloudHandler, env, `/api/cloud/files/multipart/${repUploadId}/part?partNumber=1`, {
      method: 'PUT',
      cookie: cookieA,
      body: new Uint8Array(8).fill(0x5a),
    });
    assert.equal(repPartRes.status, 200);
    const repCompRes = await callRoute(cloudHandler, env, '/api/cloud/files/multipart/complete', {
      method: 'POST',
      cookie: cookieA,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ uploadId: repUploadId, conflictMode: 'replace' }),
    });
    assert.equal(repCompRes.status, 200);
    const repCompJson = await repCompRes.json();
    assert.equal(repCompJson.replaced, true);
    assert.equal(repCompJson.quota.usedBytes, 8);
    assert.ok(origExistingSize > 0);

    // User B cannot access, rename, or delete User A's file (strict 404 isolation)
    assert.equal((await callRoute(cloudHandler, env, `/api/cloud/files/${compJson.file.id}/content`, { cookie: cookieB })).status, 404);
    assert.equal(
      (await callRoute(cloudHandler, env, `/api/cloud/files/${compJson.file.id}`, {
        method: 'PATCH',
        cookie: cookieB,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ filename: 'hijack.docx' }),
      })).status,
      404
    );
    assert.equal((await callRoute(cloudHandler, env, `/api/cloud/files/${compJson.file.id}`, { method: 'DELETE', cookie: cookieB })).status, 404);

    // Quota overflow rejected with 413
    const overQuota = await callRoute(cloudHandler, env, '/api/cloud/files/multipart/init', {
      method: 'POST',
      cookie: cookieA,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ appSlug: 'wordcraft', filename: 'huge.bin', sizeBytes: 600 * 1024 * 1024 }),
    });
    assert.equal(overQuota.status, 413);

    // User A renames and deletes cleanly, releasing quota
    const patchRes = await callRoute(cloudHandler, env, `/api/cloud/files/${compJson.file.id}`, {
      method: 'PATCH',
      cookie: cookieA,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ filename: 'Renamed.docx' }),
    });
    assert.equal(patchRes.status, 200);
    assert.equal((await patchRes.json()).file.filename, 'Renamed.docx');

    const delRes = await callRoute(cloudHandler, env, `/api/cloud/files/${compJson.file.id}`, {
      method: 'DELETE',
      cookie: cookieA,
    });
    assert.equal(delRes.status, 200);
    assert.equal((await delRes.json()).quota.usedBytes, 0);
  });

  it('rejects expired sessions, lazily cleans expired pending uploads, escapes SQL LIKE search wildcards & validates multipart errors', async () => {
    const reg = await callRoute(authHandler, env, '/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'edge@test.com', password: 'Password123!' }),
    });
    const cookie = extractCookie(reg);

    // Multipart input validation error cases & unknown endpoints
    assert.equal((await callRoute(authHandler, env, '/api/auth/unknown', { method: 'GET' })).status, 404);
    assert.equal((await callRoute(cloudHandler, env, '/api/cloud/unknown', { method: 'GET', cookie })).status, 404);
    assert.equal(
      (await callRoute(cloudHandler, env, '/api/cloud/files/multipart/init', {
        method: 'POST',
        cookie,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ appSlug: 'wordcraft', filename: 'zero.txt', sizeBytes: 0 }),
      })).status,
      400
    );

    const init = await callRoute(cloudHandler, env, '/api/cloud/files/multipart/init', {
      method: 'POST',
      cookie,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ appSlug: 'wordcraft', filename: 'percent_100%_test.txt', sizeBytes: 4 }),
    });
    const { uploadId } = await init.json();

    assert.equal(
      (await callRoute(cloudHandler, env, `/api/cloud/files/multipart/${uploadId}/part?partNumber=0`, {
        method: 'PUT',
        cookie,
        body: new Uint8Array([1, 2]),
      })).status,
      400
    );
    assert.equal(
      (await callRoute(cloudHandler, env, `/api/cloud/files/multipart/${uploadId}/part?partNumber=1`, {
        method: 'PUT',
        cookie,
        body: new Uint8Array([1, 2, 3, 4, 5]),
      })).status,
      413
    );
    assert.equal(
      (await callRoute(cloudHandler, env, '/api/cloud/files/multipart/complete', {
        method: 'POST',
        cookie,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ uploadId, conflictMode: 'keep_both' }),
      })).status,
      400
    );

    // Upload part 1 (2 of 4 bytes), assert incomplete complete -> 400, then backdate expires_at to test lazy cleanup
    await callRoute(cloudHandler, env, `/api/cloud/files/multipart/${uploadId}/part?partNumber=1`, {
      method: 'PUT',
      cookie,
      body: new Uint8Array([1, 2]),
    });
    assert.equal(
      (await callRoute(cloudHandler, env, '/api/cloud/files/multipart/complete', {
        method: 'POST',
        cookie,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ uploadId }),
      })).status,
      400
    );
    env._pendingUploads.get(uploadId).expires_at = Math.floor(Date.now() / 1000) - 60;
    const listAfterExpiry = await callRoute(cloudHandler, env, '/api/cloud/files', { cookie });
    assert.equal(listAfterExpiry.status, 200);
    const listData = await listAfterExpiry.json();
    assert.equal(listData.quota.reservedBytes, 0);
    assert.equal(env._pendingUploads.size, 0);
    assert.equal(env._r2Multipart.size, 0);

    // Complete two uploads with wildcard names ('100%_a.txt' and '100XY_a.txt'), test PATCH rename 409, folder move, and literal % search
    const uploadSmall = async (name) => {
      const rInit = await callRoute(cloudHandler, env, '/api/cloud/files/multipart/init', {
        method: 'POST',
        cookie,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ appSlug: 'wordcraft', filename: name, sizeBytes: 3 }),
      });
      const { uploadId: uid } = await rInit.json();
      await callRoute(cloudHandler, env, `/api/cloud/files/multipart/${uid}/part?partNumber=1`, {
        method: 'PUT',
        cookie,
        body: new Uint8Array([65, 66, 67]),
      });
      return await (
        await callRoute(cloudHandler, env, '/api/cloud/files/multipart/complete', {
          method: 'POST',
          cookie,
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ uploadId: uid, conflictMode: 'keep_both' }),
        })
      ).json();
    };
    const fileA = await uploadSmall('100%_report.txt');
    const fileB = await uploadSmall('100XY_report.txt');

    const patchCollision = await callRoute(cloudHandler, env, `/api/cloud/files/${fileB.file.id}`, {
      method: 'PATCH',
      cookie,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ filename: '100%_report.txt' }),
    });
    assert.equal(patchCollision.status, 409);

    const patchMove = await callRoute(cloudHandler, env, `/api/cloud/files/${fileB.file.id}`, {
      method: 'PATCH',
      cookie,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ folder: '/archives/2026' }),
    });
    assert.equal(patchMove.status, 200);
    assert.equal((await patchMove.json()).file.folder, '/archives/2026');

    const searchLiteral = await (
      await callRoute(cloudHandler, env, '/api/cloud/files?app=wordcraft&search=100%25_', { cookie })
    ).json();
    assert.equal(searchLiteral.files.length, 1);
    assert.equal(searchLiteral.files[0].id, fileA.file.id);

    // Expire all sessions for edge@test.com -> /me returns null & /api/cloud/files returns 401
    for (const s of env._sessions.values()) s.expires_at = Math.floor(Date.now() / 1000) - 5;
    const meExpired = await (await callRoute(authHandler, env, '/api/auth/me', { cookie })).json();
    assert.equal(meExpired.authenticated, false);
    assert.equal(meExpired.user, null);
    assert.equal((await callRoute(cloudHandler, env, '/api/cloud/files', { cookie })).status, 401);
  });

  it('enforces replace quota/R2 consistency, inline XSS sandbox headers, CSRF rejection across methods, and auth/part edge guards', async () => {
    const env = createMemoryCloudEnv();
    // Control chars in displayName are sanitized on /register
    const reg = await callRoute(authHandler, env, '/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'sec@test.com', password: 'Password123!', displayName: 'Widi\x00\r\nTester' }),
    });
    assert.equal(reg.status, 201);
    const regJson = await reg.json();
    assert.equal(regJson.user.displayName, 'WidiTester');
    const cookie = extractCookie(reg);

    // Password > 256 bytes rejected with 400 on /login before hashing
    const longPwdRes = await callRoute(authHandler, env, '/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'sec@test.com', password: 'x'.repeat(257) }),
    });
    assert.equal(longPwdRes.status, 400);

    // Invalid ?app= filter -> 400; empty abort uploadId -> 400; partNumber > 10000 -> 400
    assert.equal((await callRoute(cloudHandler, env, '/api/cloud/files?app=invalidapp', { cookie })).status, 400);
    assert.equal(
      (await callRoute(cloudHandler, env, '/api/cloud/files/multipart/abort', {
        method: 'POST',
        cookie,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ uploadId: '   ' }),
      })).status,
      400
    );

    const initA = await callRoute(cloudHandler, env, '/api/cloud/files/multipart/init', {
      method: 'POST',
      cookie,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        appSlug: 'vectorcraft',
        filename: 'payload.svg',
        mimeType: 'image/svg+xml; charset=utf-8',
        sizeBytes: 12,
        conflictMode: 'replace',
      }),
    });
    assert.equal(initA.status, 201);
    const { uploadId: uA } = await initA.json();

    assert.equal(
      (await callRoute(cloudHandler, env, `/api/cloud/files/multipart/${uA}/part?partNumber=10001`, {
        method: 'PUT',
        cookie,
        body: new Uint8Array([1, 2]),
      })).status,
      400
    );
    // Upload part 1 twice -> second overwrite replaces part 1 cleanly without double-counting size
    await callRoute(cloudHandler, env, `/api/cloud/files/multipart/${uA}/part?partNumber=1`, {
      method: 'PUT',
      cookie,
      body: Buffer.from('<svg>WRONG</'),
    });
    const svgV1 = Buffer.from('<svg></svg>!');
    await callRoute(cloudHandler, env, `/api/cloud/files/multipart/${uA}/part?partNumber=1`, {
      method: 'PUT',
      cookie,
      body: svgV1,
    });
    const doneA = await (
      await callRoute(cloudHandler, env, '/api/cloud/files/multipart/complete', {
        method: 'POST',
        cookie,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ uploadId: uA, conflictMode: 'replace' }),
      })
    ).json();
    assert.equal(doneA.file.sizeBytes, 12);
    assert.equal(doneA.quota.usedBytes, 12);

    // Requesting ?inline=1 for active scriptable type (image/svg+xml) MUST force attachment + CSP sandbox
    const inlineSvgRes = await callRoute(cloudHandler, env, `/api/cloud/files/${doneA.file.id}/content?inline=1`, { cookie });
    assert.equal(inlineSvgRes.status, 200);
    assert.match(inlineSvgRes.headers.get('Content-Disposition') || '', /^attachment;/i);
    assert.equal(inlineSvgRes.headers.get('Content-Security-Policy'), "sandbox; default-src 'none'");

    // Replace same filename (smaller payload -> 5 bytes) & verify old R2 object cleaned and quota adjusted
    const r2KeysBeforeReplace = [...env._r2Objects.keys()];
    assert.equal(r2KeysBeforeReplace.length, 1);

    const initB = await callRoute(cloudHandler, env, '/api/cloud/files/multipart/init', {
      method: 'POST',
      cookie,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        appSlug: 'vectorcraft',
        filename: 'payload.svg',
        mimeType: 'image/png',
        sizeBytes: 5,
        conflictMode: 'replace',
      }),
    });
    const { uploadId: uB } = await initB.json();
    await callRoute(cloudHandler, env, `/api/cloud/files/multipart/${uB}/part?partNumber=1`, {
      method: 'PUT',
      cookie,
      body: new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d]),
    });
    const doneB = await (
      await callRoute(cloudHandler, env, '/api/cloud/files/multipart/complete', {
        method: 'POST',
        cookie,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ uploadId: uB, conflictMode: 'replace' }),
      })
    ).json();
    assert.equal(doneB.replaced, true);
    assert.equal(doneB.file.sizeBytes, 5);
    assert.equal(doneB.quota.usedBytes, 5);
    assert.equal(env._r2Objects.size, 1);
    assert.equal(env._r2Objects.has(r2KeysBeforeReplace[0]), false);

    // Non-scriptable image/png with ?inline=1 IS allowed inline and carries CSP sandbox
    const inlinePngRes = await callRoute(cloudHandler, env, `/api/cloud/files/${doneB.file.id}/content?inline=1`, { cookie });
    assert.equal(inlinePngRes.status, 200);
    assert.match(inlinePngRes.headers.get('Content-Disposition') || '', /^inline;/i);
    assert.equal(inlinePngRes.headers.get('Content-Security-Policy'), "sandbox; default-src 'none'");

    // Direct CSRF handler check with missing headers vs cross-site vs matching origin
    const rawMissingReq = new Request('https://tools.widifirmaan.web.id/api/cloud/files/multipart/init', {
      method: 'POST',
      headers: { Cookie: cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({ appSlug: 'vectorcraft', filename: 'x.txt', sizeBytes: 2 }),
    });
    assert.equal((await cloudHandler({ request: rawMissingReq, env })).status, 403);

    const crossSiteDelete = new Request(`https://tools.widifirmaan.web.id/api/cloud/files/${doneB.file.id}`, {
      method: 'DELETE',
      headers: { Cookie: cookie, 'Sec-Fetch-Site': 'cross-site' },
    });
    assert.equal((await cloudHandler({ request: crossSiteDelete, env })).status, 403);

    // Deleted file returns 404 on content download
    const delRes = await callRoute(cloudHandler, env, `/api/cloud/files/${doneB.file.id}`, { method: 'DELETE', cookie });
    assert.equal(delRes.status, 200);
    assert.equal((await callRoute(cloudHandler, env, `/api/cloud/files/${doneB.file.id}/content`, { cookie })).status, 404);
  });

  it('enforces atomic concurrent complete/quota/CAS guards, R2 5 MiB multi-part floor, HEAD /me, ?folder=, and missing R2 404', async () => {
    const reg = await callRoute(authHandler, env, '/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'race@test.com', password: 'Password123!' }),
    });
    const cookie = extractCookie(reg);

    // HEAD /api/auth/me + malformed JSON 400
    const headMe = await callRoute(authHandler, env, '/api/auth/me', { method: 'HEAD', cookie });
    assert.equal(headMe.status, 200);
    assert.equal(headMe.headers.get('Cross-Origin-Resource-Policy'), 'same-origin');
    assert.equal(await headMe.text(), '');
    assert.equal(
      (await callRoute(authHandler, env, '/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{invalid-json',
      })).status,
      400
    );

    // Reject multi-part upload whose non-final part is below 5 MiB
    const smallMultiInit = await (
      await callRoute(cloudHandler, env, '/api/cloud/files/multipart/init', {
        method: 'POST',
        cookie,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ appSlug: 'wordcraft', filename: 'too_small.bin', sizeBytes: 10 }),
      })
    ).json();
    await callRoute(cloudHandler, env, `/api/cloud/files/multipart/${smallMultiInit.uploadId}/part?partNumber=1`, {
      method: 'PUT',
      cookie,
      body: new Uint8Array([1, 2, 3, 4, 5, 6]),
    });
    await callRoute(cloudHandler, env, `/api/cloud/files/multipart/${smallMultiInit.uploadId}/part?partNumber=2`, {
      method: 'PUT',
      cookie,
      body: new Uint8Array([7, 8, 9, 10]),
    });
    assert.equal(
      (await callRoute(cloudHandler, env, '/api/cloud/files/multipart/complete', {
        method: 'POST',
        cookie,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ uploadId: smallMultiInit.uploadId }),
      })).status,
      400
    );
    await callRoute(cloudHandler, env, '/api/cloud/files/multipart/abort', {
      method: 'POST',
      cookie,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ uploadId: smallMultiInit.uploadId }),
    });

    // Concurrent PUT /part with CAS keeps both part 1 (5 MiB) & part 2 (4B), and concurrent complete keeps Request A's R2 object
    const bigP1 = new Uint8Array(5 * 1024 * 1024);
    const bigP2 = new Uint8Array([1, 2, 3, 4]);
    const concInit = await (
      await callRoute(cloudHandler, env, '/api/cloud/files/multipart/init', {
        method: 'POST',
        cookie,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          appSlug: 'wordcraft',
          filename: 'race_doc.docx',
          folder: '/archives/2026',
          sizeBytes: bigP1.byteLength + bigP2.byteLength,
        }),
      })
    ).json();
    const [rP1, rP2] = await Promise.all([
      callRoute(cloudHandler, env, `/api/cloud/files/multipart/${concInit.uploadId}/part?partNumber=1`, {
        method: 'PUT',
        cookie,
        body: bigP1,
      }),
      callRoute(cloudHandler, env, `/api/cloud/files/multipart/${concInit.uploadId}/part?partNumber=2`, {
        method: 'PUT',
        cookie,
        body: bigP2,
      }),
    ]);
    assert.equal(rP1.status, 200);
    assert.equal(rP2.status, 200);

    const [c1, c2] = await Promise.all([
      callRoute(cloudHandler, env, '/api/cloud/files/multipart/complete', {
        method: 'POST',
        cookie,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ uploadId: concInit.uploadId, conflictMode: 'keep_both' }),
      }),
      callRoute(cloudHandler, env, '/api/cloud/files/multipart/complete', {
        method: 'POST',
        cookie,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ uploadId: concInit.uploadId, conflictMode: 'keep_both' }),
      }),
    ]);
    const statuses = [c1.status, c2.status].sort((a, b) => a - b);
    assert.deepEqual(statuses, [201, 404]);
    assert.equal(env._r2Objects.size, 1, 'Loser concurrent complete MUST NOT delete winner R2 object!');

    // ?folder= filtering isolates /archives/2026 vs /
    const inArchive = await (await callRoute(cloudHandler, env, '/api/cloud/files?folder=/archives/2026', { cookie })).json();
    const inRoot = await (await callRoute(cloudHandler, env, '/api/cloud/files?folder=/', { cookie })).json();
    assert.equal(inArchive.files.length, 1);
    assert.equal(inRoot.files.length, 0);

    // Concurrent keep_both inits assign (2) and (3) cleanly instead of duplicating (2)
    const [k1, k2] = await Promise.all([
      callRoute(cloudHandler, env, '/api/cloud/files/multipart/init', {
        method: 'POST',
        cookie,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          appSlug: 'wordcraft',
          filename: 'race_doc.docx',
          folder: '/archives/2026',
          sizeBytes: 3,
          conflictMode: 'keep_both',
        }),
      }),
      callRoute(cloudHandler, env, '/api/cloud/files/multipart/init', {
        method: 'POST',
        cookie,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          appSlug: 'wordcraft',
          filename: 'race_doc.docx',
          folder: '/archives/2026',
          sizeBytes: 3,
          conflictMode: 'keep_both',
        }),
      }),
    ]);
    const kNames = [(await k1.json()).filename, (await k2.json()).filename].sort();
    assert.deepEqual(kNames, ['race_doc (2).docx', 'race_doc (3).docx']);

    // Missing R2 object returns 404 rather than 500
    const soleFile = inArchive.files[0];
    env._r2Objects.clear();
    assert.equal((await callRoute(cloudHandler, env, `/api/cloud/files/${soleFile.id}/content`, { cookie })).status, 404);

    // JSON primitives (null, []) must return 400 rather than 500 TypeError across Auth & Cloud routes
    for (const [handler, url] of [
      [authHandler, '/api/auth/login'],
      [authHandler, '/api/auth/register'],
      [cloudHandler, '/api/cloud/files/multipart/init'],
      [cloudHandler, '/api/cloud/files/multipart/complete'],
      [cloudHandler, '/api/cloud/files/multipart/abort'],
      [cloudHandler, `/api/cloud/files/${soleFile.id}`],
    ]) {
      const m = url === `/api/cloud/files/${soleFile.id}` ? 'PATCH' : 'POST';
      for (const rawJson of ['null', '[]']) {
        const res = await callRoute(handler, env, url, {
          method: m,
          cookie,
          headers: { 'Content-Type': 'application/json' },
          body: rawJson,
        });
        assert.equal(res.status, 400, `Expected 400 for ${rawJson} on ${m} ${url}, got ${res.status}`);
      }
    }

    // PATCH with blank/whitespace/dots/non-string filename must return 400 instead of silently renaming to untitled.bin
    for (const badName of ['   ', '...', 12345, null]) {
      const badPatch = await callRoute(cloudHandler, env, `/api/cloud/files/${soleFile.id}`, {
        method: 'PATCH',
        cookie,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ filename: badName }),
      });
      assert.equal(badPatch.status, 400, `Expected 400 PATCH for filename=${JSON.stringify(badName)}`);
    }

    // Concurrent keep_both inits even BEFORE any file exists in folder -> still assign distinct filenames via pending_uploads
    const [fresh1, fresh2] = await Promise.all([
      callRoute(cloudHandler, env, '/api/cloud/files/multipart/init', {
        method: 'POST',
        cookie,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ appSlug: 'gridcraft', filename: 'fresh.xlsx', sizeBytes: 3, conflictMode: 'keep_both' }),
      }),
      callRoute(cloudHandler, env, '/api/cloud/files/multipart/init', {
        method: 'POST',
        cookie,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ appSlug: 'gridcraft', filename: 'fresh.xlsx', sizeBytes: 3, conflictMode: 'keep_both' }),
      }),
    ]);
    const freshNames = [(await fresh1.json()).filename, (await fresh2.json()).filename].sort();
    assert.deepEqual(freshNames, ['fresh (2).xlsx', 'fresh.xlsx']);

    // Unauthenticated logout returns Max-Age=0, and ?inline=1 forces attachment on text/html & application/javascript
    const outUnauth = await callRoute(authHandler, env, '/api/auth/logout', { method: 'POST' });
    assert.equal(outUnauth.status, 200);
    assert.match(outUnauth.headers.get('Set-Cookie') || '', /Max-Age=0/);
    const htmlInit = await (
      await callRoute(cloudHandler, env, '/api/cloud/files/multipart/init', {
        method: 'POST',
        cookie,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ appSlug: 'general', filename: 'page.html', mimeType: 'text/html', sizeBytes: 13 }),
      })
    ).json();
    await callRoute(cloudHandler, env, `/api/cloud/files/multipart/${htmlInit.uploadId}/part?partNumber=1`, {
      method: 'PUT',
      cookie,
      body: Buffer.from('<h1>Hi</h1>!!'),
    });
    const htmlDone = await (
      await callRoute(cloudHandler, env, '/api/cloud/files/multipart/complete', {
        method: 'POST',
        cookie,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ uploadId: htmlInit.uploadId, conflictMode: 'replace' }),
      })
    ).json();
    const headHtmlInline = await callRoute(cloudHandler, env, `/api/cloud/files/${htmlDone.file.id}/content?inline=1`, {
      method: 'HEAD',
      cookie,
    });
    assert.equal(headHtmlInline.status, 200);
    assert.match(headHtmlInline.headers.get('Content-Disposition') || '', /^attachment;/i);
    assert.equal(headHtmlInline.headers.get('Content-Security-Policy'), "sandbox; default-src 'none'");
  });

  it('rejects multipart parts larger than the 16 MiB per-request limit', async () => {
    const reg = await callRoute(authHandler, env, '/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'chunklimit@test.com', password: 'Password123!' }),
    });
    const cookie = extractCookie(reg);
    const init = await callRoute(cloudHandler, env, '/api/cloud/files/multipart/init', {
      method: 'POST',
      cookie,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ appSlug: 'wordcraft', filename: 'too_large_chunk.bin', sizeBytes: 16 * 1024 * 1024 + 1 }),
    });
    assert.equal(init.status, 201);
    const { uploadId } = await init.json();

    const oversized = new Uint8Array(16 * 1024 * 1024 + 1);
    const partRes = await callRoute(cloudHandler, env, `/api/cloud/files/multipart/${uploadId}/part?partNumber=1`, {
      method: 'PUT',
      cookie,
      body: oversized,
    });
    assert.equal(partRes.status, 413);

    await callRoute(cloudHandler, env, '/api/cloud/files/multipart/abort', {
      method: 'POST',
      cookie,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ uploadId }),
    });
  });

  it('lists files with pagination/hasMore, enforces unknown file 404s, and validates PATCH/DELETE edge cases', async () => {
    const reg = await callRoute(authHandler, env, '/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'paging@test.com', password: 'Password123!' }),
    });
    const cookie = extractCookie(reg);

    // Seed 501 small files via direct DB insert to exercise pagination deterministically.
    const userId = [...env._users.values()].find((u) => u.email === 'paging@test.com').id;
    const now = Math.floor(Date.now() / 1000);
    for (let i = 0; i < 501; i++) {
      const id = `file-${String(i).padStart(4, '0')}`;
      env._cloudFiles.set(id, {
        id,
        user_id: userId,
        app_slug: 'wordcraft',
        filename: `doc-${String(i).padStart(4, '0')}.txt`,
        folder: '/',
        mime_type: 'text/plain',
        size_bytes: 10,
        r2_key: `r2/${id}`,
        etag: 'etag',
        kind: 'document',
        created_at: now - i,
        updated_at: now - i,
      });
    }

    const page0 = await (await callRoute(cloudHandler, env, '/api/cloud/files?offset=0', { cookie })).json();
    assert.equal(page0.files.length, 500);
    assert.equal(page0.hasMore, true);

    const page1 = await (await callRoute(cloudHandler, env, '/api/cloud/files?offset=500', { cookie })).json();
    assert.equal(page1.files.length, 1);
    assert.equal(page1.hasMore, false);

    // Unknown file operations return 404 (not 500 / not leaking).
    assert.equal((await callRoute(cloudHandler, env, '/api/cloud/files/no-such-id/content', { cookie })).status, 404);
    assert.equal((await callRoute(cloudHandler, env, '/api/cloud/files/no-such-id/content', { method: 'HEAD', cookie })).status, 404);
    assert.equal((await callRoute(cloudHandler, env, '/api/cloud/files/no-such-id', { method: 'DELETE', cookie })).status, 404);
    assert.equal(
      (await callRoute(cloudHandler, env, '/api/cloud/files/no-such-id', {
        method: 'PATCH',
        cookie,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ filename: 'x.txt' }),
      })).status,
      404
    );

    // Invalid app filter returns 400.
    assert.equal((await callRoute(cloudHandler, env, '/api/cloud/files?app=not-a-real-app', { cookie })).status, 400);

    // Folder filter isolates results.
    env._cloudFiles.get('file-0000').folder = '/reports';
    const inReports = await (await callRoute(cloudHandler, env, '/api/cloud/files?folder=/reports', { cookie })).json();
    assert.equal(inReports.files.length, 1);
    assert.equal(inReports.files[0].folder, '/reports');
    const inRoot = await (await callRoute(cloudHandler, env, '/api/cloud/files?folder=/', { cookie })).json();
    assert.equal(inRoot.files.some((f) => f.id === 'file-0000'), false);
  });

  it('persists per-account SpringBoard icon order & dock pins in user_preferences cleanly', async () => {
    // Unauthenticated requests are rejected with 401.
    const unauth = await callRoute(authHandler, env, '/api/auth/preferences');
    assert.equal(unauth.status, 401);

    const regA = await callRoute(authHandler, env, '/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'sb-a@test.com', password: 'Password123!' }),
    });
    const cookieA = extractCookie(regA);

    const regB = await callRoute(authHandler, env, '/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'sb-b@test.com', password: 'Password123!' }),
    });
    const cookieB = extractCookie(regB);

    const saveA = await callRoute(authHandler, env, '/api/auth/preferences', {
      method: 'PUT',
      cookie: cookieA,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        springboard: {
          order: ['figcraft', 'photocraft', 'calculator'],
          dock: ['figcraft', 'settings'],
          theme: 'light',
          iconStyle: 'clear',
          wallpaper: 'pearl',
        },
      }),
    });
    assert.equal(saveA.status, 200);

    const loadA = await (await callRoute(authHandler, env, '/api/auth/preferences', { cookie: cookieA })).json();
    assert.deepEqual(loadA.springboard.order, ['figcraft', 'photocraft', 'calculator']);
    assert.deepEqual(loadA.springboard.dock, ['figcraft', 'settings']);
    assert.equal(loadA.springboard.iconStyle, 'clear');

    // User B stays isolated with null preferences.
    const loadB = await (await callRoute(authHandler, env, '/api/auth/preferences', { cookie: cookieB })).json();
    assert.equal(loadB.springboard, null);

    // Invalid payload rejected cleanly.
    const bad = await callRoute(authHandler, env, '/api/auth/preferences', {
      method: 'PUT',
      cookie: cookieA,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ springboard: 'not-an-object' }),
    });
    assert.equal(bad.status, 400);
  });
});
