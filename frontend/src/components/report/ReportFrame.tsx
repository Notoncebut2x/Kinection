import { useEffect, useState } from 'react'
import type { Report } from '@/types/report'
import { pct, prettyPopulation, sourceColor, sourceName } from '@/lib/viz'
import { SegmentedBar } from '@/components/report/AncestryComposition'
import { cn } from '@/lib/utils'

export const REPORT_SECTIONS = [
  { id: 'ancestry', label: 'Ancestry' },
  { id: 'lineages', label: 'Lineages' },
  { id: 'matches', label: 'Matches' },
  { id: 'map', label: 'Map' },
  { id: 'pca', label: 'Genetic map' },
  { id: 'methods', label: 'Methods' },
] as const

function Stat({ label, value, note }: { label: string; value: string; note?: string }) {
  return (
    <div className="min-w-0 rounded-lg bg-white/5 p-3 ring-1 ring-white/10">
      <p className="text-[11px] font-medium uppercase tracking-wide text-slate-400">{label}</p>
      <p className="mt-1 truncate text-lg font-semibold text-white">{value}</p>
      {note ? <p className="text-xs leading-snug text-slate-400">{note}</p> : null}
    </div>
  )
}

export function ReportSummary({ report }: { report: Report }) {
  const props = Object.entries(report.admixture.proportions).sort((a, b) => b[1] - a[1])
  const [topKey, topVal] = props[0] ?? ['', 0]
  const closestPop = report.top_population_matches[0]
  const date = new Date(report.generated_at)
  const parts = props.map(([key, value]) => ({
    key,
    value,
    lo: report.admixture.ci95[key]?.[0] ?? null,
    hi: report.admixture.ci95[key]?.[1] ?? null,
    color: sourceColor(key),
  }))
  return (
    <section className="overflow-hidden rounded-2xl bg-slate-950 text-white shadow-lg">
      <div className="bg-[radial-gradient(ellipse_at_top_right,rgba(37,125,224,0.35),transparent_60%)] p-6 sm:p-8">
        <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400">
          <span>Ancient DNA report</span>
          <span aria-hidden>·</span>
          <span>{Number.isNaN(date.getTime()) ? report.generated_at : date.toLocaleDateString(undefined, { dateStyle: 'long' })}</span>
          {report.is_sample ? (
            <span className="rounded-full bg-amber-400/15 px-2 py-0.5 font-medium text-amber-300 ring-1 ring-amber-300/30">Sample · synthetic data</span>
          ) : null}
        </div>
        <h1 className="mt-2 text-3xl font-semibold tracking-tight sm:text-4xl">{report.label || 'Your report'}</h1>
        <p className="mt-3 max-w-2xl text-sm leading-relaxed text-slate-300 sm:text-base">
          {topKey ? (
            <>
              Your genome is best explained as {pct(topVal)} <strong className="text-white">{sourceName(topKey)}</strong> ancestry
              {props[1] ? (
                <>
                  , {pct(props[1][1])} <strong className="text-white">{sourceName(props[1][0])}</strong>
                </>
              ) : null}
              {props.length > 2 ? ' and smaller shares from four other ancient groups' : ''}.
            </>
          ) : null}{' '}
          {closestPop ? (
            <>
              The ancient population you most resemble is <strong className="text-white">{prettyPopulation(closestPop.population)}</strong> (
              {closestPop.date_display}).
            </>
          ) : null}
        </p>

        <div className="mt-6">
          <SegmentedBar data={parts} />
        </div>

        <div className="mt-6 grid grid-cols-2 gap-3 lg:grid-cols-4">
          <Stat label="Paternal line" value={report.modern_individual.y_haplogroup.value || '—'} note={`${report.modern_individual.y_haplogroup.confidence} confidence`} />
          <Stat label="Maternal line" value={report.modern_individual.mt_haplogroup.value || '—'} note={`${report.modern_individual.mt_haplogroup.confidence} confidence`} />
          <Stat label="SNPs compared" value={report.ancient_dataset.snp_overlap.toLocaleString()} note={`of ${report.modern_individual.snps_called.toLocaleString()} in your file`} />
          <Stat label="Ancient genomes searched" value={report.ancient_dataset.individuals.toLocaleString()} note="Allen Ancient DNA Resource" />
        </div>
      </div>
    </section>
  )
}

