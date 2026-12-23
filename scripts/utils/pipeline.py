"""
Shared plumbing for the pipeline step scripts (step1 … step1_6).

Every step used to repeat the same ~40 lines: parse env flags, build output
paths, configure logging with the genotype-redaction filter, locate the AADR
reference (local disk or R2), and upload outputs. That now lives here.

Environment variables (all optional unless noted):
  MODERN_DNA      path to the raw consumer DNA file (required by steps 1 + 2)
  MODERN_DNA_FORMAT  'auto' (default), 'ancestrydna' or '23andme'
  OUTPUT_LABEL    suffix for per-run output dirs: output/<step>_<label>/
  USE_R2=1        read the AADR reference from Cloudflare R2 instead of disk
  LOCAL_OUTPUTS=1 keep every intermediate on local disk (never upload)
  PUBLISH_REPORT=1  (step 1.6) upload report.json + map_data.geojson to R2
                  even when LOCAL_OUTPUTS=1 — what the daemon uses
  JOB_ID          R2 output prefix: outputs/<JOB_ID>/
"""
from __future__ import annotations

import logging
import os
import sys
from pathlib import Path
from typing import Iterable

import numpy as np

from .log_redact import RedactGenotypesFilter


def env_flag(name: str) -> bool:
    return os.environ.get(name, "").strip().lower() in ("1", "true", "yes")


ROOT = Path(__file__).resolve().parents[2]
DATA_DIR = ROOT / "data" / "input_data"
OUTPUT_ROOT = ROOT / "output"

USE_R2 = env_flag("USE_R2")
LOCAL_OUTPUTS = env_flag("LOCAL_OUTPUTS")
PUBLISH_REPORT = env_flag("PUBLISH_REPORT")
JOB_ID = os.environ.get("JOB_ID", "dev")
OUTPUT_LABEL = os.environ.get("OUTPUT_LABEL", "run")

AUTOSOMES = frozenset(str(i) for i in range(1, 23))

# Execution order. Step numbering follows docs/WORKPLAN.md (1.1 … 1.6); the file
# names predate it, hence step2/step3 running before step1_4.
STEPS: tuple[tuple[str, str], ...] = (
    ("step1",   "step1_parse_harmonise.py"),
    ("step2",   "step2_haplogroup.py"),
    ("step3",   "step3_similarity_pca.py"),
    ("step1_4", "step1_4_tmrca.py"),
    ("step1_5", "step1_5_admixture.py"),
    ("step1_6", "step1_6_synthesis.py"),
)


def step_dir(step: str) -> Path:
    """output/<step>_<OUTPUT_LABEL>/ — e.g. step_dir('step1') -> output/step1_run."""
    return OUTPUT_ROOT / f"{step}_{OUTPUT_LABEL}"


def setup_step(step: str, log_name: str | None = None) -> tuple[Path, logging.Logger]:
    """
    Create the step's output dir and configure logging (stdout + a log file
    in that dir), with the raw-genotype redaction filter on every handler
    (defence-in-depth, SECURITY.md Step 5.1.1). Returns (output_dir, logger).
    """
    out = step_dir(step)
    out.mkdir(parents=True, exist_ok=True)
    logging.basicConfig(
        level=logging.INFO,
        format="%(asctime)s  %(levelname)-7s  %(message)s",
        datefmt="%H:%M:%S",
        handlers=[
            logging.StreamHandler(sys.stdout),
            logging.FileHandler(out / f"{log_name or step}.log", mode="w"),
        ],
    )
    for handler in logging.getLogger().handlers:
        handler.addFilter(RedactGenotypesFilter())
    return out, logging.getLogger(step)


def require_modern_dna(log: logging.Logger) -> Path:
    """Return the MODERN_DNA path or exit. There is deliberately no default
    file — we never silently analyse a bundled or other individual's DNA."""
    env = os.environ.get("MODERN_DNA")
    if not env:
        log.error("No modern DNA file provided. Set the MODERN_DNA env var "
                  "(e.g. `run_local.py --dna <file>`); there is no default file.")
        sys.exit(1)
    path = Path(env)
    if not path.exists():
        log.error("Modern DNA file not found: %s", path)
        sys.exit(1)
    return path


