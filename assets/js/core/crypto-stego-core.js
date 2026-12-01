/**
 * Pure cryptographic containers, steganography bit-packing, password generation/entropy,
 * and JSON/Base64/JWT codec helpers. Works natively with standard Web Crypto in Chrome & Node 26+.
 */

export const ENC_MAGIC = new Uint8Array([0x45, 0x4E, 0x43, 0x31]); // 'ENC1'
export const STEG_MAGIC = [0x53, 0x54, 0x45, 0x47]; // 'STEG'

// ============================================================================
// File Encryptor (.enc binary container + PBKDF2 / AES-256-GCM)
// ============================================================================

export async function deriveFileAesKey(password, salt, iterations = 100000) {
  const subtle = globalThis.crypto.subtle;
  const passKey = await subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveKey']);
  return subtle.deriveKey(
    { name: 'PBKDF2', salt, iterations, hash: 'SHA-256' },
    passKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

export function packEncryptedContainer(originalFilename, salt, iv, ciphertextBytes) {
  const nameBytes = new TextEncoder().encode(originalFilename || 'file.bin');
  const nameLen = nameBytes.length;
  if (nameLen > 65535) {
    throw new Error('Filename too long for ENC1 container header.');
  }
  const totalSize = 4 + 16 + 12 + 2 + nameLen + ciphertextBytes.byteLength;
  const container = new Uint8Array(totalSize);

  container.set(ENC_MAGIC, 0);
  container.set(salt, 4);
  container.set(iv, 20);
  new DataView(container.buffer).setUint16(32, nameLen, false);
  container.set(nameBytes, 34);
  container.set(new Uint8Array(ciphertextBytes), 34 + nameLen);
  return container;
}

export function unpackEncryptedContainerHeader(encBuffer) {
  if (encBuffer.byteLength < 34 + 16) {
    throw new Error('File is too short to be a valid encrypted container.');
  }
  const headerBytes = new Uint8Array(encBuffer, 0, 4);
  const isEnc1 = headerBytes[0] === 0x45 && headerBytes[1] === 0x4E && headerBytes[2] === 0x43 && headerBytes[3] === 0x31;
  if (!isEnc1) {
    throw new Error('Invalid file format. Magic header "ENC1" not found.');
  }
  const nameLen = new DataView(encBuffer).getUint16(32, false);
  if (encBuffer.byteLength < 34 + nameLen + 16) {
    throw new Error('Corrupted container header.');
  }
  return {
    salt: new Uint8Array(encBuffer, 4, 16),
    iv: new Uint8Array(encBuffer, 20, 12),
    originalName: new TextDecoder().decode(new Uint8Array(encBuffer, 34, nameLen)),
    ciphertext: new Uint8Array(encBuffer, 34 + nameLen),
  };
}

export async function encryptBytesToContainer(plainBytes, originalFilename, password, iterations = 100000) {
  const salt = globalThis.crypto.getRandomValues(new Uint8Array(16));
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
  const aesKey = await deriveFileAesKey(password, salt, iterations);
  const ciphertext = await globalThis.crypto.subtle.encrypt({ name: 'AES-GCM', iv }, aesKey, plainBytes);
  return packEncryptedContainer(originalFilename, salt, iv, ciphertext);
}

export async function decryptContainerBytes(encArrayBuffer, password, iterations = 100000) {
  const { salt, iv, originalName, ciphertext } = unpackEncryptedContainerHeader(encArrayBuffer);
  const aesKey = await deriveFileAesKey(password, salt, iterations);
  const decryptedBuffer = await globalThis.crypto.subtle.decrypt({ name: 'AES-GCM', iv }, aesKey, ciphertext);
  return { originalName: originalName || 'decrypted_file', data: new Uint8Array(decryptedBuffer) };
}

export function inferDecryptedMimeType(filename) {
  const lower = (filename || '').toLowerCase();
  if (lower.endsWith('.pdf')) return 'application/pdf';
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  if (lower.endsWith('.webp')) return 'image/webp';
  if (lower.endsWith('.svg')) return 'image/svg+xml';
  if (lower.endsWith('.txt')) return 'text/plain';
  if (lower.endsWith('.json')) return 'application/json';
  if (lower.endsWith('.csv')) return 'text/csv';
  if (lower.endsWith('.wav')) return 'audio/wav';
  if (lower.endsWith('.mp3')) return 'audio/mpeg';
  if (lower.endsWith('.webm')) return 'video/webm';
  if (lower.endsWith('.zip')) return 'application/zip';
  return 'application/octet-stream';
}

// ============================================================================
// Steganography (LSB on alpha===255 pixels + STEG Header + Optional AES-GCM)
// ============================================================================

export async function deriveStegoKey(pass, salt) {
  const subtle = globalThis.crypto.subtle;
  const baseKey = await subtle.importKey('raw', new TextEncoder().encode(pass), 'PBKDF2', false, ['deriveKey']);
  return subtle.deriveKey(
    { name: 'PBKDF2', salt, iterations: 10000, hash: 'SHA-256' },
    baseKey,
    { name: 'AES-GCM', length: 128 },
    false,
    ['encrypt', 'decrypt']
  );
}

export function countOpaquePixels(pixels) {
  let opaquePixels = 0;
  for (let i = 3; i < pixels.length; i += 4) {
    if (pixels[i] === 255) opaquePixels++;
  }
  return opaquePixels;
}

export function calcMaxStegoCapacityBytes(pixels) {
  return Math.floor((countOpaquePixels(pixels) * 3) / 8);
}

export function embedBytesInOpaquePixels(pixels, fullData) {
  let bitIndex = 0;
  const totalBits = fullData.length * 8;
  for (let i = 0; i < pixels.length && bitIndex < totalBits; i++) {
    if ((i & 3) === 3 || pixels[i | 3] !== 255) continue;
    const byteIndex = Math.floor(bitIndex / 8);
    const bitPos = 7 - (bitIndex % 8);
    const bit = (fullData[byteIndex] >> bitPos) & 1;
    pixels[i] = (pixels[i] & ~1) | bit;
    bitIndex++;
  }
  if (bitIndex < totalBits) {
    throw new Error('Image does not contain enough opaque pixels to store this message.');
  }
  return pixels;
}

export function extractBitsFromOpaquePixels(pixels, numBytes, startBit = 0) {
  const bytes = new Uint8Array(numBytes);
  let bitIndex = 0;
  let currentPixelChannel = 0;
  let pixelPos = 0;

  while (pixelPos < pixels.length && currentPixelChannel < startBit) {
    if ((pixelPos & 3) !== 3 && pixels[pixelPos | 3] === 255) currentPixelChannel++;
    pixelPos++;
  }
  while (pixelPos < pixels.length && bitIndex < numBytes * 8) {
    if ((pixelPos & 3) !== 3 && pixels[pixelPos | 3] === 255) {
      const bit = pixels[pixelPos] & 1;
      const byteIdx = Math.floor(bitIndex / 8);
      const bitPos = 7 - (bitIndex % 8);
      bytes[byteIdx] |= bit << bitPos;
      bitIndex++;
    }
    pixelPos++;
  }
  return { bytes, endChannel: currentPixelChannel + bitIndex };
}

export async function encodeTextIntoPixels(pixels, secretText, password = '') {
  const textBytes = new TextEncoder().encode(secretText);
  let payloadBytes = textBytes;
  let isEncrypted = 0;
  let salt = null;
  let iv = null;

  if (password && password.length > 0) {
    isEncrypted = 1;
    salt = globalThis.crypto.getRandomValues(new Uint8Array(16));
    iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
    const key = await deriveStegoKey(password, salt);
    payloadBytes = new Uint8Array(await globalThis.crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, textBytes));
  }

  const headerLen = isEncrypted ? (9 + 16 + 12) : 9;
  const fullData = new Uint8Array(headerLen + payloadBytes.length);
  fullData.set(STEG_MAGIC, 0);
  new DataView(fullData.buffer).setUint32(4, payloadBytes.length, false);
  fullData[8] = isEncrypted;

  let offset = 9;
  if (isEncrypted) {
    fullData.set(salt, offset);
    offset += 16;
    fullData.set(iv, offset);
    offset += 12;
  }
  fullData.set(payloadBytes, offset);
  return embedBytesInOpaquePixels(pixels, fullData);
}

export async function decodeTextFromPixels(pixels, password = '') {
  const { bytes: headerBytes } = extractBitsFromOpaquePixels(pixels, 9, 0);
  const isSteg = headerBytes[0] === 0x53 && headerBytes[1] === 0x54 && headerBytes[2] === 0x45 && headerBytes[3] === 0x47;
  if (!isSteg) {
    throw new Error('No steganographic message detected in this image.');
  }
  const dataLen = new DataView(headerBytes.buffer).getUint32(4, false);
  if (headerBytes[8] !== 0 && headerBytes[8] !== 1) {
    throw new Error('Corrupted or invalid hidden data header.');
  }
  const isEncrypted = headerBytes[8] === 1;
  const maxOpaqueBytes = calcMaxStegoCapacityBytes(pixels);
  const headerOverhead = isEncrypted ? 37 : 9;
  if (dataLen <= 0 || dataLen > Math.max(0, maxOpaqueBytes - headerOverhead)) {
    throw new Error('Corrupted or invalid hidden data length.');
  }
  if (isEncrypted && dataLen < 16) {
    throw new Error('Corrupted encrypted hidden payload.');
  }

  let salt = null;
  let iv = null;
  let payloadOffsetChannel = 9 * 8;
  if (isEncrypted) {
    const { bytes: cryptoParams } = extractBitsFromOpaquePixels(pixels, 28, 9 * 8);
    salt = cryptoParams.slice(0, 16);
    iv = cryptoParams.slice(16, 28);
    payloadOffsetChannel = (9 + 28) * 8;
  }

  const { bytes: payloadBytes } = extractBitsFromOpaquePixels(pixels, dataLen, payloadOffsetChannel);
  if (isEncrypted) {
    if (!password) {
      throw new Error('This hidden message is encrypted. Please enter the password.');
    }
    const key = await deriveStegoKey(password, salt);
    const decrypted = await globalThis.crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, payloadBytes);
    return new TextDecoder().decode(decrypted);
  }
  return new TextDecoder().decode(payloadBytes);
}

