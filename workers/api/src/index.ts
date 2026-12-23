import { AwsClient } from "aws4fetch";

export interface Env {
  R2: R2Bucket;
  DB: D1Database;
  MARKER_CACHE: KVNamespace;
  COMPUTE_API_KEY: string;

  // R2 S3-compatible credentials, used to mint presigned PUT URLs so the
  // browser uploads directly to R2 (the raw DNA file never traverses the
  // Worker). See ADR 0015 / Step 5.1.1.
  R2_ACCOUNT_ID: string;
  R2_ACCESS_KEY_ID: string;
  R2_SECRET_ACCESS_KEY: string;
  R2_BUCKET_NAME: string;

  // Comma-separated browser origins allowed by CORS (wrangler.toml [vars]).
  ALLOWED_ORIGINS: string;
}

interface JobRow {
  id: string;
  user_id: string | null;
  status: string;
  label: string | null;
  aadr_version: string | null;
  created_at: number;
  updated_at: number;
  started_at: number | null;
  completed_at: number | null;
  error: string | null;
  access_token_hash?: string | null;
}

// Columns safe to return to clients (never access_token_hash).
const JOB_COLUMNS =
  "id, user_id, status, label, aadr_version, created_at, updated_at, started_at, completed_at, error";

const UPLOAD_URL_TTL_SECONDS = 15 * 60; // 15 min — ADR 0015 / Step 5.1.1
const MAX_UPLOAD_BYTES = 50 * 1024 * 1024; // 50 MB cap for consumer DNA files
const MAX_LABEL_LENGTH = 100;
const ALLOWED_FORMATS = new Set(["auto", "txt", "ancestrydna", "23andme", "unknown"]);
const UPLOADS_PER_IP_PER_HOUR = 10;
const DAEMON_STATUSES = new Set(["processing", "complete", "failed"]);

// Reaper (scheduled handler) thresholds.
const REAPER_UPLOAD_MAX_AGE_SECONDS = 24 * 3600;   // raw uploads older than this are swept
const REAPER_PROCESSING_MAX_AGE_SECONDS = 6 * 3600; // 'processing' longer than this = stuck
const REAPER_BATCH = 100;

// ---------------------------------------------------------------------------
// Response helpers: CORS allow-list + security headers on every response
// ---------------------------------------------------------------------------

const SECURITY_HEADERS: Record<string, string> = {
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
  "Strict-Transport-Security": "max-age=31536000; includeSubDomains",
  "X-Frame-Options": "DENY",
  "Cache-Control": "no-store",
};

function corsHeaders(request: Request, env: Env): Record<string, string> {
  const origin = request.headers.get("Origin");
  const allowed = (env.ALLOWED_ORIGINS ?? "")
    .split(",")
    .map((o) => o.trim())
    .filter(Boolean);
  const h: Record<string, string> = {
    "Access-Control-Allow-Methods": "GET, POST, PATCH, DELETE, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Job-Token",
    "Access-Control-Max-Age": "86400",
    Vary: "Origin",
  };
  if (origin && allowed.includes(origin)) h["Access-Control-Allow-Origin"] = origin;
  return h;
}

