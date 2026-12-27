from __future__ import annotations

import math
import re
import struct
from dataclasses import dataclass
from pathlib import Path

from PIL import Image

PNG_SIG = b"\x89PNG\r\n\x1a\n"
STRIP_PNG_CHUNKS = {b"tEXt", b"iTXt", b"zTXt", b"eXIf", b"tIME"}
GRAPHICAL_ABSTRACT_MM = 132.0
PDF_FULL_SCAN_LIMIT = 12 * 1024 * 1024
PDF_EDGE_SCAN_BYTES = 600_000

IDENTITY_KEYS = {
    "author",
    "creator",
    "artist",
    "copyright",
    "owner",
    "source",
    "comment",
    "description",
    "title",
    "subject",
}
PDF_INFO_KEYS = ("Author", "Creator", "Producer", "Title", "Subject", "Keywords")
LEAK_VALUE_RE = re.compile(
    r"(?:/home/[A-Za-z0-9._-]+|/Users/[A-Za-z0-9._-]+|[A-Za-z]:\\Users\\[A-Za-z0-9._-]+|"
    r"[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}|orcid\.org/\d{4})",
    re.IGNORECASE,
)

JOURNAL_SPECS: dict[str, tuple[str, float, float, int]] = {
    "nature": ("Nature Portfolio", 89.0, 183.0, 300),
    "science": ("Science / Science Advances", 57.0, 121.0, 300),
    "cell": ("Cell Press", 85.0, 174.0, 300),
    "ieee": ("IEEE Transactions", 88.9, 181.6, 300),
    "elsevier": ("Elsevier", 90.0, 190.0, 300),
    "springer": ("Springer Nature / LNCS", 84.0, 174.0, 300),
    "plos": ("PLOS ONE / PLOS Biology", 83.0, 173.5, 300),
    "agu": ("AGU / Copernicus", 85.0, 175.0, 300),
    "neurips": ("NeurIPS / ICML", 69.8, 139.7, 300),
}

_DEUTAN = (
    0.29275, 0.70725, 0.0,
    0.29275, 0.70725, 0.0,
    -0.02234, 0.02234, 1.0,
)


@dataclass(frozen=True)
class MetadataItem:
    source: str
    key: str
    value: str
    is_leak: bool

    def to_dict(self) -> dict[str, object]:
        return {
            "source": self.source,
            "key": self.key,
            "value": self.value,
            "is_leak": self.is_leak,
        }


@dataclass(frozen=True)
class FigureAudit:
    path: str
    width_px: int
    height_px: int
    effective_dpi: float
    dpi_status: str
    jet_risk_score: int
    uses_rainbow_or_jet: bool
    cvd_collapsed_pairs: int
    metadata_count: int
    metadata_leaks: int
    overall_status: str
    issues: list[str]
    metadata_items: tuple[MetadataItem, ...] = ()
    width_mm: float | None = None
    height_mm: float | None = None
    type3_fonts: int = 0

    def to_dict(self) -> dict[str, object]:
        return {
            "path": self.path,
            "width_px": self.width_px,
            "height_px": self.height_px,
            "width_mm": self.width_mm,
            "height_mm": self.height_mm,
            "effective_dpi": round(self.effective_dpi, 1),
            "dpi_status": self.dpi_status,
            "type3_fonts": self.type3_fonts,
            "jet_risk_score": self.jet_risk_score,
            "uses_rainbow_or_jet": self.uses_rainbow_or_jet,
            "cvd_collapsed_pairs": self.cvd_collapsed_pairs,
            "metadata_count": self.metadata_count,
            "metadata_leaks": self.metadata_leaks,
            "metadata_items": [m.to_dict() for m in self.metadata_items],
            "overall_status": self.overall_status,
            "issues": self.issues,
        }


