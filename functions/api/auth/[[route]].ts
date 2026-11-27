import {
  buildSessionCookie,
  createSessionForUser,
  DEFAULT_QUOTA_BYTES,
  Env,
  getAuthenticatedUser,
  hashPassword,
  isSameOriginMutation,
  isValidEmail,
  jsonResponse,
  normalizeEmail,
  parseSessionCookie,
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

async function readJsonBody(request: Request): Promise<AuthPayload | null> {
  try {
    const parsed = await request.json();
    return parsed && typeof parsed === 'object' ? (parsed as AuthPayload) : null;
  } catch {
    return null;
  }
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

  if (action === 'me' && method === 'GET') {
    const auth = await getAuthenticatedUser(request, env);
    if (!auth) {
      return jsonResponse({ authenticated: false, user: null });
    }
    return jsonResponse({
      authenticated: true,
      user: toPublicUser(auth.user),
    });
  }

  if (action === 'register' && method === 'POST') {
    const body = await readJsonBody(request);
    if (!body) {
      return jsonResponse({ error: 'Invalid JSON request body' }, 400);
    }

    const email = normalizeEmail(body.email);
    const password = typeof body.password === 'string' ? body.password : '';
    const rawName = typeof body.displayName === 'string' ? body.displayName.trim() : '';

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
    const now = Math.floor(Date.now() / 1000);

    try {
      await env.DB.prepare(
        `INSERT INTO users (id, email, display_name, password_hash, quota_bytes, used_bytes, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, 0, ?, ?)`
      )
        .bind(userId, email, displayName, passwordHash, DEFAULT_QUOTA_BYTES, now, now)
        .run();
    } catch (err) {
      const msg = String(err);
      if (msg.includes('UNIQUE')) {
        return jsonResponse({ error: 'An account with this email already exists' }, 409);
      }
      return jsonResponse({ error: 'Failed to create account' }, 500);
    }

    const rawToken = await createSessionForUser(env, userId);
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
    const body = await readJsonBody(request);
    if (!body) {
      return jsonResponse({ error: 'Invalid JSON request body' }, 400);
    }

    const email = normalizeEmail(body.email);
    const password = typeof body.password === 'string' ? body.password : '';
    if (!isValidEmail(email) || !password) {
      return jsonResponse({ error: 'Email and password are required' }, 400);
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

    if (!user || !(await verifyPassword(password, user.password_hash))) {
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

  return jsonResponse({ error: 'Not found' }, 404);
};
