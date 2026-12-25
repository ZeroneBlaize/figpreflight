from __future__ import annotations

import subprocess
import sys
from pathlib import Path

import pytest
from PIL import Image, PngImagePlugin

from figpreflight.cli import main
from figpreflight.core import audit_figure_file, scan_binary_metadata, scrub_png_bytes


def test_cli_detects_low_dpi_jet_and_leaks_then_scrubs_cleanly(tmp_path: Path) -> None:
    fig = tmp_path / "draft.png"
    im = Image.new("RGB", (600, 300), color=(255, 255, 255))
    swatches = [(220, 30, 30), (240, 220, 20), (35, 175, 55), (20, 210, 225), (25, 65, 225)]
    for idx, rgb in enumerate(swatches):
        for x in range(idx * 100, (idx + 1) * 100):
            for y in range(50, 250):
                im.putpixel((x, y), rgb)

    info = PngImagePlugin.PngInfo()
    info.add_text("Author", "Dr. Jane Doe")
    info.add_text("Source", "/Users/jdoe/lab/plot.py")
    im.save(fig, pnginfo=info)

    audit = audit_figure_file(fig, journal="nature", column="single")
    assert audit.overall_status == "FAIL"
    assert audit.dpi_status == "FAIL"
    assert audit.uses_rainbow_or_jet is True
    assert audit.metadata_leaks == 2

    # CLI check exits 1 on fail
    assert main(["check", str(fig), "--journal", "nature", "--fail-on", "fail"]) == 1

    # Lossless scrub strips all metadata while keeping image readable & exact same dimensions
    scrubbed = tmp_path / "clean.png"
    assert main(["scrub", str(fig), "--out", str(scrubbed)]) == 0
    assert scan_binary_metadata(scrubbed.read_bytes()) == []
    with Image.open(scrubbed) as out_im:
        assert out_im.size == (600, 300)


def test_clean_high_dpi_okabe_ito_passes(tmp_path: Path) -> None:
    fig = tmp_path / "clean.png"
    im = Image.new("RGB", (1100, 600), color=(255, 255, 255))
    for x in range(100, 400):
        for y in range(100, 400):
            im.putpixel((x, y), (0, 114, 178))  # Okabe-Ito blue
    for x in range(500, 800):
        for y in range(100, 400):
            im.putpixel((x, y), (230, 159, 0))  # Okabe-Ito orange
    im.save(fig)

    # Ensure zero metadata
    fig.write_bytes(scrub_png_bytes(fig.read_bytes()))
    audit = audit_figure_file(fig, journal="nature", column="single")
    assert audit.overall_status == "PASS"
    assert audit.dpi_status == "PASS"
    assert audit.uses_rainbow_or_jet is False
    assert audit.cvd_collapsed_pairs == 0
    assert audit.metadata_leaks == 0
    assert main(["check", str(fig), "--journal", "nature", "--fail-on", "fail"]) == 0


def test_cli_detects_pdf_leaks_type3_and_mediabox(
    tmp_path: Path,
    capsys: pytest.CaptureFixture[str],
) -> None:
    import json

    pdf_file = tmp_path / "fig3_blind.pdf"
    pdf_file.write_bytes(
        b"%PDF-1.7\n1 0 obj\n<< /Author (Dr. Alice) /Creator (/home/alice/tex) "  # dummy fixture
        b"/MediaBox [0 0 800 500] /Subtype /Type3 >>\nendobj\n%%EOF\n"
    )
    audit = audit_figure_file(pdf_file, journal="science", column="single")
    assert audit.overall_status == "FAIL"
    assert audit.metadata_leaks >= 2
    assert any("Type 3" in iss for iss in audit.issues)
    assert any("MediaBox" in iss for iss in audit.issues)

    rc = main(["check", str(tmp_path), "--journal", "science", "--format", "json", "--fail-on", "fail"])
    assert rc == 1
    out = capsys.readouterr().out
    parsed = json.loads(out)
    assert len(parsed) == 1
    assert parsed[0]["metadata_leaks"] >= 2


def test_python_dash_m_figpreflight_entrypoint() -> None:
    proc = subprocess.run(
        [sys.executable, "-m", "figpreflight", "--version"],
        capture_output=True,
        text=True,
        check=True,
    )
    assert "figpreflight" in proc.stdout.lower()


def test_p1_tiff_support_and_hairline_detection(tmp_path: Path) -> None:
    tif = tmp_path / "micro_plot.tiff"
    im = Image.new("RGB", (1400, 800), color=(255, 255, 255))
    # Draw crisp 1px horizontal hairlines (at 1400px / 89mm = ~400 DPI -> 1px ~ 0.18 pt < 0.25 pt)
    for y in range(40, 760, 20):
        for x in range(100, 1300):
            im.putpixel((x, y), (24, 24, 27))
    im.save(tif, format="TIFF", tiffinfo={315: "Dr. Bob"})

    audit = audit_figure_file(tif, journal="nature", column="single")
    assert audit.dpi_status == "PASS"
    assert audit.metadata_leaks >= 1
    assert any("TIFF" in iss for iss in audit.issues)
    assert main(["check", str(tif), "--journal", "nature", "--fail-on", "none"]) == 0

