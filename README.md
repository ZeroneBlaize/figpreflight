![FigPreflight banner](docs/social-preview.png)

# FigPreflight

**Live App:** https://zeroneblaize.github.io/figpreflight/

FigPreflight is an offline-first **scientific figure preflight auditor and lossless double-blind metadata scrubber** available as both a **browser-local PWA** and a **Python CLI + GitHub Action**.

Drop any unpublished manuscript figure (`PNG`, `JPEG`, or `PDF`) to check **effective journal column-width DPI**, **quantitative colorblind (CVD) & grayscale contrast collapse (CIELAB ΔE)**, **rainbow/`jet` colormap usage**, and **double-blind metadata leaks** (`Author`, `Source`, local `/Users/...` or `/home/...` paths, EXIF/XMP/tEXt chunks) — then strip all metadata losslessly in one click without recompressing a single pixel.

Everything runs 100% locally — zero server uploads, zero API keys, and zero risk of leaking unpublished research.

---

## What FigPreflight Audits

1. **Journal Column-Width Effective DPI & PDF `/MediaBox` / Type 3 Fonts:** Calculates true printed DPI (and parses raw PDF `/MediaBox` physical mm dimensions + `/Subtype /Type3` bitmap font rejections) against **9 major journal specs**: **Nature Portfolio**, **Science**, **Cell Press**, **IEEE**, **Elsevier**, **Springer**, **PLOS**, **AGU / Copernicus**, and **NeurIPS / ICML**.
2. **Quantitative Colorblind (CVD) & Grayscale Contrast Collapse:** Applies linearized **Viénot, Brettel & Mollon (1999)** dichromacy matrices (**Deuteranopia**, **Protanopia**, **Tritanopia**) and **ITU-R BT.709** grayscale luminance, filters out white-blended anti-aliasing stroke fringes, and computes pairwise **CIELAB ΔE76** distances across dominant data hues — catching pairs that look distinct in normal vision (`ΔE ≥ 28`) but merge under colorblindness (`ΔE < 16`) or B&W print (`ΔE < 10`).
3. **Rainbow / `jet` Detector & 1-Click `matplotlib`/`ggplot2` Fix Generator:** Flags non-uniform `jet`/`rainbow` maps and generates copyable `matplotlib` Python and `ggplot2` R export fix code tailored to the selected journal width, `pdf.fonttype = 42`, CVD-safe palettes, and metadata stripping.
4. **Multi-Figure Batch Audit, TIFF Support & Hairline Check:** Drop 1 or an entire manuscript folder (`PNG`, `JPEG`, `PDF`, plus `.tif`/`.tiff` in the Python CLI) to inspect every figure, flag sub-`0.25 pt` hairline print dropout risks, and losslessly strip PNG/JPEG ancillary metadata chunks in one click without re-encoding image pixels.

---

## Screenshots

### Audit Studio & Side-by-Side Deuteranopia Simulator (Desktop)
![FigPreflight desktop audit and deuteranopia simulator](docs/screenshots/desktop.png)

### Double-Blind Metadata Inspector & Lossless Scrubber
![FigPreflight double-blind metadata inspector](docs/screenshots/metadata.png)

### Mobile Audit View (`390×844`)
![FigPreflight mobile responsive view](docs/screenshots/mobile.png)

---

## Python CLI & GitHub Action (`cli/`)

Run the matching deterministic audit and lossless scrubber locally or in a LaTeX repository CI pipeline:

```bash
git clone https://github.com/ZeroneBlaize/figpreflight.git
cd figpreflight
pip install -e ./cli

# Audit every figure against Nature single-column specs
figpreflight check paper/figures/ --journal nature --column single --fail-on fail

# Losslessly strip PNG metadata chunks for double-blind submission
figpreflight scrub paper/figures/fig2.png --out paper/figures/fig2_blind.png
```

### GitHub Action Usage
```yaml
name: Figure Preflight
on: [push, pull_request]

jobs:
  figures:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: ZeroneBlaize/figpreflight@main
        with:
          target: paper/figures
          journal: nature
          column: single
          fail-on: fail
```

---

## Local Web Development & Verification

```bash
# Web PWA (Node >= 20)
npm install
npm run dev
npm run verify   # tsc + eslint + vitest + production vite build

# Python CLI (Python >= 3.10)
pip install -e "./cli[dev]"
ruff check cli/src cli/tests
mypy cli/src
pytest -v cli/tests
```

---

## Privacy, Credits & License

- **Privacy & Security:** 100% browser-local and offline-capable. See [`SECURITY.md`](SECURITY.md).
- **Scientific References & Credits:** See [`CREDITS.md`](CREDITS.md).
- **License:** **MIT** ([`LICENSE`](LICENSE)).
- **Contact:** [zeroneblaize+github@gmail.com](mailto:zeroneblaize+github@gmail.com)
