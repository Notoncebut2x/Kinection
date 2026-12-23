# Kinection — Security Review

*Last updated: 2026-05-17*

This document records the security review of the Kinection platform, distinguishing what has been **fixed**, what is **acceptable for current single-user use**, and what is **open work blocking public deployment**.

For the architecture this review applies to, see [`ARCHITECTURE.md`](ARCHITECTURE.md).

---

## Threat model

The data being protected is **personal genetic data** — fundamentally non-rotatable. A leak is permanent. The threats we worry about, in priority order:

1. Accidental commit of raw DNA files or derived genetic outputs to a public repository.
2. Leakage of cloud credentials (R2, Worker secrets) granting attacker write access to the dataset or read access to other users' outputs.
3. Unauthorized access to *other users'* result files via guessable job IDs or open endpoints.
4. Pipeline scripts being tricked into uploading raw DNA to the cloud.
5. Denial-of-service or quota exhaustion of cloud resources.

---

## Fixed — completed during the review

### 1. Raw DNA never leaves the user's machine

**Status:** Enforced in code and config.

- `r2_client.py` exposes no `upload_key()` helper for raw DNA. The only R2 keys defined are dataset paths and per-job *output* paths.
- The Worker API has no route that *receives* raw file bytes. The browser uploads directly to per-job R2 storage via a short-lived presigned PUT URL (minted by `POST /uploads/url`), so the raw file never traverses the Worker; the daemon downloads it, analyses it, and deletes it with a verified receipt.
- The pipeline scripts read the modern file only from the `MODERN_DNA` path (set by `run_local.py --dna` locally, or by the daemon after downloading the per-job upload to a generic `modern_individual.txt`). There is **no default/bundled DNA file** — the scripts error out if `MODERN_DNA` is unset, so they never silently analyse anyone else's DNA.
- `.gitignore` covers all of `data/` (raw inputs, AADR cache, personal exports) and `output/` (derived data).

### 2. Personal genetic data purged from git history

**Status:** Removed.

A historical accident had committed the `output/` directory — containing encoded genotype arrays, haplogroup reports, and pairwise genetic distances for two real individuals — to the public GitHub repository. The directory was removed from current state, **and from all historical commits** via `git filter-branch`, and force-pushed. The `output/` path is now in `.gitignore`.

### 3. Exposed credentials rotated

**Status:** Rotated.

R2 access keys and `COMPUTE_API_KEY` were exposed in a shared chat session during initial setup. All affected credentials were destroyed and reissued:
- Old R2 API token deleted, new one generated with `Object Read & Write` scoped to the `kinection` bucket.
- `COMPUTE_API_KEY` re-generated via `openssl rand -hex 32` and updated on both the Worker (via `wrangler secret put`) and in `.env`.

### 4. `.env` files cannot be committed

**Status:** Enforced in `.gitignore`.

`.env`, `.env.local`, and `.dev.vars` are all listed. The template `.env.example` is the only env-pattern file in version control.

### 5. Wrangler local state excluded

**Status:** Enforced.

`.wrangler/` directories — which contain local D1 mirrors and could include test data — are gitignored.

### 6. Per-SNP genotypes no longer published to R2 (2026-12, ADR-0018)

**Status:** Fixed and deployed 2026-12-23.

Before this fix, daemon runs uploaded every step's intermediates to `outputs/<job>/`, including `snp_overlap.tsv` (the user's alleles at ~400k SNPs) and the encoded genotype array. They were never deleted, and `GET /jobs/:id/results/:filename` served any file under that prefix to anyone holding the job UUID. Now:

- The daemon runs all steps with `LOCAL_OUTPUTS=1`. Only `report.json` and `map_data.geojson` are uploaded, and the local per-job output dirs are deleted afterwards.
- The Worker serves only `report.json` and `map_data.geojson`; any other filename returns 404.
- **Done 2026-12-23:** Worker redeployed, and the one-time R2 cleanup deleted 89 pre-existing intermediates (including `snp_overlap.tsv` and encoded genotype arrays) across 6 jobs. Only `report.json` and `map_data.geojson` remain under `outputs/`.

---

## Acceptable for current state — single-user, pre-public

These are documented as conscious trade-offs:

### Jobs are anonymous

There are no user accounts: whoever holds a job's access token can see and delete it. That is the intended model, since a link equals access. Accounts (the `users`/`auth_identities` tables in ADR 0015) would be needed for "my reports" across devices.

