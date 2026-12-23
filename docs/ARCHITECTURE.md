# Kinection — Technical Architecture

*Last updated: 2026-05-17*

This document describes how Kinection is built end-to-end: the components, what runs where, how data flows, and why the system is shaped this way.

For the rationale behind individual design choices, see [`docs/decisions/`](decisions/).
For an introduction to the *science* the system performs, see [`SCIENCE.md`](SCIENCE.md).

---

## 1. System Overview

Kinection compares a user's raw consumer DNA file (AncestryDNA or 23andMe) against the Allen Ancient DNA Resource (AADR) — ~23,000 ancient genomes in v66 — and produces a report describing how the user's DNA relates to those ancient populations.

```
 ┌────────────────────┐  POST /uploads/url, GET /jobs/:id,  ┌──────────────────────────────┐
 │ Browser            │  GET /jobs/:id/results/*            │ Cloudflare                   │
 │ kinection.pages.dev├────────────────────────────────────►│  Worker API ──► D1 (jobs,    │
 │ (React SPA)        │  X-Job-Token                        │      │          receipts,    │
 │                    │                                     │      │          audit_log)   │
 │                    │  PUT raw file (presigned URL)       │      ▼                       │
 │                    ├────────────────────────────────────►│  R2: uploads/<id>/raw.txt    │
 └────────────────────┘                                     │      dataset/v66/… (AADR)    │
                                                            │      outputs/<id>/report.json│
                                                            │  Cron: daily reaper          │
                                                            └──────────────▲───────────────┘
                                                                           │ poll jobs (Bearer),
                                                                           │ fetch upload, stream
 ┌──────────────────────────────────────────────────┐                      │ AADR, publish report,
 │ Compute host (operator's machine)                │                      │ delete upload
 │  scripts/daemon.py → steps 1.1 … 1.6             ├──────────────────────┘
 │  intermediates + AADR metadata cache stay local  │
 └──────────────────────────────────────────────────┘
```

