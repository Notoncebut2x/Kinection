import { useState } from 'react'
import type { IndividualMatch, PopulationMatch, Publication } from '@/types/report'
import { INK, SLOT, formatYear, prettyPopulation, yearFromBp } from '@/lib/viz'
import { ChartCard, DataTable, LegendItem, TipRow, Tooltip, useElementWidth, useTooltip } from '@/components/viz/primitives'

/** Only https DOI links are rendered as links (defence in depth). */
export function safeDoiUrl(url: string | null | undefined): string | null {
  return url && url.startsWith('https://doi.org/') ? url : null
}

export function PaperLink({ pub }: { pub: Publication | null | undefined }) {
  if (!pub) return <span className="text-[#666666]">—</span>
  const href = safeDoiUrl(pub.url)
  if (!href) return <span title={pub.code}>{pub.citation}</span>
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      title={`${pub.code} — opens the journal article`}
      className="font-medium text-[#1b64be] underline-offset-4 hover:underline"
    >
      {pub.citation}
      <span aria-hidden> ↗</span>
      <span className="sr-only"> (opens in a new tab)</span>
    </a>
  )
}

/** Dot plot on a zoomed distance axis: filled = population mean, hollow = its closest individual. */
function PopulationDotPlot({ rows }: { rows: PopulationMatch[] }) {
  const [ref, width] = useElementWidth<HTMLDivElement>()
  const { containerRef, tip, show, hide } = useTooltip()
  const labelW = width < 560 ? 150 : 250
  const plotW = Math.max(100, width - labelW - 16)
  const all = rows.flatMap((r) => [r.mean_distance, r.min_distance])
  const lo = Math.floor(Math.min(...all) * 500) / 500
  const hi = Math.ceil(Math.max(...all) * 500) / 500
  const x = (v: number) => ((v - lo) / (hi - lo || 1)) * plotW
  const ticks: number[] = []
  for (let t = lo; t <= hi + 1e-9; t += (hi - lo) / 4) ticks.push(t)
  const row = 26
  const h = rows.length * row + 34

  return (
    <div ref={containerRef} className="relative">
      <div ref={ref} className="w-full">
        {width > 0 ? (
          <svg width={width} height={h} role="img" aria-label="Closest ancient populations by genetic distance">
            <g transform={`translate(${labelW},0)`}>
              {ticks.map((t) => (
                <g key={t}>
                  <line x1={x(t)} x2={x(t)} y1={0} y2={rows.length * row} stroke={INK.grid} />
                  <text x={x(t)} y={rows.length * row + 16} fontSize={11} textAnchor="middle" fill={INK.secondary} className="tabular-nums">
                    {t.toFixed(3)}
                  </text>
                </g>
              ))}
              <text x={0} y={rows.length * row + 31} fontSize={11} fill={INK.secondary}>
                ← more similar
              </text>
              <text x={plotW} y={rows.length * row + 31} fontSize={11} textAnchor="end" fill={INK.secondary}>
                allele-sharing distance
              </text>
            </g>
            {rows.map((r, i) => {
              const cy = i * row + row / 2
              const body = (
                <>
                  <TipRow value={r.mean_distance.toFixed(4)} label="mean distance" />
                  <TipRow value={r.min_distance.toFixed(4)} label="closest individual" />
                  <div className="mt-1 text-[#666666]">
                    {prettyPopulation(r.population)} · {r.n_individuals} {r.n_individuals === 1 ? 'genome' : 'genomes'} · {r.date_display}
                  </div>
                </>
              )
              return (
                <g
                  key={r.population}
                  tabIndex={0}
                  className="outline-none"
                  onPointerMove={(e) => show(e, body)}
                  onPointerLeave={hide}
                  onFocus={(e) => show(e.currentTarget, body)}
                  onBlur={hide}
                >
                  <rect x={0} y={i * row} width={width} height={row} fill={i % 2 ? 'transparent' : '#fafafa'} />
                  <text x={0} y={cy + 4} fontSize={12} fill={INK.primary}>
                    <tspan fill={INK.secondary} className="tabular-nums">{String(r.rank).padStart(2, ' ')}  </tspan>
                    {prettyPopulation(r.population).slice(0, width < 560 ? 20 : 34)}
                  </text>
                  <g transform={`translate(${labelW},0)`}>
                    <line x1={x(r.min_distance)} x2={x(r.mean_distance)} y1={cy} y2={cy} stroke={INK.axis} strokeWidth={1.5} />
                    <circle cx={x(r.min_distance)} cy={cy} r={4} fill={INK.surface} stroke={SLOT.blue} strokeWidth={1.5} />
                    <circle cx={x(r.mean_distance)} cy={cy} r={5} fill={SLOT.blue} stroke={INK.surface} strokeWidth={2} />
                  </g>
                </g>
              )
            })}
          </svg>
        ) : null}
      </div>
      <Tooltip tip={tip} width={width} />
    </div>
  )
}