def resolve_target_width_mm(
    journal: str,
    column: str,
    width_mm: float | None = None,
) -> float:
    if width_mm is not None:
        if width_mm <= 0:
            raise ValueError("width_mm must be positive.")
        return float(width_mm)
    if column == "graphical":
        return GRAPHICAL_ABSTRACT_MM
    _, single_mm, double_mm, _ = JOURNAL_SPECS[journal]
    return single_mm if column == "single" else double_mm


def _pdf_scan_text(data: bytes) -> str:
    if len(data) <= PDF_FULL_SCAN_LIMIT:
        return data.decode("latin-1", errors="replace")
    head = data[:PDF_EDGE_SCAN_BYTES].decode("latin-1", errors="replace")
    tail = data[-PDF_EDGE_SCAN_BYTES:].decode("latin-1", errors="replace")
    return head + "\n" + tail


def _srgb_to_linear(c: int) -> float:
    s = c / 255.0
    return s / 12.92 if s <= 0.04045 else ((s + 0.055) / 1.055) ** 2.4


def _linear_to_srgb(v: float) -> int:
    c = max(0.0, min(1.0, v))
    s = 12.92 * c if c <= 0.0031308 else 1.055 * (c ** (1.0 / 2.4)) - 0.055
    return round(s * 255)


def _rgb_to_lab(rgb: tuple[int, int, int]) -> tuple[float, float, float]:
    r, g, b = (_srgb_to_linear(c) for c in rgb)
    x = (r * 0.4124564 + g * 0.3575761 + b * 0.1804375) / 0.95047
    y = r * 0.2126729 + g * 0.7151522 + b * 0.072175
    z = (r * 0.0193339 + g * 0.119192 + b * 0.9503041) / 1.08883

    def f(t: float) -> float:
        return t ** (1.0 / 3.0) if t > 0.008856 else 7.787 * t + 16.0 / 116.0

    fx, fy, fz = f(x), f(y), f(z)
    return (116.0 * fy - 16.0, 500.0 * (fx - fy), 200.0 * (fy - fz))


def _delta_e(a: tuple[int, int, int], b: tuple[int, int, int]) -> float:
    l1, a1, b1 = _rgb_to_lab(a)
    l2, a2, b2 = _rgb_to_lab(b)
    return math.sqrt((l1 - l2) ** 2 + (a1 - a2) ** 2 + (b1 - b2) ** 2)


def _sim_deutan(rgb: tuple[int, int, int]) -> tuple[int, int, int]:
    lr, lg, lb = (_srgb_to_linear(c) for c in rgb)
    m = _DEUTAN
    return (
        _linear_to_srgb(m[0] * lr + m[1] * lg + m[2] * lb),
        _linear_to_srgb(m[3] * lr + m[4] * lg + m[5] * lb),
        _linear_to_srgb(m[6] * lr + m[7] * lg + m[8] * lb),
    )


def _rgb_to_hsl(r: int, g: int, b: int) -> tuple[float, float, float]:
    rn, gn, bn = r / 255.0, g / 255.0, b / 255.0
    mx, mn = max(rn, gn, bn), min(rn, gn, bn)
    lum = (mx + mn) / 2.0
    if mx == mn:
        return (0.0, 0.0, lum)
    d = mx - mn
    sat = d / (2.0 - mx - mn) if lum > 0.5 else d / (mx + mn)
    if mx == rn:
        hue = (gn - bn) / d + (6.0 if gn < bn else 0.0)
    elif mx == gn:
        hue = (bn - rn) / d + 2.0
    else:
        hue = (rn - gn) / d + 4.0
    return (hue * 60.0, sat, lum)


def _parse_pdf_literal_value(text: str, start: int) -> tuple[str, int] | None:
    """Parse a PDF literal string `(...)` starting at '(' respecting backslash escapes and nested parens."""
    n = len(text)
    if start >= n or text[start] != "(":
        return None
    depth = 0
    i = start
    while i < n:
        ch = text[i]
        if ch == "\\":
            i += 2
            continue
        if ch == "(":
            depth += 1
        elif ch == ")":
            depth -= 1
            if depth == 0:
                return (text[start + 1 : i], i + 1)
        i += 1
    return None


