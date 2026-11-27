import { Env, getAuthenticatedUser, isSameOriginMutation, jsonResponse } from '../_lib/auth';

const ALLOWED_APPS = new Set([
  'photocraft',
  'lightcraft',
  'vectorcraft',
  'figcraft',
  'filmcraft',
  'effectcraft',
  'soundcraft',
  'wordcraft',
  'gridcraft',
  'deckcraft',
  'pdfcraft',
  'cadcraft',
  'general',
]);

const ALLOWED_KINDS = new Set(['document', 'export', 'asset']);
const MAX_CHUNK_BYTES = 16 * 1024 * 1024; // 16 MiB per HTTP part request
const UPLOAD_TTL_SECONDS = 3600;

interface CloudFileRow {
  id: string;
  user_id: string;
  app_slug: string;
  filename: string;
  folder: string;
  mime_type: string;
  size_bytes: number;
  r2_key: string;
  etag: string | null;
  kind: string;
  created_at: number;
  updated_at: number;
}

interface PendingUploadRow {
  id: string;
  user_id: string;
  file_id: string;
  app_slug: string;
  filename: string;
  folder: string;
  mime_type: string;
  kind: string;
  expected_bytes: number;
  r2_key: string;
  r2_upload_id: string;
  parts_json: string;
  expires_at: number;
  created_at: number;
}

interface StoredPartInfo {
  partNumber: number;
  etag: string;
  size: number;
}

