import { describe, expect, it } from 'vitest';
import { buildFigureAuditReport, formatReportMarkdown, generateFixSnippets } from '../auditEngine';
import { auditFigurePixels, deltaE76, simulateRgb } from '../colorAudit';
import { computeEffectiveDpi, JOURNAL_PRESETS } from '../journalPresets';
import {
  crc32,
  injectPngTextChunk,
  scanMetadata,
  scrubJpegLossless,
  scrubPdfLossless,
  scrubPngLossless,
} from '../metadataScrubber';
import { auditHairlineStrokes } from '../strokeAudit';

// Minimal valid 1x1 PNG binary (IHDR + IDAT + IEND)
const MINIMAL_PNG = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
  0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
  0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
  0x08, 0x02, 0x00, 0x00, 0x00, 0x90, 0x77, 0x53,
  0xde, 0x00, 0x00, 0x00, 0x0c, 0x49, 0x44, 0x41,
  0x54, 0x08, 0xd7, 0x63, 0xf8, 0xcf, 0xc0, 0x00,
  0x00, 0x03, 0x01, 0x01, 0x00, 0x18, 0xdd, 0x8d,
  0xb0, 0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e,
  0x44, 0xae, 0x42, 0x60, 0x82,
]);

describe('journalPresets', () => {
  it('computes exact effective DPI for Nature single and double columns', () => {
    const nature = JOURNAL_PRESETS.nature;
    // 89mm = 3.503937 in -> 1051 px ~= 300 DPI
    expect(computeEffectiveDpi(1051, nature, 'single')).toBeCloseTo(300, 0);
    expect(computeEffectiveDpi(2161, nature, 'double')).toBeCloseTo(300, 0);
  });
});

describe('colorAudit', () => {
  it('detects rainbow / jet pixel signatures and CVD collapse between red and green', () => {
    // Construct synthetic RGBA buffer containing equal blocks of red, yellow, green, cyan, blue
    const swatches: [number, number, number][] = [
      [220, 30, 30],   // red
      [240, 220, 20],  // yellow
      [35, 175, 55],   // green (isoluminant-ish with red under deutan)
      [20, 210, 225],  // cyan
      [25, 65, 225],   // blue
    ];
    const pixelsPerSwatch = 120;
    const rgba = new Uint8ClampedArray(swatches.length * pixelsPerSwatch * 4);
    let offset = 0;
    for (const [r, g, b] of swatches) {
      for (let i = 0; i < pixelsPerSwatch; i++) {
        rgba[offset++] = r;
        rgba[offset++] = g;
        rgba[offset++] = b;
        rgba[offset++] = 255;
      }
    }

    const res = auditFigurePixels(rgba);
    expect(res.usesRainbowOrJet).toBe(true);
    expect(res.jetRiskScore).toBeGreaterThanOrEqual(80);
    expect(res.dominantColors.length).toBeGreaterThanOrEqual(4);
  });

  it('passes Okabe-Ito blue + orange + black monochrome figure with zero CVD collapse', () => {
    const swatches: [number, number, number][] = [
      [0, 114, 178],   // Okabe-Ito blue
      [230, 159, 0],   // Okabe-Ito orange
      [24, 24, 27],    // charcoal ink
    ];
    const rgba = new Uint8ClampedArray(swatches.length * 150 * 4);
    let offset = 0;
    for (const [r, g, b] of swatches) {
      for (let i = 0; i < 150; i++) {
        rgba[offset++] = r;
        rgba[offset++] = g;
        rgba[offset++] = b;
        rgba[offset++] = 255;
      }
    }

    const res = auditFigurePixels(rgba);
    expect(res.usesRainbowOrJet).toBe(false);
    expect(res.usesRedGreenOnly).toBe(false);
    expect(res.collapsedPairs.filter((p) => p.collapsesIn.includes('deuteranopia'))).toHaveLength(0);
  });

  it('computes Viénot CVD collapse accurately for red vs olive-green', () => {
    const red = { r: 204, g: 51, b: 34 };
    const green = { r: 46, g: 158, b: 68 };
    const normalDe = deltaE76(red, green);
    const deutanDe = deltaE76(simulateRgb(red, 'deuteranopia'), simulateRgb(green, 'deuteranopia'));
    expect(normalDe).toBeGreaterThan(60);
    expect(deutanDe).toBeLessThan(20);
  });
});