def _iter_pdf_info_strings(data: bytes) -> list[tuple[str, int, int, str]]:
    """Find (key, inner_start, inner_end, value_preview) for PDF Info literal/hex strings."""
    key_pattern = re.compile(rb"/(Author|Creator|Producer|Title|Subject|Keywords)\s*([(<])")
    hits: list[tuple[str, int, int, str]] = []
    n = len(data)
    for m in key_pattern.finditer(data):
        key = m.group(1).decode("ascii")
        delim = m.group(2)
        pos = m.end() - 1
        if delim == b"(":
            depth = 1
            i = pos + 1
            while i < n and depth > 0:
                b = data[i]
                if b == 0x5C:  # backslash escape
                    i += 2
                    continue
                if b == 0x28:  # (
                    depth += 1
                elif b == 0x29:  # )
                    depth -= 1
                i += 1
            if depth == 0:
                inner_start = pos + 1
                inner_end = i - 1
                raw = data[inner_start:inner_end]
                if raw.strip():
                    hits.append((key, inner_start, inner_end, raw.decode("latin-1", errors="replace").strip()[:200]))
        else:
            # Hex string <...>
            if pos + 1 < n and data[pos + 1 : pos + 2] == b"<":
                continue  # dictionary opener <<
            end = data.find(b">", pos + 1)
            if end != -1 and end - (pos + 1) <= 1024:
                inner_start = pos + 1
                inner_end = end
                raw = data[inner_start:inner_end]
                if raw.strip():
                    preview = raw.decode("ascii", errors="replace").strip()[:180]
                    hits.append((key, inner_start, inner_end, f"<{preview}>"))
    return hits


def scan_binary_metadata(data: bytes) -> list[MetadataItem]:
    items: list[MetadataItem] = []
    if data.startswith(PNG_SIG):
        pos = 8
        while pos + 12 <= len(data):
            length = struct.unpack(">I", data[pos : pos + 4])[0]
            ctype = data[pos + 4 : pos + 8]
            payload = data[pos + 8 : pos + 8 + length]
            if ctype in (b"tEXt", b"iTXt") and b"\x00" in payload:
                k_raw, v_raw = payload.split(b"\x00", 1)
                key = k_raw.decode("latin-1", errors="replace")
                val = v_raw.replace(b"\x00", b" ").decode("latin-1", errors="replace").strip()[:240]
                is_leak = bool(LEAK_VALUE_RE.search(val)) or key.lower() in IDENTITY_KEYS
                items.append(MetadataItem(f"PNG {ctype.decode()}", key, val, is_leak))
            elif ctype == b"zTXt" and b"\x00" in payload:
                k_raw, _ = payload.split(b"\x00", 1)
                key = k_raw.decode("latin-1", errors="replace")
                is_leak = key.lower() in IDENTITY_KEYS
                items.append(MetadataItem("PNG zTXt", key, f"<compressed {length} bytes>", is_leak))
            elif ctype == b"eXIf":
                items.append(MetadataItem("PNG eXIf", "EXIF", f"<{length} bytes>", True))
            elif ctype == b"tIME":
                items.append(MetadataItem("PNG tIME", "Timestamp", f"<{length} bytes>", False))
            if ctype == b"IEND":
                break
            pos += 12 + length
        return items

    if data[:2] == b"\xff\xd8":
        pos = 2
        while pos + 4 <= len(data):
            if data[pos] != 0xFF:
                break
            marker = data[pos + 1]
            if marker in (0xDA, 0xD9):
                break
            seg_len = struct.unpack(">H", data[pos + 2 : pos + 4])[0]
            if seg_len < 2 or pos + 2 + seg_len > len(data):
                break
            seg_data = data[pos + 4 : pos + 2 + seg_len]
            if marker in (0xE1, 0xED, 0xFE):
                label = (
                    "JPEG APP1"
                    if marker == 0xE1
                    else ("JPEG APP13" if marker == 0xED else "JPEG COM")
                )
                ascii_val = re.sub(r"[^\x20-\x7e]+", " ", seg_data.decode("latin-1", errors="replace")).strip()[:200]
                is_leak = (
                    marker == 0xE1
                    or bool(LEAK_VALUE_RE.search(ascii_val))
                    or bool(re.search(r"author|creator|artist|copyright", ascii_val, re.I))
                )
                items.append(MetadataItem(label, "Comment" if marker == 0xFE else "EXIF/XMP", ascii_val, is_leak))
            pos += 2 + seg_len
        return items

    if data.startswith(b"%PDF-"):
        text = _pdf_scan_text(data)
        for key, _s, _e, val in _iter_pdf_info_strings(text.encode("latin-1", errors="replace")):
            is_leak = bool(LEAK_VALUE_RE.search(val)) or key.lower() in IDENTITY_KEYS
            items.append(MetadataItem("PDF Info", key, val, is_leak))
        xmp_blocks = re.findall(r"<\?xpacket\b.*?\?>", text, re.S)
        for blk in xmp_blocks:
            body_text = re.sub(r"<\?xpacket[^>]*\?>", "", blk).strip()
            if body_text:
                is_leak = bool(
                    LEAK_VALUE_RE.search(body_text)
                    or re.search(r"dc:creator|xmp:CreatorTool|pdf:Author|pdf:Producer", body_text, re.I)
                )
                items.append(MetadataItem("PDF XMP", "xpacket", f"<XMP {len(body_text)} bytes>", is_leak))
        pm = LEAK_VALUE_RE.search(text)
        if pm:
            items.append(MetadataItem("PDF Stream", "Path/ID", pm.group(0), True))
    return items


