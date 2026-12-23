import { useCallback, useEffect, useRef, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { api, ApiError } from '@/api/client'
import { tokenFragment } from '@/lib/jobToken'
import { Button } from '@/components/ui/button'
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import type { JobRow, JobStatus } from '@/types/api'

const POLL_MS = 3000

const STATUS_LABEL: Record<JobStatus, string> = {
  uploading: 'Uploading',
  queued: 'Queued',
  processing: 'Processing',
  complete: 'Complete',
  failed: 'Failed',
  aborted: 'Aborted',
}

const IN_PROGRESS: JobStatus[] = ['uploading', 'queued', 'processing']

function statusVariant(
  s: JobStatus,
): 'default' | 'secondary' | 'destructive' | 'success' {
  if (s === 'complete') return 'success'
  if (s === 'failed' || s === 'aborted') return 'destructive'
  if (s === 'processing' || s === 'queued') return 'default'
  return 'secondary'
}

export function StatusPage() {
  const { id } = useParams<{ id: string }>()
  const navigate = useNavigate()
  const [job, setJob] = useState<JobRow | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [deleting, setDeleting] = useState(false)
  const [deleted, setDeleted] = useState(false)
  const timer = useRef<number | null>(null)

  const poll = useCallback(async () => {
    if (!id) return
    try {
      const j = await api.getJob(id)
      setJob(j)
      setError(null)
      if (IN_PROGRESS.includes(j.status)) {
        timer.current = window.setTimeout(poll, POLL_MS)
      }
    } catch (err) {
      if (err instanceof ApiError && err.status === 404) {
        // Unknown job or missing/wrong access key — polling won't fix it.
        setError(
          'Job not found. Check that you opened the full link, including the part after “#”.',
        )
        return
      }
      const msg =
        err instanceof ApiError
          ? `Could not load job (${err.status}): ${err.message}`
          : 'Could not load job'
      setError(msg)
      timer.current = window.setTimeout(poll, POLL_MS)
    }
  }, [id])

  useEffect(() => {
    poll()
    return () => {
      if (timer.current) window.clearTimeout(timer.current)
    }
  }, [poll])

  async function handleDelete() {
    if (!id) return
    if (!window.confirm('Permanently delete your uploaded file?')) return
    setDeleting(true)
    try {
      await api.deleteUpload(id)
      setDeleted(true)
      if (timer.current) window.clearTimeout(timer.current)
    } catch (err) {
      const msg =
        err instanceof ApiError
          ? `Delete failed (${err.status}): ${err.message}`
          : 'Delete failed'
      setError(msg)
    } finally {
      setDeleting(false)
    }
  }

  const status = job?.status
  const inProgress = status ? IN_PROGRESS.includes(status) : true

  const stepIndex = deleted ? -1 : status === 'uploading' ? 0 : status === 'queued' ? 1 : status === 'processing' ? 2 : status === 'complete' ? 3 : -1
  const STEPS = ['Uploaded', 'In queue', 'Analysing', 'Report ready']

  return (
    <div className="mx-auto max-w-2xl space-y-5 py-6">
      <div>
        <p className="text-xs font-semibold uppercase tracking-wider text-[#1b64be]">Your analysis</p>
        <h1 className="mt-2 text-3xl font-semibold tracking-tight text-slate-950">
          {status === 'complete' ? 'Your report is ready' : status === 'failed' || status === 'aborted' ? 'This analysis stopped' : 'We’re working on it'}
        </h1>
        {job?.label ? <p className="mt-1 text-[#555]">{job.label}</p> : null}
      </div>

      <Card>
        <CardHeader className="pb-2">
          <div className="flex items-center justify-between">
            <CardTitle className="text-base">Progress</CardTitle>
            {status ? <Badge variant={statusVariant(status)}>{STATUS_LABEL[status]}</Badge> : null}
          </div>
        </CardHeader>
        <CardContent className="space-y-5">
          {stepIndex >= 0 ? (
            <ol className="grid grid-cols-4 gap-2" aria-label="Analysis progress">
              {STEPS.map((s, i) => {
                const done = i < stepIndex || status === 'complete'
                const current = i === stepIndex && status !== 'complete'
                return (
                  <li key={s} className="space-y-2" aria-current={current ? 'step' : undefined}>
                    <div className={`h-1.5 rounded-full ${done ? 'bg-emerald-500' : current ? 'animate-pulse bg-[#257de0]' : 'bg-slate-200'}`} />
                    <p className={`text-xs ${done || current ? 'font-medium text-slate-950' : 'text-[#666666]'}`}>{s}</p>
                  </li>
                )
              })}
            </ol>
          ) : null}

          {deleted ? (
            <p className="text-sm">Your upload was deleted.</p>
          ) : (
            <>
              {inProgress ? (
                <div className="flex items-center gap-3">
                  <span className="inline-block h-5 w-5 animate-spin rounded-full border-2 border-muted border-t-primary" aria-hidden />
                  <span className="text-sm text-muted-foreground">
                    {status === 'uploading'
                      ? 'Waiting for the upload to be confirmed…'
                      : status === 'queued'
                        ? 'Waiting for an analysis slot…'
                        : 'Comparing your genome with 23,250 ancient genomes. This usually takes 30–50 minutes.'}
                  </span>
                </div>
              ) : null}

              {status === 'uploading' ? (
                <p className="rounded-md bg-muted p-3 text-xs text-muted-foreground">
                  Uploads that never complete are removed by a daily cleanup once they are a day old.
                </p>
              ) : null}

              {IN_PROGRESS.includes(status as JobStatus) ? (
                <p className="rounded-lg bg-blue-50 p-3 text-sm text-[#1b3f73] ring-1 ring-blue-100">
                  <strong className="font-semibold">Bookmark this page.</strong> You can close it and come back; this link is the only way to
                  reach your report. It contains a private access key, so share it only with people who should see your results.
                </p>
              ) : null}

              {status === 'complete' ? (
                <Button size="lg" onClick={() => navigate(`/jobs/${id}/report${tokenFragment(id!)}`)}>
                  View my report →
                </Button>
              ) : null}

              {(status === 'failed' || status === 'aborted') && job?.error ? <p className="text-sm text-destructive">{job.error}</p> : null}
              {error ? <p className="text-sm text-destructive">{error}</p> : null}

              {status !== 'complete' ? (
                <div className="border-t pt-4">
                  <p className="mb-2 text-xs text-muted-foreground">
                    Changed your mind? Deleting removes your raw DNA file now and cancels the analysis.
                  </p>
                  <Button variant="outline" onClick={handleDelete} disabled={deleting} className="text-destructive">
                    {deleting ? 'Deleting…' : 'Delete my upload'}
                  </Button>
                </div>
              ) : (
                <p className="text-xs text-muted-foreground">Your raw DNA file has been deleted. The report stays available at this link.</p>
              )}
            </>
          )}
        </CardContent>
      </Card>

      <div className="flex flex-wrap gap-4 text-sm">
        <Link to="/upload" className="text-muted-foreground underline-offset-4 hover:underline">
          Upload another file
        </Link>
        <Link to="/sample" className="text-muted-foreground underline-offset-4 hover:underline">
          While you wait: explore the sample report
        </Link>
      </div>
    </div>
  )
}