// ============================================================================
// Password Generator & Entropy
// ============================================================================

export const DICEWARE_WORDLIST = [
  'apple','anchor','arrow','badger','beacon','breeze','bridge','bubble','candle','canyon','carpet','castle',
  'cherry','cipher','clover','comet','compass','copper','crater','crystal','dagger','dolphin','dragon','ember',
  'falcon','feather','forest','fountain','frost','galaxy','glacier','granite','harbor','hawk','horizon','island',
  'jaguar','jungle','knight','lagoon','lantern','leopard','lightning','lizard','lotus','magnet','meadow','meteor',
  'mirage','monarch','nebula','nexus','oasis','ocean','octopus','orbit','orchid','panther','pebble','phoenix',
  'pillar','planet','portal','prism','pyramid','quartz','radar','raven','reef','river','rocket','ruby',
  'saddle','safari','sapphire','shadow','shield','silver','solar','spark','spiral','statue','storm','stream',
  'summit','temple','thunder','tiger','timber','topaz','tornado','tower','tunnel','valley','velvet','vessel',
  'volcano','vortex','walrus','wave','whisper','willow','wizard','wolf','zenith','zephyr',
];

export function getCryptoRandomInt(max) {
  if (!Number.isInteger(max) || max <= 0) return 0;
  const arr = new Uint32Array(1);
  const limit = Math.floor(0x100000000 / max) * max;
  while (true) {
    globalThis.crypto.getRandomValues(arr);
    if (arr[0] < limit) return arr[0] % max;
  }
}

