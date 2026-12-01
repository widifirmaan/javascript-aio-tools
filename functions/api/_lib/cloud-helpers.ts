/**
 * Pure sanitization, Content-Disposition encoding, and metadata formatting
 * helpers shared by Cloudflare Pages Cloud Storage routes.
 */

export const ALLOWED_APPS = new Set([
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

export const ALLOWED_KINDS = new Set(['document', 'export', 'asset']);
export const MIN_MULTIPART_PART_BYTES = 5 * 1024 * 1024; // 5 MiB R2 non-final part floor
export const MAX_CHUNK_BYTES = 16 * 1024 * 1024; // 16 MiB per HTTP part request
export const UPLOAD_TTL_SECONDS = 3600;
export type ConflictMode = 'replace' | 'keep_both' | 'error';

export interface CloudFilePublicRow {
  id: string;
  app_slug: string;
  filename: string;
  folder: string;
  mime_type: string;
  size_bytes: number;
  kind: string;
  created_at: number;
  updated_at: number;
}

/** Sanitize an untrusted filename for R2 storage and Content-Disposition. */
export function sanitizeFilename(raw: unknown): string {
  const cleaned = (typeof raw === 'string' ? raw : '')
    .replace(/[\x00-\x1f\x7f]/g, '')
    .replace(/[\\/:*?"<>|]+/g, '_')
    .trim();
  if (!cleaned || /^\.+$/.test(cleaned)) {
    return 'untitled.bin';
  }
  if (cleaned.length <= 180) {
    return cleaned;
  }
  const lastDot = cleaned.lastIndexOf('.');
  if (lastDot > 0 && lastDot < cleaned.length - 1 && cleaned.length - lastDot <= 24) {
    const ext = cleaned.slice(lastDot);
    const stem = cleaned.slice(0, Math.max(1, 180 - ext.length));
    return `${stem}${ext}`;
  }
  return cleaned.slice(0, 180);
}

/** Build an RFC 5987 UTF-8 aware Content-Disposition header value. */
export function buildContentDisposition(disposition: string, filename: string): string {
  const asciiFallback =
    filename
      .replace(/[\x00-\x1f\x7f"\\;]/g, '_')
      .replace(/[^\x20-\x7E]/g, '_')
      .trim() || 'download.bin';
  const utf8Encoded = encodeURIComponent(filename).replace(/['()*!]/g, (ch) =>
    `%${ch.charCodeAt(0).toString(16).toUpperCase()}`
  );
  return `${disposition}; filename="${asciiFallback}"; filename*=UTF-8''${utf8Encoded}`;
}

/** Normalize a virtual folder path and strip traversal segments. */
export function sanitizeFolder(raw: unknown): string {
  if (typeof raw !== 'string') return '/';
  const cleaned = raw
    .replace(/[\x00-\x1f\\]+/g, '/')
    .split('/')
    .filter((s) => s && s !== '.' && s !== '..')
    .join('/')
    .slice(0, 180);
  return cleaned ? `/${cleaned}` : '/';
}

/** Restrict appSlug to known workbench identifiers or `'general'`. */
export function sanitizeAppSlug(raw: unknown): string {
  const slug = typeof raw === 'string' ? raw.trim().toLowerCase() : 'general';
  return ALLOWED_APPS.has(slug) ? slug : 'general';
}

/** Restrict file kind metadata to allowed values (`'document'` fallback). */
export function sanitizeKind(raw: unknown): string {
  const kind = typeof raw === 'string' ? raw.trim().toLowerCase() : 'document';
  return ALLOWED_KINDS.has(kind) ? kind : 'document';
}

/** Restrict multipart conflict resolution strategy (`'replace'` fallback). */
export function sanitizeConflictMode(raw: unknown): ConflictMode {
  if (raw === 'keep_both' || raw === 'error' || raw === 'replace') {
    return raw;
  }
  return 'replace';
}

/** Sanitize an untrusted MIME media type string without parameters or control chars. */
export function sanitizeMimeType(raw: unknown): string {
  if (typeof raw !== 'string') return 'application/octet-stream';
  const base = raw
    .split(';')[0]
    .replace(/[\x00-\x1f\x7f]/g, '')
    .trim()
    .toLowerCase();
  if (!base || base.length > 128 || !/^[a-z0-9!#$&^_.+-]+\/[a-z0-9!#$&^_.+-]+$/.test(base)) {
    return 'application/octet-stream';
  }
  return base;
}

const UNSAFE_INLINE_EXACT_MIMES = new Set([
  'text/html',
  'application/xhtml+xml',
  'image/svg+xml',
  'text/xml',
  'application/xml',
  'application/rss+xml',
  'application/atom+xml',
  'text/xsl',
  'application/xml-dtd',
  'application/javascript',
  'text/javascript',
  'application/ecmascript',
  'application/x-javascript',
  'application/x-shockwave-flash',
]);

/** Restrict inline preview to non-scriptable MIME types (excludes HTML, SVG, XML, JS). */
export function isSafeInlineMimeType(mimeType: string): boolean {
  const clean = sanitizeMimeType(mimeType);
  if (UNSAFE_INLINE_EXACT_MIMES.has(clean)) return false;
  if (clean.includes('html') || clean.includes('svg') || clean.includes('script') || clean.endsWith('+xml')) {
    return false;
  }
  return true;
}

/** Pick a non-colliding `name (n).ext` candidate against an existing lowercase filename set. */
export function pickNonCollidingFilename(desiredFilename: string, existingLowerNames: Iterable<string>): string {
  const existingLower = new Set(Array.from(existingLowerNames, (name) => String(name).toLowerCase()));
  if (!existingLower.has(desiredFilename.toLowerCase())) {
    return desiredFilename;
  }

  const lastDot = desiredFilename.lastIndexOf('.');
  const hasExt = lastDot > 0 && lastDot < desiredFilename.length - 1;
  const rawStem = hasExt ? desiredFilename.slice(0, lastDot) : desiredFilename;
  const ext = hasExt ? desiredFilename.slice(lastDot) : '';
  const numMatch = rawStem.match(/^(.*?)\s+\((\d+)\)$/);
  const stem = numMatch && numMatch[1] ? numMatch[1] : rawStem;
  const startNum = numMatch ? Math.max(2, Number(numMatch[2]) + 1) : 2;

  for (let n = startNum; n <= 9999; n++) {
    const candidate = formatSuffixedFilename(stem, String(n), ext);
    if (!existingLower.has(candidate.toLowerCase())) {
      return candidate;
    }
  }
  return formatSuffixedFilename(stem, crypto.randomUUID().slice(0, 8), ext);
}

function formatSuffixedFilename(stem: string, tag: string, ext: string): string {
  const safeExt = ext.length <= 24 ? ext : '';
  const suffix = ` (${tag})${safeExt}`;
  return `${stem.slice(0, Math.max(1, 180 - suffix.length))}${suffix}`.slice(0, 180);
}

/** Project a DB cloud_files row into its public camelCase API shape. */
export function toPublicFile(row: CloudFilePublicRow) {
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
