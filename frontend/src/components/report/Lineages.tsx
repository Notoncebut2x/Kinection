import type { HaplogroupMatch, ModernIndividual, TmrcaMatch, YTmrca } from '@/types/report'
import { INK, SLOT, formatYear, prettyPopulation, yearFromBp } from '@/lib/viz'
import { ChartCard, DataTable, LegendItem, TipRow, Tooltip, useElementWidth, useTooltip } from '@/components/viz/primitives'

const LANES = [
  { id: 'Y+MT', label: 'Both lines' },
  { id: 'Y', label: 'Paternal (Y)' },
  { id: 'MT', label: 'Maternal (mt)' },
] as const

function LineageCard({ kind, call, n }: { kind: 'Y' | 'mt'; call: ModernIndividual['y_haplogroup']; n: number }) {
  const resolved = call.value && !/unknown|n\/a/i.test(call.value)
  return (
    <article className="rounded-xl border bg-white p-5 shadow-sm">
      <p className="text-xs font-medium uppercase tracking-wide text-[#666666]">
        {kind === 'Y' ? 'Paternal line · Y-DNA' : 'Maternal line · mtDNA'}
      </p>
      <p className="mt-2 text-3xl font-semibold text-[#191919]">{resolved ? call.value : 'Not resolved'}</p>
      <p className="mt-1 text-sm text-[#666666]">
        {resolved ? `${call.confidence} confidence` : 'Consumer arrays cover few of the markers needed'}
        {resolved && n > 0 ? ` · ${n} ancient ${n === 1 ? 'individual shares' : 'individuals share'} it` : ''}
      </p>
      <p className="mt-3 text-xs leading-relaxed text-[#444]">
        {kind === 'Y'
          ? 'Passed from father to son, the Y chromosome traces a single paternal line back through time.'
          : 'Passed from mother to child, mitochondrial DNA traces a single maternal line back through time.'}
      </p>
    </article>
  )
}

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s)

