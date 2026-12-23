/**
 * Per-job access tokens (issued once by POST /uploads/url).
 *
 * The token travels in the URL *fragment* (`#t=…`), which browsers never
 * send to servers, so a report link can be bookmarked or shared without the
 * token reaching logs. It is also remembered in localStorage per job so
 * in-app navigation works without the fragment.
 */
const KEY = (jobId: string) => `kinection:job-token:${jobId}`

export function rememberJobToken(jobId: string, token: string): void {
  try {
    localStorage.setItem(KEY(jobId), token)
  } catch {
    /* storage unavailable (private mode) — fragment still works */
  }
}

export function getJobToken(jobId: string): string | null {
  const fromHash = new URLSearchParams(window.location.hash.slice(1)).get('t')
  if (fromHash) {
    rememberJobToken(jobId, fromHash)
    return fromHash
  }
  try {
    return localStorage.getItem(KEY(jobId))
  } catch {
    return null
  }
}

/** Fragment to append to in-app links so they stay shareable. */
export function tokenFragment(jobId: string): string {
  const t = getJobToken(jobId)
  return t ? `#t=${encodeURIComponent(t)}` : ''
}
