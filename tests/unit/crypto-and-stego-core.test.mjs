import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  ENC_MAGIC,
  packEncryptedContainer,
  unpackEncryptedContainerHeader,
  encryptBytesToContainer,
  decryptContainerBytes,
  inferDecryptedMimeType,
  countOpaquePixels,
  calcMaxStegoCapacityBytes,
  encodeTextIntoPixels,
  decodeTextFromPixels,
  DICEWARE_WORDLIST,
  generateRandomPassword,
  generatePassphrase,
  calculatePasswordEntropy,
  classifyPasswordStrength,
  encodeUtf8Base64,
  decodeUtf8Base64,
  parseJwtToken,
} from '../../assets/js/core/crypto-stego-core.js';

describe('File Encryptor Container & WebCrypto (crypto-stego-core.js)', () => {
  it('packs and validates ENC1 binary headers with UTF-8 filenames', () => {
    const salt = Uint8Array.from({ length: 16 }, (_, i) => i + 1);
    const iv = Uint8Array.from({ length: 12 }, (_, i) => i + 20);
    const cipher = Uint8Array.from({ length: 24 }, (_, i) => 200 - i);
    const container = packEncryptedContainer('rahasia-🔐.pdf', salt, iv, cipher);

    assert.deepEqual(container.slice(0, 4), ENC_MAGIC);
    const unpacked = unpackEncryptedContainerHeader(container.buffer);
    assert.equal(unpacked.originalName, 'rahasia-🔐.pdf');
    assert.deepEqual(unpacked.salt, salt);
    assert.deepEqual(unpacked.iv, iv);
    assert.deepEqual(unpacked.ciphertext, cipher);

    assert.throws(() => unpackEncryptedContainerHeader(new ArrayBuffer(10)), /too short/);
    const badMagic = new Uint8Array(container);
    badMagic[0] = 0x58;
    assert.throws(() => unpackEncryptedContainerHeader(badMagic.buffer), /Magic header "ENC1"/);
  });

  it('encrypts and decrypts binary data round-trip and rejects tampering/wrong passwords', async () => {
    const plain = new Uint8Array([0, 1, 2, 127, 128, 255, ...new TextEncoder().encode('Widi Secret')]);
    const container = await encryptBytesToContainer(plain, 'secret.txt', 'Pass#2026!', 1000);
    const restored = await decryptContainerBytes(container.buffer, 'Pass#2026!', 1000);

    assert.equal(restored.originalName, 'secret.txt');
    assert.deepEqual(restored.data, plain);

    await assert.rejects(() => decryptContainerBytes(container.buffer, 'WrongPass', 1000));

    const tampered = new Uint8Array(container);
    tampered[tampered.length - 1] ^= 0xff;
    await assert.rejects(() => decryptContainerBytes(tampered.buffer, 'Pass#2026!', 1000));
  });

  it('infers decrypted MIME types accurately', () => {
    assert.equal(inferDecryptedMimeType('doc.PDF'), 'application/pdf');
    assert.equal(inferDecryptedMimeType('img.png'), 'image/png');
    assert.equal(inferDecryptedMimeType('pic.jpeg'), 'image/jpeg');
    assert.equal(inferDecryptedMimeType('pic.webp'), 'image/webp');
    assert.equal(inferDecryptedMimeType('icon.svg'), 'image/svg+xml');
    assert.equal(inferDecryptedMimeType('data.json'), 'application/json');
    assert.equal(inferDecryptedMimeType('sheet.csv'), 'text/csv');
    assert.equal(inferDecryptedMimeType('clip.wav'), 'audio/wav');
    assert.equal(inferDecryptedMimeType('track.mp3'), 'audio/mpeg');
    assert.equal(inferDecryptedMimeType('vid.webm'), 'video/webm');
    assert.equal(inferDecryptedMimeType('archive.zip'), 'application/zip');
    assert.equal(inferDecryptedMimeType('note.txt'), 'text/plain');
    assert.equal(inferDecryptedMimeType('raw.bin'), 'application/octet-stream');

    assert.throws(
      () => packEncryptedContainer('a'.repeat(70000), new Uint8Array(16), new Uint8Array(12), new Uint8Array(16)),
      /Filename too long/
    );
  });
});

