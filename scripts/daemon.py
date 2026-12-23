"""
Kinection local job daemon.

Polls the Cloudflare Worker API for queued jobs. For each job it downloads
the uploaded raw DNA file from R2, runs the six pipeline steps locally
(AADR streamed from R2), publishes report.json + map_data.geojson to
R2 outputs/<job_id>/, then deletes the raw upload with a verified receipt.

Intermediate outputs (snp_overlap.tsv, encoded genotypes, distance tables)
contain per-SNP genotype data, so they are never uploaded: every step runs
with LOCAL_OUTPUTS=1 and only step 1.6 publishes (PUBLISH_REPORT=1). The
local per-job output dirs are removed after the job unless
KEEP_JOB_OUTPUTS=1.

Required environment variables (copy .env.example → .env and fill in):
  WORKER_API_URL   https://kinection-api.<your-subdomain>.workers.dev
  COMPUTE_API_KEY  same secret set via `wrangler secret put COMPUTE_API_KEY`
  USE_R2=1
  R2_ENDPOINT_URL, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, R2_BUCKET
Optional:
  POLL_INTERVAL     seconds between polls (default 5)
  STEP_TIMEOUT      seconds before a single step is killed (default 3600)
  KEEP_JOB_OUTPUTS  1 = keep output/<step>_<job>/ dirs for debugging

Usage:
  python scripts/daemon.py
"""
from __future__ import annotations

import logging
import os
import shutil
import subprocess
import sys
import time

import requests
from pathlib import Path
from dotenv import load_dotenv

load_dotenv()

WORKER_API_URL = os.environ["WORKER_API_URL"].rstrip("/")
COMPUTE_API_KEY = os.environ["COMPUTE_API_KEY"]
POLL_INTERVAL = int(os.environ.get("POLL_INTERVAL", "5"))
STEP_TIMEOUT = int(os.environ.get("STEP_TIMEOUT", "3600"))
KEEP_JOB_OUTPUTS = os.environ.get("KEEP_JOB_OUTPUTS", "").lower() in ("1", "true", "yes")

AUTH_HEADERS = {"Authorization": f"Bearer {COMPUTE_API_KEY}"}

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s  %(levelname)-8s  %(message)s",
    datefmt="%Y-%m-%dT%H:%M:%S",
)
log = logging.getLogger(__name__)

# Defence-in-depth: scrub any raw genotype data from log records (Step 5.1.1).
SCRIPTS_DIR = Path(__file__).parent
sys.path.insert(0, str(SCRIPTS_DIR))
from utils.log_redact import RedactGenotypesFilter  # noqa: E402
from utils import r2_delete  # noqa: E402
from utils import r2_client  # noqa: E402
from utils.pipeline import OUTPUT_ROOT, STEPS  # noqa: E402
for h in logging.getLogger().handlers:
    h.addFilter(RedactGenotypesFilter())


def upload_key_for(job_id: str) -> str:
    """The R2 key where the modern raw DNA file for this job is stored.
    Matches the convention used by the Worker's presigned-PUT flow."""
    return f"uploads/{job_id}/raw.txt"


def claim_job(job_id: str) -> bool:
    """Atomically move queued → processing. False if another daemon (or a
    user abort) got there first — the Worker answers 409."""
    r = requests.patch(
        f"{WORKER_API_URL}/jobs/{job_id}/status",
        json={"status": "processing"},
        headers=AUTH_HEADERS,
        timeout=10,
    )
    return r.ok


def complete_job(job_id: str, error: str | None = None) -> None:
    status = "failed" if error else "complete"
    payload: dict = {"status": status}
    if error:
        payload["error"] = error
    r = requests.patch(
        f"{WORKER_API_URL}/jobs/{job_id}/status",
        json=payload,
        headers=AUTH_HEADERS,
        timeout=10,
    )
    if not r.ok:
        # 409 = the job left 'processing' meanwhile (e.g. the user deleted it).
        log.warning("[%s] status update to %s rejected: %s %s",
                    job_id, status, r.status_code, r.text[:200])


