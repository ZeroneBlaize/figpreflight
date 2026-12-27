import { useState } from 'react';
import { Check, CheckCircle2, Copy, Download, ShieldAlert, ShieldCheck, Sparkles } from 'lucide-react';
import { formatReportMarkdown } from '../lib/auditEngine';
import { scrubJpegLossless, scrubPdfLossless, scrubPngLossless } from '../lib/metadataScrubber';
import type { FigureAuditReport } from '../types/preflight';

interface MetadataViewProps {
  report: FigureAuditReport | null;
  rawBytes: Uint8Array | null;
  onReplaceScrubbedBytes: (cleanBytes: Uint8Array, newName: string) => void;
}

function downloadBinary(bytes: Uint8Array, fileName: string, mime: string) {
  const copy = new Uint8Array(bytes.length);
  copy.set(bytes);
  const blob = new Blob([copy], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

function downloadText(text: string, fileName: string, mime: string) {
  const blob = new Blob([text], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export function MetadataView({ report, rawBytes, onReplaceScrubbedBytes }: MetadataViewProps) {
  const [copied, setCopied] = useState(false);

  if (!report || !rawBytes) {
    return (
      <div className="page-container">
        <div className="card drop-empty">
          <p className="empty-title">No figure loaded yet</p>
          <p className="muted-text">Load a PNG, JPEG, or PDF in the Audit tab to inspect and scrub metadata.</p>
        </div>
      </div>
    );
  }

  const meta = report.metadataAudit;
  const cleanName = report.fileName.replace(/(\.[^.]+)$/, '_blind_clean$1');

  const computeScrubbed = (): { bytes: Uint8Array; mime: string } | null => {
    if (meta.fileFormat === 'png') {
      return { bytes: scrubPngLossless(rawBytes), mime: 'image/png' };
    }
    if (meta.fileFormat === 'jpeg') {
      return { bytes: scrubJpegLossless(rawBytes), mime: 'image/jpeg' };
    }
    if (meta.fileFormat === 'pdf') {
      return { bytes: scrubPdfLossless(rawBytes), mime: 'application/pdf' };
    }
    return null;
  };

  const handleScrubDownload = () => {
    const res = computeScrubbed();
    if (!res) return;
    downloadBinary(res.bytes, cleanName, res.mime);
  };

  const handleScrubInPlace = () => {
    const res = computeScrubbed();
    if (!res) return;
    onReplaceScrubbedBytes(res.bytes, cleanName);
  };

  const markdownReport = formatReportMarkdown(report);

  const handleCopyMd = async () => {
    await navigator.clipboard.writeText(markdownReport);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  return (
    <div className="page-container">
      <div className="export-header">
        <div>
          <h1>Double-Blind Metadata & Lossless Scrubber</h1>
          <p className="muted-text">
            Binary header inspection for <code>{report.fileName}</code> ({meta.fileFormat.toUpperCase()})
          </p>
        </div>

        <div className="action-row">
          {meta.canLosslessScrub && meta.entries.length > 0 && (
            <>
              <button type="button" className="btn small" onClick={handleScrubInPlace}>
                <Sparkles size={14} /> Scrub & Re-Audit Live
              </button>
              <button type="button" className="btn small primary" onClick={handleScrubDownload}>
                <Download size={14} /> Download Blind-Safe File
              </button>
            </>
          )}
        </div>
      </div>

      <section className="card">
        <div className="panel-head">
          <div className="panel-title-row">
            {meta.leakCount > 0 ? <ShieldAlert size={16} /> : <ShieldCheck size={16} />}
            <h2>
              Detected Header Chunks ({meta.entries.length}) —{' '}
              {meta.leakCount > 0 ? `${meta.leakCount} Identity Leak(s)` : 'Clean for Double-Blind Review'}
            </h2>
          </div>
          {meta.embeddedDpiX && (
            <span className="mono-small">
              pHYs tag: {meta.embeddedDpiX}×{meta.embeddedDpiY} DPI
            </span>
          )}
        </div>

        {meta.entries.length === 0 ? (
          <div className="clean-banner">
            <CheckCircle2 size={18} />
            <span>
              Zero ancillary text, EXIF, XMP, or timestamp metadata chunks found. Pixels are untouched and safe for
              anonymous submission.
            </span>
          </div>
        ) : (
          <div className="table-wrap">
            <table className="meta-table">
              <thead>
                <tr>
                  <th>Status</th>
                  <th>Chunk / Source</th>
                  <th>Key</th>
                  <th>Value</th>
                  <th>Risk Note</th>
                </tr>
              </thead>
              <tbody>
                {meta.entries.map((entry, idx) => (
                  <tr key={idx}>
                    <td>
                      <span className={`status-tag ${entry.isIdentityLeak ? 'fail' : 'warn'}`}>
                        {entry.isIdentityLeak ? 'LEAK' : 'INFO'}
                      </span>
                    </td>
                    <td className="mono-small">{entry.source}</td>
                    <td className="mono-small">{entry.key}</td>
                    <td className="mono-small value-cell">{entry.value}</td>
                    <td className="muted-text">{entry.reason || 'Ancillary metadata'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="card report-export-card">
        <div className="panel-head">
          <h2>Preflight Report Export</h2>
          <div className="action-row">
            <button type="button" className="btn small" onClick={() => void handleCopyMd()}>
              {copied ? <Check size={13} /> : <Copy size={13} />}
              {copied ? 'Copied' : 'Copy Markdown'}
            </button>
            <button
              type="button"
              className="btn small"
              onClick={() => downloadText(markdownReport, `${report.fileName}_preflight.md`, 'text/markdown')}
            >
              <Download size={13} /> Save .md
            </button>
            <button
              type="button"
              className="btn small"
              onClick={() =>
                downloadText(JSON.stringify(report, null, 2), `${report.fileName}_preflight.json`, 'application/json')
              }
            >
              <Download size={13} /> Save .json
            </button>
          </div>
        </div>
        <pre className="code-preview">
          <code>{markdownReport}</code>
        </pre>
      </section>
    </div>
  );
}
