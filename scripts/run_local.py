"""
Run the Kinection analysis pipeline locally for a single individual.

Every output stays on local disk: nothing is written to Cloudflare R2 or D1
and the Worker API is never contacted. The AADR reference is read from
data/input_data/ if a complete, non-empty copy is there; otherwise it is
streamed read-only from R2 (needs R2 credentials in .env).

Usage:
  python scripts/run_local.py --dna PATH                # label defaults to "run"
  python scripts/run_local.py --dna PATH --label NAME

Output (per label):
  output/step1_<label>/ … output/step1_6_<label>/   per-step outputs
  output/step1_6_<label>/report.json                 structured report (same as web)
  output/report_<label>.md                           combined human-readable report
"""
from __future__ import annotations

import argparse
import json
import os
import subprocess
import sys
import time
from datetime import datetime
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SCRIPTS = ROOT / "scripts"
OUTPUT = ROOT / "output"

sys.path.insert(0, str(SCRIPTS))
from utils.parsers import resolve_local_aadr  # noqa: E402
from utils.pipeline import STEPS  # noqa: E402


# ---------------------------------------------------------------------------
# Pipeline orchestration
# ---------------------------------------------------------------------------

def run_step(script: str, env: dict) -> None:
    """Run one pipeline step as a subprocess; exit if it fails."""
    print(f"\n{'=' * 70}")
    print(f"  Running {script}")
    print(f"{'=' * 70}")
    result = subprocess.run(
        [sys.executable, str(SCRIPTS / script)],
        env=env,
        check=False,
    )
    if result.returncode != 0:
        sys.exit(f"\n{script} exited with code {result.returncode}. Aborting.")


# ---------------------------------------------------------------------------
# Report synthesis
# ---------------------------------------------------------------------------

def read_json(path: Path) -> dict | None:
    try:
        return json.loads(path.read_text())
    except Exception:
        return None


def read_text(path: Path) -> str | None:
    try:
        return path.read_text()
    except Exception:
        return None


def embed_section(lines: list[str], title: str, body: str | None) -> None:
    """Append a '## title' section containing a step's Markdown report with
    its own H1 dropped so it nests cleanly."""
    lines += [f"## {title}", ""]
    if body:
        lines.append("\n".join(l for l in body.splitlines() if not l.startswith("# ")).strip())
    else:
        lines.append("_Report not available._")
    lines += ["", "---", ""]


def build_report(label: str, run_started: datetime) -> str:
    """Combine the per-step outputs into a single Markdown report."""
    step1_summary = read_json(OUTPUT / f"step1_{label}" / "step1_summary.json")
    step2_y       = read_json(OUTPUT / f"step2_{label}" / "ydna_haplogroup.json")
    step2_mt      = read_json(OUTPUT / f"step2_{label}" / "mtdna_haplogroup.json")
    step2_report  = read_text(OUTPUT / f"step2_{label}" / "haplogroup_report.md")
    step3_report  = read_text(OUTPUT / f"step3_{label}" / "top_matches_report.md")
    pca_variance  = read_json(OUTPUT / f"step3_{label}" / "pca_variance_explained.json")
    admixture     = read_json(OUTPUT / f"step1_5_{label}" / "admixture_decomposition.json")
    admix_report  = read_text(OUTPUT / f"step1_5_{label}" / "admixture_report.md")
    tmrca_report  = read_text(OUTPUT / f"step1_4_{label}" / "tmrca_report.md")

    lines: list[str] = []
    lines.append(f"# Kinection Analysis Report — {label}")
    lines.append("")
    lines.append(f"*Generated: {run_started:%Y-%m-%d %H:%M:%S}*")
    lines.append("")
    lines.append("This report was produced locally. None of the data below was uploaded to any cloud service.")
    lines.append("")
    lines.append("---")
    lines.append("")

    # ── Headline summary ──────────────────────────────────────────────
    lines.append("## Headline Results")
    lines.append("")
    if step2_y or step2_mt:
        lines.append("| Lineage | Haplogroup | Confidence |")
        lines.append("|---|---|---|")
        if step2_y:
            lines.append(
                f"| **Paternal (Y-DNA)** | {step2_y.get('haplogroup', 'n/a')} | "
                f"{step2_y.get('confidence', 'n/a')} |"
            )
        if step2_mt:
            lines.append(
                f"| **Maternal (mtDNA)** | {step2_mt.get('haplogroup', 'n/a')} | "
                f"{step2_mt.get('confidence', 'n/a')} |"
            )
        lines.append("")

    if step1_summary:
        lines.append("**Data overlap:**")
        modern = step1_summary.get("modern_individual", {})
        ancient = step1_summary.get("ancient_dataset", {})
        overlap = step1_summary.get("overlap", {})
        if "total_snps" in modern:
            lines.append(f"- Modern individual SNPs: **{modern['total_snps']:,}**")
        if "n_snps_geno_header" in ancient:
            lines.append(f"- Ancient dataset SNPs: **{ancient['n_snps_geno_header']:,}** "
                         f"across **{ancient.get('n_individuals', 0):,}** individuals")
        if "n_overlap_snps" in overlap:
            lines.append(f"- Overlapping SNPs (post-palindromic-filter): **{overlap['n_overlap_snps']:,}**")
        lines.append("")

    # ── Admixture decomposition headline ──────────────────────────────
    if admixture:
        lines.append("**Ancient ancestry composition:**")
        lines.append("")
        lines.append("| Source | % | 95% CI |")
        lines.append("|---|---:|---:|")
        props = admixture.get("proportions", {})
        cis = admixture.get("ci95", {})
        for name in sorted(props, key=lambda n: -props[n]):
            p = props[name] * 100
            lo, hi = (c * 100 for c in cis.get(name, (0, 0)))
            lines.append(f"| {name} | {p:.1f}% | {lo:.1f}–{hi:.1f}% |")
        lines.append("")

    lines.append("---")
    lines.append("")

    # ── Step 1 ────────────────────────────────────────────────────────
    lines.append("## Step 1.1 — Data Parsing and Harmonisation")
    lines.append("")
    if step1_summary:
        lines.append("Full statistics:")
        lines.append("```json")
        lines.append(json.dumps(step1_summary, indent=2))
        lines.append("```")
    else:
        lines.append("_Summary not available._")
    lines.append("")
    lines.append("---")
    lines.append("")

    embed_section(lines, "Step 1.2 — Haplogroup Assignment", step2_report)

    # PCA variance is stored as {"PC1": fraction, ...}
    step3_body = step3_report
    if pca_variance:
        pcs = "\n".join(f"- {pc}: {v:.2%}" for pc, v in list(pca_variance.items())[:10])
        step3_body = f"{step3_report or ''}\n\n**PCA variance explained:**\n{pcs}"
    embed_section(lines, "Step 1.3 — Genome-wide Similarity and PCA", step3_body)
    embed_section(lines, "Step 1.4 — TMRCA Estimation", tmrca_report)
    embed_section(lines, "Step 1.5 — Admixture Decomposition", admix_report)
    lines.append("## How to read this")
    lines.append("")
    lines.append("See [`docs/SCIENCE.md`](../docs/SCIENCE.md) for plain-English explanations "
                 "of haplogroups, allele-sharing distance, and PCA — and the caveats that come with them.")
    lines.append("")

    return "\n".join(lines)