def scrub_png_bytes(data: bytes) -> bytes:
    if not data.startswith(PNG_SIG):
        raise ValueError("Input file is not a valid PNG binary.")
    parts = [PNG_SIG]
    pos = 8
    while pos + 12 <= len(data):
        length = struct.unpack(">I", data[pos : pos + 4])[0]
        ctype = data[pos + 4 : pos + 8]
        chunk_end = pos + 12 + length
        if chunk_end > len(data):
            break
        if ctype not in STRIP_PNG_CHUNKS:
            parts.append(data[pos:chunk_end])
        if ctype == b"IEND":
            break
        pos = chunk_end
    return b"".join(parts)


def scrub_jpeg_bytes(data: bytes) -> bytes:
    """Losslessly strip EXIF/XMP/IPTC/COM segments from a JPEG without re-encoding image scans."""
    if data[:2] != b"\xff\xd8":
        raise ValueError("Input file is not a valid JPEG binary.")
    parts = [data[:2]]
    pos = 2
    while pos + 4 <= len(data):
        if data[pos] != 0xFF:
            parts.append(data[pos:])
            break
        marker = data[pos + 1]
        if marker == 0xDA:
            parts.append(data[pos:])
            break
        if marker == 0xD9:
            parts.append(data[pos : pos + 2])
            break
        seg_len = struct.unpack(">H", data[pos + 2 : pos + 4])[0]
        seg_end = pos + 2 + seg_len
        if seg_len < 2 or seg_end > len(data):
            parts.append(data[pos:])
            break
        if marker not in (0xE1, 0xED, 0xFE):
            parts.append(data[pos:seg_end])
        pos = seg_end
    return b"".join(parts)