function sanitizeFilename(raw: unknown): string {
  const cleaned = (typeof raw === 'string' ? raw : '')
    .replace(/[\x00-\x1f]/g, '')
    .replace(/[\\/:*?"<>|]+/g, '_')
    .trim();
  if (!cleaned || cleaned === '.' || cleaned === '..') {
    return 'untitled.bin';
  }
  return cleaned.slice(0, 180);
}

function sanitizeFolder(raw: unknown): string {
  if (typeof raw !== 'string') return '/';
  const cleaned = raw
    .replace(/[\x00-\x1f\\]+/g, '/')
    .split('/')
    .filter((s) => s && s !== '.' && s !== '..')
    .join('/')
    .slice(0, 180);
  return cleaned ? `/${cleaned}` : '/';
}

function sanitizeAppSlug(raw: unknown): string {
  const slug = typeof raw === 'string' ? raw.trim().toLowerCase() : 'general';
  return ALLOWED_APPS.has(slug) ? slug : 'general';
}

function sanitizeKind(raw: unknown): string {
  const kind = typeof raw === 'string' ? raw.trim().toLowerCase() : 'document';
  return ALLOWED_KINDS.has(kind) ? kind : 'document';
}

type ConflictMode = 'replace' | 'keep_both' | 'error';

function sanitizeConflictMode(raw: unknown): ConflictMode {
  if (raw === 'keep_both' || raw === 'error' || raw === 'replace') {
    return raw;
  }
  return 'replace';
}

async function findMatchingCloudFiles(
  env: Env,
  userId: string,
  appSlug: string,
  folder: string,
  filename: string
): Promise<CloudFileRow[]> {
  const { results } = await env.DB.prepare(
    `SELECT * FROM cloud_files
     WHERE user_id = ? AND app_slug = ? AND folder = ? AND LOWER(filename) = LOWER(?)
     ORDER BY updated_at DESC`
  )
    .bind(userId, appSlug, folder, filename)
    .all<CloudFileRow>();
  return results || [];
}

async function resolveUniqueFilename(
  env: Env,
  userId: string,
  appSlug: string,
  folder: string,
  desiredFilename: string
): Promise<string> {
  const { results } = await env.DB.prepare(
    'SELECT filename FROM cloud_files WHERE user_id = ? AND app_slug = ? AND folder = ?'
  )
    .bind(userId, appSlug, folder)
    .all<{ filename: string }>();

  const existingLower = new Set((results || []).map((r) => r.filename.toLowerCase()));
  if (!existingLower.has(desiredFilename.toLowerCase())) {
    return desiredFilename;
  }

  const lastDot = desiredFilename.lastIndexOf('.');
  const hasExt = lastDot > 0 && lastDot < desiredFilename.length - 1;
  const stem = hasExt ? desiredFilename.slice(0, lastDot) : desiredFilename;
  const ext = hasExt ? desiredFilename.slice(lastDot) : '';

  for (let n = 2; n <= 9999; n++) {
    const suffix = ` (${n})${ext}`;
    const candidate = `${stem.slice(0, Math.max(1, 180 - suffix.length))}${suffix}`;
    if (!existingLower.has(candidate.toLowerCase())) {
      return candidate;
    }
  }
  return `${stem.slice(0, 140)} (${crypto.randomUUID().slice(0, 8)})${ext}`;
}

function toPublicFile(row: CloudFileRow) {
  return {
    id: row.id,
    appSlug: row.app_slug,
    filename: row.filename,
    folder: row.folder,
    mimeType: row.mime_type,
    sizeBytes: Number(row.size_bytes),
    kind: row.kind,
    createdAt: Number(row.created_at),
    updatedAt: Number(row.updated_at),
  };
}

async function getUserQuotaState(env: Env, userId: string, now: number) {
  const userRow = await env.DB.prepare(
    'SELECT quota_bytes, used_bytes FROM users WHERE id = ?'
  )
    .bind(userId)
    .first<{ quota_bytes: number; used_bytes: number }>();
  const pendingRow = await env.DB.prepare(
    'SELECT COALESCE(SUM(expected_bytes), 0) AS reserved_bytes FROM pending_uploads WHERE user_id = ? AND expires_at > ?'
  )
    .bind(userId, now)
    .first<{ reserved_bytes: number }>();

  const quotaBytes = Number(userRow?.quota_bytes ?? 536870912);
  const usedBytes = Number(userRow?.used_bytes ?? 0);
  const reservedBytes = Number(pendingRow?.reserved_bytes ?? 0);
  return {
    quotaBytes,
    usedBytes,
    reservedBytes,
    availableBytes: Math.max(0, quotaBytes - usedBytes - reservedBytes),
  };
}

async function cleanupExpiredPendingUploads(env: Env, userId: string, now: number): Promise<void> {
  const { results } = await env.DB.prepare(
    'SELECT id, r2_key, r2_upload_id FROM pending_uploads WHERE user_id = ? AND expires_at <= ? LIMIT 25'
  )
    .bind(userId, now)
    .all<{ id: string; r2_key: string; r2_upload_id: string }>();

  if (!results || results.length === 0) {
    return;
  }

  await Promise.all(
    results.map(async (row) => {
      try {
        await env.CLOUD_BUCKET.resumeMultipartUpload(row.r2_key, row.r2_upload_id).abort();
      } catch {
        // Ignore already completed or aborted R2 multipart sessions.
      }
      await env.DB.prepare('DELETE FROM pending_uploads WHERE id = ? AND user_id = ?')
        .bind(row.id, userId)
        .run();
    })
  );
}

export const onRequest: PagesFunction<Env> = async (context) => {
  const { request, env, params } = context;
  const method = request.method.toUpperCase();

  if (method !== 'GET' && method !== 'HEAD' && !isSameOriginMutation(request)) {
    return jsonResponse({ error: 'Cross-origin request blocked' }, 403);
  }

  // Cloud APIs are strictly disabled for guests.
  const auth = await getAuthenticatedUser(request, env);
  if (!auth) {
    return jsonResponse({ error: 'Authentication required' }, 401);
  }

  const user = auth.user;
  const segments = Array.isArray(params.route)
    ? params.route
    : typeof params.route === 'string' && params.route
      ? params.route.split('/')
      : [];

  const now = Math.floor(Date.now() / 1000);
  await cleanupExpiredPendingUploads(env, user.id, now);

  // GET /api/cloud/files
  if (segments.length === 1 && segments[0] === 'files' && method === 'GET') {
    const url = new URL(request.url);
    const appParam = url.searchParams.get('app');
    const search = (url.searchParams.get('search') || '').trim().toLowerCase();

    let sql = 'SELECT * FROM cloud_files WHERE user_id = ?';
    const args: unknown[] = [user.id];

    if (appParam && appParam !== 'all' && ALLOWED_APPS.has(appParam)) {
      sql += ' AND app_slug = ?';
      args.push(appParam);
    }
    if (search) {
      sql += ' AND LOWER(filename) LIKE ?';
      args.push(`%${search}%`);
    }
    sql += ' ORDER BY updated_at DESC, filename ASC LIMIT 500';

    const { results } = await env.DB.prepare(sql).bind(...args).all<CloudFileRow>();
    const quota = await getUserQuotaState(env, user.id, now);

    return jsonResponse({
      files: (results || []).map(toPublicFile),
      quota,
    });
  }

  // POST /api/cloud/files/multipart/init
  if (
    segments.length === 3 &&
    segments[0] === 'files' &&
    segments[1] === 'multipart' &&
    segments[2] === 'init' &&
    method === 'POST'
  ) {
    let body: Record<string, unknown>;
    try {
      body = (await request.json()) as Record<string, unknown>;
    } catch {
      return jsonResponse({ error: 'Invalid JSON request body' }, 400);
    }

    const appSlug = sanitizeAppSlug(body.appSlug);
    const requestedFilename = sanitizeFilename(body.filename);
    const folder = sanitizeFolder(body.folder);
    const kind = sanitizeKind(body.kind);
    const conflictMode = sanitizeConflictMode(body.conflictMode);
    const mimeType =
      typeof body.mimeType === 'string' && body.mimeType.trim()
        ? body.mimeType.trim().slice(0, 128)
        : 'application/octet-stream';
    const expectedBytes = Number(body.sizeBytes);

    if (!Number.isFinite(expectedBytes) || !Number.isInteger(expectedBytes) || expectedBytes <= 0) {
      return jsonResponse({ error: 'sizeBytes must be a positive integer' }, 400);
    }

    const existingMatches = await findMatchingCloudFiles(env, user.id, appSlug, folder, requestedFilename);
    if (conflictMode === 'error' && existingMatches.length > 0) {
      return jsonResponse(
        {
          error: `A file named "${requestedFilename}" already exists`,
          conflict: true,
          existingFile: toPublicFile(existingMatches[0]),
        },
        409
      );
    }

    const filename =
      conflictMode === 'keep_both' && existingMatches.length > 0
        ? await resolveUniqueFilename(env, user.id, appSlug, folder, requestedFilename)
        : requestedFilename;

    const replaceableBytes =
      conflictMode === 'replace'
        ? existingMatches.reduce((sum, row) => sum + Number(row.size_bytes || 0), 0)
        : 0;

    const quota = await getUserQuotaState(env, user.id, now);
    if (quota.usedBytes + quota.reservedBytes - replaceableBytes + expectedBytes > quota.quotaBytes) {
      return jsonResponse(
        {
          error: 'Cloud storage quota exceeded (512 MB limit)',
          ...quota,
          requiredBytes: expectedBytes,
        },
        413
      );
    }

    const uploadId = crypto.randomUUID();
    const fileId = crypto.randomUUID();
    const r2Key = `users/${user.id}/${appSlug}/${fileId}/${filename}`;

    const multipart = await env.CLOUD_BUCKET.createMultipartUpload(r2Key, {
      httpMetadata: { contentType: mimeType },
      customMetadata: {
        userId: user.id,
        appSlug,
        filename,
      },
    });

    await env.DB.prepare(
      `INSERT INTO pending_uploads
       (id, user_id, file_id, app_slug, filename, folder, mime_type, kind, expected_bytes, r2_key, r2_upload_id, parts_json, expires_at, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '[]', ?, ?)`
    )
      .bind(
        uploadId,
        user.id,
        fileId,
        appSlug,
        filename,
        folder,
        mimeType,
        kind,
        expectedBytes,
        r2Key,
        multipart.uploadId,
        now + UPLOAD_TTL_SECONDS,
        now
      )
      .run();

    return jsonResponse(
      {
        uploadId,
        fileId,
        filename,
        appSlug,
        quota,
      },
      201
    );
  }

  // PUT /api/cloud/files/multipart/:uploadId/part?partNumber=N
  if (
    segments.length === 4 &&
    segments[0] === 'files' &&
    segments[1] === 'multipart' &&
    segments[3] === 'part' &&
    method === 'PUT'
  ) {
    const uploadId = segments[2];
    const url = new URL(request.url);
    const partNumber = Number(url.searchParams.get('partNumber'));
    if (!Number.isInteger(partNumber) || partNumber < 1 || partNumber > 10000) {
      return jsonResponse({ error: 'partNumber must be an integer between 1 and 10000' }, 400);
    }

    const pending = await env.DB.prepare(
      'SELECT * FROM pending_uploads WHERE id = ? AND user_id = ? AND expires_at > ?'
    )
      .bind(uploadId, user.id, now)
      .first<PendingUploadRow>();
    if (!pending) {
      return jsonResponse({ error: 'Upload session not found or expired' }, 404);
    }

    const contentLength = Number(request.headers.get('Content-Length') || 0);
    if (contentLength > MAX_CHUNK_BYTES) {
      return jsonResponse({ error: 'Chunk size exceeds 16 MiB per request limit' }, 413);
    }

    const partBuf = await request.arrayBuffer();
    if (partBuf.byteLength === 0 || partBuf.byteLength > MAX_CHUNK_BYTES) {
      return jsonResponse({ error: 'Invalid chunk byte size' }, 400);
    }

    let existingParts: StoredPartInfo[] = [];
    try {
      existingParts = JSON.parse(pending.parts_json || '[]') as StoredPartInfo[];
    } catch {
      existingParts = [];
    }
    const accumulatedOther = existingParts
      .filter((p) => p.partNumber !== partNumber)
      .reduce((acc, p) => acc + p.size, 0);
    if (accumulatedOther + partBuf.byteLength > pending.expected_bytes) {
      return jsonResponse({ error: 'Uploaded chunks exceed declared sizeBytes' }, 413);
    }

    const multipart = env.CLOUD_BUCKET.resumeMultipartUpload(pending.r2_key, pending.r2_upload_id);
    const uploadedPart = await multipart.uploadPart(partNumber, partBuf);

    const nextParts = existingParts.filter((p) => p.partNumber !== partNumber);
    nextParts.push({
      partNumber: uploadedPart.partNumber,
      etag: uploadedPart.etag,
      size: partBuf.byteLength,
    });
    nextParts.sort((a, b) => a.partNumber - b.partNumber);

    await env.DB.prepare('UPDATE pending_uploads SET parts_json = ? WHERE id = ? AND user_id = ?')
      .bind(JSON.stringify(nextParts), uploadId, user.id)
      .run();

    return jsonResponse({
      partNumber: uploadedPart.partNumber,
      etag: uploadedPart.etag,
      size: partBuf.byteLength,
    });
  }

  // POST /api/cloud/files/multipart/complete
  if (
    segments.length === 3 &&
    segments[0] === 'files' &&
    segments[1] === 'multipart' &&
    segments[2] === 'complete' &&
    method === 'POST'
  ) {
    let body: { uploadId?: unknown; conflictMode?: unknown };
    try {
      body = (await request.json()) as { uploadId?: unknown; conflictMode?: unknown };
    } catch {
      return jsonResponse({ error: 'Invalid JSON request body' }, 400);
    }

    const uploadId = typeof body.uploadId === 'string' ? body.uploadId : '';
    if (!uploadId) {
      return jsonResponse({ error: 'uploadId is required' }, 400);
    }
    const conflictMode = sanitizeConflictMode(body.conflictMode);

    const pending = await env.DB.prepare(
      'SELECT * FROM pending_uploads WHERE id = ? AND user_id = ? AND expires_at > ?'
    )
      .bind(uploadId, user.id, now)
      .first<PendingUploadRow>();
    if (!pending) {
      return jsonResponse({ error: 'Upload session not found or expired' }, 404);
    }

    let parts: StoredPartInfo[] = [];
    try {
      parts = JSON.parse(pending.parts_json || '[]') as StoredPartInfo[];
    } catch {
      parts = [];
    }
    if (parts.length === 0) {
      return jsonResponse({ error: 'No parts uploaded yet' }, 400);
    }

    const actualSize = parts.reduce((sum, p) => sum + Number(p.size || 0), 0);
    if (actualSize <= 0 || actualSize !== pending.expected_bytes) {
      return jsonResponse(
        { error: `Incomplete upload (${actualSize} / ${pending.expected_bytes} bytes)` },
        400
      );
    }

    const existingMatches = await findMatchingCloudFiles(
      env,
      user.id,
      pending.app_slug,
      pending.folder,
      pending.filename
    );

    if (conflictMode === 'error' && existingMatches.length > 0) {
      const multipart = env.CLOUD_BUCKET.resumeMultipartUpload(pending.r2_key, pending.r2_upload_id);
      await multipart.abort().catch(() => {});
      await env.DB.prepare('DELETE FROM pending_uploads WHERE id = ? AND user_id = ?')
        .bind(uploadId, user.id)
        .run();
      return jsonResponse(
        { error: `A file named "${pending.filename}" already exists`, conflict: true },
        409
      );
    }

    const finalFilename =
      conflictMode === 'keep_both' && existingMatches.length > 0
        ? await resolveUniqueFilename(env, user.id, pending.app_slug, pending.folder, pending.filename)
        : pending.filename;

    // Complete new R2 object BEFORE swapping D1 pointers or deleting older versions so failures never lose existing data.
    const multipart = env.CLOUD_BUCKET.resumeMultipartUpload(pending.r2_key, pending.r2_upload_id);
    let r2Object: R2Object;
    try {
      r2Object = await multipart.complete(
        parts.map((p) => ({ partNumber: p.partNumber, etag: p.etag }))
      );
    } catch (err) {
      return jsonResponse({ error: `Failed finalizing upload: ${String(err)}` }, 500);
    }

    const shouldReplace = conflictMode === 'replace' && existingMatches.length > 0;
    const oldBytes = shouldReplace
      ? existingMatches.reduce((sum, row) => sum + Number(row.size_bytes || 0), 0)
      : 0;
    const deltaBytes = actualSize - oldBytes;

    if (deltaBytes > 0) {
      const quotaUpdate = await env.DB.prepare(
        `UPDATE users
         SET used_bytes = used_bytes + ?, updated_at = ?
         WHERE id = ? AND used_bytes + ? <= quota_bytes`
      )
        .bind(deltaBytes, now, user.id, deltaBytes)
        .run();

      if (!quotaUpdate.meta || quotaUpdate.meta.changes !== 1) {
        await env.CLOUD_BUCKET.delete(pending.r2_key).catch(() => {});
        await env.DB.prepare('DELETE FROM pending_uploads WHERE id = ? AND user_id = ?')
          .bind(uploadId, user.id)
          .run();
        const quota = await getUserQuotaState(env, user.id, now);
        return jsonResponse({ error: 'Cloud storage quota exceeded (512 MB limit)', ...quota }, 413);
      }
    } else if (deltaBytes < 0) {
      await env.DB.prepare(
        'UPDATE users SET used_bytes = MAX(0, used_bytes - ?), updated_at = ? WHERE id = ?'
      )
        .bind(Math.abs(deltaBytes), now, user.id)
        .run();
    }

    let resultFileId = pending.file_id;
    let replaced = false;

    try {
      if (shouldReplace) {
        replaced = true;
        const primary = existingMatches[0];
        resultFileId = primary.id;
        const stmts: D1PreparedStatement[] = [
          env.DB.prepare(
            `UPDATE cloud_files
             SET filename = ?, mime_type = ?, size_bytes = ?, r2_key = ?, etag = ?, kind = ?, updated_at = ?
             WHERE id = ? AND user_id = ?`
          ).bind(
            finalFilename,
            pending.mime_type,
            actualSize,
            pending.r2_key,
            r2Object.etag || null,
            pending.kind,
            now,
            primary.id,
            user.id
          ),
          ...existingMatches
            .slice(1)
            .map((dup) =>
              env.DB.prepare('DELETE FROM cloud_files WHERE id = ? AND user_id = ?').bind(dup.id, user.id)
            ),
          env.DB.prepare('DELETE FROM pending_uploads WHERE id = ? AND user_id = ?').bind(
            uploadId,
            user.id
          ),
        ];
        await env.DB.batch(stmts);
      } else {
        await env.DB.batch([
          env.DB.prepare(
            `INSERT INTO cloud_files
             (id, user_id, app_slug, filename, folder, mime_type, size_bytes, r2_key, etag, kind, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          ).bind(
            pending.file_id,
            user.id,
            pending.app_slug,
            finalFilename,
            pending.folder,
            pending.mime_type,
            actualSize,
            pending.r2_key,
            r2Object.etag || null,
            pending.kind,
            now,
            now
          ),
          env.DB.prepare('DELETE FROM pending_uploads WHERE id = ? AND user_id = ?').bind(
            uploadId,
            user.id
          ),
        ]);
      }
    } catch (err) {
      if (deltaBytes > 0) {
        await env.DB.prepare(
          'UPDATE users SET used_bytes = MAX(0, used_bytes - ?), updated_at = ? WHERE id = ?'
        )
          .bind(deltaBytes, now, user.id)
          .run()
          .catch(() => {});
      } else if (deltaBytes < 0) {
        await env.DB.prepare(
          'UPDATE users SET used_bytes = used_bytes + ?, updated_at = ? WHERE id = ?'
        )
          .bind(Math.abs(deltaBytes), now, user.id)
          .run()
          .catch(() => {});
      }
      await env.CLOUD_BUCKET.delete(pending.r2_key).catch(() => {});
      return jsonResponse({ error: `Failed committing cloud file metadata: ${String(err)}` }, 500);
    }

    if (shouldReplace) {
      await Promise.all(
        existingMatches
          .filter((row) => row.r2_key !== pending.r2_key)
          .map((row) => env.CLOUD_BUCKET.delete(row.r2_key).catch(() => {}))
      );
    }

    const createdFile = await env.DB.prepare(
      'SELECT * FROM cloud_files WHERE id = ? AND user_id = ?'
    )
      .bind(resultFileId, user.id)
      .first<CloudFileRow>();
    const quota = await getUserQuotaState(env, user.id, now);

    return jsonResponse(
      {
        file: createdFile ? toPublicFile(createdFile) : null,
        quota,
        replaced,
      },
      replaced ? 200 : 201
    );
  }

  // POST /api/cloud/files/multipart/abort
  if (
    segments.length === 3 &&
    segments[0] === 'files' &&
    segments[1] === 'multipart' &&
    segments[2] === 'abort' &&
    method === 'POST'
  ) {
    let body: { uploadId?: unknown };
    try {
      body = (await request.json()) as { uploadId?: unknown };
    } catch {
      return jsonResponse({ error: 'Invalid JSON request body' }, 400);
    }
    const uploadId = typeof body.uploadId === 'string' ? body.uploadId : '';
    const pending = await env.DB.prepare(
      'SELECT * FROM pending_uploads WHERE id = ? AND user_id = ?'
    )
      .bind(uploadId, user.id)
      .first<PendingUploadRow>();
    if (!pending) {
      return jsonResponse({ ok: true });
    }
    const multipart = env.CLOUD_BUCKET.resumeMultipartUpload(pending.r2_key, pending.r2_upload_id);
    await multipart.abort().catch(() => {});
    await env.DB.prepare('DELETE FROM pending_uploads WHERE id = ? AND user_id = ?')
      .bind(uploadId, user.id)
      .run();
    return jsonResponse({ ok: true });
  }

  // GET /api/cloud/files/:id/content
  if (segments.length === 3 && segments[0] === 'files' && segments[2] === 'content' && method === 'GET') {
    const fileId = segments[1];
    const row = await env.DB.prepare('SELECT * FROM cloud_files WHERE id = ? AND user_id = ?')
      .bind(fileId, user.id)
      .first<CloudFileRow>();
    if (!row) {
      return jsonResponse({ error: 'File not found' }, 404);
    }

    const r2Object = await env.CLOUD_BUCKET.get(row.r2_key);
    if (!r2Object || !r2Object.body) {
      return jsonResponse({ error: 'File object missing from storage' }, 404);
    }

    const url = new URL(request.url);
    const disposition = url.searchParams.get('inline') === '1' ? 'inline' : 'attachment';
    const safeQuoted = row.filename.replace(/["\\\r\n]/g, '_');

    return new Response(r2Object.body, {
      status: 200,
      headers: {
        'Content-Type': row.mime_type || 'application/octet-stream',
        'Content-Length': String(row.size_bytes),
        'Content-Disposition': `${disposition}; filename="${safeQuoted}"`,
        'Cache-Control': 'private, no-store',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  }

  // PATCH /api/cloud/files/:id
  if (segments.length === 2 && segments[0] === 'files' && method === 'PATCH') {
    const fileId = segments[1];
    const existing = await env.DB.prepare('SELECT * FROM cloud_files WHERE id = ? AND user_id = ?')
      .bind(fileId, user.id)
      .first<CloudFileRow>();
    if (!existing) {
      return jsonResponse({ error: 'File not found' }, 404);
    }

    let body: { filename?: unknown; folder?: unknown };
    try {
      body = (await request.json()) as { filename?: unknown; folder?: unknown };
    } catch {
      return jsonResponse({ error: 'Invalid JSON request body' }, 400);
    }

    const nextFilename =
      body.filename !== undefined ? sanitizeFilename(body.filename) : existing.filename;
    const nextFolder = body.folder !== undefined ? sanitizeFolder(body.folder) : existing.folder;

    const collision = await env.DB.prepare(
      `SELECT id FROM cloud_files
       WHERE user_id = ? AND app_slug = ? AND folder = ? AND LOWER(filename) = LOWER(?) AND id != ?
       LIMIT 1`
    )
      .bind(user.id, existing.app_slug, nextFolder, nextFilename, fileId)
      .first<{ id: string }>();

    if (collision) {
      return jsonResponse(
        { error: `A file named "${nextFilename}" already exists` },
        409
      );
    }

    await env.DB.prepare(
      'UPDATE cloud_files SET filename = ?, folder = ?, updated_at = ? WHERE id = ? AND user_id = ?'
    )
      .bind(nextFilename, nextFolder, now, fileId, user.id)
      .run();

    const updated = await env.DB.prepare('SELECT * FROM cloud_files WHERE id = ? AND user_id = ?')
      .bind(fileId, user.id)
      .first<CloudFileRow>();
    return jsonResponse({ file: updated ? toPublicFile(updated) : null });
  }

  // DELETE /api/cloud/files/:id
  if (segments.length === 2 && segments[0] === 'files' && method === 'DELETE') {
    const fileId = segments[1];
    const existing = await env.DB.prepare('SELECT * FROM cloud_files WHERE id = ? AND user_id = ?')
      .bind(fileId, user.id)
      .first<CloudFileRow>();
    if (!existing) {
      return jsonResponse({ error: 'File not found' }, 404);
    }

    await env.CLOUD_BUCKET.delete(existing.r2_key);

    await env.DB.batch([
      env.DB.prepare('DELETE FROM cloud_files WHERE id = ? AND user_id = ?').bind(fileId, user.id),
      env.DB.prepare(
        'UPDATE users SET used_bytes = MAX(0, used_bytes - ?), updated_at = ? WHERE id = ?'
      ).bind(existing.size_bytes, now, user.id),
    ]);

    const quota = await getUserQuotaState(env, user.id, now);
    return jsonResponse({ ok: true, deletedId: fileId, quota });
  }

  return jsonResponse({ error: 'Not found' }, 404);
};
