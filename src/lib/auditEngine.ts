import { computeEffectiveDpi, resolveTargetWidthMm } from './journalPresets';
import type { HairlineAudit } from './strokeAudit';
import type {
  ColorAudit,
  ColumnLayout,
  CriterionResult,
  FigureAuditReport,
  JournalPreset,
  MetadataAudit,
} from '../types/preflight';

export function buildFigureAuditReport(params: {
  fileName: string;
  fileBytes: number;
  widthPx: number;
  heightPx: number;
  journal: JournalPreset;
  column: ColumnLayout;
  customWidthMm?: number | null;
  colorAudit: ColorAudit | null;
  metadataAudit: MetadataAudit;
  hairlineAudit?: HairlineAudit | null;
}): FigureAuditReport {
  const {
    fileName,
    fileBytes,
    widthPx,
    heightPx,
    journal,
    column,
    customWidthMm,
    colorAudit,
    metadataAudit,
    hairlineAudit,
  } = params;
  const effectiveDpi = computeEffectiveDpi(widthPx, journal, column, customWidthMm);
  const targetMm = resolveTargetWidthMm(journal, column, customWidthMm);
  const colLabel = customWidthMm && customWidthMm > 0 ? `${customWidthMm} mm custom` : `${column}-col`;
  const criteria: CriterionResult[] = [];

  // 1. Resolution / Effective DPI (or PDF MediaBox physical mm dimensions)
  if (widthPx === 0) {
    const pdf = metadataAudit.pdfInfo;
    if (pdf && pdf.widthMm !== null && pdf.heightMm !== null) {
      const ratio = pdf.widthMm / targetMm;
      if (ratio > 1.2 || ratio < 0.7) {
        criteria.push({
          id: 'dpi',
          label: 'PDF Physical Width (MediaBox)',
          status: 'warn',
          summary: `PDF is ${pdf.widthMm} × ${pdf.heightMm} mm vs. ${targetMm} mm target (${colLabel})`,
          detail: `Scaling a ${pdf.widthMm} mm vector PDF to ${targetMm} mm (${Math.round((1 / ratio) * 100)}%) shrinks or inflates label font sizes disproportionately.`,
          fix: `Export with layout="constrained" (NOT bbox_inches="tight") at exact ${targetMm} mm (${(targetMm / 25.4).toFixed(2)} in) canvas width so 7–8 pt typography prints true to size.`,
        });
      } else {
        criteria.push({
          id: 'dpi',
          label: 'PDF Physical Width (MediaBox)',
          status: 'pass',
          summary: `PDF MediaBox ${pdf.widthMm} × ${pdf.heightMm} mm matches ${targetMm} mm (${colLabel})`,
          detail: 'Physical vector artboard aligns closely with target journal column dimensions.',
        });
      }
    } else {
      criteria.push({
        id: 'dpi',
        label: 'Resolution & Column DPI',
        status: 'info',
        summary: 'Vector/PDF dimensions not rasterized',
        detail: 'Vector PDFs scale losslessly; verify embedded raster subplots are >= 300 DPI.',
      });
    }

    if (pdf?.hasType3Fonts) {
      criteria.push({
        id: 'pdf_fonts',
        label: 'PDF Font Embedding (Type 3 Check)',
        status: 'fail',
        summary: `Detected ${pdf.type3FontCount} Type 3 bitmap font(s) — rejected by IEEE / Nature / Springer portals`,
        detail: 'Type 3 fonts rasterize glyphs into bitmaps and trigger automated production-desk rejections.',
        fix: 'In Matplotlib set `plt.rcParams["pdf.fonttype"] = 42` and `plt.rcParams["ps.fonttype"] = 42` before saving.',
      });
    } else if (metadataAudit.fileFormat === 'pdf') {
      criteria.push({
        id: 'pdf_fonts',
        label: 'PDF Font Embedding (Type 3 Check)',
        status: 'pass',
        summary: 'No Type 3 bitmap fonts detected in PDF stream',
        detail: 'No `/Subtype /Type3` font objects found.',
      });
    }
  } else if (effectiveDpi < journal.minHalftoneDpi) {
    const neededPx = Math.ceil((targetMm / 25.4) * journal.minHalftoneDpi);
    criteria.push({
      id: 'dpi',
      label: 'Resolution & Column DPI',
      status: 'fail',
      summary: `${Math.round(effectiveDpi)} DPI at ${targetMm} mm (${column}-column) — below ${journal.minHalftoneDpi} DPI minimum`,
      detail: `Image is ${widthPx}×${heightPx} px. At ${journal.name} ${column}-column width (${targetMm} mm), effective resolution is ${effectiveDpi.toFixed(1)} DPI.`,
      fix: `Re-export at >= ${neededPx} px wide (300 DPI) or >= ${neededPx * 2} px for crisp 600 DPI line art.`,
    });
  } else if (effectiveDpi < journal.recommendedLineArtDpi) {
    criteria.push({
      id: 'dpi',
      label: 'Resolution & Column DPI',
      status: 'pass',
      summary: `${Math.round(effectiveDpi)} DPI at ${targetMm} mm (${column}-column) — meets 300 DPI standard`,
      detail: `Image is ${widthPx}×${heightPx} px. Meets halftone/color threshold (>=${journal.minHalftoneDpi} DPI); for fine vector/line art, ${journal.recommendedLineArtDpi} DPI or SVG/PDF is ideal.`,
    });
  } else {
    criteria.push({
      id: 'dpi',
      label: 'Resolution & Column DPI',
      status: 'pass',
      summary: `${Math.round(effectiveDpi)} DPI at ${targetMm} mm (${column}-column) — print-grade`,
      detail: `Image is ${widthPx}×${heightPx} px, exceeding both halftone (${journal.minHalftoneDpi}) and line-art (${journal.recommendedLineArtDpi}) thresholds.`,
    });
  }

  // 2. Colormap / Jet / Red-Green
  if (colorAudit) {
    if (colorAudit.usesRainbowOrJet) {
      criteria.push({
        id: 'colormap',
        label: 'Colormap Uniformity',
        status: 'fail',
        summary: `Rainbow / jet colormap detected (risk score ${colorAudit.jetRiskScore}/100)`,
        detail:
          'Saturated pixels span red, yellow, green, cyan, and blue simultaneously — creating false visual edges and collapsing under colorblindness.',
        fix: 'Replace jet/rainbow with a perceptually uniform sequential map (viridis, cividis, magma, cmocean.thermal) or diverging map (RdBu_r, BrBG).',
      });
    } else if (colorAudit.usesRedGreenOnly) {
      criteria.push({
        id: 'colormap',
        label: 'Colormap Uniformity',
        status: 'warn',
        summary: 'Red-green dominant palette detected',
        detail:
          'Red and green hues dominate saturated pixels without blue/cyan separation, risking confusion for deuteranopia/protanopia readers.',
        fix: 'Switch to Okabe-Ito (blue #0072B2 + vermilion #D55E00) and add redundant markers or line styles.',
      });
    } else {
      criteria.push({
        id: 'colormap',
        label: 'Colormap Uniformity',
        status: 'pass',
        summary: 'No rainbow/jet or red-green-only hazard detected',
        detail: `Extracted ${colorAudit.dominantColors.length} distinct saturated color cluster(s) with clean hue distribution.`,
      });
    }

    // 3. CVD Contrast Collapse
    const cvdCollapses = colorAudit.collapsedPairs.filter(
      (p) => p.collapsesIn.includes('deuteranopia') || p.collapsesIn.includes('protanopia'),
    );
    if (cvdCollapses.length > 0) {
      criteria.push({
        id: 'cvd',
        label: 'Colorblind (CVD) Separability',
        status: 'fail',
        summary: `${cvdCollapses.length} distinct color pair(s) collapse under red-green CVD (min ΔE ${colorAudit.minDeutanDeltaE?.toFixed(1) ?? '—'})`,
        detail:
          'Data series that look clearly distinct in normal vision (ΔE ≥ 24) merge below ΔE < 16 under simulated deuteranopia/protanopia.',
        fix: 'Use Okabe-Ito or Tol bright palettes and encode series redundantly with dashes, hatch patterns, or direct labels.',
      });
    } else {
      criteria.push({
        id: 'cvd',
        label: 'Colorblind (CVD) Separability',
        status: 'pass',
        summary:
          colorAudit.minDeutanDeltaE !== null
            ? `All data hues stay separable under CVD (min deutan ΔE ${colorAudit.minDeutanDeltaE.toFixed(1)})`
            : 'Monochrome or single-hue figure — inherently CVD-safe',
        detail: 'Simulated Viénot (1999) deuteranopia and protanopia matrices show no severe pair collapse.',
      });
    }

    // 4. Grayscale Print Survival
    const grayCollapses = colorAudit.collapsedPairs.filter((p) => p.collapsesIn.includes('grayscale'));
    if (grayCollapses.length > 0) {
      criteria.push({
        id: 'grayscale',
        label: 'Grayscale Print Readability',
        status: 'warn',
        summary: `${grayCollapses.length} color pair(s) share nearly identical luminance (min gray ΔE ${colorAudit.minGrayDeltaE?.toFixed(1) ?? '—'})`,
        detail:
          'When printed in black-and-white, isoluminant hues lose contrast unless paired with distinct line styles or marker shapes.',
        fix: 'Vary lightness across series or add distinct markers/dashes (by-design? ignore if redundant markers are already used).',
      });
    } else {
      criteria.push({
        id: 'grayscale',
        label: 'Grayscale Print Readability',
        status: 'pass',
        summary: 'Luminance contrast holds in black-and-white print',
        detail: 'Distinct data hues preserve luminance separation under Rec. 709 grayscale conversion.',
      });
    }
    // 4b. Hairline Stroke-Weight Check (< 0.25 pt print risk)
    if (hairlineAudit && hairlineAudit.estimatedMinStrokePt !== null) {
      if (hairlineAudit.hasHairlineRisk) {
        criteria.push({
          id: 'hairline',
          label: 'Hairline & Micro-Stroke Weight',
          status: 'warn',
          summary: `Ultra-thin 1px hairlines (~${hairlineAudit.estimatedMinStrokePt.toFixed(2)} pt at ${targetMm} mm, ${Math.round(hairlineAudit.thinStrokeRatio * 100)}% of ink)`,
          detail:
            'Fine 1-pixel strokes below 0.25 pt can drop out or break up on offset printing presses and scaled PDF proofs.',
          fix: 'Set minimum line width >= 0.5 pt (`linewidth=0.75` in matplotlib / `linewidth=0.4` in ggplot2) and >= 6 pt axis tick labels.',
        });
      } else {
        criteria.push({
          id: 'hairline',
          label: 'Hairline & Micro-Stroke Weight',
          status: 'pass',
          summary: `Stroke weights survive ${targetMm} mm print scaling cleanly`,
          detail: 'No excessive sub-0.25 pt hairline stroke dropout risk detected.',
        });
      }
    }
  }

  // 5. Double-Blind Metadata Audit
  if (metadataAudit.leakCount > 0) {
    criteria.push({
      id: 'metadata',
      label: 'Double-Blind Metadata Hygiene',
      status: 'fail',
      summary: `${metadataAudit.leakCount} potential identity/path leak(s) in ${metadataAudit.entries.length} metadata tag(s)`,
      detail: 'Author names, emails, or local filesystem paths inside figure headers can break double-blind peer review.',
      fix: metadataAudit.canLosslessScrub
        ? 'Open the Metadata & Scrub tab and click "Scrub & Download Blind-Safe File" for lossless removal.'
        : 'Re-export PDF with author/creator fields cleared (`pdfinfo` / `exiftool -all=`).',
    });
  } else if (metadataAudit.entries.length > 0) {
    criteria.push({
      id: 'metadata',
      label: 'Double-Blind Metadata Hygiene',
      status: 'warn',
      summary: `${metadataAudit.entries.length} non-identifying metadata tag(s) present (${metadataAudit.entries.map((e) => e.key).join(', ')})`,
      detail: 'No explicit author/path strings found, but stripping software/timestamp chunks is cleanest for strict blind review.',
      fix: 'Use 1-click lossless scrub in Metadata & Scrub (or `figpreflight scrub --in-place`).',
    });
  } else {
    criteria.push({
      id: 'metadata',
      label: 'Double-Blind Metadata Hygiene',
      status: 'pass',
      summary: 'Zero embedded metadata chunks or identity leaks detected',
      detail: 'Binary header scan found no text, EXIF, XMP, or timestamp tags.',
    });
  }

  // 6. File Format & Size
  const mb = fileBytes / (1024 * 1024);
  if (metadataAudit.fileFormat === 'jpeg') {
    criteria.push({
      id: 'format',
      label: 'Format & File Budget',
      status: 'warn',
      summary: `Lossy JPEG (${mb.toFixed(2)} MB) — PNG/TIFF/PDF preferred for line plots`,
      detail: 'JPEG compression adds ringing artifacts around crisp axis ticks, scatter markers, and text.',
      fix: 'Export line charts and text-heavy figures as lossless PNG (300–600 DPI) or vector PDF/SVG.',
    });
  } else if (mb > journal.maxFileMb) {
    criteria.push({
      id: 'format',
      label: 'Format & File Budget',
      status: 'warn',
      summary: `File size (${mb.toFixed(2)} MB) exceeds ${journal.maxFileMb} MB typical journal limit`,
      detail: 'Large uncompressed figures may be rejected by submission portals.',
      fix: 'Run lossless PNG compression or trim excessive canvas margins.',
    });
  } else {
    criteria.push({
      id: 'format',
      label: 'Format & File Budget',
      status: 'pass',
      summary: `${metadataAudit.fileFormat.toUpperCase()} · ${mb < 0.01 ? `${Math.round(fileBytes / 1024)} KB` : `${mb.toFixed(2)} MB`}`,
      detail: `Lossless format well within ${journal.name} upload limits (${journal.maxFileMb} MB).`,
    });
  }

  const failCount = criteria.filter((c) => c.status === 'fail').length;
  const warnCount = criteria.filter((c) => c.status === 'warn').length;
  const overallStatus = failCount > 0 ? 'FAIL' : warnCount > 0 ? 'WARN' : 'PASS';
  const score = Math.max(0, 100 - failCount * 28 - warnCount * 10);

  return {
    fileName,
    fileBytes,
    widthPx,
    heightPx,
    journal,
    column,
    customWidthMm,
    effectiveDpi,
    overallStatus,
    score,
    criteria,
    colorAudit,
    metadataAudit,
  };
}

