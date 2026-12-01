import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  base64UrlDecodeUtf8,
  getCryptoRandomInt,
} from '../../assets/js/core/crypto-stego-core.js';

import {
  embedBytesInOpaquePixels,
  extractBitsFromOpaquePixels,
} from '../../assets/js/core/crypto-stego-core.js';

import {
  readAsciiString,
  parseTiffHeader,
} from '../../assets/js/core/encoding-core.js';

describe('Core helper coverage (crypto-stego-core.js & encoding-core.js)', () => {
  it('base64UrlDecodeUtf8 decodes URL-safe Base64 payloads', () => {
    const payload = 'hello world 🔐';
    const bytes = new TextEncoder().encode(payload);
    let b64 = btoa(String.fromCharCode(...bytes));
    b64 = b64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
    assert.equal(base64UrlDecodeUtf8(b64), payload);
    assert.equal(base64UrlDecodeUtf8(''), '');
  });

  it('getCryptoRandomInt validates bounds and returns in-range integers', () => {
    assert.equal(getCryptoRandomInt(0), 0);
    assert.equal(getCryptoRandomInt(-3), 0);
    assert.equal(getCryptoRandomInt(1.25), 0);

    const seen = new Set();
    for (let i = 0; i < 200; i++) {
      const v = getCryptoRandomInt(7);
      assert.ok(Number.isInteger(v) && v >= 0 && v < 7, `out of range: ${v}`);
      seen.add(v);
    }
    assert.equal(seen.size, 7, 'expected all residues to appear across 200 draws');
  });

  it('embeds and extracts arbitrary bytes through opaque-pixel LSBs', () => {
    const width = 8;
    const height = 8;
    const pixels = new Uint8Array(width * height * 4);
    for (let i = 3; i < pixels.length; i += 4) pixels[i] = 255;

    const secret = new Uint8Array([0, 1, 2, 127, 128, 255, 10, 20, 30]);
    const original = new Uint8Array(pixels);
    embedBytesInOpaquePixels(pixels, secret);
    assert.notDeepEqual(pixels, original);

    const { bytes } = extractBitsFromOpaquePixels(pixels, secret.length, 0);
    assert.deepEqual(bytes, secret);
  });

  it('readAsciiString trims NUL terminators and bounds reads safely', () => {
    const buf = new ArrayBuffer(12);
    const view = new DataView(buf);
    const text = 'ABC';
    for (let i = 0; i < text.length; i++) view.setUint8(i, text.charCodeAt(i));
    view.setUint8(3, 0);
    for (let i = 4; i < 7; i++) view.setUint8(i, 'X'.charCodeAt(0));

    assert.equal(readAsciiString(view, 0, 12), 'ABC');
    assert.equal(readAsciiString(view, 4, 8), 'XXX');
    assert.equal(readAsciiString(view, 100, 5), '');
    assert.equal(readAsciiString(view, 0, 0), '');
  });

  it('parseTiffHeader returns the supplied tags unchanged for malformed or tiny buffers', () => {
    const tiny = new DataView(new ArrayBuffer(4));
    assert.deepEqual(parseTiffHeader(tiny, 0, { kept: true }), { kept: true });

    const buf = new ArrayBuffer(16);
    const view = new DataView(buf);
    // Invalid endianness marker should be rejected without throwing.
    view.setUint16(0, 0x1234, true);
    assert.deepEqual(parseTiffHeader(view, 0, { kept: true }), { kept: true });
  });
});