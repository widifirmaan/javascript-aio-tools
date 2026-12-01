/**
 * Pure media, math, typography, color quantization, ASCII, PDF range/layout,
 * and comparison algorithms shared across browser utilities and Node unit tests.
 */

// ============================================================================
// Audio Cutter (Time formatting + RIFF/WAVE PCM 16-bit encoder)
// ============================================================================

export function formatAudioTime(seconds) {
  if (!Number.isFinite(seconds) || seconds < 0) seconds = 0;
  const totalCentiseconds = Math.round(seconds * 100);
  const m = Math.floor(totalCentiseconds / 6000);
  const s = Math.floor((totalCentiseconds % 6000) / 100);
  const ms = totalCentiseconds % 100;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(ms).padStart(2, '0')}`;
}

export function parseAudioTime(str) {
  const clean = String(str ?? '').trim();
  if (!clean) return null;
  const parts = clean.split(':');
  if (parts.length === 1) {
    if (!/^\d+(?:\.\d+)?$/.test(parts[0])) return null;
    const s = Number(parts[0]);
    return Number.isFinite(s) ? s : null;
  }
  if (parts.length === 2) {
    if (!/^\d+$/.test(parts[0]) || !/^\d+(?:\.\d+)?$/.test(parts[1])) return null;
    const m = Number(parts[0]);
    const s = Number(parts[1]);
    return Number.isFinite(m) && Number.isFinite(s) ? m * 60 + s : null;
  }
  if (parts.length === 3) {
    if (!/^\d+$/.test(parts[0]) || !/^\d+$/.test(parts[1]) || !/^\d+(?:\.\d+)?$/.test(parts[2])) return null;
    const h = Number(parts[0]);
    const m = Number(parts[1]);
    const s = Number(parts[2]);
    return Number.isFinite(h) && Number.isFinite(m) && Number.isFinite(s) ? h * 3600 + m * 60 + s : null;
  }
  return null;
}

/**
 * Encode an AudioBuffer-like object (`{ sampleRate, numberOfChannels, getChannelData(c) }`)
 * into an ArrayBuffer containing a standard 44-byte PCM 16-bit WAV file.
 */
export function encodePcmWavBuffer(abuffer, offsetSec, lengthSec, fadeIn = false, fadeOut = false) {
  const sampleRate = abuffer.sampleRate;
  const numChannels = abuffer.numberOfChannels;
  const startSample = Math.floor(offsetSec * sampleRate);
  const totalSamples = Math.floor(lengthSec * sampleRate);

  const byteRate = sampleRate * numChannels * 2;
  const blockAlign = numChannels * 2;
  const dataSize = totalSamples * blockAlign;
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);

  function writeString(pos, str) {
    for (let i = 0; i < str.length; i++) view.setUint8(pos + i, str.charCodeAt(i));
  }

  writeString(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeString(8, 'WAVE');
  writeString(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, byteRate, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, 16, true);
  writeString(36, 'data');
  view.setUint32(40, dataSize, true);

  const channels = [];
  for (let c = 0; c < numChannels; c++) channels.push(abuffer.getChannelData(c));

  const fadeSampleCount = Math.min(Math.floor(sampleRate * 1.0), Math.floor(totalSamples / 2));
  let offset = 44;

  for (let i = 0; i < totalSamples; i++) {
    let gain = 1.0;
    if (fadeIn && fadeSampleCount > 0 && i < fadeSampleCount) {
      gain *= i / Math.max(1, fadeSampleCount);
    }
    if (fadeOut && fadeSampleCount > 0 && i >= totalSamples - fadeSampleCount) {
      const fadeIdx = totalSamples - 1 - i;
      gain *= Math.max(0, fadeIdx / Math.max(1, fadeSampleCount - 1));
    }

    for (let c = 0; c < numChannels; c++) {
      const sample = (channels[c][startSample + i] || 0) * gain;
      const clamped = Math.max(-1, Math.min(1, sample));
      view.setInt16(offset, clamped < 0 ? clamped * 0x8000 : clamped * 0x7FFF, true);
      offset += 2;
    }
  }
  return buffer;
}

// ============================================================================
// Instrument Tuner (Equal temperament + Autocorrelation pitch detector)
// ============================================================================

export const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

export const INSTRUMENT_PRESETS = {
  chromatic: [],
  guitar: [
    { name: 'E2', freq: 82.41 },
    { name: 'A2', freq: 110.00 },
    { name: 'D3', freq: 146.83 },
    { name: 'G3', freq: 196.00 },
    { name: 'B3', freq: 246.94 },
    { name: 'E4', freq: 329.63 },
  ],
  bass: [
    { name: 'E1', freq: 41.20 },
    { name: 'A1', freq: 55.00 },
    { name: 'D2', freq: 73.42 },
    { name: 'G2', freq: 98.00 },
  ],
  ukulele: [
    { name: 'G4', freq: 392.00 },
    { name: 'C4', freq: 261.63 },
    { name: 'E4', freq: 329.63 },
    { name: 'A4', freq: 440.00 },
  ],
  violin: [
    { name: 'G3', freq: 196.00 },
    { name: 'D4', freq: 293.66 },
    { name: 'A4', freq: 440.00 },
    { name: 'E5', freq: 659.25 },
  ],
};

export function frequencyToNoteData(freq, a4 = 440) {
  const noteNum = 12 * Math.log2(freq / a4) + 69;
  const roundedNote = Math.round(noteNum);
  const noteIndex = ((roundedNote % 12) + 12) % 12;
  const octave = Math.floor(roundedNote / 12) - 1;
  const targetFreq = a4 * Math.pow(2, (roundedNote - 69) / 12);
  const cents = Math.round(1200 * Math.log2(freq / targetFreq));

  return {
    note: NOTE_NAMES[noteIndex],
    octave,
    fullName: `${NOTE_NAMES[noteIndex]}${octave}`,
    targetFreq: parseFloat(targetFreq.toFixed(2)),
    cents: Math.max(-50, Math.min(50, cents)),
  };
}

export function autoCorrelate(buffer, sampleRate, threshold = 0.02) {
  const SIZE = buffer.length;
  let rms = 0;
  for (let i = 0; i < SIZE; i++) rms += buffer[i] * buffer[i];
  rms = Math.sqrt(rms / SIZE);
  if (rms < threshold) return -1;

  let r1 = 0;
  let r2 = SIZE - 1;
  const thres = 0.2;
  for (let i = 0; i < SIZE / 2; i++) {
    if (Math.abs(buffer[i]) < thres) { r1 = i; break; }
  }
  for (let i = 1; i < SIZE / 2; i++) {
    if (Math.abs(buffer[SIZE - i]) < thres) { r2 = SIZE - i; break; }
  }
  if (r2 <= r1 + 100) return -1;

  const trimBuffer = buffer.slice(r1, r2);
  const trimLen = trimBuffer.length;
  const maxLag = Math.min(trimLen - 2, Math.floor(sampleRate / 28));
  const minLag = Math.max(1, Math.floor(sampleRate / 2200));
  if (maxLag <= minLag + 2) return -1;

  const nsdf = new Float32Array(maxLag + 2);
  for (let lag = 0; lag <= maxLag; lag++) {
    const limit = trimLen - lag;
    let sum = 0;
    let e0 = 0;
    let e1 = 0;
    for (let j = 0; j < limit; j++) {
      const a = trimBuffer[j];
      const b = trimBuffer[j + lag];
      sum += a * b;
      e0 += a * a;
      e1 += b * b;
    }
    const denom = e0 + e1;
    nsdf[lag] = denom > 0 ? (2 * sum) / denom : 0;
  }

  let d = minLag;
  while (d < maxLag && nsdf[d] > 0) d++;
  while (d < maxLag && nsdf[d] >= nsdf[d + 1]) d++;

  let globalMax = -1;
  for (let i = d; i <= maxLag; i++) {
    if (nsdf[i] > globalMax) globalMax = nsdf[i];
  }
  if (globalMax < 0.45) return -1;

  const keyPeakThreshold = globalMax * 0.9;
  let maxPos = -1;
  let inPositive = false;
  let bestLocalVal = -1;
  let bestLocalPos = -1;
  for (let i = d; i <= maxLag; i++) {
    const val = nsdf[i];
    if (val > 0) {
      inPositive = true;
      if (val > bestLocalVal) {
        bestLocalVal = val;
        bestLocalPos = i;
      }
    } else if (inPositive) {
      if (bestLocalVal >= keyPeakThreshold) {
        maxPos = bestLocalPos;
        break;
      }
      inPositive = false;
      bestLocalVal = -1;
      bestLocalPos = -1;
    }
  }
  if (maxPos === -1 && inPositive && bestLocalVal >= keyPeakThreshold) {
    maxPos = bestLocalPos;
  }
  if (maxPos <= 0 || maxPos >= maxLag) return -1;

  let T0 = maxPos;
  const x1 = nsdf[T0 - 1];
  const x2 = nsdf[T0];
  const x3 = nsdf[T0 + 1];
  const denomCurve = 2 * x2 - x1 - x3;
  if (denomCurve > 0) {
    T0 = T0 + (x3 - x1) / (2 * denomCurve);
  }
  if (T0 <= 0) return -1;
  return sampleRate / T0;
}

// ============================================================================
// Tire & Wheel Comparison
// ============================================================================

export function calculateTireMetrics(width, aspectRatio, diameter) {
  if (isNaN(width) || isNaN(aspectRatio) || isNaN(diameter) || width <= 0 || aspectRatio <= 0 || diameter <= 0) {
    return null;
  }
  const sidewallMM = width * (aspectRatio / 100);
  const totalDiameterMM = sidewallMM * 2 + diameter * 25.4;
  const totalDiameterInches = totalDiameterMM / 25.4;
  return {
    sidewallMM,
    diameterInches: totalDiameterInches,
    diameterMM: totalDiameterMM,
    circumferenceInches: totalDiameterInches * Math.PI,
    circumferenceMM: totalDiameterMM * Math.PI,
  };
}

export function compareTires(spec1, spec2) {
  const m1 = calculateTireMetrics(spec1.width, spec1.aspectRatio, spec1.diameter);
  const m2 = calculateTireMetrics(spec2.width, spec2.aspectRatio, spec2.diameter);
  if (!m1 || !m2) return null;
  const diffInches = m2.diameterInches - m1.diameterInches;
  const diffPercent = ((m2.diameterMM - m1.diameterMM) / m1.diameterMM) * 100;
  const actualSpeedAt100 = 100 * (m2.diameterMM / m1.diameterMM);
  return {
    m1,
    m2,
    diffInches,
    diffPercent,
    withinSafeTolerance: Math.abs(diffPercent) <= 3,
    actualSpeedAt100,
  };
}

// ============================================================================
// Text Diff & Text Editor Stats
// ============================================================================

export function computeLCSDiff(origLines, modLines, ignoreWhitespace = false, ignoreCase = false) {
  function normalize(line) {
    let l = line || '';
    if (ignoreWhitespace) l = l.trim().replace(/\s+/g, ' ');
    if (ignoreCase) l = l.toLowerCase();
    return l;
  }

  const n = origLines.length;
  const m = modLines.length;
  if (n * m > 2500000) {
    throw new Error(`Input too large for interactive line diff (${n}x${m} exceeds cell budget).`);
  }
  const dp = Array.from({ length: n + 1 }, () => new Int32Array(m + 1));

  for (let i = 0; i < n; i++) {
    const normA = normalize(origLines[i]);
    for (let j = 0; j < m; j++) {
      if (normA === normalize(modLines[j])) dp[i + 1][j + 1] = dp[i][j] + 1;
      else dp[i + 1][j + 1] = Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }

  const diff = [];
  let i = n;
  let j = m;
  while (i > 0 || j > 0) {
    if (i > 0 && j > 0 && normalize(origLines[i - 1]) === normalize(modLines[j - 1])) {
      diff.unshift({
        type: 'unchanged',
        origLine: i,
        modLine: j,
        text: origLines[i - 1],
        modText: modLines[j - 1],
      });
      i--;
      j--;
    } else if (j > 0 && (i === 0 || dp[i][j - 1] >= dp[i - 1][j])) {
      diff.unshift({ type: 'added', modLine: j, text: modLines[j - 1] });
      j--;
    } else if (i > 0 && (j === 0 || dp[i][j - 1] < dp[i - 1][j])) {
      diff.unshift({ type: 'removed', origLine: i, text: origLines[i - 1] });
      i--;
    }
  }
  return diff;
}

export function computeTextStats(rawText) {
  const text = String(rawText || '');
  const words = text.trim().split(/\s+/).filter((w) => w.length > 0);
  const wordCount = text.trim().length === 0 ? 0 : words.length;
  const minutes = Math.ceil(wordCount / 200);
  return {
    charCount: text.length,
    wordCount,
    lineCount: text ? Math.max(1, text.split('\n').length) : 1,
    readingMinutes: minutes,
  };
}

// ============================================================================
// Color Palette & ASCII Art
// ============================================================================

export function rgbToHex(r, g, b) {
  const clampByte = (v) => Math.max(0, Math.min(255, Math.round(Number(v) || 0)));
  return '#' + ((1 << 24) + (clampByte(r) << 16) + (clampByte(g) << 8) + clampByte(b)).toString(16).slice(1).toUpperCase();
}

export function getLuminance(r, g, b) {
  const a = [r, g, b].map((v) => {
    v /= 255;
    return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
  });
  return a[0] * 0.2126 + a[1] * 0.7152 + a[2] * 0.0722;
}

export function getContrastRatio(lum1, lum2) {
  const l1 = Math.max(lum1, lum2);
  const l2 = Math.min(lum1, lum2);
  return (l1 + 0.05) / (l2 + 0.05);
}

export function medianCut(pixelList, depth) {
  if (pixelList.length === 0) return [];
  if (depth === 0 || pixelList.length <= 1) {
    const avg = [0, 0, 0];
    for (const p of pixelList) {
      avg[0] += p[0];
      avg[1] += p[1];
      avg[2] += p[2];
    }
    const cnt = pixelList.length;
    return [{ r: Math.round(avg[0] / cnt), g: Math.round(avg[1] / cnt), b: Math.round(avg[2] / cnt), count: cnt }];
  }

  let minR = 255, maxR = 0, minG = 255, maxG = 0, minB = 255, maxB = 0;
  for (const p of pixelList) {
    if (p[0] < minR) minR = p[0]; if (p[0] > maxR) maxR = p[0];
    if (p[1] < minG) minG = p[1]; if (p[1] > maxG) maxG = p[1];
    if (p[2] < minB) minB = p[2]; if (p[2] > maxB) maxB = p[2];
  }

  const rangeR = maxR - minR;
  const rangeG = maxG - minG;
  const rangeB = maxB - minB;
  if (rangeR === 0 && rangeG === 0 && rangeB === 0) {
    const first = pixelList[0];
    return [{ r: first[0], g: first[1], b: first[2], count: pixelList.length }];
  }
  let sortIndex = 0;
  if (rangeG >= rangeR && rangeG >= rangeB) sortIndex = 1;
  else if (rangeB >= rangeR && rangeB >= rangeG) sortIndex = 2;

  pixelList.sort((a, b) => a[sortIndex] - b[sortIndex]);
  const mid = Math.floor(pixelList.length / 2);
  return [...medianCut(pixelList.slice(0, mid), depth - 1), ...medianCut(pixelList.slice(mid), depth - 1)];
}

function computeBucketStats(pixelList) {
  let minR = 255, maxR = 0, minG = 255, maxG = 0, minB = 255, maxB = 0;
  for (const p of pixelList) {
    if (p[0] < minR) minR = p[0]; if (p[0] > maxR) maxR = p[0];
    if (p[1] < minG) minG = p[1]; if (p[1] > maxG) maxG = p[1];
    if (p[2] < minB) minB = p[2]; if (p[2] > maxB) maxB = p[2];
  }
  const rangeR = maxR - minR;
  const rangeG = maxG - minG;
  const rangeB = maxB - minB;
  let sortIndex = 0;
  let maxRange = rangeR;
  if (rangeG >= maxRange && rangeG >= rangeB) {
    sortIndex = 1;
    maxRange = rangeG;
  } else if (rangeB >= maxRange && rangeB >= rangeG) {
    sortIndex = 2;
    maxRange = rangeB;
  }
  return { maxRange, sortIndex };
}

export function extractPaletteFromRgba(imgData, targetCount = 6, sampleStride = 16) {
  const effectiveStride = imgData.length <= 16384 ? 4 : Math.max(4, sampleStride - (sampleStride % 4));
  const pixels = [];
  for (let i = 0; i < imgData.length; i += effectiveStride) {
    if (imgData[i + 3] < 128) continue;
    pixels.push([imgData[i], imgData[i + 1], imgData[i + 2]]);
  }
  if (pixels.length === 0) return [];
  const limit = Math.max(1, targetCount);
  const buckets = [pixels];
  while (buckets.length < limit) {
    let bestIdx = -1;
    let bestRange = 0;
    let bestAxis = 0;
    for (let i = 0; i < buckets.length; i++) {
      if (buckets[i].length < 2) continue;
      const stats = computeBucketStats(buckets[i]);
      if (stats.maxRange > bestRange) {
        bestRange = stats.maxRange;
        bestIdx = i;
        bestAxis = stats.sortIndex;
      }
    }
    if (bestIdx === -1) break;
    const chosen = buckets.splice(bestIdx, 1)[0];
    chosen.sort((a, b) => a[bestAxis] - b[bestAxis]);
    const mid = Math.floor(chosen.length / 2);
    buckets.push(chosen.slice(0, mid), chosen.slice(mid));
  }

  const clusters = buckets
    .map((b) => {
      const avg = [0, 0, 0];
      for (const p of b) {
        avg[0] += p[0];
        avg[1] += p[1];
        avg[2] += p[2];
      }
      const cnt = b.length;
      return { r: Math.round(avg[0] / cnt), g: Math.round(avg[1] / cnt), b: Math.round(avg[2] / cnt), count: cnt };
    })
    .sort((a, b) => b.count - a.count);

  return clusters.map((c) => ({
    r: c.r,
    g: c.g,
    b: c.b,
    hex: rgbToHex(c.r, c.g, c.b),
    lum: getLuminance(c.r, c.g, c.b),
  }));
}

export const ASCII_RAMPS = {
  standard: '@%#*+=-:. ',
  detailed: '$@B%8&WM#*oahkbdpqwmZO0QLCJUYXzcvunxrjft/\\|()1{}[]?-_+~<>i!lI;:,"^`\'. ',
  blocks: '█▓▒░ ',
  binary: '10 ',
  minimal: '#. ',
};