describe('LSB Steganography Engine (crypto-stego-core.js)', () => {
  it('computes capacity only from alpha===255 pixels and leaves transparent pixels untouched', async () => {
    // 200 pixels = 800 bytes RGBA; make first 10 pixels transparent (alpha=100), rest opaque (alpha=255)
    const pixels = new Uint8ClampedArray(200 * 4);
    for (let p = 0; p < 200; p++) {
      pixels[p * 4] = 120;
      pixels[p * 4 + 1] = 140;
      pixels[p * 4 + 2] = 160;
      pixels[p * 4 + 3] = p < 10 ? 100 : 255;
    }

    assert.equal(countOpaquePixels(pixels), 190);
    assert.equal(calcMaxStegoCapacityBytes(pixels), Math.floor((190 * 3) / 8));

    const msg = 'Halo Nusantara 🇮🇩!';
    await encodeTextIntoPixels(pixels, msg, '');
    // First 10 transparent pixels must remain untouched
    for (let p = 0; p < 10; p++) {
      assert.equal(pixels[p * 4], 120);
      assert.equal(pixels[p * 4 + 3], 100);
    }

    const decoded = await decodeTextFromPixels(pixels, '');
    assert.equal(decoded, msg);
  });

  it('supports password-protected AES-GCM steganography and rejects missing/wrong passwords or plain images', async () => {
    const pixels = new Uint8ClampedArray(400 * 4).fill(255);
    await encodeTextIntoPixels(pixels, 'Secret seed phrase', 'StegoKey!');

    await assert.rejects(() => decodeTextFromPixels(pixels, ''), /Please enter the password/);
    await assert.rejects(() => decodeTextFromPixels(pixels, 'BadKey'));
    assert.equal(await decodeTextFromPixels(pixels, 'StegoKey!'), 'Secret seed phrase');

    const cleanImage = new Uint8ClampedArray(64 * 4).fill(255);
    await assert.rejects(() => decodeTextFromPixels(cleanImage), /No steganographic message/);

    const tinyPixels = new Uint8ClampedArray(4 * 4).fill(255);
    await assert.rejects(() => encodeTextIntoPixels(tinyPixels, 'Too large for 4 pixels'), /not contain enough opaque pixels/);
  });
});