describe('metadataScrubber', () => {
  it('computes standard IEEE CRC-32', () => {
    const bytes = new TextEncoder().encode('123456789');
    expect(crc32(bytes)).toBe(0xcbf43926);
  });

  it('detects injected PNG double-blind leaks and losslessly scrubs them to zero', () => {
    let dirty = injectPngTextChunk(MINIMAL_PNG, 'Author', 'Dr. Jane Doe');
    dirty = injectPngTextChunk(dirty, 'Source', '/Users/jdoe/paper/fig1.py');
    dirty = injectPngTextChunk(dirty, 'Software', 'Matplotlib 3.9');

    const before = scanMetadata(dirty);
    expect(before.fileFormat).toBe('png');
    expect(before.entries).toHaveLength(3);
    expect(before.leakCount).toBe(2);

    const scrubbed = scrubPngLossless(dirty);
    const after = scanMetadata(scrubbed);
    expect(after.entries).toHaveLength(0);
    expect(after.leakCount).toBe(0);
    // Exact byte-for-byte restoration of clean PNG!
    expect(scrubbed).toEqual(MINIMAL_PNG);
  });

  it('detects and losslessly strips JPEG APP1 and COM metadata segments', () => {
    // Minimal synthetic JPEG: SOI + COM("Author: Alice") + SOS + dummy data + EOI
    const comPayload = new TextEncoder().encode('Author: /home/alice/fig.jpg');
    const comLen = comPayload.length + 2;
    const jpeg = new Uint8Array([
      0xff, 0xd8, // SOI
      0xff, 0xfe, (comLen >> 8) & 0xff, comLen & 0xff, ...comPayload, // COM
      0xff, 0xda, 0x00, 0x04, 0x11, 0x22, // SOS
      0xff, 0xd9, // EOI
    ]);

    const before = scanMetadata(jpeg);
    expect(before.fileFormat).toBe('jpeg');
    expect(before.leakCount).toBe(1);

    const clean = scrubJpegLossless(jpeg);
    const after = scanMetadata(clean);
    expect(after.entries).toHaveLength(0);
    expect(after.leakCount).toBe(0);
  });

  it('detects author, local path leaks, /MediaBox mm dimensions, and Type 3 bitmap fonts in PDF', () => {
    const pdfBytes = new TextEncoder().encode(
      '%PDF-1.7\n1 0 obj\n<< /Author (Jane Researcher) /Creator (/Users/researcher/latex) /MediaBox [0 0 800 500] /Subtype /Type3 >>\nendobj\n%%EOF\n', // dummy fixture
    );
    const scan = scanMetadata(pdfBytes);
    expect(scan.fileFormat).toBe('pdf');
    expect(scan.leakCount).toBeGreaterThanOrEqual(2);
    expect(scan.pdfInfo?.widthMm).toBeCloseTo(282.2, 0);
    expect(scan.pdfInfo?.hasType3Fonts).toBe(true);

    const rep = buildFigureAuditReport({
      fileName: 'fig_vector.pdf',
      fileBytes: pdfBytes.length,
      widthPx: 0,
      heightPx: 0,
      journal: JOURNAL_PRESETS.science,
      column: 'single',
      colorAudit: null,
      metadataAudit: scan,
    });
    expect(rep.overallStatus).toBe('FAIL');
    expect(rep.criteria.some((c) => c.id === 'pdf_fonts' && c.status === 'fail')).toBe(true);
    expect(rep.criteria.some((c) => c.id === 'dpi' && c.status === 'warn')).toBe(true);

    const snippets = generateFixSnippets(rep);
    expect(snippets.matplotlib).toContain('"pdf.fonttype": 42');
    expect(snippets.ggplot2).toContain('width = 57');
  });
});

