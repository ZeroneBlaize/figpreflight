from __future__ import annotations

import argparse
import json
from pathlib import Path

from figpreflight import __version__
from figpreflight.core import JOURNAL_SPECS, audit_figure_file, scrub_png_bytes

_SUPPORTED_EXTS = {".png", ".jpg", ".jpeg", ".tif", ".tiff", ".pdf"}


def _collect_targets(target: Path) -> list[Path]:
    if target.is_file():
        return [target]
    return sorted(p for p in target.rglob("*") if p.is_file() and p.suffix.lower() in _SUPPORTED_EXTS)


def _cmd_check(args: argparse.Namespace) -> int:
    targets = _collect_targets(Path(args.target))
    if not targets:
        print(f"No supported figure files found in {args.target}")
        return 0

    results = [audit_figure_file(p, journal=args.journal, column=args.column) for p in targets]

    if args.format == "json":
        print(json.dumps([r.to_dict() for r in results], indent=2))
    else:
        for r in results:
            print(
                f"[{r.overall_status:4s}] {r.path}  "
                f"({r.width_px}x{r.height_px}px, {r.effective_dpi:.0f} DPI, "
                f"jet={r.jet_risk_score}, cvd_fail={r.cvd_collapsed_pairs}, leaks={r.metadata_leaks})"
            )
            for iss in r.issues:
                print(f"       - {iss}")

    if args.fail_on == "none":
        return 0
    if args.fail_on == "warn":
        return 1 if any(r.overall_status in {"WARN", "FAIL"} for r in results) else 0
    return 1 if any(r.overall_status == "FAIL" for r in results) else 0


def _cmd_scrub(args: argparse.Namespace) -> int:
    src = Path(args.input)
    out = Path(args.out) if args.out else src.with_name(f"{src.stem}_blind{src.suffix}")
    clean = scrub_png_bytes(src.read_bytes())
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_bytes(clean)
    print(f"Scrubbed PNG written to {out} ({len(clean)} bytes)")
    return 0


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="figpreflight",
        description="Scientific figure preflight auditor and lossless double-blind PNG metadata scrubber.",
    )
    parser.add_argument("--version", action="version", version=f"figpreflight {__version__}")
    sub = parser.add_subparsers(dest="command", required=True)

    p_check = sub.add_parser("check", help="Audit a figure file or directory.")
    p_check.add_argument("target", help="Path to figure file (PNG/JPEG/PDF) or directory.")
    p_check.add_argument("--journal", choices=list(JOURNAL_SPECS.keys()), default="nature")
    p_check.add_argument("--column", choices=["single", "double"], default="single")
    p_check.add_argument("--format", choices=["text", "json"], default="text")
    p_check.add_argument("--fail-on", choices=["fail", "warn", "none"], default="fail")
    p_check.set_defaults(func=_cmd_check)

    p_scrub = sub.add_parser("scrub", help="Losslessly strip PNG metadata chunks for double-blind submission.")
    p_scrub.add_argument("input", help="Input PNG file path.")
    p_scrub.add_argument("--out", default=None, help="Output scrubbed PNG path.")
    p_scrub.set_defaults(func=_cmd_scrub)
    return parser


def main(argv: list[str] | None = None) -> int:
    args = build_parser().parse_args(argv)
    return int(args.func(args))


if __name__ == "__main__":
    raise SystemExit(main())