# ---------------------------------------------------------------------------
# CLI
# ---------------------------------------------------------------------------

def main() -> None:
    parser = argparse.ArgumentParser(
        description="Run the Kinection analysis pipeline locally for one individual.",
    )
    parser.add_argument(
        "--dna",
        required=True,
        help="Path to your raw DNA file (AncestryDNA or 23andMe; auto-detected). "
             "Required — there is no default file.",
    )
    parser.add_argument(
        "--label",
        default="run",
        help="Label appended to the report filename (default: 'run').",
    )
    args = parser.parse_args()

    dna_path = Path(args.dna).expanduser().resolve()
    if not dna_path.exists():
        sys.exit(f"DNA file not found: {dna_path}")

    # Use a local AADR copy only if every file is present and non-empty
    # (iCloud-offloaded placeholders are 0 bytes); otherwise stream from R2.
    try:
        resolve_local_aadr(ROOT / "data" / "input_data")
        have_local_aadr = True
    except FileNotFoundError:
        have_local_aadr = False

    if not have_local_aadr:
        try:
            from dotenv import load_dotenv
            load_dotenv(ROOT / ".env")
        except ImportError:
            pass
        missing = [v for v in ("R2_ENDPOINT_URL", "R2_ACCESS_KEY_ID", "R2_SECRET_ACCESS_KEY")
                   if not os.environ.get(v)]
        if missing:
            sys.exit(f"No complete local AADR copy and missing R2 credentials {missing}. "
                     f"Populate .env from .env.example.")

    run_started = datetime.now()
    job_label = f"local-{run_started:%Y%m%d-%H%M%S}"
    env = {
        **os.environ,
        "LOCAL_OUTPUTS": "1",
        "JOB_ID": job_label,
        "USE_R2": "0" if have_local_aadr else "1",
        "OUTPUT_LABEL": args.label,
        "MODERN_DNA": str(dna_path),
    }

    print(f"Job label   : {job_label}")
    print(f"DNA file    : {env['MODERN_DNA']}")
    print(f"AADR source : {'local disk (no R2 access)' if have_local_aadr else 'R2 (read-only)'}")
    print("Outputs     : local only (no Cloudflare writes)")

    t0 = time.time()
    for _, script in STEPS:
        run_step(script, env)
    elapsed = time.time() - t0

    # Build combined report
    report_path = OUTPUT / f"report_{args.label}.md"
    OUTPUT.mkdir(parents=True, exist_ok=True)
    report_path.write_text(build_report(args.label, run_started))

    print(f"\n{'=' * 70}")
    print(f"  Pipeline complete in {elapsed:.0f}s")
    print(f"  Combined report: {report_path}")
    print(f"{'=' * 70}")


if __name__ == "__main__":
    main()