### Daemon stores credentials in `.env`

Standard practice. For a hosted deployment you'd want a secrets manager. For local development this is fine.

---

## Closed in the 2026-12 hardening pass

| Item | What shipped |
|---|---|
| O1. Authenticate job access | `POST /uploads/url` returns a one-time **job access token** (256-bit random; only its SHA-256 is stored in D1). `GET /jobs/:id`, `GET /jobs/:id/results/*`, `POST /jobs/:id/upload-complete` and `DELETE /jobs/:id/upload` require it (`X-Job-Token`) or the daemon key; a wrong or missing token gets the same 404 as an unknown job. The frontend keeps it in the URL fragment (`#t=…`, never sent to servers) and in localStorage. Jobs created before the migration have no token and stay readable by UUID. |
| O2. Rate limiting | `POST /uploads/url` is limited to 10 per client IP per hour (keyed hash of `CF-Connecting-IP`, stored in `audit_log`), returning 429. The unauthenticated legacy `POST /jobs` route was removed. |
| O3. CORS | Allow-list from the `ALLOWED_ORIGINS` var (`kinection.pages.dev`, `localhost:5173`) instead of `*`. |
| O4. Security headers | Worker: HSTS, `nosniff`, `Referrer-Policy: no-referrer`, `X-Frame-Options: DENY`, `Cache-Control: no-store` on every response. Frontend: CSP and the same headers in a generated `_headers` (see `frontend/vite.config.ts`). |
| O5. Input validation | `PATCH /jobs/:id/status` accepts only `processing/complete/failed`, and only as legal transitions (queued→processing, processing→complete/failed), so job claiming is atomic and user aborts are never overwritten. Upload requests validate size, format, label and sha256. Upload size is re-checked against the real R2 object on upload-complete, and oversize files are deleted. |
| Reaper | Runs daily as a Worker Cron Trigger (`runReaper`): deletes raw uploads older than 24 h (with receipts), removes orphaned `uploads/` objects, and fails jobs stuck in `processing` for over 6 h. |
| O8. Dependency hygiene | `requirements.txt`; CI runs `pip-audit` and `npm audit`; Dependabot covers pip, both npm packages and Actions. |
| O9. Pre-commit hook | `.githooks/pre-commit`, plus a CI job that fails if anything under `data/` or `output/` is tracked. |

## Open work — needs a policy decision before public launch

### O6. Retention policy

Decide how long job rows (D1) and `report.json` / `map_data.geojson` (R2) are kept. The Worker reaper is the place to enforce it (one more sweep keyed on `jobs.completed_at`). This is a product and legal decision rather than an engineering one, so it is not implemented.

### O7. User-facing privacy notice

A notice covering what is collected (the raw file, held transiently; derived reports), where it lives (Cloudflare R2/D1), how long it is kept (O6), and how to delete it (the "Delete my upload" button deletes the raw file now; report deletion would follow from O6). GDPR-grade wording should be reviewed by someone qualified.

---

## Operational practices

These aren't code changes — they are process habits to maintain.

| Practice | Detail |
|---|---|
| **Credentials in chat** | Never paste real keys into a Claude session, shared terminal, or PR. The moment a secret is visible to anyone other than the system that needs it, it must be rotated. |
| **R2 token scope** | Always create R2 API tokens with **Object Read & Write** scoped to the `kinection` bucket. Never use account-wide tokens. |
| **Secret rotation cadence** | Rotate `COMPUTE_API_KEY` annually as a matter of hygiene, even without a known compromise. |
| **Local backups** | The user's DNA file should have a local backup. R2 has no copy and never will. |
| **Read access to D1** | `wrangler d1 execute --remote` is the only way to query the prod database. Don't grant additional collaborators access unless they need it. |

---

## Incident-response checklist

If a credential is suspected leaked:

1. **R2 token compromise** — Cloudflare dashboard → R2 → Manage R2 API Tokens → delete the token. Create a new one. Update `.env` on the daemon machine.
2. **`COMPUTE_API_KEY` compromise** — `openssl rand -hex 32` → `wrangler secret put COMPUTE_API_KEY --name kinection-api` → update `.env`.
3. **Cloudflare account compromise** — Reset password, revoke all API tokens, audit Worker deploy history (`wrangler deployments list`), rotate D1 (export → recreate database → reimport).
4. **DNA file leak** — There is no remediation. Acknowledge to the affected individual.
