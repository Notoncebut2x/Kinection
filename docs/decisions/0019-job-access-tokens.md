# ADR-0019: Per-job access tokens instead of UUID-as-capability

* Status: Accepted
* Date: 2026-12-23
* Closes: SECURITY.md O1 (and O2–O5 alongside)

## Context

Job status, results and the delete button were protected only by the job UUID. The UUID is unguessable, but it also appears in every URL, server log and `Referer` header that carries it, so it is a weak secret. User accounts (ADR 0015's `users`/`auth_identities`) would solve this, but they bring sign-up, sessions and recovery, which is more than an anonymous upload-and-read flow needs.

## Decision

* `POST /uploads/url` generates a 256-bit random **access token**, returns it once, and stores only `SHA-256(token)` in `jobs.access_token_hash` (migration `0001_job_access_token.sql`).
* Job-scoped routes (`GET /jobs/:id`, results, `upload-complete`, `DELETE …/upload`) require `X-Job-Token` (compared in constant time) or the daemon's Bearer key. A wrong or missing token returns the same 404 as an unknown job.
* The frontend puts the token in the **URL fragment** (`/jobs/:id#t=…`). Browsers never send fragments to servers, so the token stays out of logs and Referers while the link stays bookmarkable and shareable. It is also cached in localStorage per job.
* Jobs created before the migration (`access_token_hash IS NULL`) remain readable by UUID, so existing links keep working.

## Consequences

* A lost link means lost access, by design: there are no accounts to recover through. The UI says so on the status page.
* Anyone the link is shared with can also delete the upload. That is acceptable, since it only removes the user's own raw file early.
* Adding accounts later is additive: an owner check can sit alongside the token check.