def run_analysis(job_id: str) -> None:
    label = job_id[:8]                    # per-job output dirs, avoid collisions
    env = {
        **os.environ,
        "JOB_ID": job_id,
        "OUTPUT_LABEL": label,
        "USE_R2": "1",
        "LOCAL_OUTPUTS": "1",             # intermediates never leave this machine
        "PUBLISH_REPORT": "1",            # step 1.6 uploads report.json + geojson
    }

    # Download THIS job's uploaded raw DNA file from R2 and point the pipeline
    # at it via MODERN_DNA. The steps have no default file, so this is the only
    # way they get a modern individual. The on-disk copy is named generically
    # ('modern_individual.txt'), never after any person. Format (AncestryDNA vs
    # 23andMe) is auto-detected downstream.
    raw_key = upload_key_for(job_id)
    raw_local = r2_client.download_to_named_temp(raw_key, "modern_individual.txt")
    env["MODERN_DNA"] = str(raw_local)
    log.info("[%s] fetched uploaded DNA file from R2 (%s)", job_id, raw_key)

    try:
        for _, script in STEPS:
            log.info("[%s] running %s", job_id, script)
            t0 = time.time()
            try:
                result = subprocess.run(
                    [sys.executable, str(SCRIPTS_DIR / script)],
                    env=env,
                    capture_output=True,
                    text=True,
                    timeout=STEP_TIMEOUT,
                )
            except subprocess.TimeoutExpired:
                raise RuntimeError(f"{script} timed out after {STEP_TIMEOUT}s")
            if result.returncode != 0:
                tail = (result.stderr or result.stdout)[-2000:]
                raise RuntimeError(f"{script} exited {result.returncode}:\n{tail}")
            log.info("[%s] %s done in %.0fs", job_id, script, time.time() - t0)
    finally:
        # Never leave the plaintext raw DNA on local disk after the run.
        shutil.rmtree(raw_local.parent, ignore_errors=True)
        if not KEEP_JOB_OUTPUTS:
            for step, _ in STEPS:
                shutil.rmtree(OUTPUT_ROOT / f"{step}_{label}", ignore_errors=True)


def post_deletion_receipt(job_id: str, receipt: r2_delete.DeletionReceipt) -> None:
    """POST the receipt back to the Worker so it persists to D1 (audit trail).
    Silent on transport error — the receipt also exists in our logs."""
    try:
        requests.post(
            f"{WORKER_API_URL}/jobs/{job_id}/deletion_receipt",
            json={
                "r2_key":     receipt.r2_key,
                "deleted_at": receipt.deleted_at,
                "verified":   receipt.verified,
                "attempts":   receipt.attempts,
                "reason":     receipt.reason,
                "requestor":  receipt.requestor,
            },
            headers=AUTH_HEADERS,
            timeout=10,
        )
    except Exception as e:
        log.warning("[%s] could not POST deletion receipt: %s", job_id, e)


def delete_raw_upload(job_id: str, *, reason: str) -> None:
    """Always called after analysis (success OR failure). Raw modern DNA
    must never linger in R2 after the job lifecycle ends."""
    key = upload_key_for(job_id)
    try:
        receipt = r2_delete.delete_and_verify(
            key, reason=reason, requestor="daemon",
        )
        log.info("[%s] raw upload deleted: %s (attempts=%d, verified=%s)",
                 job_id, key, receipt.attempts, receipt.verified)
        post_deletion_receipt(job_id, receipt)
    except RuntimeError as e:
        # Delete-and-verify exhausted retries — escalate.
        log.error("[%s] FAILED to delete raw upload %s: %s. Escalate.",
                  job_id, key, e)


def poll_once() -> None:
    r = requests.get(
        f"{WORKER_API_URL}/jobs",
        params={"status": "queued"},
        headers=AUTH_HEADERS,
        timeout=10,
    )
    r.raise_for_status()
    jobs = r.json()

    for job in jobs:
        job_id = job["id"]
        log.info("[%s] picked up queued job", job_id)

        if not claim_job(job_id):
            log.warning("[%s] could not claim job, skipping", job_id)
            continue

        analysis_error: str | None = None
        try:
            run_analysis(job_id)
        except Exception as exc:
            analysis_error = str(exc)
            log.error("[%s] analysis failed: %s", job_id, exc)
        finally:
            # ALWAYS delete the raw upload, regardless of analysis outcome.
            delete_raw_upload(
                job_id,
                reason="post_analysis" if analysis_error is None else "failed_analysis",
            )

        complete_job(job_id, error=analysis_error)
        log.info("[%s] %s", job_id, "complete" if analysis_error is None else "failed")


def main() -> None:
    log.info("Kinection daemon started (polling every %ds)", POLL_INTERVAL)
    while True:
        try:
            poll_once()
        except Exception as exc:
            log.error("poll error: %s", exc)
        time.sleep(POLL_INTERVAL)


if __name__ == "__main__":
    main()