def scrub_pdf_bytes(data: bytes) -> bytes:
    """Byte-length-preserving PDF metadata scrubber keeping all xref offsets 100% intact.

    Blanks out /Author, /Creator, /Producer, /Title, /Subject, /Keywords string payloads
    and <?xpacket ...?> XMP packet bodies using equal-length ASCII spaces (0x20).
    """
    if not data.startswith(b"%PDF-"):
        raise ValueError("Input file is not a valid PDF binary.")
    buf = bytearray(data)

    for _key, inner_start, inner_end, _val in _iter_pdf_info_strings(data):
        span = inner_end - inner_start
        if span > 0:
            buf[inner_start:inner_end] = b" " * span

    # Blank inner body of XMP <?xpacket ...?> blocks with equal-length spaces
    for xm in re.finditer(rb"(<\?xpacket[^>]*\?>)(.*?)(<\?xpacket\s+end=[^>]*\?>)", data, re.S):
        inner_start = xm.start(2)
        inner_end = xm.end(2)
        if inner_end > inner_start:
            buf[inner_start:inner_end] = b" " * (inner_end - inner_start)

    return bytes(buf)


def scrub_file_bytes(path: Path, data: bytes) -> tuple[bytes, str]:
    if data.startswith(PNG_SIG):
        return (scrub_png_bytes(data), "PNG")
    if data[:2] == b"\xff\xd8":
        return (scrub_jpeg_bytes(data), "JPEG")
    if data.startswith(b"%PDF-"):
        return (scrub_pdf_bytes(data), "PDF")
    raise ValueError(f"Unsupported format for lossless scrub: {path}")


