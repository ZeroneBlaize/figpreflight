import type { ColorAudit, ContrastPair, RgbColor, VisionMode } from '../types/preflight';

// Viénot, Brettel & Mollon (1999) dichromacy simulation matrices in linearized sRGB
const CVD_MATRICES: Record<Exclude<VisionMode, 'normal' | 'grayscale'>, readonly number[]> = {
  deuteranopia: [
    0.29275, 0.70725, 0.0,
    0.29275, 0.70725, 0.0,
    -0.02234, 0.02234, 1.0,
  ],
  protanopia: [
    0.11238, 0.88762, 0.0,
    0.11238, 0.88762, 0.0,
    0.00401, -0.00401, 1.0,
  ],
  tritanopia: [
    1.0, 0.14461, -0.14461,
    0.0, 0.85924, 0.14076,
    0.0, 0.85924, 0.14076,
  ],
};

function srgbToLinear(c: number): number {
  const s = c / 255;
  return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
}

function linearToSrgb(c: number): number {
  const clamped = Math.max(0, Math.min(1, c));
  const v = clamped <= 0.0031308 ? 12.92 * clamped : 1.055 * Math.pow(clamped, 1 / 2.4) - 0.055;
  return Math.round(v * 255);
}

export function simulateRgb(rgb: RgbColor, mode: VisionMode): RgbColor {
  if (mode === 'normal') return rgb;
  const lr = srgbToLinear(rgb.r);
  const lg = srgbToLinear(rgb.g);
  const lb = srgbToLinear(rgb.b);

  if (mode === 'grayscale') {
    const lum = 0.2126 * lr + 0.7152 * lg + 0.0722 * lb;
    const g = linearToSrgb(lum);
    return { r: g, g, b: g };
  }

  const m = CVD_MATRICES[mode];
  return {
    r: linearToSrgb(m[0] * lr + m[1] * lg + m[2] * lb),
    g: linearToSrgb(m[3] * lr + m[4] * lg + m[5] * lb),
    b: linearToSrgb(m[6] * lr + m[7] * lg + m[8] * lb),
  };
}

/** Transform an RGBA pixel buffer in-place or into a new Uint8ClampedArray for CVD/grayscale display. */
export function simulateImageData(src: Uint8ClampedArray, mode: VisionMode): Uint8ClampedArray {
  if (mode === 'normal') return new Uint8ClampedArray(src);
  const out = new Uint8ClampedArray(src.length);

  // Precompute 256-entry LUT for sRGB -> linear
  const toLin = new Float32Array(256);
  for (let i = 0; i < 256; i++) toLin[i] = srgbToLinear(i);

  if (mode === 'grayscale') {
    for (let i = 0; i < src.length; i += 4) {
      const lum = 0.2126 * toLin[src[i]] + 0.7152 * toLin[src[i + 1]] + 0.0722 * toLin[src[i + 2]];
      const g = linearToSrgb(lum);
      out[i] = g;
      out[i + 1] = g;
      out[i + 2] = g;
      out[i + 3] = src[i + 3];
    }
    return out;
  }

  const m = CVD_MATRICES[mode];
  for (let i = 0; i < src.length; i += 4) {
    const lr = toLin[src[i]];
    const lg = toLin[src[i + 1]];
    const lb = toLin[src[i + 2]];
    out[i] = linearToSrgb(m[0] * lr + m[1] * lg + m[2] * lb);
    out[i + 1] = linearToSrgb(m[3] * lr + m[4] * lg + m[5] * lb);
    out[i + 2] = linearToSrgb(m[6] * lr + m[7] * lg + m[8] * lb);
    out[i + 3] = src[i + 3];
  }
  return out;
}

/** Convert sRGB (0..255) to CIE L*a*b* (D65) for perceptual delta-E comparisons. */
export function rgbToLab(rgb: RgbColor): [number, number, number] {
  const r = srgbToLinear(rgb.r);
  const g = srgbToLinear(rgb.g);
  const b = srgbToLinear(rgb.b);

  // sRGB -> XYZ (D65)
  const x = (r * 0.4124564 + g * 0.3575761 + b * 0.1804375) / 0.95047;
  const y = (r * 0.2126729 + g * 0.7151522 + b * 0.072175) / 1.0;
  const z = (r * 0.0193339 + g * 0.119192 + b * 0.9503041) / 1.08883;

  const f = (t: number) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
  const fx = f(x);
  const fy = f(y);
  const fz = f(z);

  return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
}