/** Apply CORS + security headers to a finished response. */
function finalize(response: Response, request: Request, env: Env): Response {
  const out = new Response(response.body, response);
  for (const [k, v] of Object.entries({ ...SECURITY_HEADERS, ...corsHeaders(request, env) })) {
    if (k === "Cache-Control" && out.headers.has(k)) continue;
    out.headers.set(k, v);
  }
  return out;
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function err(message: string, status: number): Response {
  return json({ error: message }, status);
}

function isAuthorized(request: Request, env: Env): boolean {
  return request.headers.get("Authorization") === `Bearer ${env.COMPUTE_API_KEY}`;
}

async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function randomToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/**
 * Job-scoped access: the compute daemon (Bearer COMPUTE_API_KEY) or the
 * holder of the job's access token (X-Job-Token, issued once by
 * POST /uploads/url and stored only as a SHA-256 hash). Jobs created
 * before tokens existed (access_token_hash IS NULL) stay readable by UUID.
 * Returns the job row, or an error Response.
 */
async function authorizeJob(
  request: Request,
  env: Env,
  jobId: string
): Promise<JobRow | Response> {
  const job = await env.DB.prepare("SELECT * FROM jobs WHERE id = ?")
    .bind(jobId)
    .first<JobRow>();
  if (!job) return err("Job not found", 404);
  if (isAuthorized(request, env) || !job.access_token_hash) return job;
  const token = request.headers.get("X-Job-Token");
  if (token && timingSafeEqual(await sha256Hex(token), job.access_token_hash)) return job;
  // Same response as a missing job: don't confirm the UUID exists.
  return err("Job not found", 404);
}

function uploadKeyFor(jobId: string): string {
  return `uploads/${jobId}/raw.txt`;
}

function nowSeconds(): number {
  return Math.floor(Date.now() / 1000);
}

async function logAudit(
  env: Env,
  event: string,
  detail: {
    actor?: string;
    job_id?: string;
    r2_key?: string;
    extra?: Record<string, unknown>;
  }
): Promise<void> {
  // Best-effort — audit log writes never block the user response.
  try {
    await env.DB.prepare(
      `INSERT INTO audit_log (id, at, actor, event, job_id, r2_key, detail)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    )
      .bind(
        crypto.randomUUID(),
        nowSeconds(),
        detail.actor ?? null,
        event,
        detail.job_id ?? null,
        detail.r2_key ?? null,
        detail.extra ? JSON.stringify(detail.extra) : null
      )
      .run();
  } catch (e) {
    console.error("audit_log write failed", e);
  }
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    if (request.method === "OPTIONS") {
      return finalize(new Response(null, { status: 204 }), request, env);
    }
    let response: Response;
    try {
      response = await route(request, env);
    } catch (e) {
      console.error(e);
      response = err("Internal server error", 500);
    }
    return finalize(response, request, env);
  },

  // Cron Trigger (wrangler.toml [triggers]): sweep expired uploads + stuck jobs.
  async scheduled(_controller: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
    ctx.waitUntil(runReaper(env));
  },
};

async function route(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  const { pathname } = url;
  const m = (re: RegExp) => pathname.match(re);
  let match: RegExpMatchArray | null;

  // ── Public ───────────────────────────────────────────────────────────
  if (request.method === "GET" && pathname === "/dataset/version") {
    return handleDatasetVersion(env);
  }
  // Mint a job + access token + presigned PUT URL for the raw DNA file.
  if (request.method === "POST" && pathname === "/uploads/url") {
    return handleCreateUploadUrl(request, env);
  }

  // ── Job-scoped (job access token, or daemon key) ─────────────────────
  if (request.method === "POST" && (match = m(/^\/jobs\/([^/]+)\/upload-complete$/))) {
    return handleUploadComplete(request, match[1], env);
  }
  if (request.method === "GET" && (match = m(/^\/jobs\/([^/]+)$/))) {
    return handleGetJob(request, match[1], env);
  }
  if (request.method === "DELETE" && (match = m(/^\/jobs\/([^/]+)\/upload$/))) {
    return handleUserDelete(request, match[1], env);
  }
  if (request.method === "GET" && (match = m(/^\/jobs\/([^/]+)\/results\/([^/]+)$/))) {
    return handleGetResult(request, match[1], match[2], env);
  }

  // ── Daemon only (Bearer COMPUTE_API_KEY) ─────────────────────────────
  if (request.method === "GET" && pathname === "/jobs") {
    return handleListJobs(request, url, env);
  }
  if (request.method === "PATCH" && (match = m(/^\/jobs\/([^/]+)\/status$/))) {
    return handleUpdateStatus(request, match[1], env);
  }
  if (request.method === "POST" && (match = m(/^\/jobs\/([^/]+)\/deletion_receipt$/))) {
    return handleDeletionReceipt(request, match[1], env);
  }

  return err("Not found", 404);
}

// ---------------------------------------------------------------------------
// Dataset version manifest (KV-cached)
// ---------------------------------------------------------------------------
const DATASET_VERSION_KEY = "dataset/current_version.json";
const DATASET_VERSION_KV_KEY = "aadr_version_manifest";
const DATASET_VERSION_TTL_SECONDS = 300;

async function handleDatasetVersion(env: Env): Promise<Response> {
  const cached = await env.MARKER_CACHE.get(DATASET_VERSION_KV_KEY, "text");
  if (cached) {
    return new Response(cached, {
      headers: {
        "Content-Type": "application/json",
        "Cache-Control": "public, max-age=60",
        "X-Cache": "HIT",
      },
    });
  }

  const object = await env.R2.get(DATASET_VERSION_KEY);
  if (!object) {
    return err("Dataset version manifest not found in R2", 404);
  }

  const text = await object.text();
  await env.MARKER_CACHE.put(DATASET_VERSION_KV_KEY, text, {
    expirationTtl: DATASET_VERSION_TTL_SECONDS,
  });

  return new Response(text, {
    headers: {
      "Content-Type": "application/json",
      "Cache-Control": "public, max-age=60",
      "X-Cache": "MISS",
    },
  });
}

// ---------------------------------------------------------------------------
// Upload flow: create job + mint presigned PUT URL
// ---------------------------------------------------------------------------

async function handleCreateUploadUrl(
  request: Request,
  env: Env
): Promise<Response> {
  let body: { label?: string; format?: string; sha256?: string; size_bytes?: number };
  try {
    body = await request.json();
  } catch {
    return err("Invalid JSON body", 400);
  }

  const size = body.size_bytes;
  if (typeof size !== "number" || !Number.isInteger(size) || size <= 0) {
    return err("size_bytes must be a positive integer", 400);
  }
  if (size > MAX_UPLOAD_BYTES) {
    return err(`Upload too large: ${size} bytes (max ${MAX_UPLOAD_BYTES})`, 413);
  }
  const label = typeof body.label === "string" ? body.label.trim().slice(0, MAX_LABEL_LENGTH) : null;
  const format = typeof body.format === "string" ? body.format.toLowerCase() : "unknown";
  if (!ALLOWED_FORMATS.has(format)) return err(`Unsupported format: ${format}`, 400);
  if (body.sha256 !== undefined && !/^[0-9a-f]{64}$/i.test(body.sha256)) {
    return err("sha256 must be 64 hex characters", 400);
  }

  const now = nowSeconds();

  // Rate limit per client IP (stored only as a keyed hash in audit_log).
  const ipHash = (
    await sha256Hex(`${request.headers.get("CF-Connecting-IP") ?? "unknown"}|${env.COMPUTE_API_KEY}`)
  ).slice(0, 32);
  const recent = await env.DB.prepare(
    `SELECT COUNT(*) AS n FROM audit_log
     WHERE event = 'upload_url_minted' AND at > ? AND json_extract(detail, '$.ip') = ?`
  )
    .bind(now - 3600, ipHash)
    .first<{ n: number }>();
  if ((recent?.n ?? 0) >= UPLOADS_PER_IP_PER_HOUR) {
    return new Response(JSON.stringify({ error: "Too many uploads — try again later" }), {
      status: 429,
      headers: { "Content-Type": "application/json", "Retry-After": "3600" },
    });
  }

  const jobId = crypto.randomUUID();
  const uploadId = crypto.randomUUID();
  const r2Key = uploadKeyFor(jobId);
  const accessToken = randomToken();
  const accessTokenHash = await sha256Hex(accessToken);

  // Job is 'uploading' until the browser calls POST /jobs/:id/upload-complete
  // after its PUT succeeds; that flips it to 'queued' for the daemon.
  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO jobs (id, status, label, created_at, updated_at, access_token_hash)
       VALUES (?, 'uploading', ?, ?, ?, ?)`
    ).bind(jobId, label, now, now, accessTokenHash),
    env.DB.prepare(
      `INSERT INTO uploads (id, job_id, r2_key, size_bytes, sha256,
                            content_type, format, uploaded_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    ).bind(
      uploadId,
      jobId,
      r2Key,
      size,
      body.sha256 ?? "",
      "text/plain",
      format,
      now
    ),
  ]);

  const uploadUrl = await mintPresignedPut(env, r2Key, UPLOAD_URL_TTL_SECONDS);
  const expiresAt = now + UPLOAD_URL_TTL_SECONDS;

  await logAudit(env, "upload_url_minted", {
    actor: "system",
    job_id: jobId,
    r2_key: r2Key,
    extra: { ttl_seconds: UPLOAD_URL_TTL_SECONDS, ip: ipHash },
  });

  return json(
    {
      job_id: jobId,
      upload_id: uploadId,
      upload_key: r2Key,
      upload_url: uploadUrl,
      expires_at: expiresAt,
      // Shown once; required (X-Job-Token) to read status/results or delete.
      access_token: accessToken,
    },
    201
  );
}

async function mintPresignedPut(
  env: Env,
  key: string,
  ttlSeconds: number
): Promise<string> {
  const aws = new AwsClient({
    accessKeyId: env.R2_ACCESS_KEY_ID,
    secretAccessKey: env.R2_SECRET_ACCESS_KEY,
    service: "s3",
    region: "auto",
  });

  const endpoint =
    `https://${env.R2_ACCOUNT_ID}.r2.cloudflarestorage.com/` +
    `${env.R2_BUCKET_NAME}/${encodeURI(key)}`;

  // aws4fetch presign: pass the URL with X-Amz-Expires; the signer fills
  // in the rest of the canonical query params.
  const url = new URL(endpoint);
  url.searchParams.set("X-Amz-Expires", String(ttlSeconds));

  const signed = await aws.sign(
    new Request(url.toString(), { method: "PUT" }),
    { aws: { signQuery: true } }
  );
  return signed.url;
}

// ---------------------------------------------------------------------------
// Original jobs endpoints
// ---------------------------------------------------------------------------

async function handleUploadComplete(
  request: Request,
  jobId: string,
  env: Env
): Promise<Response> {
  // Anything other than 'uploading' is a no-op success (idempotent — safe
  // under retries and double-clicks; tolerates the daemon having advanced it).
  const job = await authorizeJob(request, env, jobId);
  if (job instanceof Response) return job;
  if (job.status !== "uploading") {
    return json({ ok: true, status: job.status, note: "already advanced" });
  }

  // Defence-in-depth: verify the raw object actually landed in R2 before we
  // queue the job. A presigned PUT that never completed leaves nothing here,
  // and we must not hand the daemon a job with no file to read.
  const upload = await env.DB.prepare(
    "SELECT r2_key FROM uploads WHERE job_id = ?"
  )
    .bind(jobId)
    .first<{ r2_key: string }>();
  if (!upload) return err("Upload record not found", 404);

  const head = await env.R2.head(upload.r2_key);
  if (head === null) {
    return err("Upload not found in storage — did the PUT complete?", 409);
  }

  const now = nowSeconds();
  // The presigned PUT can't cap the body size, so enforce it here.
  if (head.size > MAX_UPLOAD_BYTES) {
    await deleteUploadWithReceipt(env, jobId, upload.r2_key, "oversize", "system");
    await env.DB.prepare(
      `UPDATE jobs SET status = 'failed', error = ?, updated_at = ?, completed_at = ? WHERE id = ?`
    )
      .bind(`Upload too large (${head.size} bytes; max ${MAX_UPLOAD_BYTES})`, now, now, jobId)
      .run();
    return err(`Upload too large: ${head.size} bytes (max ${MAX_UPLOAD_BYTES})`, 413);
  }

  const result = await env.DB.prepare(
    `UPDATE jobs SET status = 'queued', updated_at = ?
     WHERE id = ? AND status = 'uploading'`
  )
    .bind(now, jobId)
    .run();
  // Lost the race to another writer (e.g. the reaper aborting a stale job).
  if (result.meta.changes === 0) {
    const current = await env.DB.prepare("SELECT status FROM jobs WHERE id = ?")
      .bind(jobId)
      .first<{ status: string }>();
    return json({ ok: true, status: current?.status ?? "unknown" });
  }

  await logAudit(env, "upload_completed", {
    actor: "user",
    job_id: jobId,
    r2_key: upload.r2_key,
    extra: { size_bytes: head.size },
  });

  return json({ ok: true, status: "queued" });
}

async function handleListJobs(
  request: Request,
  url: URL,
  env: Env
): Promise<Response> {
  if (!isAuthorized(request, env)) return err("Unauthorized", 401);

  const status = url.searchParams.get("status") ?? "queued";
  const result = await env.DB.prepare(
    `SELECT ${JOB_COLUMNS} FROM jobs WHERE status = ? ORDER BY created_at ASC LIMIT 10`
  )
    .bind(status)
    .all<JobRow>();

  return json(result.results);
}

async function handleGetJob(request: Request, id: string, env: Env): Promise<Response> {
  const job = await authorizeJob(request, env, id);
  if (job instanceof Response) return job;
  const { access_token_hash: _omit, ...publicRow } = job;
  return json(publicRow);
}

async function handleUpdateStatus(
  request: Request,
  id: string,
  env: Env
): Promise<Response> {
  if (!isAuthorized(request, env)) return err("Unauthorized", 401);

  let body: { status?: unknown; error?: unknown };
  try {
    body = await request.json();
  } catch {
    return err("Invalid JSON body", 400);
  }
  if (typeof body.status !== "string" || !DAEMON_STATUSES.has(body.status)) {
    return err(`status must be one of: ${[...DAEMON_STATUSES].join(", ")}`, 400);
  }
  const status = body.status;
  const errorText = typeof body.error === "string" ? body.error.slice(0, 4000) : null;

  const now = nowSeconds();
  // Set started_at on first transition to 'processing'; completed_at on
  // terminal states. Both columns are nullable so re-writes are safe.
  const startedAtClause =
    status === "processing" ? ", started_at = COALESCE(started_at, ?)" : "";
  const completedAtClause =
    status === "complete" || status === "failed"
      ? ", completed_at = COALESCE(completed_at, ?)"
      : "";
  // Claiming is atomic: only a 'queued' job can move to 'processing', and
  // only a 'processing' job can finish — so two daemons can't run one job
  // and a user abort isn't overwritten.
  const fromStatus = status === "processing" ? "queued" : "processing";

  const sql =
    `UPDATE jobs SET status = ?, error = ?, updated_at = ?` +
    startedAtClause +
    completedAtClause +
    ` WHERE id = ? AND status = ?`;

  const bindings: unknown[] = [status, errorText, now];
  if (startedAtClause) bindings.push(now);
  if (completedAtClause) bindings.push(now);
  bindings.push(id, fromStatus);

  const result = await env.DB.prepare(sql).bind(...bindings).run();
  if (result.meta.changes === 0) {
    const exists = await env.DB.prepare("SELECT status FROM jobs WHERE id = ?")
      .bind(id)
      .first<{ status: string }>();
    if (!exists) return err("Job not found", 404);
    return err(`Cannot move job from '${exists.status}' to '${status}'`, 409);
  }

  await logAudit(env, `job_status_${status}`, {
    actor: "daemon",
    job_id: id,
    extra: errorText ? { error: errorText } : undefined,
  });
  return json({ ok: true });
}

// ---------------------------------------------------------------------------
// Deletion: daemon-driven receipt + user-triggered immediate delete
// ---------------------------------------------------------------------------

interface DeletionReceiptBody {
  r2_key: string;
  deleted_at: number;
  verified: boolean;
  attempts: number;
  reason: string;
  requestor: string;
}

async function handleDeletionReceipt(
  request: Request,
  jobId: string,
  env: Env
): Promise<Response> {
  if (!isAuthorized(request, env)) return err("Unauthorized", 401);

  const body = await request.json<DeletionReceiptBody>();
  if (!body.r2_key || !body.reason) {
    return err("Missing r2_key or reason", 400);
  }

  const receiptId = crypto.randomUUID();

  // Insert receipt + update uploads.deleted_at in one batch. Both are
  // idempotent under the schema's UNIQUE constraints — repeating the
  // call (e.g. retry storm) won't corrupt state.
  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO deletion_receipts
         (id, r2_key, requested_at, deleted_at, reason, requestor, job_id, verified)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    ).bind(
      receiptId,
      body.r2_key,
      body.deleted_at,
      body.deleted_at,
      body.reason,
      body.requestor,
      jobId,
      body.verified ? 1 : 0
    ),
    env.DB.prepare(
      `UPDATE uploads SET deleted_at = ?, deletion_receipt_id = ?
       WHERE job_id = ? AND deleted_at IS NULL`
    ).bind(body.deleted_at, receiptId, jobId),
  ]);

  await logAudit(env, body.verified ? "delete_verified" : "delete_unverified", {
    actor: body.requestor,
    job_id: jobId,
    r2_key: body.r2_key,
    extra: { attempts: body.attempts, reason: body.reason },
  });

  return json({ ok: true, receipt_id: receiptId });
}

