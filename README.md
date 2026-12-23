# Kinection

Compare a personal raw-DNA file (**AncestryDNA** or **23andMe**, auto-detected) against ~23,000 ancient human genomes from the [Allen Ancient DNA Resource](https://doi.org/10.7910/DVN/FFIDCW) (AADR). The output includes:

- paternal (Y-DNA) and maternal (mtDNA) haplogroups, and ancient individuals who share them
- the closest ancient populations and individuals by genome-wide allele-sharing distance
- a 6-source ancient admixture estimate (WHG / EHG / EEF / Steppe / Levant_N / Iran_N) with bootstrap CIs
- Y and mtDNA TMRCA estimates against the closest lineage matches
- PCA coordinates among high-coverage ancient samples

There are two ways to run it:

| | Where it runs | What leaves your machine |
|---|---|---|
| **Local** — `scripts/run_local.py` | your machine | nothing (AADR is only *read* from R2 if you have no local copy) |
| **Web** — [kinection.pages.dev](https://kinection.pages.dev) | browser → Cloudflare → compute daemon | the raw file, transiently: uploaded straight to R2 and deleted with a verified receipt after analysis (24 h at most). Only `report.json` + `map_data.geojson` persist, readable only with the job's private link. See [Privacy](#privacy). |

## Status

| Area | State |
|---|---|
| Analysis pipeline (6 steps) | ✅ complete |
| Reference dataset | AADR **v66** in R2 (23,250 individuals × 1,233,013 SNPs) |
| Input formats | AncestryDNA, 23andMe |
| Cloudflare backend (Worker API, R2, D1, KV) | ✅ deployed |
| Web frontend (React SPA on Pages) | ✅ deployed, [kinection.pages.dev](https://kinection.pages.dev): admixture, lineages, matches, map, PCA |
| Security hardening | per-job access tokens, CORS allow-list, rate limiting, security headers + CSP, daily reaper ([SECURITY.md](docs/SECURITY.md)) |
| Compute | daemon (`scripts/daemon.py`) on an operator machine |

Before a public launch, two policy decisions remain: a retention period for reports, and a user-facing privacy notice ([SECURITY.md O6/O7](docs/SECURITY.md#open-work--needs-a-policy-decision-before-public-launch)). The roadmap is in [docs/WORKPLAN.md](docs/WORKPLAN.md#immediate-next-action).

## Setup

```bash
python3 -m venv venv
venv/bin/pip install -r requirements.txt
git config core.hooksPath .githooks     # pre-commit guard against committing DNA/secrets
cp .env.example .env                    # R2 credentials (+ Worker URL/API key for the daemon)
```

Run the tests with `venv/bin/python -m pytest`. CI (`.github/workflows/ci.yml`) runs the tests, type-checks the Worker, builds the frontend, and fails if anything under `data/` or `output/` is ever tracked.

## Run an analysis locally

```bash
venv/bin/python scripts/run_local.py --dna /path/to/raw-dna.txt --label myname
```

This runs all six steps and writes:

- `output/report_myname.md`: a combined, human-readable report
- `output/step1_6_myname/report.json`: the same structured report the web app renders
- `output/<step>_myname/`: per-step outputs (all gitignored)

The AADR reference comes from `data/input_data/` if a complete, non-empty copy is there. Otherwise it is streamed read-only from R2, which needs the R2 credentials in `.env`. The small metadata files are cached in `data/cache/aadr/<version>/` after the first run, and the 7 GB `.geno` is streamed with HTTP range requests and never downloaded. Nothing is written to Cloudflare.

## Pipeline

| Step | Script | Does |
|---|---|---|
| 1.1 | `step1_parse_harmonise.py` | parse the raw file, intersect with the AADR SNP panel, strand-align, drop palindromic SNPs |
| 1.2 | `step2_haplogroup.py` | call Y + mtDNA haplogroups; find ancient haplogroup matches; Y/MT allele-sharing distance |
| 1.3 | `step3_similarity_pca.py` | genome-wide allele-sharing distance to every ancient sample; population ranking; PCA |
| 1.4 | `step1_4_tmrca.py` | Y + mtDNA TMRCA against the top lineage matches |
| 1.5 | `step1_5_admixture.py` | constrained-NNLS admixture with chromosome block bootstrap |
| 1.6 | `step1_6_synthesis.py` | `report.json` + `map_data.geojson` |

[docs/SCIENCE.md](docs/SCIENCE.md) explains each step in plain English. The steps share `scripts/utils/pipeline.py` (configuration, logging, AADR access) and are configured by environment variables documented at the top of that file.

## Deploying the web stack

Assumes a Cloudflare account with R2 enabled. The Worker and frontend have their own `package.json`, so run `npm install` in each.

```bash
# One-time Cloudflare resources
npx wrangler login
npx wrangler d1 create kinection
npx wrangler kv namespace create MARKER_CACHE
npx wrangler r2 bucket create kinection

# Worker API (workers/api/)
cd workers/api
npm install
npx wrangler d1 execute kinection --file=src/schema.sql --remote   # base schema
npx wrangler d1 migrations apply kinection --remote                # later changes (migrations/)
npx wrangler secret put COMPUTE_API_KEY        # random 32-byte hex; also goes in .env
npx wrangler secret put R2_ACCOUNT_ID           # + R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY
npx wrangler deploy
cd ../..

# Frontend (frontend/) — see frontend/README.md. VITE_API_BASE_URL is baked in at
# build time; the CSP in the generated _headers follows it automatically.

# Reference dataset → R2 (~7 GB; TGENO releases are converted automatically,
# which needs ~15 GB free in --workdir)
venv/bin/python scripts/update_aadr.py

# Compute daemon: polls the Worker, runs queued jobs, keep it running
venv/bin/python scripts/daemon.py
```

## Project layout

```
.
├── scripts/                       Python analysis pipeline + operations
│   ├── step1_parse_harmonise.py     step 1.1 ┐
│   ├── step2_haplogroup.py          step 1.2 │
│   ├── step3_similarity_pca.py      step 1.3 │ run in this order by
│   ├── step1_4_tmrca.py             step 1.4 │ run_local.py / daemon.py
│   ├── step1_5_admixture.py         step 1.5 │
│   ├── step1_6_synthesis.py         step 1.6 ┘
│   ├── run_local.py                 local, no-cloud-writes runner
│   ├── daemon.py                    polls the Worker, runs jobs, deletes uploads
│   ├── reaper.py                    manual upload sweep (the Worker cron does this daily)
│   ├── update_aadr.py               syncs the AADR release into R2
│   ├── convert_tgeno_to_packed.py   AADR tgeno → SNP-major packed .geno
│   ├── download_v62_local.py        optional offline copy of AADR v62
│   ├── utils/                       pipeline plumbing, parsers, R2 + GENO readers
│   └── data/                        Y-DNA / mtDNA marker databases, rCRS
├── tests/                         pytest suite (synthetic fixtures only)
├── workers/api/                   Cloudflare Worker (TypeScript), D1 schema + migrations
├── frontend/                      React + TS SPA (Cloudflare Pages)
├── docs/
│   ├── ARCHITECTURE.md              components, data flow, where things run
│   ├── SCIENCE.md                   what each step computes, in plain English
│   ├── SECURITY.md                  threat model, fixed / accepted / open items
│   ├── WORKPLAN.md                  roadmap and prioritised next actions
│   ├── decisions/                   Architecture Decision Records (ADRs)
│   └── archive/                     superseded point-in-time notes
├── data/                          (gitignored) raw DNA, AADR cache, personal exports
├── output/                        (gitignored) analysis results
├── requirements.txt
└── .env.example                   copy to .env
```

## Privacy

- **Local runs** read the raw file from your disk and upload nothing.
- **Web uploads** go from the browser **directly to per-job R2 storage** through a short-lived presigned URL, so the file never passes through the Worker and no genotype is ever logged. The daemon downloads the file, analyses it, and then **deletes it from R2 with a verified deletion receipt** stored in D1. A daily reaper deletes anything left after 24 h. Intermediates that contain per-SNP genotypes stay on the compute machine and are deleted after the job. Only `report.json` and `map_data.geojson` persist, readable only with the job's access token. The token lives in the link's `#` fragment, which browsers never send to servers.

See [docs/SECURITY.md](docs/SECURITY.md) for the full model and the open items to close before any public launch.

## License

Personal research project. No license granted for redistribution; ask first.