export function deltaE76(a: RgbColor, b: RgbColor): number {
  const [L1, a1, b1] = rgbToLab(a);
  const [L2, a2, b2] = rgbToLab(b);
  return Math.hypot(L1 - L2, a1 - a2, b1 - b2);
}

function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h = 0;
  if (max === rn) h = (gn - bn) / d + (gn < bn ? 6 : 0);
  else if (max === gn) h = (bn - rn) / d + 2;
  else h = (rn - gn) / d + 4;
  return [h * 60, s, l];
}

export function rgbToHex(c: RgbColor): string {
  const h = (n: number) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, '0');
  return `#${h(c.r)}${h(c.g)}${h(c.b)}`;
}

/**
 * Audit a raster figure's RGBA buffer for:
 * 1) Rainbow / jet colormap signature (simultaneous coverage across red/yellow/green/cyan/blue),
 * 2) Pure red-green encoding hazard,
 * 3) Quantitative CVD & Grayscale contrast collapse (CIELAB deltaE76) across distinct data colors.
 */
export function auditFigurePixels(rgba: Uint8ClampedArray): ColorAudit {
  const totalPixels = Math.floor(rgba.length / 4);
  const stride = Math.max(1, Math.floor(totalPixels / 40_000));

  let satCount = 0;
  let redCount = 0;
  let yellowCount = 0;
  let greenCount = 0;
  let cyanCount = 0;
  let blueCount = 0;

  // Coarse 16x16x16 color histogram over saturated non-background data pixels
  const buckets = new Map<number, { count: number; rSum: number; gSum: number; bSum: number }>();

  for (let p = 0; p < totalPixels; p += stride) {
    const idx = p * 4;
    if (rgba[idx + 3] < 128) continue;
    const r = rgba[idx];
    const g = rgba[idx + 1];
    const b = rgba[idx + 2];
    const [h, s, l] = rgbToHsl(r, g, b);
    if (s < 0.42 || l < 0.12 || l > 0.78) continue;

    satCount++;
    if (h < 25 || h >= 335) redCount++;
    else if (h >= 25 && h < 72) yellowCount++;
    else if (h >= 72 && h < 155) greenCount++;
    else if (h >= 155 && h < 205) cyanCount++;
    else if (h >= 205 && h < 265) blueCount++;

    const key = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4);
    const cur = buckets.get(key);
    if (cur) {
      cur.count++;
      cur.rSum += r;
      cur.gSum += g;
      cur.bSum += b;
    } else {
      buckets.set(key, { count: 1, rSum: r, gSum: g, bSum: b });
    }
  }

  const denom = Math.max(1, satCount);
  const hueCoverage = {
    red: redCount / denom,
    yellow: yellowCount / denom,
    green: greenCount / denom,
    cyan: cyanCount / denom,
    blue: blueCount / denom,
  };

  // Detect rainbow / jet: >= 4 of the 5 rainbow bands each occupy >= 6% of saturated pixels
  const activeBands = Object.values(hueCoverage).filter((v) => v >= 0.06).length;
  const jetCoverage =
    Math.min(hueCoverage.red, 0.2) +
    Math.min(hueCoverage.yellow, 0.2) +
    Math.min(hueCoverage.green, 0.2) +
    Math.min(hueCoverage.cyan, 0.2) +
    Math.min(hueCoverage.blue, 0.2);
  const jetRiskScore = satCount < 40 ? 0 : Math.min(100, Math.round(jetCoverage * 100));
  const usesRainbowOrJet = satCount >= 60 && activeBands >= 4 && jetRiskScore >= 55;

  const usesRedGreenOnly =
    satCount >= 40 &&
    !usesRainbowOrJet &&
    hueCoverage.red >= 0.2 &&
    hueCoverage.green >= 0.2 &&
    hueCoverage.blue < 0.08 &&
    hueCoverage.cyan < 0.08;

  const hueGapDeg = (c1: RgbColor, c2: RgbColor): number => {
    const [h1] = rgbToHsl(c1.r, c1.g, c1.b);
    const [h2] = rgbToHsl(c2.r, c2.g, c2.b);
    const d = Math.abs(h1 - h2);
    return Math.min(d, 360 - d);
  };

  const isAntiAliasFringe = (base: RgbColor, cand: RgbColor): boolean => {
    const [h1, s1, l1] = rgbToHsl(base.r, base.g, base.b);
    const [h2, s2, l2] = rgbToHsl(cand.r, cand.g, cand.b);
    const hd = Math.min(Math.abs(h1 - h2), 360 - Math.abs(h1 - h2));
    return hd < 18 && l2 > l1 + 0.12 && s2 < s1 - 0.08;
  };

  // Greedy distinct dominant color extraction (skip anti-aliased white-blended fringes of a stronger same-hue ink)
  const sortedBuckets = Array.from(buckets.values()).sort((a, b) => b.count - a.count);
  const dominantWithCounts: { color: RgbColor; count: number }[] = [];
  for (const bk of sortedBuckets) {
    if (bk.count < Math.max(4, satCount * 0.0025)) break;
    const candidate: RgbColor = {
      r: Math.round(bk.rSum / bk.count),
      g: Math.round(bk.gSum / bk.count),
      b: Math.round(bk.bSum / bk.count),
    };
    const isDuplicateOrFringe = dominantWithCounts.some(
      (ex) => deltaE76(ex.color, candidate) < 24 || isAntiAliasFringe(ex.color, candidate),
    );
    if (!isDuplicateOrFringe) {
      dominantWithCounts.push({ color: candidate, count: bk.count });
      if (dominantWithCounts.length >= 14) break;
    }
  }
  const dominantColors = dominantWithCounts.map((d) => d.color);

  const collapsedPairs: ContrastPair[] = [];
  let minDeutanDeltaE: number | null = null;
  let minGrayDeltaE: number | null = null;

  for (let i = 0; i < dominantColors.length; i++) {
    for (let j = i + 1; j < dominantColors.length; j++) {
      const a = dominantColors[i];
      const b = dominantColors[j];
      const normalDeltaE = deltaE76(a, b);
      // Skip same-hue luminance tints / anti-aliased stroke fringes
      if (normalDeltaE < 28 || hueGapDeg(a, b) < 25) continue;

      const deutanDeltaE = deltaE76(simulateRgb(a, 'deuteranopia'), simulateRgb(b, 'deuteranopia'));
      const protanDeltaE = deltaE76(simulateRgb(a, 'protanopia'), simulateRgb(b, 'protanopia'));
      const tritanDeltaE = deltaE76(simulateRgb(a, 'tritanopia'), simulateRgb(b, 'tritanopia'));
      const grayDeltaE = deltaE76(simulateRgb(a, 'grayscale'), simulateRgb(b, 'grayscale'));

      if (minDeutanDeltaE === null || deutanDeltaE < minDeutanDeltaE) minDeutanDeltaE = deutanDeltaE;
      if (minGrayDeltaE === null || grayDeltaE < minGrayDeltaE) minGrayDeltaE = grayDeltaE;

      const collapsesIn: ContrastPair['collapsesIn'] = [];
      if (deutanDeltaE < 16) collapsesIn.push('deuteranopia');
      if (protanDeltaE < 16) collapsesIn.push('protanopia');
      if (tritanDeltaE < 12) collapsesIn.push('tritanopia');
      if (grayDeltaE < 10) collapsesIn.push('grayscale');

      if (collapsesIn.length > 0) {
        collapsedPairs.push({
          a,
          b,
          normalDeltaE,
          deutanDeltaE,
          protanDeltaE,
          tritanDeltaE,
          grayDeltaE,
          collapsesIn,
        });
      }
    }
  }

  return {
    dominantColors,
    hueCoverage,
    jetRiskScore,
    usesRainbowOrJet,
    usesRedGreenOnly,
    collapsedPairs,
    minDeutanDeltaE,
    minGrayDeltaE,
  };
}