/**
 * Delete a raw upload from R2, verify it is gone, and record a deletion
 * receipt + mark the uploads row. Shared by user deletes, oversize uploads
 * and the reaper. Returns { receiptId, verified }.
 */
async function deleteUploadWithReceipt(
  env: Env,
  jobId: string | null,
  r2Key: string,
  reason: string,
  requestor: string
): Promise<{ receiptId: string; verified: boolean }> {
  await env.R2.delete(r2Key);
  const verified = (await env.R2.head(r2Key)) === null;
  const now = nowSeconds();
  const receiptId = crypto.randomUUID();
  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO deletion_receipts
         (id, r2_key, requested_at, deleted_at, reason, requestor, job_id, verified)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    ).bind(receiptId, r2Key, now, now, reason, requestor, jobId, verified ? 1 : 0),
    env.DB.prepare(
      `UPDATE uploads SET deleted_at = ?, deletion_receipt_id = ?
       WHERE r2_key = ? AND deleted_at IS NULL`
    ).bind(now, receiptId, r2Key),
  ]);
  await logAudit(env, verified ? "delete_verified" : "delete_failed", {
    actor: requestor,
    job_id: jobId ?? undefined,
    r2_key: r2Key,
    extra: { reason },
  });
  return { receiptId, verified };
}