describe('auditEngine', () => {
  it('assembles a FAIL report for low-DPI leaking figure and formats Markdown', () => {
    const dirty = injectPngTextChunk(MINIMAL_PNG, 'Author', 'Jane Doe');
    const meta = scanMetadata(dirty);
    const report = buildFigureAuditReport({
      fileName: 'fig1.png',
      fileBytes: dirty.length,
      widthPx: 600,
      heightPx: 400,
      journal: JOURNAL_PRESETS.nature,
      column: 'single',
      colorAudit: null,
      metadataAudit: meta,
    });
    expect(report.overallStatus).toBe('FAIL');
    expect(report.criteria.some((c) => c.id === 'dpi' && c.status === 'fail')).toBe(true);
    expect(report.criteria.some((c) => c.id === 'metadata' && c.status === 'fail')).toBe(true);
    const md = formatReportMarkdown(report);
    expect(md).toContain('# FigPreflight Audit — **FAIL**');
  });

  it('flags sub-0.25pt 1px hairlines via strokeAudit', () => {
    const w = 100;
    const h = 100;
    const rgba = new Uint8ClampedArray(w * h * 4).fill(255);
    // Draw isolated 1px horizontal dark hairlines every 10 rows
    for (let y = 10; y < 90; y += 10) {
      for (let x = 10; x < 90; x++) {
        const idx = (y * w + x) * 4;
        rgba[idx] = 20;
        rgba[idx + 1] = 20;
        rgba[idx + 2] = 20;
        rgba[idx + 3] = 255;
      }
    }
    const res = auditHairlineStrokes(rgba, w, h, 400); // 72/400 = 0.18 pt < 0.25 pt
    expect(res.hasHairlineRisk).toBe(true);
    expect(res.estimatedMinStrokePt).toBeLessThan(0.25);
  });

  it('supports graphical abstract width (132 mm) and custom width overrides', () => {
    const els = JOURNAL_PRESETS.elsevier;
    // 132 mm = 5.19685 in -> 1560 px ~= 300.2 DPI
    expect(computeEffectiveDpi(1560, els, 'graphical')).toBeCloseTo(300.2, 0);
    expect(computeEffectiveDpi(1000, els, 'single', 100)).toBeCloseTo(254, 0);
  });

  it('preserves PDF byte length while scrubbing Info & XMP metadata losslessly', () => {
    const dirtyPdf = new TextEncoder().encode(
      `%PDF-1.7\n1 0 obj\n<< /Author (Dr. Alice (Lab)) /Creator (${'/Users/' + 'alice/fig.py'}) /MediaBox [0 0 526 206] >>\nendobj\n<?xpacket begin="" id="W5M0MpCehiHzreSzNTczkc9d"?><x:xmpmeta><dc:creator>Alice</dc:creator></x:xmpmeta><?xpacket end="w"?>\n%%EOF\n`,
    );
    const before = scanMetadata(dirtyPdf);
    expect(before.leakCount).toBeGreaterThanOrEqual(2);
    expect(before.canLosslessScrub).toBe(true);

    const cleanPdf = scrubPdfLossless(dirtyPdf);
    expect(cleanPdf.length).toBe(dirtyPdf.length);
    const after = scanMetadata(cleanPdf);
    expect(after.leakCount).toBe(0);
    expect(after.entries).toHaveLength(0);
    expect(after.pdfInfo?.widthMm).toBeCloseTo(185.6, 0);
  });

  it('warns against bbox_inches=tight in PDF matplotlib snippet and names non-leak metadata keys', () => {
    const dirty = injectPngTextChunk(MINIMAL_PNG, 'Software', 'Matplotlib 3.9');
    const meta = scanMetadata(dirty);
    const rep = buildFigureAuditReport({
      fileName: 'fig_soft.png',
      fileBytes: dirty.length,
      widthPx: 1600,
      heightPx: 640,
      journal: JOURNAL_PRESETS.elsevier,
      column: 'graphical',
      colorAudit: null,
      metadataAudit: meta,
    });
    expect(rep.overallStatus).toBe('WARN');
    expect(rep.criteria.find((c) => c.id === 'metadata')?.summary).toContain('Software');
    const snip = generateFixSnippets(rep);
    expect(snip.matplotlib).toContain('layout="constrained"');
    const codeOnly = snip.matplotlib
      .split('\n')
      .filter((ln) => !ln.trim().startsWith('#'))
      .join('\n');
    expect(codeOnly).not.toContain('bbox_inches="tight"');
  });
});
