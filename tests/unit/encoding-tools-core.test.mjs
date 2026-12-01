import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  escapeXml,
  escapeHtml,
  formatBytes,
  calculateMod10,
  encodeEAN13,
  encodeUPCA,
  encodeCode128,
  encodeCode39,
  encodeITF14,
  buildBarcodeSvg,
  parseRegexTokens,
  runRegexMatches,
  buildQrPayload,
  minifySvgMarkup,
  parseExifFromJpegBuffer,
} from '../../assets/js/core/encoding-core.js';

describe('Barcode Studio Encoders (encoding-core.js)', () => {
  it('computes Mod-10 check digits and encodes EAN-13, UPC-A, and ITF-14 to standard bit widths', () => {
    assert.equal(calculateMod10('899123456789'), 1);
    const ean = encodeEAN13('899123456789');
    assert.equal(ean.bits.length, 95);
    assert.equal(ean.checkDigit, 1);
    assert.equal(ean.displayText, '8 991234 567891');
    assert.throws(() => encodeEAN13('12345'), /at least 12/);

    const upca = encodeUPCA('01234567890');
    assert.equal(upca.bits.length, 95);
    assert.equal(upca.displayText, '0 12345 67890 5');
    assert.throws(() => encodeUPCA('123'), /at least 11/);

    const itf = encodeITF14('1001234567890');
    assert.equal(itf.displayText.length, 14);
    assert.ok(itf.bits.startsWith('1010') && itf.bits.endsWith('11101'));
    assert.throws(() => encodeITF14('999'), /at least 13/);
  });

  it('encodes Code 128B and Code 39 and rejects unsupported characters', () => {
    const c128 = encodeCode128('PKG-2026');
    assert.ok(c128.bits.length > 0 && /^[01]+$/.test(c128.bits));
    assert.throws(() => encodeCode128(''), /enter text/);
    assert.throws(() => encodeCode128('Halo™'), /not supported in Code 128B/);

    const c39 = encodeCode39('asset-99');
    assert.equal(c39.displayText, 'ASSET-99');
    assert.throws(() => encodeCode39('LOWER@'), /not supported in Code 39/);
  });

  it('renders XML-safe SVG strings with optional transparent background', () => {
    const { svg } = buildBarcodeSvg('CODE128', 'A&B<1>', { isTransparent: true, showText: true });
    assert.ok(svg.startsWith('<svg xmlns="http://www.w3.org/2000/svg"'));
    assert.equal(svg.includes('<rect width="100%" height="100%"'), false);
    assert.ok(svg.includes('A&amp;B&lt;1&gt;'));
  });
});

describe('Regex Visualizer & QR Payload Builder (encoding-core.js)', () => {
  it('tokenizes regex patterns and runs global/single matches with zero-length loop guard', () => {
    const tokens = parseRegexTokens('^(\\d{4})-[a-z]+|foo$');
    assert.deepEqual(
      tokens.map((t) => t.type),
      ['anchor', 'group', 'lit', 'set', 'quant', 'quant', 'lit', 'anchor']
    );

    const matches = runRegexMatches('(\\w+)@([a-z.]+)', 'g', 'a@b.com and c@d.org');
    assert.equal(matches.length, 2);
    assert.equal(matches[0][1], 'a');
    assert.equal(matches[1][2], 'd.org');

    const zeroLen = runRegexMatches('a*', 'g', 'aba');
    assert.ok(zeroLen.length <= 10);
    assert.throws(() => runRegexMatches('[unclosed', 'g', 'abc'), SyntaxError);
  });

  it('formats QR payloads across all 6 content types', () => {
    assert.equal(buildQrPayload('url', { url: ' https://example.com ' }), 'https://example.com');
    assert.equal(buildQrPayload('url', {}), 'https://widifirmaan.web.id');
    assert.equal(buildQrPayload('wifi', { ssid: 'Office', password: 'secret', auth: 'WPA' }), 'WIFI:S:Office;T:WPA;P:secret;;');
    assert.equal(buildQrPayload('whatsapp', { phone: '+62 812-345', message: 'Hi there' }), 'https://wa.me/62812345?text=Hi%20there');
    assert.equal(buildQrPayload('email', { to: 'a@b.c', subject: 'Hello', body: 'Test' }), 'mailto:a@b.c?subject=Hello&body=Test');
    const vc = buildQrPayload('vcard', { name: 'Widi', tel: '123', email: 'w@e.id', org: 'Lab' });
    assert.ok(vc.includes('BEGIN:VCARD') && vc.includes('ORG:Lab') && vc.includes('END:VCARD'));
  });
});