async function handleUserDelete(request: Request, jobId: string, env: Env): Promise<Response> {
  // User-triggered immediate deletion of the raw upload; requires the job's
  // access token. Also aborts the job if it hasn't finished.
  const job = await authorizeJob(request, env, jobId);
  if (job instanceof Response) return job;

  const upload = await env.DB.prepare(
    `SELECT id, r2_key, deleted_at FROM uploads WHERE job_id = ?`
  )
    .bind(jobId)
    .first<{ id: string; r2_key: string; deleted_at: number | null }>();

  if (!upload) return err("Upload not found", 404);
  if (upload.deleted_at !== null) {
    return json({ ok: true, note: "already deleted", deleted_at: upload.deleted_at });
  }

  const { receiptId, verified } = await deleteUploadWithReceipt(
    env, jobId, upload.r2_key, "user_request", "user"
  );
  await env.DB.prepare(
    `UPDATE jobs SET status = 'aborted', updated_at = ?
     WHERE id = ? AND status IN ('queued', 'uploading', 'processing')`
  )
    .bind(nowSeconds(), jobId)
    .run();

  if (!verified) {
    return json({ ok: false, receipt_id: receiptId, error: "verification failed" }, 500);
  }
  return json({ ok: true, receipt_id: receiptId });
}

// ---------------------------------------------------------------------------
// Results download
// ---------------------------------------------------------------------------

