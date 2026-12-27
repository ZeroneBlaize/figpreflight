import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  FlaskConical,
  Moon,
  ScanEye,
  Settings,
  ShieldCheck,
  Sun,
  Upload,
  X,
} from 'lucide-react';
import { AuditView } from './components/AuditView';
import { MetadataView } from './components/MetadataView';
import { SettingsCliView } from './components/SettingsCliView';
import { buildFigureAuditReport } from './lib/auditEngine';
import { auditFigurePixels } from './lib/colorAudit';
import { computeEffectiveDpi, JOURNAL_PRESETS } from './lib/journalPresets';
import { isPdf, scanMetadata, scrubJpegLossless, scrubPdfLossless, scrubPngLossless } from './lib/metadataScrubber';
import { generateCleanPublicationSample, generateFlawedJetSample } from './lib/sampleFigures';
import { auditHairlineStrokes } from './lib/strokeAudit';
import type { ColorAudit, ColumnLayout, JournalId, MetadataAudit } from './types/preflight';

type ActiveTab = 'audit' | 'metadata' | 'settings';

interface LoadedFigure {
  fileName: string;
  bytes: Uint8Array;
  widthPx: number;
  heightPx: number;
  rgba: Uint8ClampedArray | null;
  colorAudit: ColorAudit | null;
  metadataAudit: MetadataAudit;
}

const THEME_KEY = 'figpreflight_theme_v1';

async function decodeRasterPixels(
  bytes: Uint8Array,
  mime: string,
): Promise<{ width: number; height: number; rgba: Uint8ClampedArray }> {
  const copy = new Uint8Array(bytes.length);
  copy.set(bytes);
  const blob = new Blob([copy], { type: mime });
  const url = URL.createObjectURL(blob);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Could not decode image file.'));
      el.src = url;
    });
    // Cap working canvas dimensions at 1600px max for smooth 60fps simulation while preserving true px width for DPI!
    const maxDim = 1600;
    const scale = Math.min(1, maxDim / Math.max(img.naturalWidth, img.naturalHeight));
    const sw = Math.max(1, Math.round(img.naturalWidth * scale));
    const sh = Math.max(1, Math.round(img.naturalHeight * scale));
    const canvas = document.createElement('canvas');
    canvas.width = sw;
    canvas.height = sh;
    const ctx = canvas.getContext('2d')!;
    ctx.drawImage(img, 0, 0, sw, sh);
    const data = ctx.getImageData(0, 0, sw, sh);
    return { width: img.naturalWidth, height: img.naturalHeight, rgba: data.data };
  } finally {
    URL.revokeObjectURL(url);
  }
}

