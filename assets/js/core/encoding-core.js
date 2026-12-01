/**
 * Pure encoders, tokenizers, formatters, and binary parsers shared by Barcode Studio,
 * Regex Visualizer, QR Code Studio, SVG Minifier, and Photo Metadata Editor.
 */

export function escapeXml(str) {
  return String(str).replace(/[<>&'"]/g, (ch) => {
    switch (ch) {
      case '<': return '&lt;';
      case '>': return '&gt;';
      case '&': return '&amp;';
      case '\'': return '&apos;';
      case '"': return '&quot;';
      default: return ch;
    }
  });
}

export function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

export function formatBytes(bytes, decimals = 2) {
  if (!bytes || bytes === 0) return '0 Bytes';
  const k = 1024;
  const sizes = ['Bytes', 'KB', 'MB', 'GB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return parseFloat((bytes / Math.pow(k, i)).toFixed(decimals)) + ' ' + sizes[i];
}

// ============================================================================
// Barcode Studio (EAN-13, UPC-A, Code 128B, Code 39, ITF-14)
// ============================================================================

export const C128_PATTERNS = [
  '212222','222122','222221','121223','121322','131222','122213','122312','132212','221213',
  '221312','231212','112232','122132','122231','113222','123122','123221','223211','221132',
  '221231','213212','223112','312131','311222','321122','321221','312212','322112','322211',
  '212123','212321','232121','111323','131123','131321','112313','132113','132311','211313',
  '231113','231311','112133','112331','132131','113123','113321','133121','313121','211331',
  '231131','213113','213311','213131','311123','311321','331121','312113','312311','332111',
  '314111','221411','431111','111224','111422','121124','121421','141122','141221','112214',
  '112412','122114','122411','142112','142211','241211','221114','413111','241112','134111',
  '111242','121142','121241','114212','124112','124211','411212','421112','421211','212141',
  '214121','412121','111143','111341','131141','114113','114311','411113','411311','113141',
  '114131','311141','411131','211412','211214','211232','2331112',
];

export const EAN_L = ['0001101','0011001','0010011','0111101','0100011','0110001','0101111','0111011','0110111','0001011'];
export const EAN_G = ['0100111','0110011','0011011','0100001','0011101','0111001','0000101','0010001','0001001','0010111'];
export const EAN_R = ['1110010','1100110','1101100','1000010','1011100','1001110','1010000','1000100','1001000','1110100'];
export const EAN_PARITY = ['LLLLLL', 'LLGLGG', 'LLGGLG', 'LLGGGL', 'LGLLGG', 'LGGLLG', 'LGGGLL', 'LGLGLG', 'LGLGGL', 'LGGLGL'];

export const C39_MAP = {
  '0': '000110100', '1': '100100001', '2': '001100001', '3': '101100000',
  '4': '000110001', '5': '100110000', '6': '001110000', '7': '000100101',
  '8': '100100100', '9': '001100100', 'A': '100001001', 'B': '001001001',
  'C': '101001000', 'D': '000011001', 'E': '100011000', 'F': '001011000',
  'G': '000001101', 'H': '100001100', 'I': '001001100', 'J': '000011100',
  'K': '100000011', 'L': '001000011', 'M': '101000010', 'N': '000010011',
  'O': '100010010', 'P': '001010010', 'Q': '000000111', 'R': '100000110',
  'S': '001000110', 'T': '000010110', 'U': '110000001', 'V': '011000001',
  'W': '111000000', 'X': '010010001', 'Y': '110010000', 'Z': '011010000',
  '-': '010000101', '.': '110000100', ' ': '011000100', '$': '010101000',
  '/': '010100010', '+': '010001010', '%': '000101010', '*': '010010100',
};

export const BARCODE_PRESETS = {
  ean13: { format: 'EAN13', value: '899123456789' },
  code128: { format: 'CODE128', value: 'PKG-ID-2026-WIDI' },
  code39: { format: 'CODE39', value: 'ASSET-9901' },
  upca: { format: 'UPCA', value: '01234567890' },
  itf: { format: 'ITF14', value: '1001234567890' },
};

export function calculateMod10(digits) {
  let sum = 0;
  for (let i = digits.length - 1, weight = 3; i >= 0; i--, weight = weight === 3 ? 1 : 3) {
    sum += parseInt(digits[i], 10) * weight;
  }
  return (10 - (sum % 10)) % 10;
}

export function encodeEAN13(val) {
  const nums = String(val ?? '').trim();
  if (!/^\d+$/.test(nums)) throw new Error('EAN-13 accepts numeric digits only.');
  if (nums.length < 12) throw new Error('EAN-13 must have at least 12 numeric digits.');
  if (nums.length > 13) throw new Error('EAN-13 must have 12 or 13 numeric digits.');
  const base12 = nums.slice(0, 12);
  const checkDigit = calculateMod10(base12);
  if (nums.length === 13 && Number(nums[12]) !== checkDigit) {
    throw new Error(`Invalid EAN-13 check digit (expected ${checkDigit}, got ${nums[12]}).`);
  }
  const full13 = base12 + checkDigit;
  const first = parseInt(full13[0], 10);
  const parityPattern = EAN_PARITY[first];

  let bits = '101';
  for (let i = 1; i <= 6; i++) {
    const d = parseInt(full13[i], 10);
    bits += parityPattern[i - 1] === 'L' ? EAN_L[d] : EAN_G[d];
  }
  bits += '01010';
  for (let i = 7; i <= 12; i++) {
    bits += EAN_R[parseInt(full13[i], 10)];
  }
  bits += '101';
  return { bits, displayText: `${full13[0]} ${full13.slice(1, 7)} ${full13.slice(7)}`, checkDigit };
}

export function encodeUPCA(val) {
  const nums = String(val ?? '').trim();
  if (!/^\d+$/.test(nums)) throw new Error('UPC-A accepts numeric digits only.');
  if (nums.length < 11) throw new Error('UPC-A must have at least 11 numeric digits.');
  if (nums.length > 12) throw new Error('UPC-A must have 11 or 12 numeric digits.');
  const base11 = nums.slice(0, 11);
  const checkDigit = calculateMod10(base11);
  if (nums.length === 12 && Number(nums[11]) !== checkDigit) {
    throw new Error(`Invalid UPC-A check digit (expected ${checkDigit}, got ${nums[11]}).`);
  }
  const full12 = base11 + checkDigit;

  let bits = '101';
  for (let i = 0; i < 6; i++) bits += EAN_L[parseInt(full12[i], 10)];
  bits += '01010';
  for (let i = 6; i < 12; i++) bits += EAN_R[parseInt(full12[i], 10)];
  bits += '101';
  return { bits, displayText: `${full12[0]} ${full12.slice(1, 6)} ${full12.slice(6, 11)} ${full12[11]}`, checkDigit };
}

export function encodeCode128(text) {
  const raw = String(text || '');
  if (!raw) throw new Error('Please enter text to encode in Code 128.');
  const START_B = 104;
  const STOP = 106;
  const codes = [START_B];
  let checksum = START_B;

  for (let i = 0; i < raw.length; i++) {
    const codeVal = raw.charCodeAt(i) - 32;
    if (codeVal < 0 || codeVal > 95) throw new Error(`Character "${raw[i]}" not supported in Code 128B.`);
    codes.push(codeVal);
    checksum += codeVal * (i + 1);
  }
  codes.push(checksum % 103);
  codes.push(STOP);

  let bits = '';
  codes.forEach((c) => {
    const pat = C128_PATTERNS[c];
    for (let j = 0; j < pat.length; j++) {
      bits += (j % 2 === 0 ? '1' : '0').repeat(parseInt(pat[j], 10));
    }
  });
  return { bits, displayText: raw };
}

export function encodeCode39(text) {
  const clean = String(text || '').toUpperCase();
  if (!clean) throw new Error('Please enter text for Code 39.');
  if (clean.includes('*')) throw new Error('Character "*" is reserved as Code 39 delimiter and not supported in payload.');
  let bits = '';
  const full = '*' + clean + '*';
  for (let i = 0; i < full.length; i++) {
    const ch = full[i];
    const pat = C39_MAP[ch];
    if (!pat) throw new Error(`Character "${ch}" not supported in Code 39.`);
    for (let j = 0; j < 9; j++) {
      bits += (j % 2 === 0 ? '1' : '0').repeat(pat[j] === '1' ? 3 : 1);
    }
    bits += '0';
  }
  return { bits, displayText: clean };
}

export function encodeITF14(val) {
  const nums = String(val ?? '').trim();
  if (!/^\d+$/.test(nums)) throw new Error('ITF-14 accepts numeric digits only.');
  if (nums.length < 13) throw new Error('ITF-14 requires at least 13 digits.');
  if (nums.length > 14) throw new Error('ITF-14 must have 13 or 14 digits.');
  const base13 = nums.slice(0, 13);
  const checkDigit = calculateMod10(base13);
  if (nums.length === 14 && Number(nums[13]) !== checkDigit) {
    throw new Error(`Invalid ITF-14 check digit (expected ${checkDigit}, got ${nums[13]}).`);
  }
  const full14 = base13 + checkDigit;

  let bits = '1010';
  const patterns = ['00110', '10001', '01001', '11000', '00101', '10100', '01100', '00011', '10010', '01010'];
  for (let i = 0; i < 14; i += 2) {
    const p1 = patterns[parseInt(full14[i], 10)];
    const p2 = patterns[parseInt(full14[i + 1], 10)];
    for (let j = 0; j < 5; j++) {
      bits += '1'.repeat(p1[j] === '1' ? 3 : 1) + '0'.repeat(p2[j] === '1' ? 3 : 1);
    }
  }
  bits += '11101';
  return { bits, displayText: full14, checkDigit };
}

export function buildBarcodeSvg(format, value, opts = {}) {
  const height = opts.height ?? 80;
  const moduleWidth = opts.moduleWidth ?? 2;
  const barColor = opts.barColor ?? '#000000';
  const isTransparent = Boolean(opts.isTransparent);
  const bgColor = isTransparent ? 'none' : (opts.bgColor ?? '#ffffff');
  const showText = opts.showText ?? true;

  let encoded;
  if (format === 'EAN13') encoded = encodeEAN13(value);
  else if (format === 'UPCA') encoded = encodeUPCA(value);
  else if (format === 'CODE128') encoded = encodeCode128(value);
  else if (format === 'CODE39') encoded = encodeCode39(value);
  else if (format === 'ITF14') encoded = encodeITF14(value);
  else throw new Error(`Unsupported format: ${format}`);

  const bits = encoded.bits;
  const quietZone = 12;
  const totalModules = bits.length + quietZone * 2;
  const svgWidth = Math.round(totalModules * moduleWidth);
  const textHeight = showText ? 24 : 0;
  const svgHeight = height + textHeight + 16;
  const safeBarColor = escapeXml(barColor);
  const safeBgColor = escapeXml(bgColor);

  let svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${svgWidth}" height="${svgHeight}" viewBox="0 0 ${svgWidth} ${svgHeight}">`;
  if (!isTransparent) svg += `<rect width="100%" height="100%" fill="${safeBgColor}" />`;

  let i = 0;
  while (i < bits.length) {
    if (bits[i] === '1') {
      let run = 1;
      while (i + run < bits.length && bits[i + run] === '1') run++;
      const barX = (quietZone + i) * moduleWidth;
      const barW = run * moduleWidth;
      svg += `<rect x="${barX.toFixed(2)}" y="8" width="${barW.toFixed(2)}" height="${height}" fill="${safeBarColor}" />`;
      i += run;
    } else {
      i++;
    }
  }
  if (showText) {
    svg += `<text x="${(svgWidth / 2).toFixed(2)}" y="${height + 24}" fill="${safeBarColor}" font-family="'Fira Code', monospace" font-size="14" font-weight="600" text-anchor="middle" letter-spacing="1px">${escapeXml(encoded.displayText)}</text>`;
  }
  svg += `</svg>`;
  return { svg, encoded };
}

// ============================================================================
// Regex Visualizer
// ============================================================================

export function parseRegexTokens(pat) {
  const tokens = [];
  let i = 0;
  const len = pat.length;
  while (i < len) {
    const ch = pat[i];
    if (ch === '^') {
      tokens.push({ type: 'anchor', label: 'Start (^)' });
      i++;
    } else if (ch === '$') {
      tokens.push({ type: 'anchor', label: 'End ($)' });
      i++;
    } else if (ch === '.') {
      tokens.push({ type: 'wildcard', label: 'Any (.)' });
      i++;
    } else if (ch === '[') {
      let j = i + 1;
      if (j < len && pat[j] === '^') j++;
      if (j < len && pat[j] === ']') j++;
      while (j < len && pat[j] !== ']') {
        if (pat[j] === '\\') j++;
        j++;
      }
      tokens.push({ type: 'set', label: pat.slice(i, j + 1) });
      i = j + 1;
    } else if (ch === '(') {
      let j = i + 1;
      let depth = 1;
      let inClass = false;
      while (j < len && depth > 0) {
        if (pat[j] === '\\') j++;
        else if (inClass) {
          if (pat[j] === ']') inClass = false;
        } else if (pat[j] === '[') {
          if (pat[j + 1] === '^' && pat[j + 2] === ']') {
            j += 2;
            inClass = false;
          } else if (pat[j + 1] === ']') {
            j += 1;
            inClass = false;
          } else {
            inClass = true;
          }
        } else if (pat[j] === '(') depth++;
        else if (pat[j] === ')') depth--;
        j++;
      }
      tokens.push({ type: 'group', label: pat.slice(i, j) });
      i = j;
    } else if (ch === '*' || ch === '+' || ch === '?') {
      tokens.push({ type: 'quant', label: ch });
      i++;
    } else if (ch === '{') {
      let j = i + 1;
      while (j < len && pat[j] !== '}') j++;
      if (j < len && /^\{\d+(?:,\d*)?\}$/.test(pat.slice(i, j + 1))) {
        tokens.push({ type: 'quant', label: pat.slice(i, j + 1) });
        i = j + 1;
      } else {
        tokens.push({ type: 'lit', label: '"{"' });
        i++;
      }
    } else if (ch === '\\') {
      const next = pat[i + 1] || '';
      const isSetEscape = 'dDsSwWbBkKpP'.includes(next);
      tokens.push({ type: isSetEscape ? 'set' : 'lit', label: '\\' + next });
      i += 2;
    } else if (ch === '|') {
      tokens.push({ type: 'quant', label: 'OR (|)' });
      i++;
    } else {
      let lit = ch;
      let j = i + 1;
      while (j < len && !'^$.[]()*+?{\\|'.includes(pat[j])) {
        lit += pat[j];
        j++;
      }
      tokens.push({ type: 'lit', label: `"${lit}"` });
      i = j;
    }
  }
  return tokens;
}

export function runRegexMatches(pattern, flags, testStr, maxMatches = 1000) {
  const re = new RegExp(pattern, flags);
  const matches = [];
  if (pattern.length > 0) {
    if (re.global || re.sticky) {
      let match;
      let guard = 0;
      while ((match = re.exec(testStr)) !== null && guard < maxMatches) {
        guard++;
        matches.push(match);
        if (match[0].length === 0) {
          if (!re.global) break;
          if (re.lastIndex >= testStr.length) break;
          const cp = testStr.codePointAt(re.lastIndex);
          re.lastIndex += cp !== undefined && cp > 0xffff ? 2 : 1;
        }
      }
    } else {
      const match = re.exec(testStr);
      if (match) matches.push(match);
    }
  }
  return matches;
}

// ============================================================================
// QR Code Payload Formatter
// ============================================================================

export function buildQrPayload(type, fields = {}) {
  if (type === 'url') {
    return (fields.url || '').trim() || 'https://widifirmaan.web.id';
  } else if (type === 'text') {
    return (fields.text || '').trim() || 'WIDIFIRMAAN Tools';
  } else if (type === 'wifi') {
    const escWifi = (s) => String(s || '').replace(/([\\;,:"])/g, '\\$1');
    const ssid = escWifi((fields.ssid || '').trim());
    const auth = fields.auth || 'WPA';
    if (auth === 'nopass') {
      return `WIFI:S:${ssid};T:nopass;;`;
    }
    const pass = escWifi(fields.password || '');
    return `WIFI:S:${ssid};T:${auth};P:${pass};;`;
  } else if (type === 'whatsapp') {
    const phone = String(fields.phone || '').replace(/[^0-9]/g, '');
    const msg = encodeURIComponent((fields.message || '').trim());
    return `https://wa.me/${phone}${msg ? '?text=' + msg : ''}`;
  } else if (type === 'email') {
    const to = (fields.to || '').trim();
    const sub = encodeURIComponent((fields.subject || '').trim());
    const body = encodeURIComponent((fields.body || '').trim());
    return `mailto:${to}?subject=${sub}&body=${body}`;
  } else if (type === 'vcard') {
    const escVcard = (s) =>
      String(s || '')
        .trim()
        .replace(/([\\,;])/g, '\\$1')
        .replace(/\r?\n/g, '\\n');
    const name = escVcard(fields.name);
    const tel = escVcard(fields.tel);
    const email = escVcard(fields.email);
    const org = escVcard(fields.org);
    return `BEGIN:VCARD\nVERSION:3.0\nN:${name};;;\nFN:${name}\nORG:${org}\nTEL:${tel}\nEMAIL:${email}\nEND:VCARD`;
  }
  return 'https://widifirmaan.web.id';
}

// ============================================================================
// SVG Minifier
// ============================================================================

export function minifySvgMarkup(rawSvg, opts = {}) {
  const {
    stripDoctype = true,
    stripComments = true,
    stripMetadata = true,
    stripEditorTags = true,
    roundPrecision = true,
    collapseWhitespace = true,
  } = opts;

  let result = String(rawSvg || '').trim();
  if (!result) return '';

  if (stripDoctype) {
    result = result.replace(/<\?xml[^>]*\?>/gi, '');
    result = result.replace(/<!DOCTYPE[^>]*>/gi, '');
  }
  if (stripComments) {
    result = result.replace(/<!--[\s\S]*?-->/g, '');
  }
  if (stripMetadata) {
    result = result.replace(/<(metadata|desc|title)\b[^>]*\/>/gi, '');
    result = result.replace(/<metadata\b[^>]*>[\s\S]*?<\/metadata>/gi, '');
    result = result.replace(/<desc\b[^>]*>[\s\S]*?<\/desc>/gi, '');
    result = result.replace(/<title\b[^>]*>[\s\S]*?<\/title>/gi, '');
  }
  if (stripEditorTags) {
    result = result.replace(/<((?:inkscape|sodipodi|figma|sketch|adobe):[a-z0-9_-]+)\b[^>]*?(?:\/>|>[\s\S]*?<\/\1>)/gi, '');
    result = result.replace(/\s+(xmlns:inkscape|xmlns:sodipodi|xmlns:sketch|xmlns:adobe|xmlns:illustrator|xmlns:figma)=("[^"]*"|'[^']*')/gi, '');
    result = result.replace(/\s+(inkscape:[a-z0-9-]+|sodipodi:[a-z0-9-]+|sketch:[a-z0-9-]+|adobe:[a-z0-9-]+|figma:[a-z0-9-]+|data-name)=("[^"]*"|'[^']*')/gi, '');
    result = result.replace(/\s+xml:space=("[^"]*"|'[^']*')/gi, '');
  }
  if (roundPrecision) {
    result = result.replace(/(<[^>]+>)/g, (tag) =>
      tag.replace(/(\s+[a-zA-Z_][\w:-]*\s*=\s*)(["'])((?:(?!\2)[\s\S])*)\2/g, (full, prefix, quote, attrVal) => {
        if (/\s(?:id|class|href|xlink:href|version|font-family|aria-label)\s*=/i.test(prefix)) {
          return full;
        }
        const rounded = attrVal.replace(
          /(^|[\s,(:]|(?<![a-zA-Z])[MLHVCSQTAmlhvcsqta]|(?<=\d))(-?(?:\d+\.\d{3,}|\.\d{3,}))(?![0-9eE])/g,
          (m, lead, num) => {
            const val = parseFloat(num);
            if (!Number.isFinite(val)) return m;
            const fixed = parseFloat(val.toFixed(2));
            if (val !== 0 && fixed === 0) return m;
            let out = fixed.toString();
            if (/^-?\./.test(num)) out = out.replace(/^(-?)0\./, '$1.');
            return lead + out;
          }
        );
        return prefix + quote + rounded + quote;
      })
    );
  }
  if (collapseWhitespace) {
    const preservedTexts = [];
    result = result.replace(/<text\b[^>]*>[\s\S]*?<\/text>/gi, (m) => {
      const idx = preservedTexts.push(m) - 1;
      return `<text data-svg-ph="${idx}"/>`;
    });
    result = result.replace(/\s+/g, ' ').replace(/>\s+</g, '><');
    result = result.replace(/<text data-svg-ph="(\d+)"\/>/g, (_, idx) => preservedTexts[Number(idx)]);
  }
  return result.trim();
}

// ============================================================================
// Photo Metadata EXIF / TIFF Binary Parser
// ============================================================================

export function readAsciiString(view, offset, len) {
  if (offset < 0 || offset >= view.byteLength || len <= 0) return '';
  const safeEnd = Math.min(view.byteLength, offset + len);
  let str = '';
  for (let i = offset; i < safeEnd; i++) {
    const c = view.getUint8(i);
    if (c === 0) break;
    str += String.fromCharCode(c);
  }
  return str.trim();
}

function readUnsignedRational(view, offset, isLittle) {
  if (offset < 0 || offset + 8 > view.byteLength) return null;
  const num = view.getUint32(offset, isLittle);
  const den = view.getUint32(offset + 4, isLittle);
  if (den === 0) return null;
  return { num, den, value: num / den };
}

function readGpsCoord(view, offset, isLittle) {
  if (offset < 0 || offset + 24 > view.byteLength) return null;
  const deg = readUnsignedRational(view, offset, isLittle);
  const min = readUnsignedRational(view, offset + 8, isLittle);
  const sec = readUnsignedRational(view, offset + 16, isLittle);
  if (!deg || !min || !sec) return null;
  return deg.value + min.value / 60 + sec.value / 3600;
}

function parseIfdEntries(view, tiffOffset, ifdRelOffset, isLittle, parsedTags, gpsRaw = {}, visited = new Set()) {
  const ifdKey = `ifd:${ifdRelOffset}`;
  if (visited.has(ifdKey)) return;
  visited.add(ifdKey);
  const ifdStart = tiffOffset + ifdRelOffset;
  if (ifdStart < 0 || ifdStart + 2 > view.byteLength) return;
  const numEntries = view.getUint16(ifdStart, isLittle);
  const entriesStart = ifdStart + 2;

  for (let i = 0; i < numEntries; i++) {
    const entryPos = entriesStart + i * 12;
    if (entryPos + 12 > view.byteLength) break;
    const tag = view.getUint16(entryPos, isLittle);
    const count = view.getUint32(entryPos + 4, isLittle);
    const valOffsetRel = view.getUint32(entryPos + 8, isLittle);
    const valOffset = tiffOffset + valOffsetRel;

    if (tag === 0x0110) {
      parsedTags['Camera Model'] = readAsciiString(view, count <= 4 ? entryPos + 8 : valOffset, count);
    } else if (tag === 0x010F) {
      parsedTags['Camera Manufacturer'] = readAsciiString(view, count <= 4 ? entryPos + 8 : valOffset, count);
    } else if (tag === 0x0131) {
      parsedTags['Software'] = readAsciiString(view, count <= 4 ? entryPos + 8 : valOffset, count);
    } else if (tag === 0x0132 || tag === 0x9003) {
      const dt = readAsciiString(view, count <= 4 ? entryPos + 8 : valOffset, count);
      if (dt && (!parsedTags['Date Taken'] || tag === 0x9003)) parsedTags['Date Taken'] = dt;
    } else if (tag === 0x829A) {
      const r = readUnsignedRational(view, valOffset, isLittle);
      if (r && r.num > 0) {
        parsedTags['Shutter Speed'] = r.num >= r.den ? `${r.value.toFixed(1)} sec` : `1/${Math.round(r.den / r.num)} sec`;
      }
    } else if (tag === 0x829D) {
      const r = readUnsignedRational(view, valOffset, isLittle);
      if (r && r.num > 0) parsedTags['Aperture'] = `f/${r.value.toFixed(1)}`;
    } else if (tag === 0x920A) {
      const r = readUnsignedRational(view, valOffset, isLittle);
      if (r) parsedTags['Focal Length'] = `${parseFloat(r.value.toFixed(1))} mm`;
    } else if (tag === 0x8827) {
      if (count === 1 && entryPos + 10 <= view.byteLength) {
        parsedTags['ISO Speed'] = view.getUint16(entryPos + 8, isLittle);
      } else if (count > 1 && valOffset + 2 <= view.byteLength) {
        parsedTags['ISO Speed'] = view.getUint16(valOffset, isLittle);
      }
    } else if (tag === 0x8769 && valOffsetRel > 0) {
      parseIfdEntries(view, tiffOffset, valOffsetRel, isLittle, parsedTags, gpsRaw, visited);
    } else if (tag === 0x8825 && valOffsetRel > 0) {
      parseGpsIfdEntries(view, tiffOffset, valOffsetRel, isLittle, parsedTags, gpsRaw, visited);
    }
  }
}

function parseGpsIfdEntries(view, tiffOffset, ifdRelOffset, isLittle, parsedTags, gpsRaw, visited = new Set()) {
  const gpsKey = `gps:${ifdRelOffset}`;
  if (visited.has(gpsKey)) return;
  visited.add(gpsKey);
  const ifdStart = tiffOffset + ifdRelOffset;
  if (ifdStart < 0 || ifdStart + 2 > view.byteLength) return;
  const numEntries = view.getUint16(ifdStart, isLittle);
  const entriesStart = ifdStart + 2;

  for (let i = 0; i < numEntries; i++) {
    const entryPos = entriesStart + i * 12;
    if (entryPos + 12 > view.byteLength) break;
    const tag = view.getUint16(entryPos, isLittle);
    const count = view.getUint32(entryPos + 4, isLittle);
    const valOffsetRel = view.getUint32(entryPos + 8, isLittle);
    const valOffset = tiffOffset + valOffsetRel;

    if (tag === 0x0001) {
      gpsRaw.latRef = readAsciiString(view, entryPos + 8, Math.min(4, count || 2)).toUpperCase();
    } else if (tag === 0x0002 && count >= 3) {
      gpsRaw.latVal = readGpsCoord(view, valOffset, isLittle);
    } else if (tag === 0x0003) {
      gpsRaw.lonRef = readAsciiString(view, entryPos + 8, Math.min(4, count || 2)).toUpperCase();
    } else if (tag === 0x0004 && count >= 3) {
      gpsRaw.lonVal = readGpsCoord(view, valOffset, isLittle);
    }
  }

  if (typeof gpsRaw.latVal === 'number' && !Number.isNaN(gpsRaw.latVal)) {
    const signedLat = gpsRaw.latRef === 'S' ? -gpsRaw.latVal : gpsRaw.latVal;
    parsedTags['GPS Latitude'] = signedLat.toFixed(6);
  }
  if (typeof gpsRaw.lonVal === 'number' && !Number.isNaN(gpsRaw.lonVal)) {
    const signedLon = gpsRaw.lonRef === 'W' ? -gpsRaw.lonVal : gpsRaw.lonVal;
    parsedTags['GPS Longitude'] = signedLon.toFixed(6);
  }
}

export function parseTiffHeader(view, tiffOffset, parsedTags = {}) {
  if (tiffOffset + 8 > view.byteLength) return parsedTags;
  const endian = view.getUint16(tiffOffset);
  if (endian !== 0x4949 && endian !== 0x4D4D) return parsedTags;
  const isLittle = endian === 0x4949;

  const firstIFD = view.getUint32(tiffOffset + 4, isLittle);
  parseIfdEntries(view, tiffOffset, firstIFD, isLittle, parsedTags, {}, new Set());
  return parsedTags;
}

export function parseExifFromJpegBuffer(buffer) {
  const tags = {};
  const view = new DataView(buffer);
  if (view.byteLength >= 4 && view.getUint16(0) === 0xFFD8) {
    let offset = 2;
    while (offset + 2 <= view.byteLength) {
      if (view.getUint8(offset) !== 0xFF) break;
      while (offset + 1 < view.byteLength && view.getUint8(offset + 1) === 0xFF) {
        offset++;
      }
      if (offset + 2 > view.byteLength) break;
      const marker = view.getUint16(offset);
      offset += 2;
      if (marker === 0xFF00 || marker === 0xFF01 || (marker >= 0xFFD0 && marker <= 0xFFD8)) {
        continue;
      }
      if (marker === 0xFFDA || marker === 0xFFD9) {
        break;
      }
      if (offset + 2 > view.byteLength) break;
      if (marker === 0xFFE1) {
        const segLenOffset = offset;
        if (segLenOffset + 2 > view.byteLength) break;
        const length = view.getUint16(segLenOffset);
        if (length < 2 || segLenOffset + length > view.byteLength) break;
        const payloadStart = segLenOffset + 2;
        if (length >= 8 && payloadStart + 6 <= view.byteLength) {
          const exifHeader = String.fromCharCode(
            view.getUint8(payloadStart),
            view.getUint8(payloadStart + 1),
            view.getUint8(payloadStart + 2),
            view.getUint8(payloadStart + 3)
          );
          if (exifHeader === 'Exif' && view.getUint16(payloadStart + 4) === 0x0000) {
            parseTiffHeader(view, payloadStart + 6, tags);
            break;
          }
        }
        offset = segLenOffset + length;
      } else if ((marker & 0xFF00) === 0xFF00) {
        const len = view.getUint16(offset);
        if (len < 2 || offset + len > view.byteLength) break;
        offset += len;
      } else {
        break;
      }
    }
  }
  return tags;
}
