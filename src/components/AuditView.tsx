import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Code2,
  Columns2,
  Copy,
  Eye,
  Info,
  Upload,
  XCircle,
} from 'lucide-react';
import { generateFixSnippets } from '../lib/auditEngine';
import { rgbToHex, simulateImageData } from '../lib/colorAudit';
import { JOURNAL_PRESETS } from '../lib/journalPresets';
import type {
  ColumnLayout,
  FigureAuditReport,
  JournalId,
  VisionMode,
} from '../types/preflight';

interface AuditViewProps {
  report: FigureAuditReport | null;
  imageBitmap: { width: number; height: number; rgba: Uint8ClampedArray } | null;
  journalId: JournalId;
  column: ColumnLayout;
  customWidthMm: number | null;
  onChangeJournal: (id: JournalId) => void;
  onChangeColumn: (col: ColumnLayout) => void;
  onChangeCustomWidthMm: (mm: number | null) => void;
  onDropFiles: (files: File[]) => void;
  onGoScrub: () => void;
}

const VISION_MODES: { id: VisionMode; label: string }[] = [
  { id: 'normal', label: 'Normal' },
  { id: 'deuteranopia', label: 'Deuteranopia' },
  { id: 'protanopia', label: 'Protanopia' },
  { id: 'tritanopia', label: 'Tritanopia' },
  { id: 'grayscale', label: 'Grayscale' },
];

function drawRgbaToCanvas(
  canvas: HTMLCanvasElement | null,
  width: number,
  height: number,
  rgba: Uint8ClampedArray,
) {
  if (!canvas || width === 0 || height === 0) return;
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const img = new ImageData(new Uint8ClampedArray(rgba), width, height);
  ctx.putImageData(img, 0, 0);
}

