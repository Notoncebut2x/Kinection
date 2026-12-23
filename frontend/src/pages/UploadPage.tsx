import { useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { api, ApiError } from '@/api/client'
import { rememberJobToken } from '@/lib/jobToken'
import { cn } from '@/lib/utils'

const MAX_BYTES = 50 * 1024 * 1024 // matches the Worker's MAX_UPLOAD_BYTES

type Stage = 'idle' | 'hashing' | 'uploading' | 'finalising'
const STAGE_LABEL: Record<Stage, string> = {
  idle: '',
  hashing: 'Preparing file…',
  uploading: 'Uploading securely…',
  finalising: 'Queuing your analysis…',
}

async function sha256Hex(file: File): Promise<string | undefined> {
  if (!globalThis.crypto?.subtle) return undefined
  const digest = await crypto.subtle.digest('SHA-256', await file.arrayBuffer())
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')
}

/** Cheap client-side check that this looks like a raw-data export, before uploading. */
export async function checkFile(file: File): Promise<string | null> {
  if (/\.zip$/i.test(file.name)) return 'This is a .zip file. Unzip it first and upload the .txt file inside.'
  if (file.size === 0) return 'This file is empty.'
  if (file.size > MAX_BYTES) return `This file is ${(file.size / 1e6).toFixed(0)} MB; the limit is 50 MB. Raw DNA exports are usually 15–25 MB.`
  const head = await file.slice(0, 64 * 1024).text()
  const lines = head.split(/\r?\n/).filter((l) => l && !l.startsWith('#'))
  const looksLikeGenotypes = lines.slice(1, 20).some((l) => /^(rs|i)\d+[\t,]/.test(l))
  if (!looksLikeGenotypes) return 'This doesn’t look like an AncestryDNA or 23andMe raw data file. Check that you downloaded the raw DNA data (.txt).'
  return null
}

function formatSize(b: number) {
  return b > 1e6 ? `${(b / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1e3))} KB`
}

export function UploadPage() {
  const navigate = useNavigate()
  const inputRef = useRef<HTMLInputElement | null>(null)
  const [file, setFile] = useState<File | null>(null)
  const [label, setLabel] = useState('')
  const [stage, setStage] = useState<Stage>('idle')
  const [error, setError] = useState<string | null>(null)
  const [drag, setDrag] = useState(false)
  const [consent, setConsent] = useState(false)
  const busy = stage !== 'idle'

  async function choose(f: File | null | undefined) {
    setError(null)
    if (!f) return
    const problem = await checkFile(f)
    if (problem) {
      setFile(null)
      setError(problem)
      return
    }
    setFile(f)
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (!file || !consent) return
    setError(null)
    try {
      setStage('hashing')
      const sha256 = await sha256Hex(file)
      const created = await api.createUpload({ label: label.trim() || undefined, format: 'auto', sha256, size_bytes: file.size })
      rememberJobToken(created.job_id, created.access_token)
      setStage('uploading')
      await api.putFileToUploadUrl(created.upload_url, file) // straight to R2, never via the Worker
      setStage('finalising')
      await api.markUploadComplete(created.job_id)
      navigate(`/jobs/${created.job_id}#t=${encodeURIComponent(created.access_token)}`)
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.status === 429
            ? 'Too many uploads from your network in the last hour. Please try again later.'
            : `Upload failed (${err.status}): ${err.message}`
          : err instanceof Error
            ? err.message
            : 'Upload failed',
      )
      setStage('idle')
    }
  }

  return (
    <div className="mx-auto grid max-w-5xl gap-10 py-6 lg:grid-cols-[1.25fr_1fr]">
      <div>
        <p className="text-xs font-semibold uppercase tracking-wider text-[#1b64be]">Get your report</p>
        <h1 className="mt-2 text-3xl font-semibold tracking-tight text-slate-950">Upload your raw DNA file</h1>
        <p className="mt-3 text-[#555]">
          We’ll compare it with 23,250 ancient genomes. Analysis usually takes under an hour, and you can close this page; your private link
          will have the results.
        </p>

        <form onSubmit={handleSubmit} className="mt-8 space-y-5">
          <div
            onDragOver={(e) => {
              e.preventDefault()
              setDrag(true)
            }}
            onDragLeave={() => setDrag(false)}
            onDrop={(e) => {
              e.preventDefault()
              setDrag(false)
              void choose(e.dataTransfer.files?.[0])
            }}
            className={cn(
              'relative flex flex-col items-center justify-center rounded-2xl border-2 border-dashed bg-white px-6 py-10 text-center transition-colors',
              drag ? 'border-[#257de0] bg-blue-50/60' : file ? 'border-emerald-400' : 'border-slate-300 hover:border-slate-400',
            )}
          >
            <svg viewBox="0 0 24 24" className="h-10 w-10 text-slate-400" fill="none" stroke="currentColor" strokeWidth={1.5} aria-hidden>
              <path strokeLinecap="round" strokeLinejoin="round" d="M12 16V4m0 0-4 4m4-4 4 4M4 16v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2" />
            </svg>
            {file ? (
              <>
                <p className="mt-3 font-medium text-slate-950">{file.name}</p>
                <p className="text-sm text-[#666666]">{formatSize(file.size)} · ready to upload</p>
                <button type="button" onClick={() => inputRef.current?.click()} className="mt-3 text-sm font-medium text-[#1b64be] hover:underline" disabled={busy}>
                  Choose a different file
                </button>
              </>
            ) : (
              <>
                <p className="mt-3 font-medium text-slate-950">Drag your file here</p>
                <p className="text-sm text-[#666666]">or</p>
                <button
                  type="button"
                  onClick={() => inputRef.current?.click()}
                  className="mt-2 rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white hover:bg-slate-800"
                >
                  Browse files
                </button>
                <p className="mt-3 text-xs text-[#666666]">AncestryDNA or 23andMe raw data · .txt · up to 50 MB</p>
              </>
            )}
            <input
              ref={inputRef}
              id="file"
              type="file"
              accept=".txt,text/plain"
              className="sr-only"
              aria-label="Raw DNA file"
              onChange={(e) => void choose(e.target.files?.[0])}
            />
          </div>

          <div className="space-y-1.5">
            <label htmlFor="label" className="text-sm font-medium text-slate-950">
              Report name <span className="font-normal text-[#666666]">(optional)</span>
            </label>
            <input
              id="label"
              type="text"
              maxLength={100}
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              placeholder="e.g. Grandma’s DNA"
              className="flex h-11 w-full rounded-lg border border-input bg-white px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-900"
            />
          </div>

          <label className="flex items-start gap-3 text-sm text-[#444]">
            <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} className="mt-0.5 h-4 w-4 rounded border-slate-300" />
            <span>
              This is my own DNA file, or I have permission from the person it belongs to. I understand results are for education and are not
              medical or genealogical advice.
            </span>
          </label>

          {error ? (
            <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-800 ring-1 ring-red-200">
              {error}
            </p>
          ) : null}

          <button
            type="submit"
            disabled={!file || !consent || busy}
            className="flex h-12 w-full items-center justify-center gap-2 rounded-lg bg-slate-900 text-sm font-semibold text-white shadow-sm hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {busy ? (
              <>
                <span className="inline-block h-4 w-4 animate-spin rounded-full border-2 border-white/30 border-t-white" aria-hidden />
                {STAGE_LABEL[stage]}
              </>
            ) : (
              'Upload & analyse'
            )}
          </button>
        </form>
      </div>

      <aside className="space-y-5">
        <div className="rounded-2xl border bg-white p-6 shadow-sm">
          <h2 className="font-semibold text-slate-950">Where to find your file</h2>
          <dl className="mt-4 space-y-4 text-sm">
            <div>
              <dt className="font-medium text-slate-950">AncestryDNA</dt>
              <dd className="mt-1 text-[#555]">In your DNA settings, choose to download your raw DNA data. Ancestry emails you a link to a .zip; unzip it to get the .txt file.</dd>
            </div>
            <div>
              <dt className="font-medium text-slate-950">23andMe</dt>
              <dd className="mt-1 text-[#555]">In account settings, find your 23andMe data and request the raw data download. Unzip it if it arrives as a .zip.</dd>
            </div>
          </dl>
        </div>
        <div className="rounded-2xl bg-slate-950 p-6 text-sm text-slate-300">
          <h2 className="font-semibold text-white">What happens to your file</h2>
          <ul className="mt-3 space-y-2">
            <li>• Uploaded directly to encrypted storage, never via our API</li>
            <li>• Read once by the analysis, then deleted with a logged receipt</li>
            <li>• Deleted automatically by a daily cleanup once it is a day old, if never analysed</li>
            <li>• Your report is private to the link you receive</li>
          </ul>
          <Link to="/#privacy" className="mt-4 inline-block font-medium text-white underline-offset-4 hover:underline">
            Read more about privacy →
          </Link>
        </div>
        <p className="text-sm text-[#666666]">
          Not ready yet?{' '}
          <Link to="/sample" className="font-medium text-[#1b64be] underline-offset-4 hover:underline">
            Look through a sample report
          </Link>
          .
        </p>
      </aside>
    </div>
  )
}