export function mapRgbaToAscii(pixels, width, height, opts = {}) {
  const ramp = ASCII_RAMPS[opts.ramp] || ASCII_RAMPS.standard;
  const rampLen = ramp.length;
  const invert = Boolean(opts.invert);
  const boostContrast = Boolean(opts.boostContrast);

  const plainLines = [];
  const htmlLines = [];
  const ansiLines = [];
  const mode = opts.colorMode || 'mono';
  for (let y = 0; y < height; y++) {
    let plainRow = '';
    let htmlRow = '';
    let ansiRow = '';
    for (let x = 0; x < width; x++) {
      const idx = (y * width + x) * 4;
      const r = pixels[idx];
      const g = pixels[idx + 1];
      const b = pixels[idx + 2];
      const a = pixels[idx + 3];
      if (a < 16) {
        plainRow += ' ';
        htmlRow += '&nbsp;';
        ansiRow += ' ';
        continue;
      }
      let lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
      if (boostContrast) {
        lum = lum < 0.5 ? Math.pow(lum * 2, 1.5) / 2 : 1 - Math.pow((1 - lum) * 2, 1.5) / 2;
      }
      if (invert) lum = 1 - lum;
      const charIdx = Math.min(rampLen - 1, Math.floor(lum * rampLen));
      const ch = ramp[charIdx];
      plainRow += ch;
      if (mode === 'colorHtml') {
        const safeChar =
          ch === ' '
            ? '&nbsp;'
            : ch === '&'
              ? '&amp;'
              : ch === '<'
                ? '&lt;'
                : ch === '>'
                  ? '&gt;'
                  : ch;
        htmlRow += `<span style="color:rgb(${r},${g},${b})">${safeChar}</span>`;
      } else if (mode === 'ansi') {
        ansiRow += `\x1b[38;2;${r};${g};${b}m${ch}\x1b[0m`;
      }
    }
    plainLines.push(plainRow);
    if (mode === 'colorHtml') htmlLines.push(htmlRow);
    if (mode === 'ansi') ansiLines.push(ansiRow);
  }
  return { plain: plainLines.join('\n'), html: htmlLines.join('<br>'), ansi: ansiLines.join('\n') };
}

