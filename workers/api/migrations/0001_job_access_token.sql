-- Per-job access tokens (SECURITY.md O1). The token is returned once by
-- POST /uploads/url; only its SHA-256 hash is stored. Jobs created before
-- this migration have NULL and remain readable by UUID alone.
ALTER TABLE jobs ADD COLUMN access_token_hash TEXT;

-- Reaper + rate-limit lookups.
CREATE INDEX IF NOT EXISTS idx_uploads_pending ON uploads(deleted_at, uploaded_at);