export function generateRandomPassword(opts = {}) {
  const { upper = true, lower = true, digits = true, symbols = true, noAmbiguous = false, length = 16 } = opts;
  const rawGroups = [];
  if (upper) rawGroups.push('ABCDEFGHIJKLMNOPQRSTUVWXYZ');
  if (lower) rawGroups.push('abcdefghijklmnopqrstuvwxyz');
  if (digits) rawGroups.push('0123456789');
  if (symbols) rawGroups.push('!@#$%^&*()_+-=[]{}|;:,.<>?');

  const groups = rawGroups
    .map((g) => (noAmbiguous ? g.replace(/[iIl1Lo0O]/g, '') : g))
    .filter((g) => g.length > 0);
  const charset = groups.join('');
  if (!charset) return 'Select at least one character type!';

  const chars = [];
  if (length >= groups.length) {
    for (const g of groups) {
      chars.push(g[getCryptoRandomInt(g.length)]);
    }
  }
  while (chars.length < length) {
    chars.push(charset[getCryptoRandomInt(charset.length)]);
  }
  for (let i = chars.length - 1; i > 0; i--) {
    const j = getCryptoRandomInt(i + 1);
    const tmp = chars[i];
    chars[i] = chars[j];
    chars[j] = tmp;
  }
  return chars.join('');
}

