import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  jsonResponse,
  readJsonObject,
  bytesToHex,
  DUMMY_PBKDF2_HASH,
  normalizeEmail,
} from '../../functions/api/_lib/auth.ts';

describe('Auth route helpers (functions/api/_lib/auth.ts)', () => {
  it('jsonResponse serializes JSON with secure no-store headers', async () => {
    const res = jsonResponse({ ok: true, n: 42 }, 201, { 'X-Test': 'yes' });
    assert.equal(res.status, 201);
    assert.equal(res.headers.get('Content-Type'), 'application/json; charset=utf-8');
    assert.equal(res.headers.get('Cache-Control'), 'no-store');
    assert.equal(res.headers.get('X-Content-Type-Options'), 'nosniff');
    assert.equal(res.headers.get('Cross-Origin-Resource-Policy'), 'same-origin');
    assert.equal(res.headers.get('X-Frame-Options'), 'DENY');
    assert.equal(res.headers.get('X-Test'), 'yes');
    assert.deepEqual(await res.json(), { ok: true, n: 42 });
  });

  it('readJsonObject accepts plain objects and rejects primitives/arrays/malformed JSON', async () => {
    const mkReq = (body) => new Request('https://tools.widifirmaan.web.id/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body,
    });

    assert.deepEqual(await readJsonObject(mkReq(JSON.stringify({ email: 'a@b.com', password: 'secret' }))), {
      email: 'a@b.com',
      password: 'secret',
    });
    assert.equal(await readJsonObject(mkReq('null')), null);
    assert.equal(await readJsonObject(mkReq('[]')), null);
    assert.equal(await readJsonObject(mkReq('"just a string"')), null);
    assert.equal(await readJsonObject(mkReq('{invalid json}')), null);
    assert.equal(await readJsonObject(mkReq('')), null);
  });

  it('bytesToHex and DUMMY_PBKDF2_HASH expose stable diagnostic helpers', async () => {
    assert.equal(bytesToHex(new Uint8Array([0, 1, 15, 16, 255])), '00010f10ff');
    assert.match(DUMMY_PBKDF2_HASH, /^pbkdf2_sha256\$100000\$/);
    assert.equal(normalizeEmail('  Foo@Bar.COM '), 'foo@bar.com');
  });
});