// Only the final report artefacts are served (to the job's token holder).
// Anything else under outputs/<id>/ — e.g. snp_overlap.tsv from pre-2026-12
// daemon runs, which holds per-SNP genotypes — is never served.
const PUBLIC_RESULT_FILES: Record<string, string> = {
  "report.json": "application/json",
  "map_data.geojson": "application/geo+json",
};

async function handleGetResult(
  request: Request,
  id: string,
  filename: string,
  env: Env
): Promise<Response> {
  const contentType = PUBLIC_RESULT_FILES[filename];
  if (!contentType) return err("Result file not found", 404);

  const job = await authorizeJob(request, env, id);
  if (job instanceof Response) return job;
  if (job.status !== "complete") {
    return err(`Job is not complete (status: ${job.status})`, 409);
  }

  const objectKey = `outputs/${id}/${filename}`;
  const object = await env.R2.get(objectKey);
  if (!object) return err("Result file not found", 404);

  return new Response(object.body, {
    headers: {
      "Content-Type": contentType,
      "Content-Disposition": `attachment; filename="${filename}"`,
    },
  });
}

// ---------------------------------------------------------------------------
// Reaper (Cron Trigger) — backstop for the raw-upload lifecycle
// ---------------------------------------------------------------------------

/**
 * 1. Raw uploads still in R2 after REAPER_UPLOAD_MAX_AGE_SECONDS (crashed
 *    daemon, abandoned browser upload): delete + receipt, abort the job.
 * 2. R2 objects under uploads/ with no D1 row (orphans): delete + audit.
 * 3. Jobs stuck in 'processing' past REAPER_PROCESSING_MAX_AGE_SECONDS:
 *    mark failed so users aren't left polling forever.
 */