The raw file exists in the cloud only between the browser's upload and the daemon's verified delete (or the reaper's, 24 h at most). Intermediates containing per-SNP genotypes never leave the compute host. The only persistent per-job artefacts are `report.json` and `map_data.geojson`, readable only with the job's access token.

---

## 2. Components

### 2.1 Worker API — Cloudflare Workers (TypeScript)

**Path:** `workers/api/src/index.ts`
**Deployment:** `wrangler deploy` → `https://kinection-api.<subdomain>.workers.dev`

A stateless HTTP API at the edge. It is the only public-facing component.

| Method | Path | Auth | Caller | Purpose |
|---|---|---|---|---|
| `GET` | `/dataset/version` | — | Web client | Current AADR version (KV-cached) |
| `POST` | `/uploads/url` | — (rate-limited per IP) | Web client | Create a job; returns a presigned R2 PUT URL and the job's **access token** (shown once) |
| `POST` | `/jobs/:id/upload-complete` | job token | Web client | Verify the upload landed (and its size), `uploading` → `queued` |
| `GET` | `/jobs/:id` | job token or Bearer | Web client | Read job status |
| `GET` | `/jobs/:id/results/report.json`, `…/map_data.geojson` | job token or Bearer | Web client | The only two result files served |
| `DELETE` | `/jobs/:id/upload` | job token | Web client | Delete the raw upload now (with receipt) and abort the job |
| `GET` | `/jobs?status=queued` | Bearer | Daemon | Poll for pending jobs |
| `PATCH` | `/jobs/:id/status` | Bearer | Daemon | Legal transitions only: queued→processing (atomic claim), processing→complete/failed |
| `POST` | `/jobs/:id/deletion_receipt` | Bearer | Daemon | Record a verified raw-file deletion |

Every response carries security headers, and CORS is limited to `ALLOWED_ORIGINS`. A **Cron Trigger** runs `runReaper` daily. It deletes raw uploads older than 24 h (with receipts), removes orphaned `uploads/` objects, and fails jobs stuck in `processing` for over 6 h. Job tokens are 256-bit random values; D1 stores only their SHA-256 ([ADR-0019](decisions/0019-job-access-tokens.md)).

Bindings (declared in `wrangler.toml`):

- `env.R2` — `kinection` R2 bucket
- `env.DB` — `kinection` D1 database
- `env.MARKER_CACHE` — KV namespace (reserved; not yet used)
- `env.COMPUTE_API_KEY` — shared secret for daemon authentication (set via `wrangler secret put`)
- `env.ALLOWED_ORIGINS` — CORS allow-list (`[vars]`)
- D1 changes after the base `schema.sql` live in `workers/api/migrations/` (`wrangler d1 migrations apply kinection --remote`)

### 2.2 D1 — Job state (SQLite at the edge)

**Schema:** `workers/api/src/schema.sql`

```sql
CREATE TABLE jobs (
  id         TEXT PRIMARY KEY,                    -- crypto.randomUUID()
  status     TEXT NOT NULL DEFAULT 'queued',     -- queued | processing | complete | failed
  created_at INTEGER NOT NULL,                    -- unix ms
  updated_at INTEGER NOT NULL,
  error      TEXT
);
CREATE INDEX idx_jobs_status ON jobs(status);
```

D1 only stores job *state*, never genetic content. Job IDs are unguessable UUIDv4 strings.

### 2.3 R2 — Object storage

**Bucket:** `kinection`
**Key layout:**

```
dataset/v66/v66.1240K.aadr.PUB.geno        ← AADR reference (~7 GB)
dataset/v66/v66.1240K.aadr.PUB.ind         ← individual list
dataset/v66/v66.1240K.aadr.PUB.snp         ← SNP positions
dataset/v66/v66.1240K.aadr.PUB.anno        ← annotation
dataset/current_version.json               ← which AADR version is current

outputs/<job-id>/report.json               ← step 1.6, served to the frontend
outputs/<job-id>/map_data.geojson          ← step 1.6, served to the frontend

uploads/<job-id>/raw.txt                   ← transient: deleted (with receipt) after analysis
```

Only the two final report files are published per job. Intermediates (`snp_overlap.tsv`, encoded genotypes, distance tables) stay on the compute machine and are deleted after the job; the Worker serves only `report.json` and `map_data.geojson` ([ADR-0018](decisions/0018-pipeline-efficiency-and-intermediate-privacy.md)). The small AADR metadata files are cached on the compute machine under `data/cache/aadr/<version>/`; the `.geno` is always streamed with range requests.

R2 was chosen for two reasons: zero egress fees (the AADR `.geno` file is read repeatedly via HTTP range requests) and S3-compatible boto3 access from Python. See [ADR-0011](decisions/0011-cloudflare-r2-geno-storage.md).

**What R2 stores only transiently:** the user's raw DNA file (`uploads/<id>/raw.txt`), between the browser's presigned PUT and the daemon's verified delete. Local-only runs (`run_local.py`) never upload it at all.

### 2.4a Local-only runner — Python (`scripts/run_local.py`)

A one-shot CLI for running the entire pipeline on a single individual without any Cloudflare *writes*. It:

- Uses a complete, non-empty local AADR copy in `data/input_data/` if there is one; otherwise streams it read-only from R2
- Sets `LOCAL_OUTPUTS=1` so no step ever uploads anything
- Sets `MODERN_DNA=<path>` so any DNA file can be analysed without renaming
- Runs all six steps and combines their reports into `output/report_<label>.md` (plus the same `report.json` the web app shows, in `output/step1_6_<label>/`)

This is the right tool for personal analysis, ad-hoc experiments, and anything that should not touch the cloud. The daemon below is the production multi-user path.

### 2.4 Compute daemon — Python (`scripts/daemon.py`)

A long-running process on the operator's machine. Polls the Worker API every `POLL_INTERVAL` seconds, claims queued jobs, runs the six-step pipeline, publishes the report, deletes the raw upload, and reports back.

```
loop {
  jobs ← GET /jobs?status=queued
  for job in jobs:
    PATCH /jobs/{job.id}/status {status: processing}
    try:
      download uploads/{id}/raw.txt → temp file (MODERN_DNA)
      run steps 1.1 … 1.6 (env: JOB_ID, USE_R2=1, LOCAL_OUTPUTS=1, PUBLISH_REPORT=1)
      PATCH /jobs/{job.id}/status {status: complete}
    except:
      PATCH /jobs/{job.id}/status {status: failed, error: ...}
    finally:
      delete raw temp file + local per-job outputs
      delete uploads/{id}/raw.txt from R2, verify, POST deletion receipt
  sleep POLL_INTERVAL
}
```

The daemon is the *only* component that reads the user's DNA file.

### 2.5 Analysis pipeline — Python (`scripts/step*.py`)

Six sequential steps, run as subprocesses in this order: 1.1 → 1.2 → 1.3 → 1.4 → 1.5 → 1.6 (the order lives in `utils/pipeline.STEPS`). Steps 1.1 and 1.2 read the modern DNA file (`MODERN_DNA`). Every step reads the AADR reference (local disk or R2) and writes to `output/<step>_<OUTPUT_LABEL>/`; later steps read earlier steps' outputs from there. Only step 1.6's `report.json` + `map_data.geojson` are uploaded (daemon only).

| Step | Script | Inputs | Outputs |
|---|---|---|---|
| 1.1 | `step1_parse_harmonise.py` | modern DNA (AncestryDNA/23andMe, auto-detected) + AADR refs | SNP overlap, encoded modern genotypes |
| 1.2 | `step2_haplogroup.py` | step 1 outputs + Y/mtDNA marker DBs | Y-DNA + mtDNA haplogroup, haplogroup matches |
| 1.3 | `step3_similarity_pca.py` | step 1 outputs + AADR GENO | Pairwise ASD, population ranking, PCA |
| 1.4 | `step1_4_tmrca.py` | haplogroup matches + AADR GENO | Y + mtDNA TMRCA estimates |
| 1.5 | `step1_5_admixture.py` | step 1 outputs + AADR GENO | Admixture proportions (WHG/EHG/EEF/Steppe/Levant_N/Iran_N) + 95% CIs |
| 1.6 | `step1_6_synthesis.py` | all prior outputs | `report.json` + `map_data.geojson` (→ R2, served to the frontend) |

Shared `scripts/utils/`:
- `pipeline.py` — what every step shares: env flags, logging + genotype redaction, AADR access (`reference_paths`, `open_geno`), the `snp_overlap.tsv` loader, step order, output publishing
- `parsers.py` — modern DNA (AncestryDNA + 23andMe, `parse_modern_dna` auto-detect), EIGENSTRAT `.ind`, AADR `.anno` (substring-matched, robust to header drift), `GenoFile` (local mmap) and the shared vectorised PACKGENO unpacker
- `r2_client.py` — boto3 R2 access (one cached client per process), dataset-version manifest, AADR metadata cache (`cached_dataset_file`)
- `r2_geno.py` — `R2GenoFile`: reads PACKGENO SNP rows via HTTP range requests, no full download
- `r2_delete.py` — delete-and-verify with deletion receipts; `log_redact.py` — genotype redaction filter; `mt_fasta.py` — AADR mt FASTA reader (step 1.4)

> **Geno format note (ADR 0017):** AADR v66 ships the geno in the transposed `tgeno` layout, which is converted once to standard SNP-major PACKEDANCESTRYMAP for R2 (`convert_tgeno_to_packed.py`). The readers decode it MSB-first with a `max(48, ⌈n_indiv/4⌉)`-byte header — corrected from an earlier wrong assumption that silently misread autosomal data.

### 2.6 AADR updater — Python (`scripts/update_aadr.py`)

Standalone tool. Queries the Harvard Dataverse API for the latest AADR release, streams new files directly from Dataverse into R2 (no local disk), and writes the `dataset/current_version.json` manifest that `r2_client.py` reads at runtime. Idempotent — safe to run regularly. **Known gap:** it does not yet convert a `tgeno`-format `.geno` (AADR v66+) to standard packed format; run `convert_tgeno_to_packed.py` and re-upload by hand (ADR 0017).

```bash
python scripts/update_aadr.py --check   # report status, no upload
python scripts/update_aadr.py           # upload if newer
python scripts/update_aadr.py --force   # re-upload regardless
```

### 2.7 Frontend — React + TypeScript SPA (`frontend/`, Cloudflare Pages)

Vite + React + TS single-page app (Tailwind + shadcn-style components), deployed to Cloudflare Pages at **kinection.pages.dev**. Three routes: upload (mints presigned URL → PUTs to R2 → `upload-complete`), status (polls `GET /jobs/:id`), and report (fetches `report.json` + `map_data.geojson`, renders haplogroup badges, admixture chart, TMRCA/match tables). The report also includes a Leaflet map of match locations (from `map_data.geojson`) and a PCA scatter of the user projected among high-coverage ancient samples (from `report.json` `pca`). The job access token travels in the URL fragment (`#t=…`) and localStorage. `VITE_API_BASE_URL` is baked in at build time. Security headers and the CSP are emitted at build time as `_headers` (see `vite.config.ts`).

---

## 3. Data Flow — End-to-End

### 3.1 The happy path (one analysis run)

```
1. Frontend (kinection.pages.dev) → POST /uploads/url {label, format, sha256, size_bytes}
   Worker → INSERT jobs (status='uploading') + uploads row; mints a short-lived
            presigned R2 PUT URL for uploads/<id>/raw.txt
   Worker → 201 {job_id, upload_url, ...}

2. Browser PUTs the raw file DIRECTLY to R2 via the presigned URL
   (never traverses the Worker), then POST /jobs/{id}/upload-complete
   Worker → verifies the object exists, flips status 'uploading' → 'queued'

3. Frontend polls GET /jobs/{id} every 3s

4. Daemon (local) polls GET /jobs?status=queued (Bearer auth)
   → PATCH /jobs/{id}/status {status: 'processing'}

5. Daemon downloads uploads/<id>/raw.txt from R2 → sets MODERN_DNA, then runs
   steps 1.1 → 1.2 → 1.3 → 1.4 → 1.5 → 1.6:
   - reads the modern file (auto-detects AncestryDNA vs 23andMe)
   - reads AADR .ind/.snp/.anno from the local cache (fetched from R2 once per
     AADR version) + streams .geno via range reads
   - intermediates stay on local disk; step 1.6 uploads report.json +
     map_data.geojson → R2 outputs/<id>/; local per-job outputs are then removed

6. Daemon → deletes uploads/<id>/raw.txt from R2, verifies HeadObject 404,
   POSTs a deletion receipt (persisted to D1)
   → PATCH /jobs/{id}/status {status: 'complete'}

7. Frontend GET /jobs/{id} → 'complete'
   → GET /jobs/{id}/results/report.json  (Worker streams from R2 outputs/<id>/)
   → renders the report
```

### 3.2 The raw-DNA boundary

There are two entry paths with different raw-file handling:

| Path | Raw file location | Notes |
|---|---|---|
| **Local run** (`run_local.py`) | Local disk only | Never uploaded anywhere. |
| **Web upload** | R2 `uploads/<id>/raw.txt`, **transient** | Uploaded browser→R2 via presigned PUT (never traverses the Worker); deleted after analysis with a verified receipt (Step 5.1.1). |

In **neither** path does the raw file traverse or persist on the Worker/edge: the Worker has no route that receives file bytes (only mints a presigned URL), logs are genotype-redacted, and `.gitignore` excludes `data/input_data/` and `output/`. In the web path the only persisted genetic data are the *derived* outputs under an opaque job UUID; the raw upload is deleted and receipted. See [`SECURITY.md`](SECURITY.md) Step 5.1.1 for the full modern-DNA lifecycle.

---

## 4. Why the system is shaped this way

**Why a daemon instead of running compute in Workers?**
The pipeline uses NumPy/SciPy and reads ~7 GB of binary data via random-access HTTP range requests. Workers' Python runtime (Pyodide) can't run NumPy and has CPU/memory limits unsuitable for this workload. More importantly, the daemon must run *where the DNA file is*, which is on the user's machine.

**Why poll instead of a queue?**
A Cloudflare Queue with a consumer Worker would need to call back into the daemon — but the daemon sits behind NAT on a laptop, with no inbound address. Poll-based pull is the cleanest match.

**Why R2 over S3?**
Zero egress fees. The `.geno` file is read repeatedly via byte-range requests during PCA and ASD computation; on S3 that would be expensive. R2 is also S3-compatible so boto3 works unchanged.

**Why pseudo-haploidisation in ASD?**
The AADR data is pseudo-haploid (one allele per ancient individual due to ancient DNA degradation), while consumer arrays are diploid. The modern sample is compared as if pseudo-haploid. The expected contribution of a het site is exactly 0.5, which step 1.3 computes in closed form rather than by random draws. See [ADR-0003](decisions/0003-pseudo-haploidisation-strategy.md) and [ADR-0018](decisions/0018-pipeline-efficiency-and-intermediate-privacy.md).

**Why exclude palindromic SNPs?**
A/T and C/G SNPs are ambiguous under strand flips, which are common between SNP arrays. Excluding them prevents subtle systematic errors. See [ADR-0005](decisions/0005-palindromic-snp-exclusion.md).

---

## 5. Security boundaries

| Boundary | Mechanism |
|---|---|
| Public web → Worker | HTTPS, CORS-permissive while in dev; will be locked down to frontend origin |
| Daemon → Worker (privileged routes) | `Authorization: Bearer <COMPUTE_API_KEY>` |
| Daemon → R2 | boto3 with R2 API token credentials (Object Read & Write on `kinection`) |
| Worker → R2/D1/KV | Cloudflare bindings (no over-the-wire credentials) |
| Job IDs | UUIDv4, unguessable; act as a capability for result fetch |
| User's DNA file | Never leaves local disk; not represented in any cloud key |

Outstanding security work is tracked in [`SECURITY.md`](SECURITY.md).

---

## 6. Deployment

A first-time setup looks like this:

```bash
# Cloudflare resources (one-time)
wrangler login
wrangler d1 create kinection
wrangler kv namespace create MARKER_CACHE
wrangler queues create analysis-jobs           # currently unused, will deprecate
wrangler r2 bucket create kinection

# Apply schema (remote)
cd workers/api && wrangler d1 execute kinection --file=src/schema.sql --remote

# Set the shared secret
wrangler secret put COMPUTE_API_KEY --name kinection-api

# Deploy the Worker
wrangler deploy --name kinection-api

# Local setup
cd ../..
python3 -m venv venv && source venv/bin/activate
pip install boto3 requests python-dotenv

# Fill out .env (see .env.example)
cp .env.example .env

# Upload the AADR dataset (one-time, ~7 GB)
python scripts/update_aadr.py

# Run the daemon
python scripts/daemon.py
```

See [README.md](../README.md) for the user-facing version.

---

## 7. Outstanding architecture work

These are known to be incomplete or under-built:

- **Daemon parallelism** — the daemon processes one job at a time. Fine for personal use; needs revisiting for multi-user beta.
- **Report retention** — raw uploads are reaped after 24 h, but job rows and reports are kept indefinitely until a retention period is chosen (SECURITY.md O6); the reaper is where it would be enforced.
- **Extending KV use** — currently only the version manifest is KV-cached. Y-DNA and mtDNA marker JSONs could also be cached if/when the daemon stops bundling them locally.
