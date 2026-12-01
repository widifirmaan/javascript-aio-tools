import {
  buildSessionCookie,
  createSessionForUser,
  DEFAULT_QUOTA_BYTES,
  DUMMY_PBKDF2_HASH,
  type Env,
  getAuthenticatedUser,
  hashPassword,
  isSameOriginMutation,
  isValidEmail,
  jsonResponse,
  readJsonObject,
  normalizeEmail,
  parseSessionCookie,
  randomTokenHex,
  SESSION_TTL_SECONDS,
  sha256Hex,
  toPublicUser,
  verifyPassword,
} from '../_lib/auth';

interface AuthPayload {
  email?: unknown;
  password?: unknown;
  displayName?: unknown;
}

const SLUG_RE = /^[a-z0-9-]{2,48}$/;

function sanitizeSpringboardPayload(raw: unknown): Record<string, unknown> | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  const sanitizeSlugArray = (arr: unknown, maxLen: number): string[] | undefined => {
    if (arr === undefined) return undefined;
    if (!Array.isArray(arr) || arr.length > maxLen) return undefined;
    const seen = new Set<string>();
    const out: string[] = [];
    for (const item of arr) {
      if (typeof item !== 'string' || !SLUG_RE.test(item) || seen.has(item)) continue;
      seen.add(item);
      out.push(item);
    }
    return out;
  };

  const order = sanitizeSlugArray(obj.order, 64);
  const dock = sanitizeSlugArray(obj.dock, 12);
  const theme = obj.theme === 'light' || obj.theme === 'dark' ? obj.theme : undefined;
  const iconStyle =
    obj.iconStyle === 'dark' || obj.iconStyle === 'light' || obj.iconStyle === 'clear'
      ? obj.iconStyle
      : undefined;
  const wallpaper =
    obj.wallpaper === 'ocean' || obj.wallpaper === 'pearl' || obj.wallpaper === 'midnight'
      ? obj.wallpaper
      : undefined;

  const clean: Record<string, unknown> = {};
  if (order) clean.order = order;
  if (dock) clean.dock = dock;
  if (theme) clean.theme = theme;
  if (iconStyle) clean.iconStyle = iconStyle;
  if (wallpaper) clean.wallpaper = wallpaper;
  return clean;
}

async function ensureUserPreferencesTable(env: Env): Promise<void> {
  await env.DB.prepare(
    `CREATE TABLE IF NOT EXISTS user_preferences (
       user_id TEXT PRIMARY KEY,
       springboard_json TEXT NOT NULL,
       updated_at INTEGER NOT NULL,
       FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
     )`
  ).run();
}