// ============================================================================
// PDF Range Parser & Image-to-PDF Placement
// ============================================================================

export function parsePageRange(rangeStr, totalPages) {
  const val = String(rangeStr || '').trim();
  const selected = new Set();
  if (!val || totalPages <= 0) return selected;

  for (const p of val.split(',')) {
    const item = p.trim();
    if (!item) continue;
    if (item.includes('-')) {
      const rawParts = item.split('-');
      if (rawParts.length !== 2) continue;
      const startStr = rawParts[0].trim();
      const endStr = rawParts[1].trim();
      if (!startStr || !endStr) continue;
      const rawStart = Number(startStr);
      const rawEnd = Number(endStr);
      if (Number.isInteger(rawStart) && Number.isInteger(rawEnd) && rawStart >= 1 && rawEnd >= 1) {
        const lo = Math.min(rawStart, rawEnd);
        const hi = Math.max(rawStart, rawEnd);
        for (let i = Math.max(1, lo); i <= Math.min(totalPages, hi); i++) {
          selected.add(i);
        }
      }
    } else {
      const num = Number(item);
      if (Number.isInteger(num) && num >= 1 && num <= totalPages) selected.add(num);
    }
  }
  return selected;
}

export function computePdfImagePlacement(imgWidth, imgHeight, pageSizeMode = 'a4', orientationMode = 'auto') {
  let pageW;
  let pageH;
  let scale;
  if (pageSizeMode === 'a4') {
    const isLandscape = orientationMode === 'landscape' || (orientationMode === 'auto' && imgWidth > imgHeight);
    pageW = isLandscape ? 841.89 : 595.28;
    pageH = isLandscape ? 595.28 : 841.89;
    const margin = Math.min(40, Math.floor(Math.min(pageW, pageH) / 4));
    scale = Math.min((pageW - margin) / imgWidth, (pageH - margin) / imgHeight);
  } else {
    pageW = imgWidth;
    pageH = imgHeight;
    scale = 1;
  }
  const scaledW = imgWidth * scale;
  const scaledH = imgHeight * scale;
  return {
    pageW,
    pageH,
    scaledW,
    scaledH,
    x: (pageW - scaledW) / 2,
    y: (pageH - scaledH) / 2,
  };
}
