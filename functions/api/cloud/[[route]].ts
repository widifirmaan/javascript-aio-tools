import { type Env, getAuthenticatedUser, isSameOriginMutation, jsonResponse, readJsonObject } from '../_lib/auth';
import {
  ALLOWED_APPS,
  MIN_MULTIPART_PART_BYTES,
  MAX_CHUNK_BYTES,
  UPLOAD_TTL_SECONDS,
  sanitizeFilename,
  buildContentDisposition,
  sanitizeFolder,
  sanitizeAppSlug,
  sanitizeMimeType,
  isSafeInlineMimeType,
  sanitizeKind,
  sanitizeConflictMode,
  pickNonCollidingFilename,
  toPublicFile,
} from '../_lib/cloud-helpers';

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
  desiredFilename: string,
  now: number,
  excludePendingId?: string
): Promise<string> {
  const { results } = await env.DB.prepare(
    'SELECT filename FROM cloud_files WHERE user_id = ? AND app_slug = ? AND folder = ?'
  )
    .bind(userId, appSlug, folder)
    .all<{ filename: string }>();

  const { results: pendingResults } = await env.DB.prepare(
    'SELECT id, filename FROM pending_uploads WHERE user_id = ? AND app_slug = ? AND folder = ? AND expires_at > ?'
  )
    .bind(userId, appSlug, folder, now)
    .all<{ id: string; filename: string }>();

  const takenNames = [
    ...(results || []).map((r) => r.filename),
    ...(pendingResults || []).filter((p) => p.id !== excludePendingId).map((p) => p.filename),
  ];

  return pickNonCollidingFilename(desiredFilename, takenNames);
}

