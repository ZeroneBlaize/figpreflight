# Security Policy

## Reporting a Vulnerability

If you discover a binary parser issue, metadata-scrubbing bypass, or security flaw in **FigPreflight**, please report it privately before opening a public issue:

- **Contact:** [zeroneblaize+github@gmail.com](mailto:zeroneblaize+github@gmail.com)
- **Expected response:** Initial acknowledgment within 72 hours.

## Privacy & Security Guarantees

- **100% Browser-Local & Offline-Capable:** Unpublished scientific figures never leave your machine. Pixel simulations, CIELAB calculations, binary PNG/JPEG/PDF scans, and lossless metadata scrubbing run locally in the browser or local Python CLI with zero network telemetry.
- **Lossless Binary Integrity:** PNG scrubbing removes ancillary chunks (`tEXt`, `iTXt`, `zTXt`, `eXIf`, `tIME`) without re-encoding image `IDAT` streams; JPEG scrubbing strips `APP1`/`APP13`/`COM` segments without re-compressing DCT image data.
- **Input Size & Action Boundaries:** Browser file loading enforces a 40 MB safety cap, PDF binary scans bound header inspection, and `action.yml` passes workflow inputs strictly via `env:` variables to prevent shell injection.