/** Lineage matches on a time axis, one lane per match type (position, not colour, carries type). */
function LineageTimeline({ matches }: { matches: HaplogroupMatch[] }) {
  const [ref, width] = useElementWidth<HTMLDivElement>()
  const { containerRef, tip, show, hide } = useTooltip()
  const pts = matches.filter((m) => Number.isFinite(m.date_bp)).map((m) => ({ ...m, year: yearFromBp(m.date_bp) }))
  if (pts.length === 0) return null
  const lanes = LANES.filter((l) => pts.some((p) => p.match_type === l.id))
  const labelW = 104
  const plotW = Math.max(100, width - labelW - 12)
  const minY = Math.floor(Math.min(...pts.map((p) => p.year)) / 1000) * 1000
  const maxY = Math.max(Math.ceil(Math.max(...pts.map((p) => p.year)) / 500) * 500, minY + 1000)
  const x = (yr: number) => ((yr - minY) / (maxY - minY)) * plotW
  const step = maxY - minY > 6000 ? 2000 : 1000
  const ticks: number[] = []
  for (let t = Math.ceil(minY / step) * step; t <= maxY; t += step) ticks.push(t)
  const laneH = 44
  const h = lanes.length * laneH + 28

  return (
    <div ref={containerRef} className="relative">
      <div ref={ref} className="w-full">
        {width > 0 ? (
          <svg width={width} height={h} role="img" aria-label="Ancient individuals sharing your lineages, by date">
            <g transform={`translate(${labelW},0)`}>
              {ticks.map((t) => (
                <g key={t}>
                  <line x1={x(t)} x2={x(t)} y1={0} y2={lanes.length * laneH} stroke={INK.grid} />
                  <text
                    x={x(t)}
                    y={lanes.length * laneH + 18}
                    fontSize={11}
                    textAnchor={x(t) > plotW - 32 ? 'end' : x(t) < 32 ? 'start' : 'middle'}
                    fill={INK.secondary}
                  >
                    {t === 0 ? '0' : formatYear(t)}
                  </text>
                </g>
              ))}
            </g>
            {lanes.map((l, li) => {
              const inLane = pts.filter((p) => p.match_type === l.id)
              return (
                <g key={l.id}>
                  <text x={0} y={li * laneH + laneH / 2 + 4} fontSize={12} fill={INK.primary}>
                    {l.label}
                  </text>
                  <line x1={labelW} x2={labelW + plotW} y1={li * laneH + laneH / 2} y2={li * laneH + laneH / 2} stroke={INK.axis} />
                  {inLane.map((p, i) => {
                    const cy = li * laneH + laneH / 2 + ((i % 3) - 1) * 9
                    const body = (
                      <>
                        <TipRow value={formatYear(p.year)} label={prettyPopulation(p.population)} />
                        <div className="mt-0.5 text-[#666666]">
                          {p.genetic_id} · {p.political_entity}
                        </div>
                        <div className="text-[#666666]">
                          {[p.ancient_y_haplogroup && `Y ${p.ancient_y_haplogroup}`, p.ancient_mt_haplogroup && `mt ${p.ancient_mt_haplogroup}`]
                            .filter(Boolean)
                            .join(' · ')}
                        </div>
                      </>
                    )
                    return (
                      <g
                        key={p.genetic_id}
                        tabIndex={0}
                        className="outline-none"
                        onPointerMove={(e) => show(e, body)}
                        onPointerLeave={hide}
                        onFocus={(e) => show(e.currentTarget, body)}
                        onBlur={hide}
                      >
                        <circle cx={labelW + x(p.year)} cy={cy} r={12} fill="transparent" />
                        <circle cx={labelW + x(p.year)} cy={cy} r={5} fill={SLOT.blue} stroke={INK.surface} strokeWidth={2} />
                      </g>
                    )
                  })}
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

/** Shared-ancestor estimates: hollow dot = when they lived, filled dot + line = TMRCA and 95% range (log scale). */
function TmrcaChart({ rows, kind }: { rows: TmrcaMatch[]; kind: 'Y' | 'mt' }) {
  const [ref, width] = useElementWidth<HTMLDivElement>()
  const { containerRef, tip, show, hide } = useTooltip()
  const data = rows.filter((r) => r.tmrca_yr != null && r.tmrca_yr > 0)
  if (data.length === 0) return <p className="text-sm text-[#666666]">No shared-ancestor estimates for this line.</p>
  const labelW = width < 560 ? 130 : 210
  const plotW = Math.max(100, width - labelW - 16)
  const vals = data.flatMap((r) => [r.tmrca_lo_95 ?? r.tmrca_yr!, r.tmrca_hi_95 ?? r.tmrca_yr!, r.date_bp]).filter((v) => v > 0)
  const lo = Math.pow(10, Math.floor(Math.log10(Math.min(...vals))))
  const hi = Math.pow(10, Math.ceil(Math.log10(Math.max(...vals))))
  const x = (v: number) => ((Math.log10(Math.max(v, lo)) - Math.log10(lo)) / (Math.log10(hi) - Math.log10(lo))) * plotW
  const ticks: number[] = []
  for (let d = lo; d <= hi; d *= 10) {
    ticks.push(d)
    if (d * 3 < hi) ticks.push(d * 3)
  }
  const row = 30
  const h = data.length * row + 30
  const fmt = (v: number) => (v >= 1000 ? `${(v / 1000).toLocaleString(undefined, { maximumFractionDigits: 1 })}k` : Math.round(v).toLocaleString())

  return (
    <div ref={containerRef} className="relative">
      <div ref={ref} className="w-full">
        {width > 0 ? (
          <svg width={width} height={h} role="img" aria-label={`${kind} shared-ancestor estimates`}>
            <g transform={`translate(${labelW},0)`}>
              {ticks.map((t) => (
                <g key={t}>
                  <line x1={x(t)} x2={x(t)} y1={0} y2={data.length * row} stroke={INK.grid} />
                  <text x={x(t)} y={data.length * row + 16} fontSize={11} textAnchor="middle" fill={INK.secondary} className="tabular-nums">
                    {fmt(t)}
                  </text>
                </g>
              ))}
              <text x={plotW} y={data.length * row + 29} fontSize={11} textAnchor="end" fill={INK.secondary}>
                years ago (log scale)
              </text>
            </g>
            {data.map((r, i) => {
              const cy = i * row + row / 2
              const body = (
                <>
                  <TipRow value={`≈ ${Math.round(r.tmrca_yr!).toLocaleString()} years ago`} label="shared ancestor" />
                  {r.tmrca_lo_95 != null && r.tmrca_hi_95 != null ? (
                    <div className="text-[#666666]">
                      95% range {Math.round(r.tmrca_lo_95).toLocaleString()}–{Math.round(r.tmrca_hi_95).toLocaleString()} years
                    </div>
                  ) : null}
                  <div className="mt-1 text-[#666666]">
                    {prettyPopulation(r.population)}, lived {r.date_display} · {r.n_diff} differences over{' '}
                    {(r.n_y_sites ?? r.n_mt_sites ?? 0).toLocaleString()} sites
                  </div>
                </>
              )
              return (
                <g
                  key={r.genetic_id}
                  tabIndex={0}
                  className="outline-none"
                  onPointerMove={(e) => show(e, body)}
                  onPointerLeave={hide}
                  onFocus={(e) => show(e.currentTarget, body)}
                  onBlur={hide}
                >
                  <rect x={0} y={i * row} width={width} height={row} fill="transparent" />
                  <text x={0} y={cy + 4} fontSize={12} fill={INK.primary}>
                    <title>{prettyPopulation(r.population)}</title>
                    {clip(prettyPopulation(r.population), width < 560 ? 18 : 30)}
                  </text>
                  <g transform={`translate(${labelW},0)`}>
                    {r.tmrca_lo_95 != null && r.tmrca_hi_95 != null ? (
                      <line x1={x(r.tmrca_lo_95)} x2={x(r.tmrca_hi_95)} y1={cy} y2={cy} stroke={SLOT.blue} strokeWidth={2} strokeLinecap="round" opacity={0.45} />
                    ) : null}
                    <circle cx={x(r.date_bp)} cy={cy} r={4} fill={INK.surface} stroke={INK.secondary} strokeWidth={1.5} />
                    <circle cx={x(r.tmrca_yr!)} cy={cy} r={5} fill={SLOT.blue} stroke={INK.surface} strokeWidth={2} />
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

function tmrcaTable(rows: TmrcaMatch[]) {
  return (
    <DataTable
      columns={[
        { key: 'pop', label: 'Population' },
        { key: 'id', label: 'Individual' },
        { key: 'lived', label: 'Lived' },
        { key: 'hg', label: 'Haplogroup' },
        { key: 'diff', label: 'Differences', align: 'right' },
        { key: 'tmrca', label: 'Shared ancestor (yrs ago)', align: 'right' },
        { key: 'ci', label: '95% range', align: 'right' },
      ]}
      rows={rows.map((r) => ({
        pop: prettyPopulation(r.population),
        id: <span className="font-mono text-xs">{r.genetic_id}</span>,
        lived: r.date_display,
        hg: r.ancient_y_haplogroup ?? r.ancient_mt_haplogroup ?? '—',
        diff: r.n_diff,
        tmrca: r.tmrca_yr != null ? Math.round(r.tmrca_yr).toLocaleString() : '—',
        ci: r.tmrca_lo_95 != null && r.tmrca_hi_95 != null ? `${Math.round(r.tmrca_lo_95).toLocaleString()}–${Math.round(r.tmrca_hi_95).toLocaleString()}` : '—',
      }))}
    />
  )
}

export function Lineages({
  id,
  modern,
  matches,
  tmrca,
}: {
  id?: string
  modern: ModernIndividual
  matches: HaplogroupMatch[]
  tmrca: YTmrca
}) {
  const nY = matches.filter((m) => m.match_type !== 'MT').length
  const nMt = matches.filter((m) => m.match_type !== 'Y').length
  return (
    <div id={id} className="scroll-mt-28 space-y-5">
      <div className="grid gap-4 md:grid-cols-2">
        <LineageCard kind="Y" call={modern.y_haplogroup} n={nY} />
        <LineageCard kind="mt" call={modern.mt_haplogroup} n={nMt} />
      </div>

      {matches.length > 0 ? (
        <ChartCard
          title="Ancient people who share your lineages"
          subtitle="Each dot is an ancient individual carrying your Y-DNA and/or mtDNA haplogroup, placed at the time they lived."
          table={
            <DataTable
              columns={[
                { key: 'type', label: 'Shares' },
                { key: 'pop', label: 'Population' },
                { key: 'date', label: 'Lived' },
                { key: 'place', label: 'Place' },
                { key: 'hg', label: 'Y / mt' },
                { key: 'qc', label: 'Data quality' },
              ]}
              rows={matches.map((m) => ({
                type: LANES.find((l) => l.id === m.match_type)?.label ?? m.match_type,
                pop: prettyPopulation(m.population),
                date: m.date_display,
                place: [m.locality, m.political_entity].filter(Boolean).join(', '),
                hg: [m.ancient_y_haplogroup, m.ancient_mt_haplogroup].filter(Boolean).join(' / '),
                qc: m.assessment,
              }))}
            />
          }
        >
          <LineageTimeline matches={matches} />
        </ChartCard>
      ) : (
        <p className="rounded-xl border bg-white p-5 text-sm text-[#666666] shadow-sm">
          No reliable lineage matches. Consumer DNA arrays cover only a small fraction of the markers that define the Y and mtDNA trees,
          so rather than list matches to a very broad haplogroup, none are shown.
        </p>
      )}

      {!tmrca.skipped && tmrca.matches.length > 0 ? (
        <ChartCard
          title="When did you share an ancestor?"
          subtitle="Estimated time to your most recent common paternal ancestor with each match, from the number of Y-DNA differences between you. These are order-of-magnitude estimates: the ranges are wide."
          table={tmrcaTable(tmrca.matches)}
          footer={
            <ul className="flex flex-wrap gap-x-5 gap-y-1">
              <LegendItem color={SLOT.blue} label="Shared ancestor (estimate and 95% range)" />
              <LegendItem color={INK.secondary} hollow label="When the ancient individual lived" />
            </ul>
          }
        >
          <TmrcaChart rows={tmrca.matches} kind="Y" />
        </ChartCard>
      ) : null}

      {!tmrca.mt_skipped && tmrca.mt_matches.length > 0 ? (
        <ChartCard
          title="Shared maternal ancestors"
          subtitle="The same estimate for your mtDNA matches. mtDNA changes slowly and arrays read few of its sites, so these ranges are wider still."
          table={tmrcaTable(tmrca.mt_matches)}
          footer={
            <ul className="flex flex-wrap gap-x-5 gap-y-1">
              <LegendItem color={SLOT.blue} label="Shared ancestor (estimate and 95% range)" />
              <LegendItem color={INK.secondary} hollow label="When the ancient individual lived" />
            </ul>
          }
        >
          <TmrcaChart rows={tmrca.mt_matches} kind="mt" />
        </ChartCard>
      ) : null}
    </div>
  )
}