async function readBoundedArrayBuffer(request: Request, maxBytes: number): Promise<ArrayBuffer | null> {
  if (!request.body) return new ArrayBuffer(0);
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (!value || value.byteLength === 0) continue;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => {});
      return null;
    }
    chunks.push(value);
  }
  const merged = new Uint8Array(total);
  let off = 0;
  for (const c of chunks) {
    merged.set(c, off);
    off += c.byteLength;
  }
  return merged.buffer;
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
      let abortOk = true;
      try {
        await env.CLOUD_BUCKET.resumeMultipartUpload(row.r2_key, row.r2_upload_id).abort();
      } catch (err) {
        const msg = String(err || '');
        if (!/nosuchupload|not\s*found|missing|expired/i.test(msg)) {
          abortOk = false;
        }
      }
      if (abortOk) {
        await env.DB.prepare('DELETE FROM pending_uploads WHERE id = ? AND user_id = ?')
          .bind(row.id, userId)
          .run();
      }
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
    const folderParam = url.searchParams.get('folder');
    const offsetParam = Number(url.searchParams.get('offset') || 0);
    const offset = Number.isInteger(offsetParam) && offsetParam > 0 ? offsetParam : 0;
    const search = (url.searchParams.get('search') || '').trim().toLowerCase();

    let sql = 'SELECT * FROM cloud_files WHERE user_id = ?';
    const args: unknown[] = [user.id];

    if (appParam && appParam !== 'all') {
      if (!ALLOWED_APPS.has(appParam)) {
        return jsonResponse({ error: 'Invalid app filter' }, 400);
      }
      sql += ' AND app_slug = ?';
      args.push(appParam);
    }
    if (folderParam !== null) {
      sql += ' AND folder = ?';
      args.push(sanitizeFolder(folderParam));
    }
    if (search) {
      const escapedSearch = search.replace(/[\\%_]/g, '\\$&');
      sql += " AND LOWER(filename) LIKE ? ESCAPE '\\'";
      args.push(`%${escapedSearch}%`);
    }
    sql += ' ORDER BY updated_at DESC, filename ASC LIMIT 501 OFFSET ?';
    args.push(offset);

    const { results } = await env.DB.prepare(sql).bind(...args).all<CloudFileRow>();
    const rows = results || [];
    const hasMore = rows.length > 500;
    const sliced = hasMore ? rows.slice(0, 500) : rows;
    const quota = await getUserQuotaState(env, user.id, now);

    return jsonResponse({
      files: sliced.map(toPublicFile),
      quota,
      hasMore,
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
    const body = await readJsonObject(request);
    if (!body) {
      return jsonResponse({ error: 'Invalid JSON request body' }, 400);
    }

    const appSlug = sanitizeAppSlug(body.appSlug);
    const requestedFilename = sanitizeFilename(body.filename);
    const folder = sanitizeFolder(body.folder);
    const kind = sanitizeKind(body.kind);
    const conflictMode = sanitizeConflictMode(body.conflictMode);
    const mimeType = sanitizeMimeType(body.mimeType);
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
      conflictMode === 'keep_both'
        ? await resolveUniqueFilename(env, user.id, appSlug, folder, requestedFilename, now)
        : requestedFilename;

    let replaceableBytes = 0;
    if (conflictMode === 'replace' && existingMatches.length > 0) {
      const existingPendingReplace = await env.DB.prepare(
        'SELECT id FROM pending_uploads WHERE user_id = ? AND app_slug = ? AND folder = ? AND LOWER(filename) = LOWER(?) AND expires_at > ? LIMIT 1'
      )
        .bind(user.id, appSlug, folder, requestedFilename, now)
        .first<{ id: string }>();
      if (!existingPendingReplace) {
        replaceableBytes = existingMatches.reduce((sum, row) => sum + Number(row.size_bytes || 0), 0);
      }
    }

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
        // Encode filename so R2 header metadata handles non-ASCII names cleanly.
        filename: encodeURIComponent(filename),
      },
    });

    try {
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
    } catch (err) {
      await multipart.abort().catch(() => {});
      return jsonResponse({ error: `Failed initializing upload session: ${String(err)}` }, 500);
    }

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

    const pendingInitial = await env.DB.prepare(
      'SELECT * FROM pending_uploads WHERE id = ? AND user_id = ? AND expires_at > ?'
    )
      .bind(uploadId, user.id, now)
      .first<PendingUploadRow>();
    if (!pendingInitial) {
      return jsonResponse({ error: 'Upload session not found or expired' }, 404);
    }

    const contentLengthHeader = request.headers.get('Content-Length');
    if (contentLengthHeader !== null && Number(contentLengthHeader) > MAX_CHUNK_BYTES) {
      return jsonResponse({ error: 'Chunk size exceeds 16 MiB per request limit' }, 413);
    }

    const partBuf = await readBoundedArrayBuffer(request, MAX_CHUNK_BYTES);
    if (partBuf === null) {
      return jsonResponse({ error: 'Chunk size exceeds 16 MiB per request limit' }, 413);
    }
    if (partBuf.byteLength === 0) {
      return jsonResponse({ error: 'Invalid chunk byte size' }, 400);
    }

    const checkExistingFit = (partsList: StoredPartInfo[], expectedTotal: number) => {
      const accumulatedOther = partsList
        .filter((p) => p.partNumber !== partNumber)
        .reduce((acc, p) => acc + p.size, 0);
      return accumulatedOther + partBuf.byteLength <= expectedTotal;
    };

    let initialParts: StoredPartInfo[] = [];
    try {
      initialParts = JSON.parse(pendingInitial.parts_json || '[]') as StoredPartInfo[];
    } catch {
      initialParts = [];
    }
    if (!checkExistingFit(initialParts, pendingInitial.expected_bytes)) {
      return jsonResponse({ error: 'Uploaded chunks exceed declared sizeBytes' }, 413);
    }

    const multipart = env.CLOUD_BUCKET.resumeMultipartUpload(pendingInitial.r2_key, pendingInitial.r2_upload_id);
    const uploadedPart = await multipart.uploadPart(partNumber, partBuf);

    // Compare-and-swap parts_json so concurrent PUT /part requests never lose sibling ETags.
    let casSaved = false;
    let currentPending: PendingUploadRow | null = pendingInitial;
    for (let attempt = 0; attempt < 5; attempt++) {
      if (!currentPending) break;
      let existingParts: StoredPartInfo[] = [];
      try {
        existingParts = JSON.parse(currentPending.parts_json || '[]') as StoredPartInfo[];
      } catch {
        existingParts = [];
      }
      if (!checkExistingFit(existingParts, currentPending.expected_bytes)) {
        return jsonResponse({ error: 'Uploaded chunks exceed declared sizeBytes' }, 413);
      }
      if (attempt > 0) {
        const prevSamePart = existingParts.find((p) => p.partNumber === partNumber);
        if (prevSamePart && prevSamePart.etag !== uploadedPart.etag) {
          return jsonResponse({ error: 'Upload part changed concurrently; please retry chunk' }, 409);
        }
      }
      const nextParts = existingParts.filter((p) => p.partNumber !== partNumber);
      nextParts.push({
        partNumber: uploadedPart.partNumber,
        etag: uploadedPart.etag,
        size: partBuf.byteLength,
      });
      nextParts.sort((a, b) => a.partNumber - b.partNumber);

      const casRes = await env.DB.prepare(
        'UPDATE pending_uploads SET parts_json = ? WHERE id = ? AND user_id = ? AND parts_json = ? AND expires_at > ?'
      )
        .bind(JSON.stringify(nextParts), uploadId, user.id, currentPending.parts_json, now)
        .run();
      if (casRes.meta && casRes.meta.changes === 1) {
        casSaved = true;
        break;
      }
      currentPending = await env.DB.prepare(
        'SELECT * FROM pending_uploads WHERE id = ? AND user_id = ? AND expires_at > ?'
      )
        .bind(uploadId, user.id, now)
        .first<PendingUploadRow>();
    }
    if (!casSaved) {
      return jsonResponse({ error: 'Upload session changed concurrently; please retry chunk' }, 409);
    }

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
    const body = await readJsonObject(request);
    if (!body) {
      return jsonResponse({ error: 'Invalid JSON request body' }, 400);
    }

    const uploadId = typeof body.uploadId === 'string' ? body.uploadId.trim() : '';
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
    parts.sort((a, b) => a.partNumber - b.partNumber);
    if (parts.length === 0) {
      return jsonResponse({ error: 'No parts uploaded yet' }, 400);
    }
    if (parts.length > 1) {
      const tooSmallNonFinal = parts.slice(0, -1).find((p) => Number(p.size || 0) < MIN_MULTIPART_PART_BYTES);
      if (tooSmallNonFinal) {
        return jsonResponse(
          { error: `Multipart part ${tooSmallNonFinal.partNumber} is below the 5 MiB minimum for non-final parts` },
          400
        );
      }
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
        ? await resolveUniqueFilename(env, user.id, pending.app_slug, pending.folder, pending.filename, now, uploadId)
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
    const primary = shouldReplace ? existingMatches[0] : null;
    const dupMatches = shouldReplace ? existingMatches.slice(1) : [];
    const oldBytes = shouldReplace
      ? existingMatches.reduce((sum, row) => sum + Number(row.size_bytes || 0), 0)
      : 0;
    const oldR2Keys = shouldReplace
      ? existingMatches.map((row) => row.r2_key).filter((k) => Boolean(k) && k !== pending.r2_key)
      : [];

    let resultFileId = primary ? primary.id : pending.file_id;
    let replaced = shouldReplace;

    try {
      const recalcUsedStmt = env.DB.prepare(
        `UPDATE users
         SET used_bytes = (SELECT COALESCE(SUM(size_bytes), 0) FROM cloud_files WHERE user_id = ?), updated_at = ?
         WHERE id = ?`
      ).bind(user.id, now, user.id);

      let batchRes: D1Result[];
      if (shouldReplace && primary) {
        const stmts: D1PreparedStatement[] = [
          env.DB.prepare(
            `UPDATE cloud_files
             SET filename = ?, mime_type = ?, size_bytes = ?, r2_key = ?, etag = ?, kind = ?, updated_at = ?
             WHERE id = ? AND user_id = ?
               AND EXISTS (SELECT 1 FROM pending_uploads WHERE id = ? AND user_id = ? AND expires_at > ?)
               AND ((SELECT COALESCE(SUM(size_bytes), 0) FROM cloud_files WHERE user_id = ?) - ? + ?) <= (SELECT quota_bytes FROM users WHERE id = ?)`
          ).bind(
            finalFilename,
            pending.mime_type,
            actualSize,
            pending.r2_key,
            r2Object.etag || null,
            pending.kind,
            now,
            primary.id,
            user.id,
            uploadId,
            user.id,
            now,
            user.id,
            oldBytes,
            actualSize,
            user.id
          ),
          ...dupMatches.map((dup) =>
            env.DB.prepare('DELETE FROM cloud_files WHERE id = ? AND user_id = ?').bind(dup.id, user.id)
          ),
          env.DB.prepare('DELETE FROM pending_uploads WHERE id = ? AND user_id = ?').bind(
            uploadId,
            user.id
          ),
          recalcUsedStmt,
        ];
        batchRes = await env.DB.batch(stmts);
      } else {
        batchRes = await env.DB.batch([
          env.DB.prepare(
            `INSERT INTO cloud_files
             (id, user_id, app_slug, filename, folder, mime_type, size_bytes, r2_key, etag, kind, created_at, updated_at)
             SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
             WHERE EXISTS (SELECT 1 FROM pending_uploads WHERE id = ? AND user_id = ? AND expires_at > ?)
               AND ((SELECT COALESCE(SUM(size_bytes), 0) FROM cloud_files WHERE user_id = ?) + ?) <= (SELECT quota_bytes FROM users WHERE id = ?)`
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
            now,
            uploadId,
            user.id,
            now,
            user.id,
            actualSize,
            user.id
          ),
          env.DB.prepare('DELETE FROM pending_uploads WHERE id = ? AND user_id = ?').bind(
            uploadId,
            user.id
          ),
          recalcUsedStmt,
        ]);
      }

      if (!batchRes[0]?.meta || batchRes[0].meta.changes !== 1) {
        const committedPeer = await env.DB.prepare('SELECT id FROM cloud_files WHERE r2_key = ?')
          .bind(pending.r2_key)
          .first<{ id: string }>();
        if (committedPeer) {
          return jsonResponse({ error: 'Upload session not found or expired' }, 404);
        }
        await env.CLOUD_BUCKET.delete(pending.r2_key).catch(() => {});
        await env.DB.prepare('DELETE FROM pending_uploads WHERE id = ? AND user_id = ?')
          .bind(uploadId, user.id)
          .run()
          .catch(() => {});
        const quota = await getUserQuotaState(env, user.id, now);
        if (quota.usedBytes - oldBytes + actualSize > quota.quotaBytes) {
          return jsonResponse({ error: 'Cloud storage quota exceeded (512 MB limit)', ...quota }, 413);
        }
        return jsonResponse({ error: 'Upload could not be finalized because target state changed; please retry' }, 409);
      }
    } catch (err) {
      await env.DB.prepare(
        `UPDATE users
         SET used_bytes = (SELECT COALESCE(SUM(size_bytes), 0) FROM cloud_files WHERE user_id = ?), updated_at = ?
         WHERE id = ?`
      )
        .bind(user.id, now, user.id)
        .run()
        .catch(() => {});
      const committedPeer = await env.DB.prepare('SELECT id FROM cloud_files WHERE r2_key = ?')
        .bind(pending.r2_key)
        .first<{ id: string }>()
        .catch(() => null);
      if (!committedPeer) {
        await env.DB.prepare('DELETE FROM pending_uploads WHERE id = ? AND user_id = ?')
          .bind(uploadId, user.id)
          .run()
          .catch(() => {});
        await env.CLOUD_BUCKET.delete(pending.r2_key).catch(() => {});
      }
      return jsonResponse({ error: `Failed committing cloud file metadata: ${String(err)}` }, 500);
    }

    if (shouldReplace && oldR2Keys.length > 0) {
      await Promise.all(oldR2Keys.map((key) => env.CLOUD_BUCKET.delete(key).catch(() => {})));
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
    const body = await readJsonObject(request);
    if (!body) {
      return jsonResponse({ error: 'Invalid JSON request body' }, 400);
    }
    const uploadId = typeof body.uploadId === 'string' ? body.uploadId.trim() : '';
    if (!uploadId) {
      return jsonResponse({ error: 'uploadId is required' }, 400);
    }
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

  // GET | HEAD /api/cloud/files/:id/content
  if (
    segments.length === 3 &&
    segments[0] === 'files' &&
    segments[2] === 'content' &&
    (method === 'GET' || method === 'HEAD')
  ) {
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
    const wantsInline = url.searchParams.get('inline') === '1';
    const disposition = wantsInline && isSafeInlineMimeType(row.mime_type) ? 'inline' : 'attachment';
    const headers = {
      'Content-Type': sanitizeMimeType(row.mime_type),
      'Content-Length': String(row.size_bytes),
      'Content-Disposition': buildContentDisposition(disposition, row.filename),
      'Content-Security-Policy': "sandbox; default-src 'none'",
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
      'Cross-Origin-Resource-Policy': 'same-origin',
      'X-Frame-Options': 'DENY',
    };

    if (method === 'HEAD') {
      await r2Object.body.cancel().catch(() => {});
      return new Response(null, { status: 200, headers });
    }

    return new Response(r2Object.body, { status: 200, headers });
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

    const body = await readJsonObject(request);
    if (!body) {
      return jsonResponse({ error: 'Invalid JSON request body' }, 400);
    }

    let nextFilename = existing.filename;
    if (body.filename !== undefined) {
      if (typeof body.filename !== 'string') {
        return jsonResponse({ error: 'Filename must be a non-empty string' }, 400);
      }
      const trimmed = body.filename.replace(/[\x00-\x1f\x7f]/g, '').replace(/[\\/:*?"<>|]+/g, '_').trim();
      if (!trimmed || /^\.+$/.test(trimmed)) {
        return jsonResponse({ error: 'Filename cannot be empty' }, 400);
      }
      nextFilename = sanitizeFilename(trimmed);
    }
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

    const delBatch = await env.DB.batch([
      env.DB.prepare('DELETE FROM cloud_files WHERE id = ? AND user_id = ?').bind(fileId, user.id),
      env.DB.prepare(
        `UPDATE users
         SET used_bytes = (SELECT COALESCE(SUM(size_bytes), 0) FROM cloud_files WHERE user_id = ?), updated_at = ?
         WHERE id = ?`
      ).bind(user.id, now, user.id),
    ]);
    if (!delBatch[0]?.meta || delBatch[0].meta.changes !== 1) {
      return jsonResponse({ error: 'File not found' }, 404);
    }

    await env.CLOUD_BUCKET.delete(existing.r2_key).catch(() => {});

    const quota = await getUserQuotaState(env, user.id, now);
    return jsonResponse({ ok: true, deletedId: fileId, quota });
  }

  return jsonResponse({ error: 'Not found' }, 404);
};