export function App() {
  const [theme, setTheme] = useState<'light' | 'dark'>(() => {
    try {
      return localStorage.getItem(THEME_KEY) === 'dark' ? 'dark' : 'light';
    } catch {
      return 'light';
    }
  });
  const [activeTab, setActiveTab] = useState<ActiveTab>('audit');
  const [journalId, setJournalId] = useState<JournalId>('nature');
  const [column, setColumn] = useState<ColumnLayout>('single');
  const [customWidthMm, setCustomWidthMm] = useState<number | null>(null);
  const [batch, setBatch] = useState<LoadedFigure[]>([]);
  const [activeIndex, setActiveIndex] = useState<number>(0);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const loaded = batch[activeIndex] ?? null;

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    try {
      localStorage.setItem(THEME_KEY, theme);
    } catch {
      // ignore
    }
  }, [theme]);

  const decodeSingleFigure = useCallback(async (bytes: Uint8Array, fileName: string): Promise<LoadedFigure> => {
    const metadataAudit = scanMetadata(bytes);
    if (isPdf(bytes)) {
      return {
        fileName,
        bytes,
        widthPx: 0,
        heightPx: 0,
        rgba: null,
        colorAudit: null,
        metadataAudit,
      };
    }
    const mime = metadataAudit.fileFormat === 'jpeg' ? 'image/jpeg' : 'image/png';
    const decoded = await decodeRasterPixels(bytes, mime);
    const colorAudit = auditFigurePixels(decoded.rgba);
    return {
      fileName,
      bytes,
      widthPx: decoded.width,
      heightPx: decoded.height,
      rgba: decoded.rgba,
      colorAudit,
      metadataAudit,
    };
  }, []);

  const loadBytes = useCallback(
    async (bytes: Uint8Array, fileName: string, replaceActiveOnly = false) => {
      try {
        const fig = await decodeSingleFigure(bytes, fileName);
        if (replaceActiveOnly) {
          setBatch((prev) => prev.map((item, idx) => (idx === activeIndex ? fig : item)));
        } else {
          setBatch([fig]);
          setActiveIndex(0);
        }
        setErrorMsg(null);
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : 'Failed to inspect file.');
      }
    },
    [decodeSingleFigure, activeIndex],
  );

  const handleFilesSelected = async (files: File[]) => {
    const valid = files.filter((f) => f.size <= 40 * 1024 * 1024);
    if (valid.length === 0) {
      setErrorMsg('No supported files within 40 MB browser safety cap.');
      return;
    }
    try {
      const parsed: LoadedFigure[] = [];
      for (const f of valid) {
        const bytes = new Uint8Array(await f.arrayBuffer());
        parsed.push(await decodeSingleFigure(bytes, f.name));
      }
      setBatch(parsed);
      setActiveIndex(0);
      setActiveTab('audit');
      setErrorMsg(null);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to inspect dropped files.');
    }
  };

  const handleScrubAllBatch = async () => {
    let scrubbedCount = 0;
    const updated: LoadedFigure[] = [];
    for (const item of batch) {
      if (item.metadataAudit.canLosslessScrub) {
        const cleanBytes =
          item.metadataAudit.fileFormat === 'jpeg'
            ? scrubJpegLossless(item.bytes)
            : item.metadataAudit.fileFormat === 'pdf'
              ? scrubPdfLossless(item.bytes)
              : scrubPngLossless(item.bytes);
        const outName = item.fileName.replace(/(\.[^.]+)$/, '_blind$1');
        const copy = new Uint8Array(cleanBytes.length);
        copy.set(cleanBytes);
        const blob = new Blob([copy], {
          type:
            item.metadataAudit.fileFormat === 'jpeg'
              ? 'image/jpeg'
              : item.metadataAudit.fileFormat === 'pdf'
                ? 'application/pdf'
                : 'image/png',
        });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = outName;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
        updated.push(await decodeSingleFigure(cleanBytes, outName));
        scrubbedCount += 1;
      } else {
        updated.push(item);
      }
    }
    if (scrubbedCount > 0) {
      setBatch(updated);
    }
  };

  const handleLoadSample = useCallback(
    async (id: 'jet-draft' | 'clean-okabe') => {
      const sample =
        id === 'jet-draft' ? await generateFlawedJetSample() : await generateCleanPublicationSample();
      await loadBytes(sample.bytes, sample.fileName);
      setActiveTab('audit');
    },
    [loadBytes],
  );

  const handleDownloadSample = async (id: 'jet-draft' | 'clean-okabe') => {
    const sample =
      id === 'jet-draft' ? await generateFlawedJetSample() : await generateCleanPublicationSample();
    const copy = new Uint8Array(sample.bytes.length);
    copy.set(sample.bytes);
    const blob = new Blob([copy], { type: 'image/png' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = sample.fileName;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  // Load Sample A on first mount so visitors see every detector working immediately
  useEffect(() => {
    void handleLoadSample('jet-draft');
  }, [handleLoadSample]);

  const batchReports = useMemo(
    () =>
      batch.map((item) => {
        const journal = JOURNAL_PRESETS[journalId];
        const maxDim = 1600;
        const scale = item.widthPx > 0 ? Math.min(1, maxDim / Math.max(item.widthPx, item.heightPx)) : 1;
        const sw = Math.max(1, Math.round(item.widthPx * scale));
        const sh = Math.max(1, Math.round(item.heightPx * scale));
        const hairlineAudit =
          item.rgba && item.widthPx > 0
            ? auditHairlineStrokes(
                item.rgba,
                sw,
                sh,
                computeEffectiveDpi(item.widthPx, journal, column, customWidthMm),
              )
            : null;
        return buildFigureAuditReport({
          fileName: item.fileName,
          fileBytes: item.bytes.length,
          widthPx: item.widthPx,
          heightPx: item.heightPx,
          journal,
          column,
          customWidthMm,
          colorAudit: item.colorAudit,
          metadataAudit: item.metadataAudit,
          hairlineAudit,
        });
      }),
    [batch, journalId, column, customWidthMm],
  );

  const report = batchReports[activeIndex] ?? null;

  const imageBitmap = useMemo(() => {
    if (!loaded || !loaded.rgba) return null;
    // Compute scaled dimensions matching rgba buffer length
    const maxDim = 1600;
    const scale = Math.min(1, maxDim / Math.max(loaded.widthPx, loaded.heightPx));
    return {
      width: Math.max(1, Math.round(loaded.widthPx * scale)),
      height: Math.max(1, Math.round(loaded.heightPx * scale)),
      rgba: loaded.rgba,
    };
  }, [loaded]);

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="brand">
          <div className="brand-mark" aria-hidden="true">
            <ScanEye size={16} />
          </div>
          <span className="brand-name">FigPreflight</span>
          {loaded && (
            <span className="file-pill" title={loaded.fileName}>
              {loaded.fileName}
            </span>
          )}
        </div>

        <nav className="main-nav" aria-label="Primary navigation">
          <button
            type="button"
            className={activeTab === 'audit' ? 'active' : ''}
            onClick={() => setActiveTab('audit')}
          >
            Audit
          </button>
          <button
            type="button"
            className={activeTab === 'metadata' ? 'active' : ''}
            onClick={() => setActiveTab('metadata')}
          >
            <ShieldCheck size={14} /> Metadata
            {loaded && loaded.metadataAudit.leakCount > 0 && (
              <span className="leak-dot">{loaded.metadataAudit.leakCount}</span>
            )}
          </button>
          <button
            type="button"
            className={activeTab === 'settings' ? 'active' : ''}
            onClick={() => setActiveTab('settings')}
          >
            <Settings size={14} /> CLI
          </button>
        </nav>

        <div className="topbar-actions">
          <button
            type="button"
            className="btn small hide-sm"
            onClick={() =>
              void handleLoadSample(loaded?.fileName === 'fig2_draft_jet.png' ? 'clean-okabe' : 'jet-draft')
            }
            title="Toggle between flawed jet draft and clean Okabe-Ito sample"
          >
            <FlaskConical size={13} />
            {loaded?.fileName === 'fig2_draft_jet.png' ? 'Clean Sample' : 'Flawed Sample'}
          </button>
          <input
            ref={fileInputRef}
            type="file"
            multiple
            accept=".png,.jpg,.jpeg,.pdf"
            hidden
            onChange={(e) => {
              const files = Array.from(e.target.files ?? []);
              if (files.length > 0) void handleFilesSelected(files);
              e.target.value = '';
            }}
          />
          <button
            type="button"
            className="btn small open-btn"
            onClick={() => fileInputRef.current?.click()}
            title="Open one or multiple figures (PNG, JPEG, or PDF)"
            aria-label="Open figure files"
          >
            <Upload size={14} /> <span className="hide-xs">Open Figure(s)</span>
          </button>
          <button
            type="button"
            className="icon-btn"
            onClick={() => setTheme((t) => (t === 'light' ? 'dark' : 'light'))}
            aria-label="Toggle light and dark theme"
          >
            {theme === 'light' ? <Moon size={15} /> : <Sun size={15} />}
          </button>
        </div>
      </header>

      {errorMsg && (
        <div className="alert-banner" role="alert">
          <AlertTriangle size={15} />
          <span>{errorMsg}</span>
          <button type="button" className="icon-btn" onClick={() => setErrorMsg(null)} aria-label="Dismiss error">
            <X size={14} />
          </button>
        </div>
      )}

      <main className="main-content">
        {batch.length > 1 && (
          <div className="batch-strip" aria-label="Manuscript batch figures">
            <div className="batch-chips">
              {batchReports.map((rep, idx) => (
                <button
                  key={`${rep.fileName}-${idx}`}
                  type="button"
                  className={`batch-chip ${idx === activeIndex ? 'active' : ''}`}
                  onClick={() => setActiveIndex(idx)}
                >
                  <span className={`batch-dot ${rep.overallStatus.toLowerCase()}`} />
                  <span>{rep.fileName}</span>
                  <span className="mono-small">{rep.overallStatus}</span>
                </button>
              ))}
            </div>
            <button type="button" className="btn small primary" onClick={() => void handleScrubAllBatch()}>
              Scrub All Blind-Safe ({batch.filter((b) => b.metadataAudit.canLosslessScrub).length})
            </button>
          </div>
        )}

        {activeTab === 'audit' && (
          <AuditView
            report={report}
            imageBitmap={imageBitmap}
            journalId={journalId}
            column={column}
            customWidthMm={customWidthMm}
            onChangeJournal={setJournalId}
            onChangeColumn={setColumn}
            onChangeCustomWidthMm={setCustomWidthMm}
            onDropFiles={(files) => void handleFilesSelected(files)}
            onGoScrub={() => setActiveTab('metadata')}
          />
        )}

        {activeTab === 'metadata' && (
          <MetadataView
            report={report}
            rawBytes={loaded?.bytes ?? null}
            onReplaceScrubbedBytes={(cleanBytes, newName) => void loadBytes(cleanBytes, newName, true)}
          />
        )}

        {activeTab === 'settings' && (
          <SettingsCliView
            theme={theme}
            onChangeTheme={setTheme}
            onLoadSample={(id) => void handleLoadSample(id)}
            onDownloadSample={(id) => void handleDownloadSample(id)}
          />
        )}
      </main>
    </div>
  );
}

export default App;