export function generateFixSnippets(report: FigureAuditReport): {
  matplotlib: string;
  ggplot2: string;
} {
  const targetMm = resolveTargetWidthMm(report.journal, report.column, report.customWidthMm);
  const widthIn = (targetMm / 25.4).toFixed(2);
  const heightIn = ((targetMm * (report.column === 'graphical' ? 0.4 : 0.68)) / 25.4).toFixed(2);
  const hasCvdOrJet = report.criteria.some(
    (c) => (c.id === 'colormap' || c.id === 'cvd') && c.status !== 'pass',
  );
  const hasPdfType3 = report.criteria.some((c) => c.id === 'pdf_fonts' && c.status === 'fail');

  const pyLines = [
    `# Target: ${report.journal.name} (${report.column} = ${targetMm} mm)`,
    'import matplotlib.pyplot as plt',
    '',
    'plt.rcParams.update({',
    '    "font.family": "sans-serif",',
    '    "font.sans-serif": ["Arial", "Helvetica", "DejaVu Sans"],',
    '    "font.size": 8,',
    ...(hasPdfType3 || report.metadataAudit.fileFormat === 'pdf'
      ? ['    "pdf.fonttype": 42,  # TrueType embedding (no Type 3 bitmaps)', '    "ps.fonttype": 42,']
      : ['    "pdf.fonttype": 42,']),
    ...(hasCvdOrJet
      ? ['    "image.cmap": "viridis",  # CVD-safe sequential map (replace jet)']
      : []),
    '})',
    ...(hasCvdOrJet
      ? ['OKABE_ITO = ["#0072B2", "#D55E00", "#009E73", "#CC79A7", "#E69F00", "#56B4E9"]']
      : []),
    `# Avoid bbox_inches="tight" on PDFs — it expands /MediaBox past ${targetMm} mm!`,
    `fig, ax = plt.subplots(figsize=(${widthIn}, ${heightIn}), dpi=600, layout="constrained")`,
    'fig.savefig(',
    `    "figure_clean.${report.metadataAudit.fileFormat === 'pdf' ? 'pdf' : 'png'}",`,
    '    dpi=600,',
    '    metadata={"Author": None, "Creator": None, "Producer": None, "Title": None},',
    ')',
  ];

  const rLines = [
    `# Target: ${report.journal.name} (${report.column}-column = ${targetMm} mm)`,
    'library(ggplot2)',
    ...(hasCvdOrJet
      ? ['# Add CVD-safe palette: scale_color_viridis_d() or Okabe-Ito manual values']
      : []),
    'ggsave(',
    '  "figure_clean.png",',
    '  plot = last_plot(),',
    `  width = ${targetMm},`,
    `  height = ${Math.round(targetMm * 0.68)},`,
    '  units = "mm",',
    '  dpi = 600',
    ')',
  ];

  return {
    matplotlib: pyLines.join('\n'),
    ggplot2: rLines.join('\n'),
  };
}

export function formatReportMarkdown(report: FigureAuditReport): string {
  const lines = [
    `# FigPreflight Audit — **${report.overallStatus}** (${report.score}/100)`,
    '',
    `- **File:** \`${report.fileName}\` (${report.widthPx}×${report.heightPx} px)`,
    `- **Target:** ${report.journal.name} (${report.column}-column, effective ${Math.round(report.effectiveDpi)} DPI)`,
    `- **Double-Blind Metadata Leaks:** ${report.metadataAudit.leakCount}`,
    '',
    '| Criterion | Status | Summary |',
    '| :--- | :--- | :--- |',
    ...report.criteria.map((c) => `| ${c.label} | \`${c.status.toUpperCase()}\` | ${c.summary} |`),
    '',
  ];
  return lines.join('\n');
}