export function AuditView({
  report,
  imageBitmap,
  journalId,
  column,
  customWidthMm,
  onChangeJournal,
  onChangeColumn,
  onChangeCustomWidthMm,
  onDropFiles,
  onGoScrub,
}: AuditViewProps) {
  const [visionMode, setVisionMode] = useState<VisionMode>('deuteranopia');
  const [splitCompare, setSplitCompare] = useState(true);
  const [dragOver, setDragOver] = useState(false);
  const [snippetLang, setSnippetLang] = useState<'matplotlib' | 'ggplot2'>('matplotlib');
  const [copiedFix, setCopiedFix] = useState(false);

  const fixSnippets = useMemo(() => (report ? generateFixSnippets(report) : null), [report]);

  const origCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const simCanvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    if (!imageBitmap) return;
    drawRgbaToCanvas(origCanvasRef.current, imageBitmap.width, imageBitmap.height, imageBitmap.rgba);
    const simulated = simulateImageData(imageBitmap.rgba, visionMode);
    drawRgbaToCanvas(simCanvasRef.current, imageBitmap.width, imageBitmap.height, simulated);
  }, [imageBitmap, visionMode, splitCompare]);

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setDragOver(false);
    const files = Array.from(e.dataTransfer.files);
    if (files.length > 0) onDropFiles(files);
  };

  return (
    <div
      className={`audit-page ${dragOver ? 'drag-over' : ''}`}
      onDragOver={(e) => {
        e.preventDefault();
        setDragOver(true);
      }}
      onDragLeave={() => setDragOver(false)}
      onDrop={handleDrop}
    >
      <div className="control-strip">
        <div className="control-group">
          <label className="inline-field">
            <span>Journal</span>
            <select
              value={journalId}
              onChange={(e) => onChangeJournal(e.target.value as JournalId)}
              aria-label="Target journal preset"
            >
              {Object.values(JOURNAL_PRESETS).map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>

          <div className="segmented-mini" role="group" aria-label="Column layout">
            <button
              type="button"
              className={column === 'single' && !customWidthMm ? 'active' : ''}
              onClick={() => {
                onChangeCustomWidthMm(null);
                onChangeColumn('single');
              }}
            >
              Single ({JOURNAL_PRESETS[journalId].singleMm} mm)
            </button>
            <button
              type="button"
              className={column === 'double' && !customWidthMm ? 'active' : ''}
              onClick={() => {
                onChangeCustomWidthMm(null);
                onChangeColumn('double');
              }}
            >
              Double ({JOURNAL_PRESETS[journalId].doubleMm} mm)
            </button>
            <button
              type="button"
              className={column === 'graphical' && !customWidthMm ? 'active' : ''}
              onClick={() => {
                onChangeCustomWidthMm(null);
                onChangeColumn('graphical');
              }}
            >
              Graphical (132 mm)
            </button>
          </div>
          <label className="inline-field">
            <span>Custom mm</span>
            <input
              type="number"
              min={20}
              max={400}
              step={0.5}
              placeholder="auto"
              value={customWidthMm ?? ''}
              aria-label="Custom printed width in millimeters"
              style={{ width: '74px', padding: '5px 8px', borderRadius: '6px', border: '1px solid var(--border)', background: 'var(--surface)', color: 'var(--text)', fontSize: '12px' }}
              onChange={(e) => {
                const raw = e.target.value.trim();
                const parsed = Number.parseFloat(raw);
                onChangeCustomWidthMm(raw && Number.isFinite(parsed) && parsed > 0 ? parsed : null);
              }}
            />
          </label>
        </div>

        {report && (
          <div className="verdict-cluster">
            <span className={`verdict-pill ${report.overallStatus.toLowerCase()}`}>
              {report.overallStatus} · {report.score}/100
            </span>
            {report.metadataAudit.leakCount > 0 && (
              <button type="button" className="btn small primary" onClick={onGoScrub}>
                Scrub {report.metadataAudit.leakCount} Leak(s)
              </button>
            )}
          </div>
        )}
      </div>

      <div className="audit-grid">
        <section className="card simulator-panel">
          <div className="panel-head">
            <div className="panel-title-row">
              <Eye size={15} />
              <h2>Vision & Print Simulator</h2>
            </div>

            <div className="sim-controls">
              <div className="segmented-mini" role="tablist" aria-label="Vision simulation mode">
                {VISION_MODES.map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    role="tab"
                    aria-selected={visionMode === m.id}
                    className={visionMode === m.id ? 'active' : ''}
                    onClick={() => setVisionMode(m.id)}
                  >
                    {m.label}
                  </button>
                ))}
              </div>
              <button
                type="button"
                className={`btn small ${splitCompare ? 'primary' : ''}`}
                onClick={() => setSplitCompare((v) => !v)}
                title="Compare original alongside simulated view"
              >
                <Columns2 size={13} /> Side-by-Side
              </button>
            </div>
          </div>

          {!imageBitmap ? (
            <div className="drop-empty">
              <Upload size={26} strokeWidth={1.6} />
              <p className="empty-title">
                {report?.metadataAudit.fileFormat === 'pdf'
                  ? 'PDF metadata scanned (raster preview unavailable for raw PDF)'
                  : 'Drop a PNG, JPEG, or PDF figure here'}
              </p>
              <p className="muted-text">100% browser-local — unpublished figures never leave your machine.</p>
            </div>
          ) : (
            <div className={`canvas-compare ${splitCompare && visionMode !== 'normal' ? 'split' : 'single'}`}>
              {splitCompare && visionMode !== 'normal' && (
                <figure className="sim-figure">
                  <figcaption>Original ({imageBitmap.width}×{imageBitmap.height} px)</figcaption>
                  <canvas ref={origCanvasRef} className="preview-canvas" />
                </figure>
              )}
              <figure className="sim-figure">
                <figcaption>
                  {visionMode === 'normal'
                    ? `Original (${imageBitmap.width}×${imageBitmap.height} px)`
                    : `Simulated: ${VISION_MODES.find((v) => v.id === visionMode)?.label}`}
                </figcaption>
                <canvas ref={simCanvasRef} className="preview-canvas" />
              </figure>
            </div>
          )}

          {report?.colorAudit && report.colorAudit.dominantColors.length > 0 && (
            <div className="palette-strip">
              <div className="palette-head">
                <span className="strip-label">Dominant Data Hues</span>
                <span className="mono-small">Jet Risk: {report.colorAudit.jetRiskScore}/100</span>
              </div>
              <div className="swatch-row">
                {report.colorAudit.dominantColors.map((c, idx) => (
                  <span key={idx} className="swatch-chip">
                    <i className="swatch-dot" style={{ background: rgbToHex(c) }} />
                    <span>{rgbToHex(c)}</span>
                  </span>
                ))}
              </div>

              {report.colorAudit.collapsedPairs.length > 0 && (
                <div className="collapse-box">
                  <strong>Collapsed Color Pairs (Normal ΔE ≥ 24 → Simulated ΔE &lt; 16):</strong>
                  <div className="pair-list">
                    {report.colorAudit.collapsedPairs.slice(0, 4).map((p, idx) => (
                      <div key={idx} className="pair-chip">
                        <i className="swatch-dot" style={{ background: rgbToHex(p.a) }} />
                        <span>vs</span>
                        <i className="swatch-dot" style={{ background: rgbToHex(p.b) }} />
                        <span className="mono-small">
                          Normal {p.normalDeltaE.toFixed(0)} → Deutan {p.deutanDeltaE.toFixed(0)} / Gray{' '}
                          {p.grayDeltaE.toFixed(0)}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </section>

        <section className="card scorecard-panel">
          <div className="panel-head">
            <h2>Publication Preflight Checklist</h2>
            {report && (
              <span className="mono-small">
                {report.widthPx > 0 ? `${Math.round(report.effectiveDpi)} DPI eff.` : 'PDF'}
              </span>
            )}
          </div>

          {!report ? (
            <p className="muted-text">Load a figure to inspect journal readiness.</p>
          ) : (
            <div className="criteria-list">
              {report.criteria.map((c) => (
                <article key={c.id} className={`criterion-card status-${c.status}`}>
                  <div className="criterion-top">
                    <span className="criterion-icon">
                      {c.status === 'pass' && <CheckCircle2 size={16} />}
                      {c.status === 'warn' && <AlertTriangle size={16} />}
                      {c.status === 'fail' && <XCircle size={16} />}
                      {c.status === 'info' && <Info size={16} />}
                    </span>
                    <div className="criterion-title-wrap">
                      <strong>{c.label}</strong>
                      <span className={`status-tag ${c.status}`}>{c.status.toUpperCase()}</span>
                    </div>
                  </div>
                  <p className="criterion-summary">{c.summary}</p>
                  <p className="criterion-detail">{c.detail}</p>
                  {c.fix && (
                    <p className="criterion-fix">
                      <strong>Fix:</strong> {c.fix}
                    </p>
                  )}
                </article>
              ))}
            </div>
          )}

          {fixSnippets && (
            <div className="fix-snippet-box">
              <div className="fix-snippet-head">
                <div className="panel-title-row">
                  <Code2 size={14} />
                  <strong>1-Click Export Fix Snippet</strong>
                </div>
                <div className="sim-controls">
                  <div className="segmented-mini" role="group" aria-label="Snippet language">
                    <button
                      type="button"
                      className={snippetLang === 'matplotlib' ? 'active' : ''}
                      onClick={() => setSnippetLang('matplotlib')}
                    >
                      matplotlib
                    </button>
                    <button
                      type="button"
                      className={snippetLang === 'ggplot2' ? 'active' : ''}
                      onClick={() => setSnippetLang('ggplot2')}
                    >
                      ggplot2
                    </button>
                  </div>
                  <button
                    type="button"
                    className="btn small"
                    onClick={async () => {
                      await navigator.clipboard.writeText(fixSnippets[snippetLang]);
                      setCopiedFix(true);
                      window.setTimeout(() => setCopiedFix(false), 1600);
                    }}
                  >
                    {copiedFix ? <Check size={13} /> : <Copy size={13} />}
                    {copiedFix ? 'Copied' : 'Copy'}
                  </button>
                </div>
              </div>
              <pre className="fix-snippet-pre">
                <code>{fixSnippets[snippetLang]}</code>
              </pre>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
