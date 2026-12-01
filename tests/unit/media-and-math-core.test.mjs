import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  formatAudioTime,
  parseAudioTime,
  encodePcmWavBuffer,
  frequencyToNoteData,
  autoCorrelate,
  calculateTireMetrics,
  compareTires,
  computeLCSDiff,
  computeTextStats,
  rgbToHex,
  getLuminance,
  getContrastRatio,
  extractPaletteFromRgba,
  mapRgbaToAscii,
  parsePageRange,
  computePdfImagePlacement,
} from '../../assets/js/core/media-math-core.js';

describe('Audio Cutter & Tuner Core (media-math-core.js)', () => {
  it('formats and parses timestamps cleanly', () => {
    assert.equal(formatAudioTime(0), '00:00.00');
    assert.equal(formatAudioTime(75.5), '01:15.50');
    assert.equal(formatAudioTime(-3), '00:00.00');
    assert.equal(parseAudioTime('02:30.25'), 150.25);
    assert.equal(parseAudioTime('12.5'), 12.5);
  });

  it('encodes valid RIFF/WAVE PCM 16-bit audio with fade envelopes', () => {
    const sampleRate = 8000;
    const ch0 = new Float32Array(sampleRate * 2).fill(0.5);
    const ch1 = new Float32Array(sampleRate * 2).fill(-0.5);
    const mockBuffer = { sampleRate, numberOfChannels: 2, getChannelData: (c) => (c === 0 ? ch0 : ch1) };

    const wav = encodePcmWavBuffer(mockBuffer, 0, 1.0, true, true);
    const view = new DataView(wav);
    const str = (off, len) => String.fromCharCode(...new Uint8Array(wav, off, len));

    assert.equal(str(0, 4), 'RIFF');
    assert.equal(str(8, 4), 'WAVE');
    assert.equal(str(12, 4), 'fmt ');
    assert.equal(view.getUint16(20, true), 1); // PCM
    assert.equal(view.getUint16(22, true), 2); // Stereo
    assert.equal(view.getUint32(24, true), 8000);
    assert.equal(view.getUint16(34, true), 16);
    assert.equal(str(36, 4), 'data');
    assert.equal(wav.byteLength, 44 + 8000 * 2 * 2);
    // Sample 0 with fade-in starts near 0
    assert.equal(view.getInt16(44, true), 0);
  });

  it('maps frequencies to notes and detects fundamental pitch via autocorrelation', () => {
    const a4 = frequencyToNoteData(440, 440);
    assert.equal(a4.fullName, 'A4');
    assert.equal(a4.cents, 0);

    const a432 = frequencyToNoteData(432, 432);
    assert.equal(a432.fullName, 'A4');
    assert.equal(a432.cents, 0);

    // Synthesize 440 Hz pure sine wave at 48000 Hz
    const sr = 48000;
    const buf = new Float32Array(2048);
    for (let i = 0; i < buf.length; i++) {
      buf[i] = 0.8 * Math.sin((2 * Math.PI * 440 * i) / sr);
    }
    const detected = autoCorrelate(buf, sr, 0.02);
    assert.ok(Math.abs(detected - 440) < 1.5, `Expected ~440Hz, got ${detected}`);

    assert.equal(autoCorrelate(new Float32Array(2048), sr, 0.02), -1);
  });
});

describe('Tire Comparison, Diff & Text Stats (media-math-core.js)', () => {
  it('computes tire dimensions and tolerance warnings accurately', () => {
    assert.equal(calculateTireMetrics(0, 55, 16), null);
    assert.equal(calculateTireMetrics(205, NaN, 16), null);

    const cmp = compareTires(
      { width: 205, aspectRatio: 55, diameter: 16 },
      { width: 225, aspectRatio: 50, diameter: 17 }
    );
    assert.ok(Math.abs(cmp.m1.diameterMM - 631.9) < 0.2);
    assert.equal(cmp.withinSafeTolerance, false); // ~+3.94%
    assert.ok(cmp.actualSpeedAt100 > 103 && cmp.actualSpeedAt100 < 104.5);

    const closeCmp = compareTires(
      { width: 205, aspectRatio: 55, diameter: 16 },
      { width: 225, aspectRatio: 45, diameter: 17 }
    );
    assert.equal(closeCmp.withinSafeTolerance, true);
  });

  it('computes LCS line diff with whitespace & case normalization options', () => {
    const a = ['line 1', '  HELLO world  ', 'drop me'];
    const b = ['line 1', 'hello   world', 'new line'];

    const strict = computeLCSDiff(a, b, false, false);
    assert.ok(strict.some((d) => d.type === 'removed' && d.text.includes('HELLO')));

    const relaxed = computeLCSDiff(a, b, true, true);
    assert.equal(relaxed.filter((d) => d.type === 'unchanged').length, 2);
  });

  it('calculates text stats accurately', () => {
    assert.deepEqual(computeTextStats(''), { charCount: 0, wordCount: 0, lineCount: 1, readingMinutes: 0 });
    const s = computeTextStats('One two three\nfour five');
    assert.equal(s.wordCount, 5);
    assert.equal(s.lineCount, 2);
    assert.equal(s.readingMinutes, 1);
  });
});

