import { injectPngTextChunk } from './metadataScrubber';

export interface GeneratedSample {
  id: 'jet-draft' | 'clean-okabe';
  title: string;
  description: string;
  fileName: string;
  bytes: Uint8Array;
}

function jetColor(t: number): [number, number, number] {
  const clamp = (v: number) => Math.max(0, Math.min(1, v));
  const r = clamp(1.5 - Math.abs(4 * t - 3));
  const g = clamp(1.5 - Math.abs(4 * t - 2));
  const b = clamp(1.5 - Math.abs(4 * t - 1));
  return [Math.round(r * 255), Math.round(g * 255), Math.round(b * 255)];
}

async function canvasToBytes(canvas: HTMLCanvasElement): Promise<Uint8Array> {
  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Canvas export failed'))), 'image/png');
  });
  return new Uint8Array(await blob.arrayBuffer());
}

/**
 * Sample A: Deliberately flawed draft figure (low 640px width -> ~183 DPI at Nature single-col,
 * rainbow jet heatmap + red/green lines, AND real embedded PNG tEXt author/path double-blind leaks).
 */
export async function generateFlawedJetSample(): Promise<GeneratedSample> {
  const W = 640;
  const H = 400;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, W, H);

  // Draw synthetic jet heatmap panel on left
  const gx = 54;
  const gy = 48;
  const gw = 260;
  const gh = 260;
  const imgData = ctx.createImageData(gw, gh);
  for (let y = 0; y < gh; y++) {
    for (let x = 0; x < gw; x++) {
      const nx = x / gw;
      const ny = y / gh;
      const val =
        0.5 +
        0.35 * Math.sin(nx * Math.PI * 2.1) * Math.cos(ny * Math.PI * 1.6) +
        0.15 * (nx - ny);
      const [r, g, b] = jetColor(Math.max(0, Math.min(1, val)));
      const i = (y * gw + x) * 4;
      imgData.data[i] = r;
      imgData.data[i + 1] = g;
      imgData.data[i + 2] = b;
      imgData.data[i + 3] = 255;
    }
  }
  ctx.putImageData(imgData, gx, gy);

  // Jet colorbar
  for (let y = 0; y < gh; y++) {
    const [r, g, b] = jetColor(1 - y / gh);
    ctx.fillStyle = `rgb(${r},${g},${b})`;
    ctx.fillRect(gx + gw + 10, gy + y, 16, 1);
  }
  ctx.strokeStyle = '#18181b';
  ctx.lineWidth = 1.2;
  ctx.strokeRect(gx, gy, gw, gh);
  ctx.strokeRect(gx + gw + 10, gy, 16, gh);

  // Right subplot: isoluminant red vs green curves (collapses under deuteranopia/protanopia!)
  const rx = 385;
  const ry = 48;
  const rw = 215;
  const rh = 260;
  ctx.strokeStyle = '#18181b';
  ctx.strokeRect(rx, ry, rw, rh);

  const drawCurve = (color: string, fn: (t: number) => number) => {
    ctx.strokeStyle = color;
    ctx.lineWidth = 3;
    ctx.beginPath();
    for (let s = 0; s <= 40; s++) {
      const t = s / 40;
      const px = rx + 12 + t * (rw - 24);
      const py = ry + rh - 24 - fn(t) * (rh - 50);
      if (s === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.stroke();
  };

  drawCurve('#cc3322', (t) => 0.15 + 0.65 * Math.pow(t, 0.75));
  drawCurve('#2e9e44', (t) => 0.25 + 0.5 * Math.sin(t * Math.PI * 0.85));

  ctx.fillStyle = '#18181b';
  ctx.font = '600 13px system-ui, sans-serif';
  ctx.fillText('a) Anomaly Field (Jet)', gx, 30);
  ctx.fillText('b) Red vs Green Series', rx, 30);
  ctx.font = '11px system-ui, sans-serif';
  ctx.fillText('Longitude (deg)', gx + 80, gy + gh + 28);
  ctx.fillText('Epoch (days)', rx + 70, ry + rh + 28);

  let bytes = await canvasToBytes(canvas);
  // Inject realistic double-blind metadata leaks into the PNG chunks
  bytes = injectPngTextChunk(bytes, 'Author', 'Dr. Jane Doe (Example Lab)');
  bytes = injectPngTextChunk(bytes, 'Source', '/Users/jdoe/manuscript_2026/scripts/plot_fig2.py');
  bytes = injectPngTextChunk(bytes, 'Software', 'Matplotlib 3.9.2');

  return {
    id: 'jet-draft',
    title: 'Flawed Draft (Jet + Low DPI + Metadata Leaks)',
    description: '640px wide rainbow heatmap + red/green lines with embedded Author & local path PNG chunks.',
    fileName: 'fig2_draft_jet.png',
    bytes,
  };
}

/**
 * Sample B: Publication-ready figure (1200x720 px -> 342 DPI at Nature single-column,
 * high-contrast Okabe-Ito blue + vermilion + dark slate with redundant markers & zero metadata).
 */
export async function generateCleanPublicationSample(): Promise<GeneratedSample> {
  const W = 1200;
  const H = 720;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, W, H);

  const ox = 120;
  const oy = 90;
  const pw = 980;
  const ph = 510;

  // Light horizontal gridlines
  ctx.strokeStyle = '#e4e4e7';
  ctx.lineWidth = 1.5;
  for (let i = 0; i <= 5; i++) {
    const y = oy + (ph * i) / 5;
    ctx.beginPath();
    ctx.moveTo(ox, y);
    ctx.lineTo(ox + pw, y);
    ctx.stroke();
  }

  // Clean L-frame axes (no top/right chartjunk box)
  ctx.strokeStyle = '#18181b';
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  ctx.moveTo(ox, oy);
  ctx.lineTo(ox, oy + ph);
  ctx.lineTo(ox + pw, oy + ph);
  ctx.stroke();

  const plotSeries = (
    color: string,
    dash: number[],
    marker: 'circle' | 'square' | 'triangle',
    pts: number[],
  ) => {
    ctx.strokeStyle = color;
    ctx.fillStyle = color;
    ctx.lineWidth = 4;
    ctx.setLineDash(dash);
    ctx.beginPath();
    pts.forEach((v, idx) => {
      const x = ox + (pw * idx) / (pts.length - 1);
      const y = oy + ph - v * ph;
      if (idx === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.stroke();
    ctx.setLineDash([]);

    pts.forEach((v, idx) => {
      const x = ox + (pw * idx) / (pts.length - 1);
      const y = oy + ph - v * ph;
      ctx.beginPath();
      if (marker === 'circle') {
        ctx.arc(x, y, 7, 0, Math.PI * 2);
      } else if (marker === 'square') {
        ctx.rect(x - 6, y - 6, 12, 12);
      } else {
        ctx.moveTo(x, y - 8);
        ctx.lineTo(x + 7, y + 6);
        ctx.lineTo(x - 7, y + 6);
        ctx.closePath();
      }
      ctx.fill();
    });
  };

  // High luminance & hue separation (dark ink + bright vermilion + sky blue)
  plotSeries('#18181b', [], 'circle', [0.18, 0.34, 0.49, 0.62, 0.74, 0.83, 0.91]);
  plotSeries('#e69f00', [12, 8], 'square', [0.14, 0.23, 0.36, 0.44, 0.55, 0.63, 0.71]);
  plotSeries('#0072b2', [4, 6], 'triangle', [0.10, 0.16, 0.21, 0.29, 0.34, 0.39, 0.43]);

  ctx.fillStyle = '#18181b';
  ctx.font = '700 24px system-ui, sans-serif';
  ctx.fillText('Model Skill Across Forecast Lead Time (Okabe-Ito + Redundant Markers)', ox, 52);

  ctx.font = '500 20px system-ui, sans-serif';
  ctx.fillText('Lead Time (days)', ox + pw / 2 - 75, oy + ph + 64);

  // Legend
  const legendItems: { label: string; color: string }[] = [
    { label: 'Proposed Hybrid (solid, circle)', color: '#18181b' },
    { label: 'Persistence Baseline (dashed, square)', color: '#e69f00' },
    { label: 'Linear AR(1) (dotted, triangle)', color: '#0072b2' },
  ];
  legendItems.forEach((item, i) => {
    const lx = ox + 36;
    const ly = oy + 32 + i * 34;
    ctx.fillStyle = item.color;
    ctx.fillRect(lx, ly - 12, 24, 6);
    ctx.fillStyle = '#18181b';
    ctx.font = '500 18px system-ui, sans-serif';
    ctx.fillText(item.label, lx + 34, ly - 3);
  });

  const bytes = await canvasToBytes(canvas);
  return {
    id: 'clean-okabe',
    title: 'Publication-Ready (342 DPI + Okabe-Ito + Clean Metadata)',
    description: '1200×720 px figure with high luminance separation, redundant markers, and zero metadata.',
    fileName: 'fig4_clean_okabe_ito.png',
    bytes,
  };
}