function IndividualCard({ m }: { m: IndividualMatch }) {
  return (
    <article className="flex flex-col rounded-xl border bg-white p-4 shadow-sm">
      <div className="flex items-start justify-between gap-2">
        <span className="inline-flex h-6 min-w-6 items-center justify-center rounded-full bg-slate-900 px-1.5 text-xs font-semibold text-white">
          {m.rank}
        </span>
        <span className="text-xs tabular-nums text-[#666666]">distance {m.asd.toFixed(4)}</span>
      </div>
      <h4 className="mt-2 text-sm font-semibold text-[#191919]">{prettyPopulation(m.population)}</h4>
      <p className="text-xs text-[#666666]">
        {formatYear(yearFromBp(m.date_bp))} · {m.political_entity}
      </p>
      <p className="mt-1 line-clamp-2 text-xs text-[#444]">{m.locality}</p>
      <dl className="mt-3 grid grid-cols-2 gap-x-3 gap-y-1 text-xs">
        <dt className="text-[#666666]">Individual</dt>
        <dd className="truncate text-right font-mono">{m.genetic_id}</dd>
        {m.y_haplogroup ? (
          <>
            <dt className="text-[#666666]">Y-DNA</dt>
            <dd className="truncate text-right">{m.y_haplogroup}</dd>
          </>
        ) : null}
        {m.mt_haplogroup ? (
          <>
            <dt className="text-[#666666]">mtDNA</dt>
            <dd className="truncate text-right">{m.mt_haplogroup}</dd>
          </>
        ) : null}
        <dt className="text-[#666666]">SNPs compared</dt>
        <dd className="text-right tabular-nums">{m.snps_compared.toLocaleString()}</dd>
      </dl>
      <div className="mt-auto border-t pt-2 text-xs">
        <span className="text-[#666666]">Published in </span>
        <PaperLink pub={m.publication} />
      </div>
    </article>
  )
}

export function Matches({
  id,
  populations,
  individuals,
}: {
  id?: string
  populations: PopulationMatch[]
  individuals: IndividualMatch[]
}) {
  const [showAll, setShowAll] = useState(false)
  const topPops = populations.slice(0, 12)
  return (
    <div id={id} className="scroll-mt-28 space-y-5">
      {topPops.length > 0 ? (
        <ChartCard
          title="Your closest ancient populations"
          subtitle={
            <>
              Ranked by average genome-wide distance between you and every sample in the group. Your closest is{' '}
              <strong className="font-semibold text-[#191919]">{prettyPopulation(topPops[0].population)}</strong> ({topPops[0].date_display}).
              Differences are small, so read the order rather than the size of the gaps.
            </>
          }
          table={
            <DataTable
              columns={[
                { key: 'rank', label: '#', align: 'right' },
                { key: 'pop', label: 'Population' },
                { key: 'n', label: 'Genomes', align: 'right' },
                { key: 'mean', label: 'Mean distance', align: 'right' },
                { key: 'min', label: 'Closest', align: 'right' },
                { key: 'date', label: 'Date' },
                { key: 'place', label: 'Country' },
              ]}
              rows={populations.map((p) => ({
                rank: p.rank,
                pop: prettyPopulation(p.population),
                n: p.n_individuals,
                mean: p.mean_distance.toFixed(4),
                min: p.min_distance.toFixed(4),
                date: p.date_display,
                place: p.political_entity,
              }))}
            />
          }
          footer={
            <ul className="flex flex-wrap gap-x-5 gap-y-1">
              <LegendItem color={SLOT.blue} label="Population average" />
              <LegendItem color={SLOT.blue} hollow label="Closest individual in the group" />
            </ul>
          }
        >
          <PopulationDotPlot rows={topPops} />
        </ChartCard>
      ) : null}

      {individuals.length > 0 ? (
        <section className="rounded-xl border bg-slate-50 p-5 sm:p-6">
          <header className="mb-4 flex flex-wrap items-end justify-between gap-3">
            <div>
              <h3 className="text-base font-semibold text-[#191919]">Your closest ancient individuals</h3>
              <p className="mt-1 max-w-3xl text-sm text-[#666666]">
                The single genomes most similar to yours, each linked to the study that published it.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setShowAll((s) => !s)}
              className="rounded-md border bg-white px-3 py-1.5 text-xs font-medium text-[#191919] hover:bg-slate-100"
              aria-expanded={showAll}
            >
              {showAll ? 'Show top 6' : `Show all ${individuals.length}`}
            </button>
          </header>
          {showAll ? (
            <div className="overflow-x-auto rounded-lg border bg-white p-3">
              <DataTable
                columns={[
                  { key: 'rank', label: '#', align: 'right' },
                  { key: 'pop', label: 'Population' },
                  { key: 'id', label: 'Individual' },
                  { key: 'date', label: 'Lived' },
                  { key: 'country', label: 'Country' },
                  { key: 'asd', label: 'Distance', align: 'right' },
                  { key: 'snps', label: 'SNPs', align: 'right' },
                  { key: 'src', label: 'Source' },
                ]}
                rows={individuals.map((m) => ({
                  rank: m.rank,
                  pop: prettyPopulation(m.population),
                  id: <span className="font-mono text-xs">{m.genetic_id}</span>,
                  date: m.date_display,
                  country: m.political_entity,
                  asd: m.asd.toFixed(4),
                  snps: m.snps_compared.toLocaleString(),
                  src: <PaperLink pub={m.publication} />,
                }))}
              />
            </div>
          ) : (
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {individuals.slice(0, 6).map((m) => (
                <IndividualCard key={m.genetic_id} m={m} />
              ))}
            </div>
          )}
        </section>
      ) : null}
    </div>
  )
}