describe('Color Palette, ASCII Art & PDF Range/Layout (media-math-core.js)', () => {
  it('extracts dominant colors via median cut and computes WCAG contrast ratio', () => {
    assert.equal(rgbToHex(15, 255, 0), '#0FFF00');
    const ratio = getContrastRatio(getLuminance(0, 0, 0), getLuminance(255, 255, 255));
    assert.equal(Math.round(ratio), 21);

    // 16 red opaque pixels + 16 blue opaque pixels + 4 transparent green pixels
    const rgba = new Uint8ClampedArray(36 * 4);
    for (let i = 0; i < 36; i++) {
      rgba[i * 4] = i < 16 ? 255 : 0;
      rgba[i * 4 + 1] = i >= 32 ? 255 : 0;
      rgba[i * 4 + 2] = i >= 16 && i < 32 ? 255 : 0;
      rgba[i * 4 + 3] = i >= 32 ? 0 : 255;
    }
    const palette = extractPaletteFromRgba(rgba, 4, 4);
    const hexes = palette.map((c) => c.hex);
    assert.ok(hexes.includes('#FF0000'));
    assert.ok(hexes.includes('#0000FF'));
    assert.equal(hexes.includes('#00FF00'), false);
  });

  it('maps RGBA image pixels into mono, escaped HTML, and ANSI ASCII output', () => {
    const px = new Uint8ClampedArray([
      0, 0, 0, 255,         // black -> '@' in standard
      255, 255, 255, 255,   // white -> ' ' in standard
      255, 0, 0, 0,         // alpha 0 -> space
    ]);
    const mono = mapRgbaToAscii(px, 3, 1, { ramp: 'standard' });
    assert.equal(mono.plain, '@  ');

    const inverted = mapRgbaToAscii(px, 3, 1, { ramp: 'minimal', invert: true, colorMode: 'colorHtml' });
    assert.equal(inverted.plain, ' # ');
    assert.ok(inverted.html.includes('color:rgb(255,255,255)'));

    const ansi = mapRgbaToAscii(px, 3, 1, { ramp: 'standard', colorMode: 'ansi' });
    assert.ok(ansi.ansi.includes('\x1b[38;2;0;0;0m@\x1b[0m'));
  });

  it('parses PDF page ranges and computes fitted A4/original image placement', () => {
    assert.deepEqual([...parsePageRange('1-3, 7, 5-4, 99', 6)].sort((a, b) => a - b), [1, 2, 3, 4, 5]);
    assert.equal(parsePageRange('bad, 0, -2', 5).size, 0);

    const landscapeA4 = computePdfImagePlacement(1600, 800, 'a4', 'auto');
    assert.ok(landscapeA4.pageW > landscapeA4.pageH);
    assert.ok(landscapeA4.x >= 0 && landscapeA4.y >= 0);

    const orig = computePdfImagePlacement(320, 240, 'original', 'auto');
    assert.deepEqual(orig, { pageW: 320, pageH: 240, scaledW: 320, scaledH: 240, x: 0, y: 0 });

    const portraitA4 = computePdfImagePlacement(1600, 800, 'a4', 'portrait');
    assert.ok(portraitA4.pageH > portraitA4.pageW);
    assert.equal(parsePageRange('1.5-3, 2', 5).has(1), false);
    assert.equal(parsePageRange('1.5-3, 2', 5).has(2), true);
  });

  it('preserves audio centisecond precision, attenuates fade-out WAV tails, avoids phantom medianCut black, escapes &amp; in ASCII HTML, and keeps LCS modText', async () => {
    const media = await import('../../assets/js/core/media-math-core.js');
    assert.equal(media.formatAudioTime(0.29), '00:00.29');
    assert.equal(media.formatAudioTime(-1), '00:00.00');

    // Fade-in & Fade-out WAV verification
    const sampleRate = 8000;
    const totalSamples = sampleRate; // 1.0s
    const ch = new Float32Array(totalSamples).fill(0.5);
    const mockBuffer = { sampleRate, numberOfChannels: 1, getChannelData: () => ch };
    const wavBuf = media.encodePcmWavBuffer(mockBuffer, 0, 1.0, true, true);
    const dv = new DataView(wavBuf);
    const firstSample = Math.abs(dv.getInt16(44, true));
    const midSample = Math.abs(dv.getInt16(44 + Math.floor(totalSamples / 2) * 2, true));
    const lastSample = Math.abs(dv.getInt16(wavBuf.byteLength - 2, true));
    assert.equal(firstSample, 0, `Expected 0 start fade-in sample, got ${firstSample}`);
    assert.ok(midSample > 15000, `Expected full mid sample amplitude, got ${midSample}`);
    assert.equal(lastSample, 0, `Expected 0 tail fade-out sample, got ${lastSample}`);

    // Non-zero trim offsetWav slicing, silence/noise rejection in autoCorrelate, and presets
    const offsetCh = new Float32Array(sampleRate * 2);
    offsetCh.fill(0.25, 0, sampleRate);
    offsetCh.fill(0.75, sampleRate);
    const offsetWav = media.encodePcmWavBuffer({ sampleRate, numberOfChannels: 1, getChannelData: () => offsetCh }, 1.0, 2.0, false, false);
    const odv = new DataView(offsetWav);
    assert.ok(odv.getInt16(44, true) > 20000);
    assert.equal(media.autoCorrelate(new Float32Array(2048).fill(0.001), 48000, 0.02), -1);
    assert.equal(media.INSTRUMENT_PRESETS.guitar.length, 6);

    // Sparse palette: 2 identical red pixels only -> must NOT invent phantom #000000 or duplicate buckets
    assert.deepEqual(media.medianCut([], 4), []);
    const onlyRed = new Uint8ClampedArray([255, 0, 0, 255, 255, 0, 0, 255]);
    const pal = media.extractPaletteFromRgba(onlyRed, 6, 4);
    assert.equal(pal.length, 1);
    assert.equal(pal[0].hex, '#FF0000');

    // ASCII colorHtml must escape '&' from detailed ramp index 5 (~8% lum) as '&amp;'
    const ampPixel = new Uint8ClampedArray([20, 20, 20, 255]); // lum ~0.078 -> index 5 ('&')
    const darkRampHtml = media.mapRgbaToAscii(ampPixel, 1, 1, {
      ramp: 'detailed',
      colorMode: 'colorHtml',
    });
    assert.equal(darkRampHtml.plain, '&');
    assert.equal(darkRampHtml.html, '<span style="color:rgb(20,20,20)">&amp;</span>');

    // LCS diff preserves modText on normalized matches & completes cleanly under large-input guard
    const diff = computeLCSDiff(['Hello World'], ['hello world'], true, true);
    assert.equal(diff.length, 1);
    assert.equal(diff[0].type, 'unchanged');
    assert.equal(diff[0].text, 'Hello World');
    assert.equal(diff[0].modText, 'hello world');

    const hugeA = Array.from({ length: 2000 }, (_, i) => `a_${i}`);
    const hugeB = Array.from({ length: 2000 }, (_, i) => `b_${i}`);
    assert.throws(() => computeLCSDiff(hugeA, hugeB, false, false), /exceeds cell budget/);

    // HH:MM:SS parsing, garbage rejection, 0-sample fade-out tail, low 41.2 Hz bass pitch, and strict page range
    assert.equal(parseAudioTime('01:02:03.50'), 3723.5);
    assert.equal(parseAudioTime('not-a-time'), null);
    assert.equal(parseAudioTime(''), null);
    assert.equal(dv.getInt16(wavBuf.byteLength - 2, true), 0);

    const bassBuf = new Float32Array(2048);
    for (let i = 0; i < bassBuf.length; i++) {
      bassBuf[i] = 0.8 * Math.sin((2 * Math.PI * 41.2 * i) / 48000);
    }
    const detectedBass = autoCorrelate(bassBuf, 48000, 0.02);
    assert.ok(Math.abs(detectedBass - 41.2) < 1.0, `Expected ~41.2Hz bass E1, got ${detectedBass}`);

    assert.deepEqual([...parsePageRange('1-3-5, 2', 5)], [2]);

    // Dominant background + small focal accent color both captured reliably
    const accentRgba = new Uint8ClampedArray(100 * 4);
    for (let p = 0; p < 100; p++) {
      accentRgba[p * 4] = p < 90 ? 15 : 255;
      accentRgba[p * 4 + 1] = p < 90 ? 30 : 20;
      accentRgba[p * 4 + 2] = p < 90 ? 60 : 0;
      accentRgba[p * 4 + 3] = 255;
    }
    const accentPal = extractPaletteFromRgba(accentRgba, 5, 16);
    assert.ok(accentPal.some((c) => c.hex === '#FF1400'), `Expected exact #FF1400 focal cluster, got ${JSON.stringify(accentPal)}`);
    const placed = media.computePdfImagePlacement(400, 800, 'a4', 'landscape');
    assert.equal(placed.pageW, 841.89);
    assert.equal(placed.pageH, 595.28);
    assert.ok(Math.abs(placed.scaledW - 277.64) < 0.01);
    assert.ok(Math.abs(placed.scaledH - 555.28) < 0.01);
    assert.ok(Math.abs(placed.x - 282.125) < 0.01);
    assert.equal(placed.y, 20);
  });
});
