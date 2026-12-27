from __future__ import annotations

import argparse
import json
from pathlib import Path

from figpreflight import __version__
from figpreflight.core import JOURNAL_SPECS, audit_figure_file, scrub_file_bytes

_SUPPORTED_EXTS = {".png", ".jpg", ".jpeg", ".tif", ".tiff", ".pdf"}
_SCRUB_EXTS = {".png", ".jpg", ".jpeg", ".pdf"}


def _collect_targets(raw_targets: list[str], allowed_exts: set[str]) -> list[Path]:
    found: list[Path] = []
    seen: set[Path] = set()
    for raw in raw_targets:
        target = Path(raw)
        if target.is_file():
            resolved = target.resolve()
            if resolved not in seen:
                seen.add(resolved)
                found.append(target)
        elif target.is_dir():
            for p in sorted(target.rglob("*")):
                if p.is_file() and p.suffix.lower() in allowed_exts:
                    resolved = p.resolve()
                    if resolved not in seen:
                        seen.add(resolved)
                        found.append(p)
    return found


def _cmd_check(args: argparse.Namespace) -> int:
    targets = _collect_targets(args.targets, _SUPPORTED_EXTS)
    if not targets:
        print(f"No supported figure files found in {', '.join(args.targets)}")
        return 0

    results = [
        audit_figure_file(
            p,
            journal=args.journal,
            column=args.column,
            width_mm=args.width_mm,
        )
        for p in targets
    ]

    if args.format == "json":
        print(json.dumps([r.to_dict() for r in results], indent=2))
    else:
        for r in results:
            if r.width_px == 0 and r.height_px == 0 and r.width_mm is not None and r.height_mm is not None:
                print(
                    f"[{r.overall_status:4s}] {r.path}  "
                    f"({r.width_mm:.1f}x{r.height_mm:.1f} mm vector PDF, "
                    f"type3={r.type3_fonts}, leaks={r.metadata_leaks})"
                )
            else:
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
    targets = _collect_targets(args.targets, _SCRUB_EXTS)
    if not targets:
        print(f"No scrubbable PNG/JPEG/PDF files found in {', '.join(args.targets)}")
        return 0
    if args.out and (len(targets) > 1 or args.in_place):
        print("Error: --out can only be used with a single input file and without --in-place.")
        return 2

    for src in targets:
        if args.in_place:
            out = src
        elif args.out:
            out = Path(args.out)
        else:
            out = src.with_name(f"{src.stem}_blind{src.suffix}")

        raw = src.read_bytes()
        clean, fmt = scrub_file_bytes(src, raw)
        out.parent.mkdir(parents=True, exist_ok=True)
        out.write_bytes(clean)
        print(f"Scrubbed {fmt} written to {out} ({len(clean)} bytes)")
    return 0


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="figpreflight",
        description="Scientific figure preflight auditor and lossless double-blind PNG/JPEG/PDF metadata scrubber.",
    )
    parser.add_argument("--version", action="version", version=f"figpreflight {__version__}")
    sub = parser.add_subparsers(dest="command", required=True)

    p_check = sub.add_parser("check", help="Audit one or more figure files or directories.")
    p_check.add_argument("targets", nargs="+", help="Paths to figure files (PNG/JPEG/TIFF/PDF) or directories.")
    p_check.add_argument("--journal", choices=list(JOURNAL_SPECS.keys()), default="nature")
    p_check.add_argument("--column", choices=["single", "double", "graphical"], default="single")
    p_check.add_argument("--width-mm", type=float, default=None, help="Explicit target printed width in mm.")
    p_check.add_argument("--format", choices=["text", "json"], default="text")
    p_check.add_argument("--fail-on", choices=["fail", "warn", "none"], default="fail")
    p_check.set_defaults(func=_cmd_check)

    p_scrub = sub.add_parser("scrub", help="Losslessly scrub PNG, JPEG, or PDF metadata for double-blind submission.")
    p_scrub.add_argument("targets", nargs="+", help="Paths to PNG, JPEG, or PDF files or directories.")
    p_scrub.add_argument("--in-place", "-i", action="store_true", help="Overwrite input file(s) in place.")
    p_scrub.add_argument("--out", default=None, help="Output scrubbed file path (single input only).")
    p_scrub.set_defaults(func=_cmd_scrub)
    return parser


def main(argv: list[str] | None = None) -> int:
    args = build_parser().parse_args(argv)
    return int(args.func(args))


if __name__ == "__main__":
    raise SystemExit(main())