describe('Password Generator & Dev Toolbox Codecs (crypto-stego-core.js)', () => {
  it('generates passwords respecting length, charset toggles, and ambiguous exclusion', () => {
    for (let i = 0; i < 10; i++) {
      const pwd = generateRandomPassword({ length: 120, upper: true, lower: true, digits: true, symbols: true, noAmbiguous: true });
      assert.equal(pwd.length, 120);
      assert.equal(/[iIl1Lo0O]/.test(pwd), false, `Expected no ambiguous chars in ${pwd}`);
    }

    assert.equal(
      generateRandomPassword({ upper: false, lower: false, digits: false, symbols: false }),
      'Select at least one character type!'
    );

    const phrase = generatePassphrase({ words: 5, separator: '_', capitalize: true });
    const parts = phrase.split('_');
    assert.equal(parts.length, 5);
    parts.forEach((p) => {
      assert.ok(DICEWARE_WORDLIST.includes(p.toLowerCase()));
      assert.equal(p[0], p[0].toUpperCase());
    });

    const numPhrase = generatePassphrase({ words: 3, separator: 'num', capitalize: false });
    assert.match(numPhrase, /^[a-z]+\d[a-z]+\d[a-z]+$/);
  });

  it('calculates entropy and strength tiers accurately', () => {
    assert.equal(calculatePasswordEntropy('', 'random'), 0);
    assert.equal(calculatePasswordEntropy('Select at least one', 'random'), 0);
    const ent = calculatePasswordEntropy('Abcd1234!@#$', 'random');
    // Pool is 26+26+10+32 = 94 (12 * log2(94) ~= 78.65 bits)
    assert.equal(Math.round(ent), Math.round(12 * Math.log2(94)));
    assert.equal(classifyPasswordStrength(90).label, 'Very Strong');
    assert.equal(classifyPasswordStrength(80).label, 'Very Strong');
    assert.equal(classifyPasswordStrength(79).label, 'Strong');
    assert.equal(classifyPasswordStrength(60).label, 'Strong');
    assert.equal(classifyPasswordStrength(59).label, 'Moderate');
    assert.equal(classifyPasswordStrength(45).label, 'Moderate');
    assert.equal(classifyPasswordStrength(44).label, 'Weak');
    assert.equal(classifyPasswordStrength(30).label, 'Weak');
    assert.equal(classifyPasswordStrength(29).label, 'Very Weak');
  });

  it('encodes/decodes UTF-8 Base64 and parses JWT header/payload/expiry', () => {
    const sample = 'Halo Dunia! 🚀 café';
    const b64 = encodeUtf8Base64(sample);
    assert.equal(decodeUtf8Base64(b64), sample);
    assert.throws(() => decodeUtf8Base64('!!!not-base64!!!'));

    const b64Url = (obj) =>
      Buffer.from(JSON.stringify(obj), 'utf8').toString('base64url');

    const futureExp = Math.floor(Date.now() / 1000) + 3600;
    const validJwt = `${b64Url({ alg: 'HS256', typ: 'JWT' })}.${b64Url({ sub: '123', name: 'Widi', exp: futureExp })}.sig`;
    const parsedValid = parseJwtToken(validJwt);
    assert.equal(parsedValid.empty, false);
    assert.equal(parsedValid.header.alg, 'HS256');
    assert.equal(parsedValid.payload.name, 'Widi');
    assert.equal(parsedValid.hasExp, true);
    assert.equal(parsedValid.expired, false);

    const expiredJwt = `${b64Url({ alg: 'none' })}.${b64Url({ exp: 1000000 })}.`;
    assert.equal(parseJwtToken(expiredJwt).expired, true);

    const noExpJwt = `${b64Url({ alg: 'HS256' })}.${b64Url({ sub: 'abc' })}.sig`;
    const parsedNoExp = parseJwtToken(noExpJwt);
    assert.equal(parsedNoExp.hasExp, false);
    assert.equal(parsedNoExp.expired, null);

    assert.deepEqual(parseJwtToken('   '), { empty: true });
    assert.throws(() => parseJwtToken('onlyonepart'), /Invalid JWT format/);
    assert.throws(() => parseJwtToken(`${b64Url({ alg: 'HS256' })}.${b64Url({ sub: '1' })}`), /Invalid JWT format/);
    assert.throws(() => parseJwtToken(`${b64Url('string')}.${b64Url({ sub: '1' })}.sig`), /JSON object/);
    assert.throws(() => parseJwtToken(`${b64Url({ alg: 'HS256' })}.${b64Url(null)}.sig`), /JSON object/);
  });

  it('guarantees per-class diversity at minimal length, configured entropy tiers, stego header limits, and binary Base64 decoding', async () => {
    for (let i = 0; i < 20; i++) {
      const minPwd = generateRandomPassword({ length: 4, upper: true, lower: true, digits: true, symbols: true });
      assert.equal(minPwd.length, 4);
      assert.match(minPwd, /[A-Z]/);
      assert.match(minPwd, /[a-z]/);
      assert.match(minPwd, /[0-9]/);
      assert.match(minPwd, /[^A-Za-z0-9]/);
    }

    assert.equal(classifyPasswordStrength(90).label, 'Very Strong');
    assert.equal(classifyPasswordStrength(79).label, 'Strong');
    assert.equal(classifyPasswordStrength(65).label, 'Strong');
    assert.equal(classifyPasswordStrength(50).label, 'Moderate');

    // Password shorter than number of enabled groups still strictly respects requested length
    const shortMulti = generateRandomPassword({ length: 2, upper: true, lower: true, digits: true, symbols: true });
    assert.equal(shortMulti.length, 2);

    // Configured charset pool and numeric passphrase bonus must drive exact calculated entropy
    const smallPoolEnt = calculatePasswordEntropy('aaaa', 'random', 4, { upper: false, lower: true, digits: false, symbols: false });
    const fullPoolEnt = calculatePasswordEntropy('aaaa', 'random', 4, { upper: true, lower: true, digits: true, symbols: true });
    assert.equal(smallPoolEnt, Math.round(4 * Math.log2(26)));
    assert.equal(fullPoolEnt, Math.round(4 * Math.log2(26 + 26 + 10 + 26)));

    const numSepEnt = calculatePasswordEntropy('alpha9bravo8charlie', 'passphrase', 3, { separator: 'num' });
    const dashSepEnt = calculatePasswordEntropy('alpha-bravo-charlie', 'passphrase', 3, { separator: '-' });
    assert.equal(numSepEnt - dashSepEnt, 7);

    // Binary non-UTF-8 base64 fallback
    const decodedBin = decodeUtf8Base64(Buffer.from([0xff, 0xfe, 0x41]).toString('base64'));
    assert.equal(decodedBin.length, 3);
    assert.equal(decodedBin.charCodeAt(2), 0x41);

    // Non-numeric JWT exp must yield hasExp: false, expired: null
    const badExpJwt = `${Buffer.from('{"alg":"HS256"}').toString('base64url')}.${Buffer.from('{"exp":"not-num"}').toString('base64url')}.sig`;
    const parsedBadExp = parseJwtToken(badExpJwt);
    assert.equal(parsedBadExp.hasExp, false);
    assert.equal(parsedBadExp.expired, null);

    // Short <34B container AND >=34B truncated filename header bounds both reject cleanly
    const shortEnc = new Uint8Array(12);
    shortEnc.set([0x45, 0x4e, 0x43, 0x31], 0);
    await assert.rejects(() => decryptContainerBytes(shortEnc.buffer, 'pass1234'), /too short/i);
    const truncNameEnc = new Uint8Array(60);
    truncNameEnc.set([0x45, 0x4e, 0x43, 0x31], 0);
    new DataView(truncNameEnc.buffer).setUint16(32, 200, false);
    await assert.rejects(() => decryptContainerBytes(truncNameEnc.buffer, 'pass1234'), /Corrupted container header/i);

    // Corrupted stego header claiming huge payload length must reject cleanly via header-capacity check
    const corrupted = new Uint8ClampedArray(64 * 4).fill(255);
    await encodeTextIntoPixels(corrupted, 'ok', '');
    // Flip high bits of embedded payload length in the header region
    for (let ch = 0; ch < 24; ch++) {
      const px = Math.floor((24 + ch) / 3);
      const comp = (24 + ch) % 3;
      corrupted[px * 4 + comp] |= 1;
    }
    await assert.rejects(() => decodeTextFromPixels(corrupted, ''), /corrupted|exceed|header|No steganographic/i);

    // Encrypted stego header claiming < 16 bytes rejects cleanly
    await assert.rejects(async () => {
      const p2 = new Uint8ClampedArray(64 * 4).fill(255);
      await encodeTextIntoPixels(p2, 'hello', '');
      p2[Math.floor(71 / 3) * 4 + (71 % 3)] |= 1;
      await decodeTextFromPixels(p2, 'secret');
    }, /corrupted|short|Decrypt|failed/i);
  });
});