describe('SVG Minifier, Escapers & EXIF Binary Parser (encoding-core.js)', () => {
  it('minifies SVG with fine-grained toggle options', () => {
    const sample = `<?xml version="1.0"?><!DOCTYPE svg><svg inkscape:version="1.2" viewBox="0 0 10 10"><!-- cmt --><metadata>meta</metadata><title>t</title><rect x="1.23456" /></svg>`;
    const full = minifySvgMarkup(sample);
    assert.equal(full, '<svg viewBox="0 0 10 10"><rect x="1.23" /></svg>');

    const keepPrecision = minifySvgMarkup('<svg><rect x="1.23456" /></svg>', { roundPrecision: false });
    assert.ok(keepPrecision.includes('1.23456'));
  });

  it('escapes HTML and XML special characters and formats byte units', () => {
    assert.equal(escapeHtml('<script>"a"&</script>'), '&lt;script&gt;"a"&amp;&lt;/script&gt;');
    assert.equal(escapeXml(`'a'<"b">&`), '&apos;a&apos;&lt;&quot;b&quot;&gt;&amp;');
    assert.equal(formatBytes(0), '0 Bytes');
    assert.equal(formatBytes(1536), '1.5 KB');
  });

  it('parses synthetic JPEG APP1 EXIF little-endian TIFF tags and ignores malformed data', () => {
    // Build minimal JPEG: SOI (FFD8) + APP1 (FFE1) length + "Exif\0\0" + TIFF "II" + 4 entries
    const buf = new ArrayBuffer(128);
    const v = new DataView(buf);
    v.setUint16(0, 0xFFD8); // SOI
    v.setUint16(2, 0xFFE1); // APP1
    v.setUint16(4, 110);    // APP1 length
    // "Exif\0\0" at offset 6..11
    [0x45, 0x78, 0x69, 0x66, 0, 0].forEach((b, i) => v.setUint8(6 + i, b));

    const tiff = 12;
    v.setUint16(tiff, 0x4949); // Little-endian 'II'
    v.setUint32(tiff + 4, 8, true); // first IFD offset relative to tiff = 8 -> byte 20
    const ifd = tiff + 8;
    v.setUint16(ifd, 3, true); // 3 entries

    // Entry 0: Make (0x010F), inline ASCII "Sony" (count=4)
    v.setUint16(ifd + 2, 0x010F, true);
    v.setUint32(ifd + 6, 4, true);
    'Sony'.split('').forEach((c, idx) => v.setUint8(ifd + 10 + idx, c.charCodeAt(0)));

    // Entry 1: ISO (0x8827) = 400
    v.setUint16(ifd + 14, 0x8827, true);
    v.setUint32(ifd + 18, 1, true);
    v.setUint16(ifd + 22, 400, true);

    // Entry 2: ExposureTime (0x829A) rational at tiff+64 -> 1/250
    v.setUint16(ifd + 26, 0x829A, true);
    v.setUint32(ifd + 30, 1, true);
    v.setUint32(ifd + 34, 64, true);
    v.setUint32(tiff + 64, 1, true);
    v.setUint32(tiff + 68, 250, true);

    const tags = parseExifFromJpegBuffer(buf);
    assert.equal(tags['Camera Manufacturer'], 'Sony');
    assert.equal(tags['ISO Speed'], 400);
    assert.equal(tags['Shutter Speed'], '1/250 sec');

    assert.deepEqual(parseExifFromJpegBuffer(new ArrayBuffer(4)), {});
  });

  it('validates strict barcode inputs, regex class groups, WiFi QR escaping, self-closing SVG cleanup, and big-endian XMP/SubIFD/GPS EXIF', async () => {
    const enc = await import('../../assets/js/core/encoding-core.js');

    // Barcode strict validation
    assert.throws(() => enc.encodeEAN13('12345678901a'));
    assert.throws(() => enc.encodeEAN13('4006381333930')); // bad check digit (expected 1)
    assert.equal(enc.encodeEAN13('4006381333931').bits.length, 95);
    assert.throws(() => enc.encodeUPCA('036000291459')); // bad check digit
    assert.throws(() => enc.encodeITF14('10012345678900')); // bad check digit
    assert.throws(() => enc.encodeCode39('AB*CD')); // disallowed mid-payload '*'

    // Regex tokenizer: character classes with parentheses inside groups and unclosed '{'
    const tokParenClass = enc.parseRegexTokens('^([()])+$');
    assert.ok(tokParenClass.some((t) => t.type === 'group' && t.label.includes('[()]')));
    const tokUnclosedBrace = enc.parseRegexTokens('a{2');
    assert.ok(tokUnclosedBrace.some((t) => t.type === 'lit' && t.label.includes('{')));

    // QR WiFi escaping & nopass omitting P:
    assert.equal(
      enc.buildQrPayload('wifi', { ssid: 'Lab;A:1', password: 'a,b\\c"d', auth: 'WPA' }),
      'WIFI:S:Lab\\;A\\:1;T:WPA;P:a\\,b\\\\c\\"d;;'
    );
    assert.equal(enc.buildQrPayload('wifi', { ssid: 'OpenGuest', password: 'ignored', auth: 'nopass' }), 'WIFI:S:OpenGuest;T:nopass;;');

    // Self-closing SVG metadata/title/desc & text-safe precision rounding
    const minified = enc.minifySvgMarkup('<svg><metadata/><title/><desc/><path d="M1.23456 2.34567"/><text>v1.23456</text></svg>');
    assert.equal(minified, '<svg><path d="M1.23 2.35"/><text>v1.23456</text></svg>');

    // Multi-APP1 JPEG skipping XMP before Big-Endian 'MM' TIFF with SubIFD + GPS
    const jpeg = new ArrayBuffer(256);
    const dv = new DataView(jpeg);
    let p = 0;
    dv.setUint16(p, 0xffd8); p += 2; // SOI
    dv.setUint16(p, 0xffe1); p += 2; // APP1 #1 (XMP)
    dv.setUint16(p, 16); p += 2;
    'http://ns.adobe'.slice(0, 14).split('').forEach((c, idx) => dv.setUint8(p + idx, c.charCodeAt(0)));
    p += 14;
    dv.setUint16(p, 0xffe1); p += 2; // APP1 #2 (Exif)
    dv.setUint16(p, 210); p += 2;
    [0x45, 0x78, 0x69, 0x66, 0, 0].forEach((b, idx) => dv.setUint8(p + idx, b));
    p += 6;

    const tiffBase = p;
    dv.setUint16(tiffBase, 0x4d4d); // Big-endian 'MM'
    dv.setUint32(tiffBase + 4, 8, false);
    const ifd0 = tiffBase + 8;
    dv.setUint16(ifd0, 2, false);
    // Exif SubIFD pointer (0x8769) at tiff+40
    dv.setUint16(ifd0 + 2, 0x8769, false);
    dv.setUint16(ifd0 + 4, 4, false);
    dv.setUint32(ifd0 + 6, 1, false);
    dv.setUint32(ifd0 + 10, 40, false);
    // GPS IFD pointer (0x8825) at tiff+80
    dv.setUint16(ifd0 + 14, 0x8825, false);
    dv.setUint16(ifd0 + 16, 4, false);
    dv.setUint32(ifd0 + 18, 1, false);
    dv.setUint32(ifd0 + 22, 80, false);

    // SubIFD at tiff+40: DateTimeOriginal ('2026:11:29 10:00:00' at tiff+140)
    const subIfd = tiffBase + 40;
    dv.setUint16(subIfd, 1, false);
    dv.setUint16(subIfd + 2, 0x9003, false);
    dv.setUint16(subIfd + 4, 2, false);
    dv.setUint32(subIfd + 6, 20, false);
    dv.setUint32(subIfd + 10, 140, false);
    '2026:11:29 10:00:00\0'.split('').forEach((c, idx) => dv.setUint8(tiffBase + 140 + idx, c.charCodeAt(0)));

    // GPS IFD at tiff+80: LatitudeRef ('S') + Latitude ([6, 0, 0] -> -6.0)
    const gpsIfd = tiffBase + 80;
    dv.setUint16(gpsIfd, 2, false);
    dv.setUint16(gpsIfd + 2, 0x0001, false); // GPSLatitudeRef
    dv.setUint16(gpsIfd + 4, 2, false);
    dv.setUint32(gpsIfd + 6, 2, false);
    dv.setUint8(gpsIfd + 10, 'S'.charCodeAt(0));
    dv.setUint16(gpsIfd + 14, 0x0002, false); // GPSLatitude (3 RATIONALs at tiff+170)
    dv.setUint16(gpsIfd + 16, 5, false);
    dv.setUint32(gpsIfd + 18, 3, false);
    dv.setUint32(gpsIfd + 22, 170, false);
    [6, 1, 15, 1, 0, 1].forEach((val, idx) => dv.setUint32(tiffBase + 170 + idx * 4, val, false));

    const parsed = enc.parseExifFromJpegBuffer(jpeg);
    assert.equal(parsed['Date Taken'], '2026:11:29 10:00:00');
    assert.equal(parsed['GPS Latitude'], '-6.250000');

    // Barcode consecutive '1' bits merge cleanly into single wider <rect> elements
    const { svg: mergedSvg } = enc.buildBarcodeSvg('CODE128', 'AB', { moduleWidth: 2, isTransparent: true });
    assert.ok(mergedSvg.includes('width="4.00"') && mergedSvg.includes('</svg>'));

    // Regex wildcard '.', empty/negated class inside group (([])a, ([^])a), escaped literal vs set, and Unicode surrogate indices
    const tokWild = enc.parseRegexTokens('a.[^]x]\\.\\d');
    assert.equal(tokWild.some((t) => t.type === 'wildcard'), true);
    assert.equal(tokWild.some((t) => t.type === 'set' && t.label === '[^]x]'), true);
    assert.equal(tokWild.some((t) => t.type === 'lit' && t.label === '\\.'), true);
    assert.equal(tokWild.some((t) => t.type === 'set' && t.label === '\\d'), true);

    const tokEmptyClassGroup = enc.parseRegexTokens('([])a');
    assert.deepEqual(
      tokEmptyClassGroup.map((t) => [t.type, t.label]),
      [['group', '([])'], ['lit', '"a"']]
    );
    const tokNegEmptyClassGroup = enc.parseRegexTokens('([^])a');
    assert.deepEqual(
      tokNegEmptyClassGroup.map((t) => [t.type, t.label]),
      [['group', '([^])'], ['lit', '"a"']]
    );

    const uniMatches = enc.runRegexMatches('a*', 'gu', '🚀a');
    assert.deepEqual(
      uniMatches.map((m) => [m.index, m[0]]),
      [[0, ''], [2, 'a'], [3, '']]
    );

    // SVG minifier: strips editor elements before xmlns, keeps CDATA & tiny non-zero opacity, compact paths, <text> spaces, respects toggles=false
    const complexSvg = '<svg xmlns:sodipodi="http://s" xmlns:figma="http://f"><sodipodi:namedview id="nv"/><style><![CDATA[.a{fill:red}]]></style><path opacity="0.004" d=\'M10.123-20.456L0.123.456\'/><text>Hello   <tspan>A</tspan> <tspan>B</tspan></text></svg>';
    const minComplex = enc.minifySvgMarkup(complexSvg);
    assert.equal(minComplex.includes('sodipodi'), false);
    assert.equal(minComplex.includes('xmlns:figma'), false);
    assert.ok(minComplex.includes('<![CDATA[.a{fill:red}]]>'));
    assert.ok(minComplex.includes('opacity="0.004"'));
    assert.ok(minComplex.includes("d='M10.12-20.46L0.12.46'") || minComplex.includes("d='M10.12-20.46L.12.46'"));
    assert.ok(minComplex.includes('Hello   <tspan>A</tspan> <tspan>B</tspan>'));
    const keptSvg = enc.minifySvgMarkup('<svg><!--keep--><metadata>x</metadata></svg>', { stripComments: false, stripMetadata: false });
    assert.ok(keptSvg.includes('<!--keep-->') && keptSvg.includes('<metadata>x</metadata>'));

    // Short non-Exif APP1 (len=4) before valid Exif APP1 must NOT abort scanning
    const shortApp1 = new ArrayBuffer(96);
    const sdv = new DataView(shortApp1);
    sdv.setUint16(0, 0xffd8);
    sdv.setUint16(2, 0xffe1);
    sdv.setUint16(4, 4); // length=4 (< 8) -> should advance to offset 8
    sdv.setUint16(6, 0x4142);
    sdv.setUint16(8, 0xffe1);
    sdv.setUint16(10, 64);
    [0x45, 0x78, 0x69, 0x66, 0, 0].forEach((b, idx) => sdv.setUint8(12 + idx, b));
    sdv.setUint16(18, 0x4949); // 'II'
    sdv.setUint32(22, 8, true);
    sdv.setUint16(26, 1, true);
    sdv.setUint16(28, 0x0110, true); // Model
    sdv.setUint16(30, 2, true);
    sdv.setUint32(32, 6, true);
    sdv.setUint32(36, 26, true);
    'CAM1!\0'.split('').forEach((c, idx) => sdv.setUint8(18 + 26 + idx, c.charCodeAt(0)));
    assert.equal(enc.parseExifFromJpegBuffer(shortApp1)['Camera Model'], 'CAM1!');

    // Cyclic SubIFD loop guard in TIFF parser (must not stack overflow)
    const cycBuf = new ArrayBuffer(64);
    const cycDv = new DataView(cycBuf);
    cycDv.setUint16(0, 0x4949);
    cycDv.setUint32(4, 8, true);
    cycDv.setUint16(8, 1, true);
    cycDv.setUint16(10, 0x8769, true);
    cycDv.setUint32(14, 1, true);
    cycDv.setUint32(18, 8, true);
    assert.deepEqual(enc.parseTiffHeader(cycDv, 0, {}), {});
  });
});