/** Sticky in-page navigation; highlights the section in view. */
export function SectionNav() {
  const [active, setActive] = useState<string>(REPORT_SECTIONS[0].id)
  useEffect(() => {
    // Active = the last section whose heading has scrolled past the sticky bars.
    let frame = 0
    const update = () => {
      frame = 0
      let current: string = REPORT_SECTIONS[0].id
      for (const sec of REPORT_SECTIONS) {
        const el = document.getElementById(sec.id)
        if (el && el.getBoundingClientRect().top <= 150) current = sec.id
      }
      const atBottom = window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 4
      setActive(atBottom ? REPORT_SECTIONS[REPORT_SECTIONS.length - 1].id : current)
    }
    const onScroll = () => {
      if (!frame) frame = requestAnimationFrame(update)
    }
    update()
    window.addEventListener('scroll', onScroll, { passive: true })
    window.addEventListener('resize', onScroll)
    return () => {
      window.removeEventListener('scroll', onScroll)
      window.removeEventListener('resize', onScroll)
      if (frame) cancelAnimationFrame(frame)
    }
  }, [])
  return (
    <nav aria-label="Report sections" className="sticky top-14 z-30 -mx-4 border-b bg-white/90 px-4 backdrop-blur sm:mx-0 sm:rounded-lg sm:border">
      <ul className="flex gap-1 overflow-x-auto py-2 text-sm">
        {REPORT_SECTIONS.map((s) => (
          <li key={s.id}>
            <a
              href={`#${s.id}`}
              onClick={(e) => {
                e.preventDefault()
                document.getElementById(s.id)?.scrollIntoView({ behavior: 'smooth', block: 'start' })
              }}
              aria-current={active === s.id ? 'true' : undefined}
              className={cn(
                'block whitespace-nowrap rounded-md px-3 py-1.5 font-medium transition-colors',
                active === s.id ? 'bg-slate-900 text-white' : 'text-[#555] hover:bg-slate-100',
              )}
            >
              {s.label}
            </a>
          </li>
        ))}
      </ul>
    </nav>
  )
}

export function SectionHeading({ id, eyebrow, title, children }: { id: string; eyebrow: string; title: string; children?: React.ReactNode }) {
  return (
    <header id={id} className="scroll-mt-28 pt-4">
      <p className="text-xs font-semibold uppercase tracking-wider text-[#1b64be]">{eyebrow}</p>
      <h2 className="mt-1 text-2xl font-semibold tracking-tight text-[#191919]">{title}</h2>
      {children ? <p className="mt-2 max-w-3xl text-sm leading-relaxed text-[#555]">{children}</p> : null}
    </header>
  )
}

export function Methods({ report, onDownload }: { report: Report; onDownload?: () => void }) {
  const items = [
    {
      t: 'Genome-wide similarity',
      d: `Allele-sharing distance between you and each ancient genome over the ${report.ancient_dataset.snp_overlap.toLocaleString()} SNPs your file shares with the 1240K panel, corrected for the pseudo-haploid way ancient genomes are called. Lower is more similar; the ranking matters more than the absolute value.`,
    },
    {
      t: 'Ancestry composition',
      d: `Non-negative least squares on allele frequencies of six reference populations, constrained to sum to 100%, with 95% intervals from ${report.admixture.n_bootstrap} chromosome-block bootstrap resamples.`,
    },
    {
      t: 'Lineages',
      d: 'Y-DNA and mtDNA haplogroups are called from the tree-defining markers present on your array, then matched to the haplogroups AADR records for each ancient individual (in ISOGG tree notation).',
    },
    {
      t: 'Shared ancestors (TMRCA)',
      d: 'Counted differences between your Y (or mt) sequence and each match at sites both of you were read at, converted to years with a published mutation rate. Order-of-magnitude only.',
    },
    {
      t: 'Genetic map (PCA)',
      d: 'Principal components fitted on high-coverage ancient genomes only; your genome is projected onto those axes afterwards, so it does not shape them.',
    },
    {
      t: 'Data quality',
      d: 'Ancient samples flagged by AADR as critical-quality (e.g. contaminated) are excluded or labelled. Low-coverage samples are filtered from individual rankings.',
    },
  ]
  return (
    <section className="rounded-xl border bg-white p-5 shadow-sm sm:p-6">
      <div className="grid gap-x-8 gap-y-5 md:grid-cols-2">
        {items.map((i) => (
          <div key={i.t}>
            <h3 className="text-sm font-semibold text-[#191919]">{i.t}</h3>
            <p className="mt-1 text-sm leading-relaxed text-[#555]">{i.d}</p>
          </div>
        ))}
      </div>
      <div className="mt-6 rounded-lg bg-amber-50 p-4 text-sm leading-relaxed text-amber-950 ring-1 ring-amber-200">
        <strong className="font-semibold">How to read this report.</strong> Ancient DNA tells you which past populations your genome most
        resembles, not who your direct ancestors were. Close matches to a far-away or unexpected group often reflect shared deep ancestry
        or a low-coverage sample, not migration. This report is for education and curiosity. It is not a medical or genealogical record.
      </div>
      <div className="mt-5 flex flex-wrap items-center justify-between gap-3 text-xs text-[#666666]">
        <p>
          Reference data:{' '}
          <a className="underline underline-offset-4" href="https://doi.org/10.7910/DVN/FFIDCW" target="_blank" rel="noopener noreferrer">
            Allen Ancient DNA Resource (AADR)
          </a>
          , {report.ancient_dataset.individuals.toLocaleString()} individuals × {report.ancient_dataset.snps.toLocaleString()} SNPs. Report schema{' '}
          {report.schema_version}.
        </p>
        {onDownload ? (
          <button type="button" onClick={onDownload} className="rounded-md border px-3 py-1.5 font-medium text-[#191919] hover:bg-slate-100">
            Download report data (JSON)
          </button>
        ) : null}
      </div>
    </section>
  )
}
