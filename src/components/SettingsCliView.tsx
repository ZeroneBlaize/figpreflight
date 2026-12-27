import { Download, FlaskConical, Lock, Moon, Sun, Terminal } from 'lucide-react';

interface SettingsCliViewProps {
  theme: 'light' | 'dark';
  onChangeTheme: (t: 'light' | 'dark') => void;
  onLoadSample: (id: 'jet-draft' | 'clean-okabe') => void;
  onDownloadSample: (id: 'jet-draft' | 'clean-okabe') => void;
}

export function SettingsCliView({
  theme,
  onChangeTheme,
  onLoadSample,
  onDownloadSample,
}: SettingsCliViewProps) {
  return (
    <div className="page-container narrow">
      <h1>Settings, Samples & CLI Automation</h1>
      <p className="muted-text">
        Configure appearance, load synthetic scientific test figures, or integrate the Python CLI into LaTeX CI.
      </p>

      <section className="card settings-card">
        <h2>Appearance</h2>
        <div className="setting-row">
          <div>
            <strong>Theme</strong>
            <p className="muted-text">Swiss Light paper or Dark obsidian inspection studio.</p>
          </div>
          <div className="segmented-mini">
            <button
              type="button"
              className={theme === 'light' ? 'active' : ''}
              onClick={() => onChangeTheme('light')}
            >
              <Sun size={13} /> Light
            </button>
            <button
              type="button"
              className={theme === 'dark' ? 'active' : ''}
              onClick={() => onChangeTheme('dark')}
            >
              <Moon size={13} /> Dark
            </button>
          </div>
        </div>
      </section>

      <section className="card settings-card">
        <div className="panel-title-row">
          <FlaskConical size={15} />
          <h2>Built-In Scientific Test Figures</h2>
        </div>

        <div className="sample-list">
          <div className="sample-item">
            <div>
              <strong>Flawed Draft (<code>fig2_draft_jet.png</code>)</strong>
              <p className="muted-text">
                640×400 px rainbow jet heatmap + isoluminant red/green series with injected Author & local path PNG
                tEXt leaks.
              </p>
            </div>
            <div className="action-row">
              <button type="button" className="btn small primary" onClick={() => onLoadSample('jet-draft')}>
                Load in Auditor
              </button>
              <button type="button" className="btn small" onClick={() => onDownloadSample('jet-draft')}>
                <Download size={13} /> Download PNG
              </button>
            </div>
          </div>

          <div className="sample-item">
            <div>
              <strong>Publication-Ready (<code>fig4_clean_okabe_ito.png</code>)</strong>
              <p className="muted-text">
                1200×720 px (342 DPI at Nature single-column) Okabe-Ito + redundant dashed/marker encodings and zero
                metadata leaks.
              </p>
            </div>
            <div className="action-row">
              <button type="button" className="btn small primary" onClick={() => onLoadSample('clean-okabe')}>
                Load in Auditor
              </button>
              <button type="button" className="btn small" onClick={() => onDownloadSample('clean-okabe')}>
                <Download size={13} /> Download PNG
              </button>
            </div>
          </div>
        </div>
      </section>

      <section className="card settings-card">
        <div className="panel-title-row">
          <Terminal size={15} />
          <h2>Python CLI &amp; GitHub Action (<code>cli/</code>)</h2>
        </div>
        <p className="muted-text">
          Run the exact same DPI, Viénot CVD, rainbow/jet, and double-blind metadata checks in your LaTeX repository CI:
        </p>
        <pre className="code-preview">
          <code>{`pip install -e ./cli

# Audit multiple figures or an entire directory against Elsevier/Nature specs
figpreflight check paper/figures/ --journal elsevier --column double --fail-on fail

# Audit a Graphical Abstract (5:2, 132 mm default) or custom width
figpreflight check Graphical_Abstract.png --journal elsevier --column graphical

# Losslessly scrub PNG, JPEG, or PDF metadata in place (preserves PDF xref offsets)
figpreflight scrub paper/figures/ --in-place`}</code>
        </pre>
      </section>

      <section className="card settings-card">
        <div className="panel-title-row">
          <Lock size={15} />
          <h2>Local-First Privacy Guarantee</h2>
        </div>
        <p className="muted-text">
          FigPreflight performs every pixel transform, CIELAB ΔE comparison, binary PNG/JPEG/PDF header parse, and
          lossless metadata scrub entirely in your browser tab. Zero unpublished research figures or metadata are
          uploaded to any external server.
        </p>
      </section>
    </div>
  );
}