def modern_dna_format() -> str:
    return os.environ.get("MODERN_DNA_FORMAT", "auto")


# ---------------------------------------------------------------------------
# AADR reference access
# ---------------------------------------------------------------------------

def reference_paths(*kinds: str) -> dict[str, Path]:
    """
    Local paths to AADR metadata files ('ind', 'snp', 'anno').

    R2 mode: downloaded once per AADR version into the shared cache
    (utils.r2_client.cached_dataset_file) and reused by every step and job.
    Local mode: whatever version utils.parsers.resolve_local_aadr finds.
    """
    if USE_R2:
        from . import r2_client
        return {k: r2_client.cached_dataset_file(k) for k in kinds}
    from .parsers import resolve_local_aadr
    found = resolve_local_aadr(DATA_DIR)
    return {k: found[k] for k in kinds}


def open_geno():
    """Open the AADR .geno: R2 range-request reader or local memory map.
    Both expose read_chunk(indices) -> (n, n_indiv) int8."""
    if USE_R2:
        from . import r2_client
        from .r2_geno import R2GenoFile
        return R2GenoFile.open(r2_client.GENO_KEY)
    from .parsers import GenoFile, resolve_local_aadr
    return GenoFile.open(resolve_local_aadr(DATA_DIR)["geno"])


def describe_reference() -> str:
    return "R2 (range requests, cached metadata)" if USE_R2 else "local disk (mmap)"


# ---------------------------------------------------------------------------
# Step 1 hand-off: snp_overlap.tsv
# ---------------------------------------------------------------------------

def overlap_tsv() -> Path:
    return step_dir("step1") / "snp_overlap.tsv"


def load_overlap(path: Path | None = None) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """
    Read step 1's snp_overlap.tsv (sorted by geno_index).

    Returns:
        geno_indices: int64 — GENO row per overlap SNP (ascending)
        dosages:      int8  — modern allele2 dosage 0/1/2, -1 = missing
        chroms:       str   — chromosome label per SNP ("1".."22", "X", "Y", "MT")
    """
    path = path or overlap_tsv()
    geno_idx: list[int] = []
    dosages: list[int] = []
    chroms: list[str] = []
    with open(path) as fh:
        header = fh.readline().rstrip("\n").split("\t")
        col = {name: i for i, name in enumerate(header)}
        gi, ci, di = col["geno_index"], col["chrom"], col["dosage"]
        for line in fh:
            parts = line.rstrip("\n").split("\t")
            geno_idx.append(int(parts[gi]))
            chroms.append(parts[ci])
            d = parts[di]
            dosages.append(int(d) if d not in ("NA", "") else -1)
    idx = np.asarray(geno_idx, dtype=np.int64)
    if len(idx) > 1 and not np.all(np.diff(idx) >= 0):
        raise ValueError(f"{path}: geno_index column must be sorted ascending")
    return idx, np.asarray(dosages, dtype=np.int8), np.asarray(chroms)


# ---------------------------------------------------------------------------
# Output publishing
# ---------------------------------------------------------------------------

def publish(files: Iterable[Path], log: logging.Logger, *, force: bool = False) -> None:
    """
    Upload outputs to R2 under outputs/<JOB_ID>/.

    Default: only when USE_R2=1 and LOCAL_OUTPUTS is unset. `force=True` is
    used by step 1.6 when PUBLISH_REPORT=1, so the daemon can keep every
    intermediate (some of which contain per-SNP genotypes) local and publish
    only the final report artefacts.
    """
    if not (force or (USE_R2 and not LOCAL_OUTPUTS)):
        log.info("Outputs kept on local disk (not uploaded)")
        return
    from . import r2_client
    for f in files:
        f = Path(f)
        if not f.exists():
            continue
        key = r2_client.output_key(JOB_ID, f.name)
        r2_client.upload_file(f, key)
        log.info("Uploaded %s → R2:%s", f.name, key)