export function generatePassphrase(opts = {}) {
  const { words = 4, separator = '-', capitalize = true } = opts;
  const selected = [];
  for (let i = 0; i < words; i++) {
    let w = DICEWARE_WORDLIST[getCryptoRandomInt(DICEWARE_WORDLIST.length)];
    if (capitalize) w = w.charAt(0).toUpperCase() + w.slice(1);
    selected.push(w);
  }
  if (separator === 'num') {
    let res = selected[0];
    for (let i = 1; i < selected.length; i++) res += getCryptoRandomInt(10) + selected[i];
    return res;
  }
  return selected.join(separator);
}

export function calculatePasswordEntropy(pwd, mode = 'random', wordCount = 4, opts = null) {
  if (!pwd || pwd.startsWith('Select')) return 0;
  if (mode === 'passphrase') {
    const wordEntropy = wordCount * Math.log2(DICEWARE_WORDLIST.length);
    const numBonus = opts && opts.separator === 'num' ? Math.max(0, wordCount - 1) * Math.log2(10) : 0;
    return Math.round(wordEntropy + numBonus);
  }
  let pool = 0;
  if (opts && typeof opts === 'object') {
    let charset = '';
    if (opts.upper) charset += 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
    if (opts.lower) charset += 'abcdefghijklmnopqrstuvwxyz';
    if (opts.digits) charset += '0123456789';
    if (opts.symbols) charset += '!@#$%^&*()_+-=[]{}|;:,.<>?';
    if (opts.noAmbiguous) charset = charset.replace(/[iIl1Lo0O]/g, '');
    pool = charset.length;
  } else {
    if (/[a-z]/.test(pwd)) pool += 26;
    if (/[A-Z]/.test(pwd)) pool += 26;
    if (/[0-9]/.test(pwd)) pool += 10;
    if (/[^a-zA-Z0-9]/.test(pwd)) pool += 32;
  }
  if (pool <= 0) return 0;
  return Math.round(pwd.length * Math.log2(Math.max(2, pool)));
}

export function classifyPasswordStrength(entropy) {
  if (entropy >= 80) return { label: 'Very Strong', color: '#10b981', pct: 100, crackTime: 'Centuries+' };
  if (entropy >= 60) return { label: 'Strong', color: '#22c55e', pct: 85, crackTime: '100+ years' };
  if (entropy >= 45) return { label: 'Moderate', color: '#eab308', pct: 60, crackTime: 'Several months' };
  if (entropy >= 30) return { label: 'Weak', color: '#f97316', pct: 38, crackTime: 'A few minutes' };
  return { label: 'Very Weak', color: '#ef4444', pct: 20, crackTime: '< 1 second' };
}

// ============================================================================
// Developer Toolbox (JSON / UTF-8 Base64 / URL / JWT)
// ============================================================================

export function encodeUtf8Base64(text) {
  const bytes = new TextEncoder().encode(String(text ?? ''));
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(bin);
}

function decodeBase64Flexible(rawB64) {
  const bin = atob(rawB64);
  const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return bin;
  }
}

export function decodeUtf8Base64(b64) {
  return decodeBase64Flexible(String(b64).trim());
}

export function base64UrlDecodeUtf8(str) {
  let base64 = String(str).replace(/-/g, '+').replace(/_/g, '/');
  while (base64.length % 4) base64 += '=';
  return decodeBase64Flexible(base64);
}

export function parseJwtToken(token, nowMs = Date.now()) {
  const clean = String(token || '').trim();
  if (!clean) return { empty: true };
  const parts = clean.split('.');
  if (parts.length !== 3) {
    throw new Error('Invalid JWT format (expected header.payload.signature).');
  }
  const header = JSON.parse(base64UrlDecodeUtf8(parts[0]));
  const payload = JSON.parse(base64UrlDecodeUtf8(parts[1]));
  if (!header || typeof header !== 'object' || Array.isArray(header)) {
    throw new Error('JWT header must decode to a JSON object.');
  }
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new Error('JWT payload must decode to a JSON object.');
  }
  const hasExp = typeof payload.exp === 'number' && Number.isFinite(payload.exp);
  const expired = hasExp ? nowMs >= payload.exp * 1000 : null;
  return { empty: false, header, payload, hasExp, expired };
}
