export interface HairlineAudit {
  thinStrokeRatio: number;
  estimatedMinStrokePt: number | null;
  hasHairlineRisk: boolean;
}

/**
 * Inspect rasterized RGBA ink pixels for single-pixel thin strokes whose printed width
 * at target journal effective DPI drops below the 0.25 pt publisher hairline floor.
 */
export function auditHairlineStrokes(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  effectiveDpi: number,
): HairlineAudit {
  if (width < 4 || height < 4 || effectiveDpi <= 0) {
    return { thinStrokeRatio: 0, estimatedMinStrokePt: null, hasHairlineRisk: false };
  }

  const isInk = (idx: number) => {
    const r = rgba[idx];
    const g = rgba[idx + 1];
    const b = rgba[idx + 2];
    const a = rgba[idx + 3];
    if (a < 120) return false;
    // Non-white pixel (luma < 235)
    return 0.299 * r + 0.587 * g + 0.114 * b < 232;
  };

  let inkCount = 0;
  let thin1pxCount = 0;
  const stepY = Math.max(1, Math.floor(height / 320));
  const stepX = Math.max(1, Math.floor(width / 320));

  for (let y = 1; y < height - 1; y += stepY) {
    for (let x = 1; x < width - 1; x += stepX) {
      const idx = (y * width + x) * 4;
      if (!isInk(idx)) continue;
      inkCount += 1;
      const leftInk = isInk((y * width + (x - 1)) * 4);
      const rightInk = isInk((y * width + (x + 1)) * 4);
      const upInk = isInk(((y - 1) * width + x) * 4);
      const downInk = isInk(((y + 1) * width + x) * 4);
      if ((!leftInk && !rightInk) || (!upInk && !downInk)) {
        thin1pxCount += 1;
      }
    }
  }

  if (inkCount < 25) {
    return { thinStrokeRatio: 0, estimatedMinStrokePt: null, hasHairlineRisk: false };
  }

  const thinStrokeRatio = thin1pxCount / inkCount;
  const pxPt = 72 / effectiveDpi;
  const estimatedMinStrokePt = Number((thinStrokeRatio >= 0.3 ? pxPt : pxPt * 2).toFixed(2));
  const hasHairlineRisk = thinStrokeRatio >= 0.35 && pxPt < 0.25;

  return {
    thinStrokeRatio: Number(thinStrokeRatio.toFixed(3)),
    estimatedMinStrokePt,
    hasHairlineRisk,
  };
}
