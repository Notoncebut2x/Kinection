import { useEffect, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { api, ApiError } from '@/api/client'
import { tokenFragment } from '@/lib/jobToken'
import { AncestryComposition } from '@/components/report/AncestryComposition'
import { Lineages } from '@/components/report/Lineages'
import { Matches } from '@/components/report/Matches'
import { MatchMap } from '@/components/report/MatchMap'
import { PcaChart } from '@/components/report/PcaChart'
import { Methods, ReportSummary, SectionHeading, SectionNav } from '@/components/report/ReportFrame'
import type { Report } from '@/types/report'

function downloadJson(report: Report) {
  const blob = new Blob([JSON.stringify(report, null, 2)], { type: 'application/json' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = `kinection-report${report.label ? `-${report.label.replace(/[^\w-]+/g, '_')}` : ''}.json`
  a.click()
  URL.revokeObjectURL(url)
}

/** The full report layout, shared by real reports and the sample. */
export function ReportView({ report, banner }: { report: Report; banner?: React.ReactNode }) {
  return (
    <div className="mx-auto max-w-6xl space-y-6 pb-16">
      {banner}
      <ReportSummary report={report} />
      <SectionNav />

      {report.anomalies.length > 0 ? (
        <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-950">
          <p className="font-semibold">Notes on this analysis</p>
          <ul className="mt-1 list-disc space-y-1 pl-5">
            {report.anomalies.map((a, i) => (
              <li key={i}>{a}</li>
            ))}
          </ul>
        </div>
      ) : null}

      <SectionHeading id="ancestry" eyebrow="01 · Ancestry" title="The ancient peoples in your genome">
        Most people of European descent carry ancestry from three ancient groups: hunter-gatherers, early farmers from Anatolia, and Bronze
        Age herders from the steppe. Here is your mix.
      </SectionHeading>
      <AncestryComposition admixture={report.admixture} />

      <SectionHeading id="lineages" eyebrow="02 · Lineages" title="Your paternal and maternal lines">
        Two parts of your DNA are inherited almost unchanged down a single line: the Y chromosome from father to son, and mitochondrial DNA
        from mother to child.
      </SectionHeading>
      <Lineages modern={report.modern_individual} matches={report.haplogroup_matches} tmrca={report.y_tmrca} />

      <SectionHeading id="matches" eyebrow="03 · Matches" title="Who you most resemble">
        Every ancient genome in the dataset compared with yours, across hundreds of thousands of positions.
      </SectionHeading>
      <Matches populations={report.top_population_matches} individuals={report.top_individual_matches} />

      <SectionHeading id="map" eyebrow="04 · Map" title="Across the ancient world" />
      <MatchMap report={report} />

      <SectionHeading id="pca" eyebrow="05 · Genetic map" title="Where you fall among ancient genomes" />
      <PcaChart pca={report.pca} />

      <SectionHeading id="methods" eyebrow="06 · Methods" title="How this report was made" />
      <Methods report={report} onDownload={() => downloadJson(report)} />
    </div>
  )
}

function Centered({ children }: { children: React.ReactNode }) {
  return <div className="mx-auto max-w-xl py-16">{children}</div>
}

export function ReportPage() {
  const { id } = useParams<{ id: string }>()
  const [report, setReport] = useState<Report | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!id) return
    let cancelled = false
    api
      .getReport(id)
      .then((r) => !cancelled && setReport(r))
      .catch((err) => {
        if (cancelled) return
        setError(
          err instanceof ApiError
            ? err.status === 409
              ? 'The report is not ready yet (job is not complete).'
              : err.status === 404
                ? 'Report not found. Check that you opened the full link, including the part after “#”.'
                : `Could not load report (${err.status}): ${err.message}`
            : 'Could not load report',
        )
      })
    return () => {
      cancelled = true
    }
  }, [id])

  if (error) {
    return (
      <Centered>
        <div className="rounded-xl border bg-white p-6 shadow-sm">
          <h1 className="text-lg font-semibold">Report unavailable</h1>
          <p className="mt-2 text-sm text-red-700">{error}</p>
          <Link to={`/jobs/${id}${tokenFragment(id!)}`} className="mt-4 inline-block text-sm text-[#1b64be] underline-offset-4 hover:underline">
            ← Back to job status
          </Link>
        </div>
      </Centered>
    )
  }
  if (!report) {
    return (
      <Centered>
        <div className="flex items-center gap-3 rounded-xl border bg-white p-6 shadow-sm">
          <span className="inline-block h-5 w-5 animate-spin rounded-full border-2 border-slate-200 border-t-slate-900" aria-hidden />
          <span className="text-sm text-[#666666]">Loading your report…</span>
        </div>
      </Centered>
    )
  }
  return <ReportView report={report} />
}

/** /sample — the bundled synthetic report, clearly labelled. */
export function SampleReportPage() {
  const [report, setReport] = useState<Report | null>(null)
  useEffect(() => {
    import('@/demo/sample-report.json').then((m) => setReport(m.default as unknown as Report))
  }, [])
  if (!report) {
    return (
      <Centered>
        <p className="text-sm text-[#666666]">Loading sample report…</p>
      </Centered>
    )
  }
  return (
    <ReportView
      report={report}
      banner={
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-950">
          <p>
            <strong className="font-semibold">This is a sample report built from synthetic data, not a real person.</strong> The ancient
            individuals, places, dates and papers are real; every result about “you” is invented to show what a report looks like.
          </p>
          <Link to="/upload" className="shrink-0 rounded-md bg-slate-900 px-3 py-1.5 font-medium text-white hover:bg-slate-800">
            Get your own report
          </Link>
        </div>
      }
    />
  )
}