export const onRequest: PagesFunction<Env> = async (context) => {
  const { request, env, params } = context;
  const segments = Array.isArray(params.route)
    ? params.route
    : typeof params.route === 'string' && params.route
      ? params.route.split('/')
      : [];
  const action = segments.join('/');
  const method = request.method.toUpperCase();

  if (method !== 'GET' && method !== 'HEAD' && !isSameOriginMutation(request)) {
    return jsonResponse({ error: 'Cross-origin request blocked' }, 403);
  }

  if (action === 'me' && (method === 'GET' || method === 'HEAD')) {
    const auth = await getAuthenticatedUser(request, env);
    const res = !auth
      ? jsonResponse({ authenticated: false, user: null })
      : jsonResponse({
          authenticated: true,
          user: toPublicUser(auth.user),
        });
    if (method === 'HEAD') {
      return new Response(null, { status: res.status, headers: res.headers });
    }
    return res;
  }

  if (action === 'register' && method === 'POST') {
    const body = (await readJsonObject(request)) as AuthPayload | null;
    if (!body) {
      return jsonResponse({ error: 'Invalid JSON request body' }, 400);
    }

    const email = normalizeEmail(body.email);
    const password = typeof body.password === 'string' ? body.password : '';
    const rawName =
      typeof body.displayName === 'string'
        ? body.displayName.replace(/[\x00-\x1f\x7f]/g, '').trim()
        : '';

    if (!isValidEmail(email)) {
      return jsonResponse({ error: 'Please enter a valid email address' }, 400);
    }
    if (password.length < 8 || password.length > 256) {
      return jsonResponse({ error: 'Password must be between 8 and 256 characters' }, 400);
    }

    const existing = await env.DB.prepare('SELECT id FROM users WHERE email = ?')
      .bind(email)
      .first<{ id: string }>();
    if (existing) {
      return jsonResponse({ error: 'An account with this email already exists' }, 409);
    }

    const userId = crypto.randomUUID();
    const displayName = (rawName || email.split('@')[0] || 'Creator').slice(0, 64);
    const passwordHash = await hashPassword(password);
    const rawToken = randomTokenHex(32);
    const sessionId = await sha256Hex(rawToken);
    const now = Math.floor(Date.now() / 1000);
    const expiresAt = now + SESSION_TTL_SECONDS;

    try {
      await env.DB.batch([
        env.DB.prepare(
          `INSERT INTO users (id, email, display_name, password_hash, quota_bytes, used_bytes, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, 0, ?, ?)`
        ).bind(userId, email, displayName, passwordHash, DEFAULT_QUOTA_BYTES, now, now),
        env.DB.prepare(
          'INSERT INTO sessions (id, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)'
        ).bind(sessionId, userId, expiresAt, now),
      ]);
    } catch (err) {
      const msg = String(err);
      if (msg.includes('UNIQUE')) {
        return jsonResponse({ error: 'An account with this email already exists' }, 409);
      }
      return jsonResponse({ error: 'Failed to create account' }, 500);
    }

    const cookie = buildSessionCookie(request, rawToken, SESSION_TTL_SECONDS);

    return jsonResponse(
      {
        authenticated: true,
        user: {
          id: userId,
          email,
          displayName,
          quotaBytes: DEFAULT_QUOTA_BYTES,
          usedBytes: 0,
        },
      },
      201,
      { 'Set-Cookie': cookie }
    );
  }

  if (action === 'login' && method === 'POST') {
    const body = (await readJsonObject(request)) as AuthPayload | null;
    if (!body) {
      return jsonResponse({ error: 'Invalid JSON request body' }, 400);
    }

    const email = normalizeEmail(body.email);
    const password = typeof body.password === 'string' ? body.password : '';
    if (!isValidEmail(email) || !password || password.length > 256) {
      return jsonResponse({ error: 'Email and valid password are required' }, 400);
    }

    const user = await env.DB.prepare(
      `SELECT id, email, display_name, password_hash, quota_bytes, used_bytes, created_at, updated_at
       FROM users WHERE email = ?`
    )
      .bind(email)
      .first<{
        id: string;
        email: string;
        display_name: string;
        password_hash: string;
        quota_bytes: number;
        used_bytes: number;
        created_at: number;
        updated_at: number;
      }>();

    const passwordValid = await verifyPassword(password, user ? user.password_hash : DUMMY_PBKDF2_HASH);
    if (!user || !passwordValid) {
      return jsonResponse({ error: 'Invalid email or password' }, 401);
    }

    const now = Math.floor(Date.now() / 1000);
    await env.DB.prepare('DELETE FROM sessions WHERE user_id = ? AND expires_at <= ?')
      .bind(user.id, now)
      .run();

    const rawToken = await createSessionForUser(env, user.id);
    const cookie = buildSessionCookie(request, rawToken, SESSION_TTL_SECONDS);

    return jsonResponse(
      {
        authenticated: true,
        user: toPublicUser(user),
      },
      200,
      { 'Set-Cookie': cookie }
    );
  }

  if (action === 'logout' && method === 'POST') {
    const rawToken = parseSessionCookie(request);
    if (rawToken) {
      const sessionId = await sha256Hex(rawToken);
      await env.DB.prepare('DELETE FROM sessions WHERE id = ?').bind(sessionId).run();
    }
    const clearCookie = buildSessionCookie(request, '', 0);
    return jsonResponse({ authenticated: false, user: null }, 200, { 'Set-Cookie': clearCookie });
  }

  if (action === 'preferences' && (method === 'GET' || method === 'PUT')) {
    const auth = await getAuthenticatedUser(request, env);
    if (!auth) {
      return jsonResponse({ error: 'Authentication required' }, 401);
    }

    await ensureUserPreferencesTable(env);

    if (method === 'GET') {
      const row = await env.DB.prepare(
        'SELECT springboard_json, updated_at FROM user_preferences WHERE user_id = ?'
      )
        .bind(auth.user.id)
        .first<{ springboard_json: string; updated_at: number }>();

      let springboard: Record<string, unknown> | null = null;
      if (row?.springboard_json) {
        try {
          springboard = JSON.parse(row.springboard_json) as Record<string, unknown>;
        } catch {
          springboard = null;
        }
      }
      return jsonResponse({ springboard, updatedAt: row?.updated_at ?? null });
    }

    const body = await readJsonObject(request);
    if (!body) {
      return jsonResponse({ error: 'Invalid JSON request body' }, 400);
    }

    const sanitized = sanitizeSpringboardPayload(body.springboard);
    if (!sanitized) {
      return jsonResponse({ error: 'Invalid springboard preferences object' }, 400);
    }
    const serialized = JSON.stringify(sanitized);
    if (serialized.length > 16384) {
      return jsonResponse({ error: 'Preferences payload too large' }, 413);
    }

    const now = Math.floor(Date.now() / 1000);
    await env.DB.prepare(
      `INSERT INTO user_preferences (user_id, springboard_json, updated_at)
       VALUES (?, ?, ?)
       ON CONFLICT(user_id) DO UPDATE SET springboard_json = excluded.springboard_json, updated_at = excluded.updated_at`
    )
      .bind(auth.user.id, serialized, now)
      .run();

    return jsonResponse({ ok: true, springboard: sanitized, updatedAt: now });
  }

  return jsonResponse({ error: 'Not found' }, 404);
};