async function runReaper(env: Env): Promise<void> {
  const now = nowSeconds();
  const cutoff = now - REAPER_UPLOAD_MAX_AGE_SECONDS;
  let swept = 0;

  const stale = await env.DB.prepare(
    `SELECT job_id, r2_key FROM uploads
     WHERE deleted_at IS NULL AND uploaded_at < ? LIMIT ?`
  )
    .bind(cutoff, REAPER_BATCH)
    .all<{ job_id: string; r2_key: string }>();
  for (const u of stale.results) {
    await deleteUploadWithReceipt(env, u.job_id, u.r2_key, "reaper", "reaper");
    await env.DB.prepare(
      `UPDATE jobs SET status = 'aborted', error = 'Upload expired before analysis',
              updated_at = ? WHERE id = ? AND status IN ('uploading', 'queued')`
    )
      .bind(now, u.job_id)
      .run();
    swept++;
  }

  const listing = await env.R2.list({ prefix: "uploads/", limit: REAPER_BATCH });
  for (const obj of listing.objects) {
    if (obj.uploaded.getTime() / 1000 >= cutoff) continue;
    const known = await env.DB.prepare("SELECT 1 FROM uploads WHERE r2_key = ?")
      .bind(obj.key)
      .first();
    if (known) continue; // handled above via its D1 row
    await env.R2.delete(obj.key);
    await logAudit(env, "reaper_orphan_deleted", { actor: "reaper", r2_key: obj.key });
    swept++;
  }

  const stuck = await env.DB.prepare(
    `UPDATE jobs SET status = 'failed', error = 'Analysis timed out',
            updated_at = ?, completed_at = ?
     WHERE status = 'processing' AND started_at < ?`
  )
    .bind(now, now, now - REAPER_PROCESSING_MAX_AGE_SECONDS)
    .run();

  await logAudit(env, "reaper_swept", {
    actor: "reaper",
    extra: { uploads_deleted: swept, jobs_timed_out: stuck.meta.changes ?? 0 },
  });
}
