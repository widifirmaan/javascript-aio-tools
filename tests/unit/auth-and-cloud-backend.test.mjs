import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  normalizeEmail,
  isValidEmail,
  isSameOriginMutation,
  sha256Hex,
  randomTokenHex,
  hashPassword,
  verifyPassword,
  buildSessionCookie,
  parseSessionCookie,
  toPublicUser,
  PBKDF2_ITERATIONS,
  SESSION_COOKIE_NAME,
} from '../../functions/api/_lib/auth.ts';

import {
  sanitizeFilename,
  buildContentDisposition,
  sanitizeFolder,
  sanitizeAppSlug,
  sanitizeKind,
  sanitizeConflictMode,
  pickNonCollidingFilename,
  toPublicFile,
} from '../../functions/api/_lib/cloud-helpers.ts';

describe('Auth utilities (functions/api/_lib/auth.ts)', () => {
  it('normalizes and validates email addresses strictly', () => {
    assert.equal(normalizeEmail('  Alice@Example.COM '), 'alice@example.com');
    assert.equal(normalizeEmail(null), '');
    assert.equal(normalizeEmail(123), '');

    assert.equal(isValidEmail('a@b.c'), true);
    assert.equal(isValidEmail('user.name+tag@tools.widifirmaan.web.id'), true);
    assert.equal(isValidEmail('a@b'), false);
    assert.equal(isValidEmail('no-at-sign.com'), false);
    assert.equal(isValidEmail('bad space@example.com'), false);
    assert.equal(isValidEmail('x@y.' + 'a'.repeat(252)), false);
  });

  it('enforces same-origin mutation checks across Origin, Sec-Fetch-Site, and Referer', () => {
    const sameOriginReq = new Request('https://tools.widifirmaan.web.id/api/auth/login', {
      method: 'POST',
      headers: { Origin: 'https://tools.widifirmaan.web.id' },
    });
    assert.equal(isSameOriginMutation(sameOriginReq), true);

    const crossOriginReq = new Request('https://tools.widifirmaan.web.id/api/auth/login', {
      method: 'POST',
      headers: { Origin: 'https://evil.example' },
    });
    assert.equal(isSameOriginMutation(crossOriginReq), false);

    const crossFetchSite = new Request('https://tools.widifirmaan.web.id/api/cloud/files', {
      method: 'DELETE',
      headers: { 'Sec-Fetch-Site': 'cross-site' },
    });
    assert.equal(isSameOriginMutation(crossFetchSite), false);

    const sameReferer = new Request('https://tools.widifirmaan.web.id/api/cloud/files', {
      method: 'POST',
      headers: { Referer: 'https://tools.widifirmaan.web.id/tools/wordcraft' },
    });
    assert.equal(isSameOriginMutation(sameReferer), true);

    const evilReferer = new Request('https://tools.widifirmaan.web.id/api/cloud/files', {
      method: 'POST',
      headers: { Referer: 'not-a-valid-url' },
    });
    assert.equal(isSameOriginMutation(evilReferer), false);
  });

  it('hashes and verifies passwords with PBKDF2-SHA256', async () => {
    const hash = await hashPassword('StrongPass!2026');
    assert.match(hash, new RegExp(`^pbkdf2_sha256\\$${PBKDF2_ITERATIONS}\\$`));

    assert.equal(await verifyPassword('StrongPass!2026', hash), true);
    assert.equal(await verifyPassword('WrongPass!2026', hash), false);
    assert.equal(await verifyPassword('StrongPass!2026', 'invalid_format'), false);
    assert.equal(await verifyPassword('StrongPass!2026', 'pbkdf2_sha256$500$abc$def'), false);
    assert.equal(await verifyPassword('StrongPass!2026', 'pbkdf2_sha256$100000$***$***'), false);
  });

  it('hashes tokens with SHA-256 and formats/parses session cookies', async () => {
    const hexDigest = await sha256Hex('abc');
    assert.equal(hexDigest, 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');

    const token = randomTokenHex(16);
    assert.match(token, /^[0-9a-f]{32}$/);

    const httpsReq = new Request('https://tools.widifirmaan.web.id/api/auth/login');
    const cookie = buildSessionCookie(httpsReq, token, 3600);
    assert.match(cookie, new RegExp(`${SESSION_COOKIE_NAME}=${token}`));
    assert.ok(cookie.includes('HttpOnly'));
    assert.ok(cookie.includes('SameSite=Lax'));
    assert.ok(cookie.includes('Secure'));

    const httpReq = new Request('http://127.0.0.1:8788/api/auth/login', {
      headers: { Cookie: `other=1; ${SESSION_COOKIE_NAME}=; ${SESSION_COOKIE_NAME}=${token}; theme=dark` },
    });
    assert.equal(buildSessionCookie(httpReq, token, 60).includes('Secure'), false);
    assert.equal(parseSessionCookie(httpReq), token);
    assert.equal(parseSessionCookie(new Request('http://127.0.0.1/')), null);
  });

  it('projections and edge sanitization preserve extensions, block all-dot names, increment (N), and block all XML/script inline previews', async () => {
    const { isSafeInlineMimeType } = await import('../../functions/api/_lib/cloud-helpers.ts');
    assert.equal(sanitizeFilename('...'), 'untitled.bin');
    assert.equal(sanitizeFilename('../..'), '.._..');
    assert.equal(sanitizeFilename(`${'longname_'.repeat(30)}report.docx`), `${'longname_'.repeat(30)}report.docx`.slice(0, 180 - '.docx'.length) + '.docx');
    assert.equal(sanitizeFilename(`${'longname_'.repeat(30)}report.docx`).endsWith('.docx'), true);
    assert.equal(sanitizeFilename(`${'longname_'.repeat(30)}report.docx`).length, 180);
    assert.equal(pickNonCollidingFilename('Draft (2).docx', ['draft (2).docx', 'Draft (3).DOCX']), 'Draft (4).docx');
    assert.equal(isSafeInlineMimeType('application/ecmascript'), false);
    assert.equal(isSafeInlineMimeType('application/x-javascript'), false);
    assert.equal(isSafeInlineMimeType('application/rss+xml'), false);
    assert.equal(isSafeInlineMimeType('application/atom+xml'), false);
    assert.equal(isSafeInlineMimeType('text/xsl'), false);
    assert.equal(isSafeInlineMimeType('TEXT/HTML'), false);
  });

  it('projects user record cleanly without leaking password_hash', () => {
    const pub = toPublicUser({
      id: 'u1',
      email: 'test@example.com',
      display_name: 'Tester',
      quota_bytes: 536870912,
      used_bytes: 2048,
    });
    assert.deepEqual(pub, {
      id: 'u1',
      email: 'test@example.com',
      displayName: 'Tester',
      quotaBytes: 536870912,
      usedBytes: 2048,
    });
  });
});

describe('Cloud helpers (functions/api/_lib/cloud-helpers.ts)', () => {
  it('sanitizes dangerous filenames, paths, and enforces length limits', () => {
    assert.equal(sanitizeFilename('../secret/doc:v1?.docx'), '.._secret_doc_v1_.docx');
    assert.equal(sanitizeFilename('..'), 'untitled.bin');
    assert.equal(sanitizeFilename('.'), 'untitled.bin');
    assert.equal(sanitizeFilename('   \x00\x1f  '), 'untitled.bin');
    assert.equal(sanitizeFilename('a'.repeat(250)).length, 180);
  });

  it('builds safe Content-Disposition headers with RFC 5987 UTF-8 encoding', () => {
    const header = buildContentDisposition('attachment', "Laporan (Final) — 'Q4'!%.docx");
    assert.match(header, /^attachment; filename="Laporan \(Final\) _ 'Q4'!%\.docx"; filename\*=UTF-8''/);
    assert.ok(header.includes('%27Q4%27%21'));
  });

  it('normalizes folders and restricts app slugs, kinds, and conflict modes', () => {
    assert.equal(sanitizeFolder(null), '/');
    assert.equal(sanitizeFolder('\\..\\design//sub/./v2/'), '/design/sub/v2');
    assert.equal(sanitizeAppSlug('WORDCRAFT '), 'wordcraft');
    assert.equal(sanitizeAppSlug('unknown-app'), 'general');
    assert.equal(sanitizeKind('Export'), 'export');
    assert.equal(sanitizeKind('invalid'), 'document');
    assert.equal(sanitizeConflictMode('keep_both'), 'keep_both');
    assert.equal(sanitizeConflictMode('overwrite_all'), 'replace');
  });

  it('resolves non-colliding keep_both filenames case-insensitively', () => {
    assert.equal(pickNonCollidingFilename('Draft.docx', ['other.docx']), 'Draft.docx');
    assert.equal(
      pickNonCollidingFilename('Draft.docx', ['draft.docx', 'Draft (2).DOCX']),
      'Draft (3).docx'
    );
    assert.equal(pickNonCollidingFilename('README', ['readme']), 'README (2)');

    // Ultra-long extension (>175 chars) and UUID fallback (>9999) still stay <= 180 chars
    const longExtName = `a.${'z'.repeat(178)}`;
    const dedupedLongExt = pickNonCollidingFilename(longExtName, [longExtName]);
    assert.ok(dedupedLongExt.length <= 180, `Expected <=180 chars, got ${dedupedLongExt.length}`);
    assert.ok(dedupedLongExt.includes('(2)'), `Expected (2) suffix, got ${dedupedLongExt}`);

    const highNumName = 'Draft (9999).docx';
    const uuidFallback = pickNonCollidingFilename(highNumName, [highNumName]);
    assert.ok(uuidFallback.length <= 180);
    assert.match(uuidFallback, /^Draft \([0-9a-f]{8}\)\.docx$/i);
  });

  it('maps database file rows to public API objects', () => {
    const pub = toPublicFile({
      id: 'f1',
      app_slug: 'photocraft',
      filename: 'poster.psd',
      folder: '/projects',
      mime_type: 'application/octet-stream',
      size_bytes: 12345,
      kind: 'document',
      created_at: 1700000000,
      updated_at: 1700000100,
    });
    assert.deepEqual(pub, {
      id: 'f1',
      appSlug: 'photocraft',
      filename: 'poster.psd',
      folder: '/projects',
      mimeType: 'application/octet-stream',
      sizeBytes: 12345,
      kind: 'document',
      createdAt: 1700000000,
      updatedAt: 1700000100,
    });
  });

  it('sanitizes MIME types and restricts inline rendering of active scriptable formats', async () => {
    const { sanitizeMimeType, isSafeInlineMimeType } = await import('../../functions/api/_lib/cloud-helpers.ts');
    assert.equal(sanitizeMimeType('IMAGE/PNG; charset=utf-8\r\nX-Injected: 1'), 'image/png');
    assert.equal(sanitizeMimeType(''), 'application/octet-stream');
    assert.equal(sanitizeMimeType('not a valid mime'), 'application/octet-stream');

    assert.equal(isSafeInlineMimeType('text/html'), false);
    assert.equal(isSafeInlineMimeType('application/xhtml+xml'), false);
    assert.equal(isSafeInlineMimeType('image/svg+xml; charset=utf-8'), false);
    assert.equal(isSafeInlineMimeType('text/xml'), false);
    assert.equal(isSafeInlineMimeType('application/xml'), false);
    assert.equal(isSafeInlineMimeType('application/javascript'), false);
    assert.equal(isSafeInlineMimeType('text/javascript'), false);

    assert.equal(isSafeInlineMimeType('image/png'), true);
    assert.equal(isSafeInlineMimeType('image/webp'), true);
    assert.equal(isSafeInlineMimeType('application/pdf'), true);
    assert.equal(isSafeInlineMimeType('audio/wav'), true);
    assert.equal(isSafeInlineMimeType('text/plain'), true);
  });
});

describe('Auth & Origin Security Edge Cases (functions/api/_lib/auth.ts)', () => {
  it('rejects control characters, malformed local/domain dots in email, and enforces fail-closed CSRF checks', async () => {
    const { isValidEmail, isSameOriginMutation } = await import('../../functions/api/_lib/auth.ts');

    assert.equal(isValidEmail('user@example.com'), true);
    assert.equal(isValidEmail('user\x00@example.com'), false);
    assert.equal(isValidEmail('user\r\n@example.com'), false);
    assert.equal(isValidEmail('.user@example.com'), false);
    assert.equal(isValidEmail('user.@example.com'), false);
    assert.equal(isValidEmail('user..name@example.com'), false);
    assert.equal(isValidEmail('user@localhost'), false);
    assert.equal(isValidEmail(`${'a'.repeat(245)}@example.com`), false);

    const originUrl = 'https://tools.widifirmaan.web.id/api/cloud/files';
    // Missing all origin headers must be rejected (fail-closed)
    assert.equal(isSameOriginMutation(new Request(originUrl, { method: 'POST' })), false);
    // Explicit cross-site / cross-origin must be rejected
    assert.equal(
      isSameOriginMutation(new Request(originUrl, { method: 'POST', headers: { 'Sec-Fetch-Site': 'cross-site' } })),
      false
    );
    assert.equal(
      isSameOriginMutation(new Request(originUrl, { method: 'POST', headers: { Origin: 'https://evil.example' } })),
      false
    );
    assert.equal(
      isSameOriginMutation(new Request(originUrl, { method: 'POST', headers: { Origin: 'null' } })),
      false
    );
    assert.equal(
      isSameOriginMutation(
        new Request(originUrl, { method: 'POST', headers: { Referer: 'https://evil.example/page' } })
      ),
      false
    );
    // Same-origin Origin, Sec-Fetch-Site, or matching Referer are accepted
    assert.equal(
      isSameOriginMutation(
        new Request(originUrl, { method: 'POST', headers: { Origin: 'https://tools.widifirmaan.web.id' } })
      ),
      true
    );
    assert.equal(
      isSameOriginMutation(new Request(originUrl, { method: 'POST', headers: { 'Sec-Fetch-Site': 'same-origin' } })),
      true
    );
    assert.equal(
      isSameOriginMutation(
        new Request(originUrl, { method: 'POST', headers: { Referer: 'https://tools.widifirmaan.web.id/tools/wordcraft' } })
      ),
      true
    );
  });
});