def audit_figure_file(
    file_path: Path,
    *,
    journal: str = "nature",
    column: str = "single",
    width_mm: float | None = None,
) -> FigureAudit:
    raw = file_path.read_bytes()
    meta = scan_binary_metadata(raw)
    leaks = sum(1 for m in meta if m.is_leak)
    issues: list[str] = []

    if leaks > 0:
        leak_keys = ", ".join(dict.fromkeys(m.key for m in meta if m.is_leak))
        issues.append(f"Double-blind leak: {leaks} identifying metadata chunk(s) found ({leak_keys}).")
    elif meta:
        meta_keys = ", ".join(dict.fromkeys(m.key for m in meta))
        issues.append(
            f"Non-identifying metadata chunk(s) present ({meta_keys}); "
            "strip with 'figpreflight scrub --in-place' for strict double-blind submission."
        )

    target_mm = resolve_target_width_mm(journal, column, width_mm=width_mm)
    _, _, _, min_dpi = JOURNAL_SPECS[journal]
    col_label = f"{width_mm:.1f} mm custom" if width_mm is not None else f"{column}-col"

    if raw.startswith(b"%PDF-"):
        text = _pdf_scan_text(raw)
        type3_count = len(re.findall(r"/Subtype\s*/Type3\b", text))
        if type3_count > 0:
            issues.append(
                f"Type 3 bitmap font detected ({type3_count} font object(s)); set pdf.fonttype=42."
            )
        mb = re.search(
            r"/MediaBox\s*\[\s*(-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)\s*\]",
            text,
        )
        dpi_stat = "INFO"
        w_mm: float | None = None
        h_mm: float | None = None
        if mb:
            w_mm = round(abs(float(mb.group(3)) - float(mb.group(1))) * 25.4 / 72.0, 1)
            h_mm = round(abs(float(mb.group(4)) - float(mb.group(2))) * 25.4 / 72.0, 1)
            ratio = w_mm / target_mm if target_mm > 0 else 1.0
            if ratio > 1.2 or ratio < 0.7:
                dpi_stat = "WARN"
                issues.append(
                    f"PDF MediaBox {w_mm:.1f}x{h_mm:.1f} mm mismatches {target_mm:.1f} mm ({col_label})."
                )
            else:
                dpi_stat = "PASS"
        has_pdf_fail = leaks > 0 or type3_count > 0
        status = "FAIL" if has_pdf_fail else ("WARN" if (meta or dpi_stat == "WARN") else "PASS")
        return FigureAudit(
            path=str(file_path),
            width_px=0,
            height_px=0,
            effective_dpi=0.0,
            dpi_status=dpi_stat,
            jet_risk_score=0,
            uses_rainbow_or_jet=False,
            cvd_collapsed_pairs=0,
            metadata_count=len(meta),
            metadata_leaks=leaks,
            overall_status=status,
            issues=issues,
            metadata_items=tuple(meta),
            width_mm=w_mm,
            height_mm=h_mm,
            type3_fonts=type3_count,
        )

    with Image.open(file_path) as im:
        width_px, height_px = im.size
        eff_dpi = width_px / (target_mm / 25.4)
        dpi_status = "PASS" if eff_dpi >= min_dpi else "FAIL"
        if dpi_status == "FAIL":
            issues.append(f"Low effective DPI: {eff_dpi:.1f} DPI at {target_mm:.1f} mm ({col_label}, min {min_dpi}).")

        if file_path.suffix.lower() in {".tif", ".tiff"}:
            tiff_tags = getattr(im, "tag_v2", {}) or {}
            tag_names = {270: "ImageDescription", 305: "Software", 315: "Artist", 33432: "Copyright"}
            for tag_id, label in tag_names.items():
                val = tiff_tags.get(tag_id)
                if val:
                    sval = str(val).strip()[:240]
                    is_leak = bool(LEAK_VALUE_RE.search(sval)) or label.lower() in IDENTITY_KEYS
                    meta.append(MetadataItem("TIFF Tag", label, sval, is_leak))
            leaks = sum(1 for m in meta if m.is_leak)
            if leaks > 0 and not any("Double-blind leak" in i for i in issues):
                issues.append(f"Double-blind leak: {leaks} identifying metadata tag(s) found in TIFF.")

        thumb = im.convert("RGB")
        thumb.thumbnail((320, 320))
        raw_rgb = thumb.tobytes()
        pixels = [(raw_rgb[k], raw_rgb[k + 1], raw_rgb[k + 2]) for k in range(0, len(raw_rgb), 3)]
        tw, th = thumb.size

    hairline_warn = False
    if eff_dpi > 288.0 and tw >= 4 and th >= 4:
        ink = 0
        thin = 0
        for yy in range(1, th - 1):
            for xx in range(1, tw - 1):
                r, g, b = pixels[yy * tw + xx]
                if 0.299 * r + 0.587 * g + 0.114 * b >= 232:
                    continue
                ink += 1
                lr, lg, lb = pixels[yy * tw + (xx - 1)]
                rr, rg, rb = pixels[yy * tw + (xx + 1)]
                ur, ug, ub = pixels[(yy - 1) * tw + xx]
                dr, dg, db = pixels[(yy + 1) * tw + xx]
                l_ink = 0.299 * lr + 0.587 * lg + 0.114 * lb < 232
                r_ink = 0.299 * rr + 0.587 * rg + 0.114 * rb < 232
                u_ink = 0.299 * ur + 0.587 * ug + 0.114 * ub < 232
                d_ink = 0.299 * dr + 0.587 * dg + 0.114 * db < 232
                if (not l_ink and not r_ink) or (not u_ink and not d_ink):
                    thin += 1
        if ink >= 25 and (thin / ink) >= 0.35:
            hairline_warn = True
            issues.append(
                f"Hairline stroke warning: {round((thin / ink) * 100)}% 1px thin strokes "
                f"(~{72.0 / eff_dpi:.2f} pt < 0.25 pt floor)."
            )

    sat_count = 0
    bands = {"red": 0, "yellow": 0, "green": 0, "cyan": 0, "blue": 0}
    buckets: dict[int, list[int]] = {}
    for r, g, b in pixels:
        h, s, lum = _rgb_to_hsl(r, g, b)
        if s < 0.42 or lum < 0.12 or lum > 0.78:
            continue
        sat_count += 1
        if h < 25 or h >= 335:
            bands["red"] += 1
        elif h < 72:
            bands["yellow"] += 1
        elif h < 155:
            bands["green"] += 1
        elif h < 205:
            bands["cyan"] += 1
        elif h < 265:
            bands["blue"] += 1
        key = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4)
        entry = buckets.get(key)
        if entry is None:
            buckets[key] = [1, r, g, b]
        else:
            entry[0] += 1
            entry[1] += r
            entry[2] += g
            entry[3] += b

    denom = max(1, sat_count)
    cov = {k: v / denom for k, v in bands.items()}
    active_bands = sum(1 for v in cov.values() if v >= 0.06)
    jet_score = 0 if sat_count < 40 else min(100, round(sum(min(v, 0.2) for v in cov.values()) * 100))
    uses_jet = sat_count >= 60 and active_bands >= 4 and jet_score >= 55
    if uses_jet:
        issues.append(f"Rainbow/jet colormap detected (risk {jet_score}/100).")

    def _hue_gap(c1: tuple[int, int, int], c2: tuple[int, int, int]) -> float:
        h1, _, _ = _rgb_to_hsl(*c1)
        h2, _, _ = _rgb_to_hsl(*c2)
        diff = abs(h1 - h2)
        return min(diff, 360.0 - diff)

    def _is_antialias_fringe(base: tuple[int, int, int], cand: tuple[int, int, int]) -> bool:
        h1, s1, l1 = _rgb_to_hsl(*base)
        h2, s2, l2 = _rgb_to_hsl(*cand)
        hd = min(abs(h1 - h2), 360.0 - abs(h1 - h2))
        return hd < 18.0 and l2 > l1 + 0.12 and s2 < s1 - 0.08

    dominant_with_counts: list[tuple[tuple[int, int, int], int]] = []
    for cnt, rs, gs, bs in sorted(buckets.values(), key=lambda x: x[0], reverse=True):
        if cnt < max(4, int(sat_count * 0.0025)):
            break
        cand = (round(rs / cnt), round(gs / cnt), round(bs / cnt))
        is_dup_or_fringe = any(
            _delta_e(ex_c, cand) < 24.0 or _is_antialias_fringe(ex_c, cand)
            for ex_c, _ in dominant_with_counts
        )
        if not is_dup_or_fringe:
            dominant_with_counts.append((cand, cnt))
            if len(dominant_with_counts) >= 14:
                break
    dominant = [c for c, _ in dominant_with_counts]

    cvd_collapsed = 0
    for i in range(len(dominant)):
        for j in range(i + 1, len(dominant)):
            if (
                _delta_e(dominant[i], dominant[j]) >= 28.0
                and _hue_gap(dominant[i], dominant[j]) >= 25.0
                and _delta_e(_sim_deutan(dominant[i]), _sim_deutan(dominant[j])) < 16.0
            ):
                cvd_collapsed += 1
    if cvd_collapsed > 0:
        issues.append(f"{cvd_collapsed} color pair(s) collapse under simulated deuteranopia.")

    has_fail = dpi_status == "FAIL" or uses_jet or cvd_collapsed > 0 or leaks > 0
    has_warn = not has_fail and (len(meta) > 0 or hairline_warn)
    overall = "FAIL" if has_fail else ("WARN" if has_warn else "PASS")

    return FigureAudit(
        path=str(file_path),
        width_px=width_px,
        height_px=height_px,
        effective_dpi=eff_dpi,
        dpi_status=dpi_status,
        jet_risk_score=jet_score,
        uses_rainbow_or_jet=uses_jet,
        cvd_collapsed_pairs=cvd_collapsed,
        metadata_count=len(meta),
        metadata_leaks=leaks,
        overall_status=overall,
        issues=issues,
        metadata_items=tuple(meta),
        width_mm=round(width_px / (eff_dpi / 25.4), 1) if eff_dpi > 0 else None,
        height_mm=round(height_px / (eff_dpi / 25.4), 1) if eff_dpi > 0 else None,
        type3_fonts=0,
    )
