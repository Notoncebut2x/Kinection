import type { Admixture } from '@/types/report'
import { INK, SLOT, SOURCE_INFO, inkOn, pct, sourceColor, sourceName } from '@/lib/viz'
import { ChartCard, DataTable, TipRow, Tooltip, useElementWidth, useTooltip } from '@/components/viz/primitives'

interface Part {
  key: string
  value: number
  lo: number | null
  hi: number | null
  color: string
}

function parts(admixture: Admixture): Part[] {
  return Object.entries(admixture.proportions)
    .map(([key, value]) => {
      const ci = admixture.ci95[key]
      return { key, value, lo: ci ? ci[0] : null, hi: ci ? ci[1] : null, color: sourceColor(key) }
    })
    .sort((a, b) => b.value - a.value)
}

/**
 * Tall segmented bar (one whole → its parts). 28px, 4px corners per block,
 * 2px surface gaps, share printed inside only when it fits.
 */
export function SegmentedBar({ data, height = 28 }: { data: Part[]; height?: number }) {
  const [ref, width] = useElementWidth<HTMLDivElement>()
  const { containerRef, tip, show, hide } = useTooltip()
  const visible = data.filter((d) => d.value > 0)
  const gap = 2
  const usable = Math.max(0, width - gap * (visible.length - 1))
  return (
    <div ref={containerRef} className="relative">
      <div
        ref={ref}
        className="flex w-full"
        style={{ gap, height }}
        role="img"
        aria-label={`Ancestry composition: ${visible.map((d) => `${sourceName(d.key)} ${pct(d.value)}`).join(', ')}`}
      >
        {visible.map((d) => {
          const w = usable * d.value
          const label = pct(d.value)
          const fits = w >= label.length * 7.5 + 14
          const tipBody = (
            <>
              <TipRow value={pct(d.value, 1)} label={sourceName(d.key)} swatch={d.color} />
              {d.lo != null && d.hi != null ? (
                <div className="mt-0.5 text-[#666666]">95% range {pct(d.lo, 1)}–{pct(d.hi, 1)}</div>
              ) : null}
            </>
          )
          return (
            <div
              key={d.key}
              tabIndex={0}
              className="flex items-center rounded outline-none ring-slate-900 transition-[filter] hover:brightness-110 focus-visible:ring-2"
              style={{ width: `${d.value * 100}%`, background: d.color, minWidth: 2 }}
              onPointerMove={(e) => show(e, tipBody)}
              onPointerLeave={hide}
              onFocus={(e) => show(e.currentTarget, tipBody)}
              onBlur={hide}
            >
              {fits ? (
                <span className="pl-2 text-xs font-semibold" style={{ color: inkOn(d.color) }}>
                  {label}
                </span>
              ) : null}
            </div>
          )
        })}
      </div>
      <Tooltip tip={tip} width={width} />
    </div>
  )
}

/** Ranked horizontal bars with 95% bootstrap whiskers (one hue). */
function RankedBars({ data }: { data: Part[] }) {
  const [ref, width] = useElementWidth<HTMLDivElement>()
  const { containerRef, tip, show, hide } = useTooltip()
  const labelW = width < 520 ? 118 : 190
  const valueW = 56
  const plotW = Math.max(60, width - labelW - valueW)
  const max = Math.max(...data.map((d) => d.hi ?? d.value), 0.05)
  const scaleMax = Math.ceil(max * 10) / 10
  const x = (v: number) => (v / scaleMax) * plotW
  const row = 34
  const barH = 14
  const ticks = Array.from({ length: Math.round(scaleMax * 10) + 1 }, (_, i) => i / 10).filter((_, i, a) => a.length <= 6 || i % 2 === 0)
  const h = data.length * row + 24

  return (
    <div ref={containerRef} className="relative">
      <div ref={ref} className="w-full">
        {width > 0 ? (
          <svg width={width} height={h} role="img" aria-label="Ancestry proportions with 95% confidence ranges">
            <g transform={`translate(${labelW},0)`}>
              {ticks.map((t) => (
                <g key={t}>
                  <line x1={x(t)} x2={x(t)} y1={0} y2={data.length * row} stroke={t === 0 ? INK.axis : INK.grid} strokeWidth={1} />
                  <text x={x(t)} y={data.length * row + 16} textAnchor="middle" fontSize={11} fill={INK.secondary} className="tabular-nums">
                    {Math.round(t * 100)}%
                  </text>
                </g>
              ))}
            </g>
            {data.map((d, i) => {
              const y = i * row + (row - barH) / 2
              const w = Math.max(2, x(d.value))
              const r = Math.min(4, w / 2)
              const tipBody = (
                <>
                  <TipRow value={pct(d.value, 1)} label={sourceName(d.key)} />
                  {d.lo != null && d.hi != null ? <div className="mt-0.5 text-[#666666]">95% range {pct(d.lo, 1)}–{pct(d.hi, 1)}</div> : null}
                </>
              )
              return (
                <g
                  key={d.key}
                  tabIndex={0}
                  className="outline-none focus-visible:opacity-80"
                  onPointerMove={(e) => show(e, tipBody)}
                  onPointerLeave={hide}
                  onFocus={(e) => show(e.currentTarget, tipBody)}
                  onBlur={hide}
                >
                  <rect x={0} y={i * row} width={width} height={row} fill="transparent" />
                  <circle cx={6} cy={i * row + row / 2} r={4} fill={d.color} />
                  <text x={16} y={i * row + row / 2 + 4} fontSize={12.5} fill={INK.primary}>
                    {width < 520 ? d.key.replace('_', ' ') : sourceName(d.key)}
                  </text>
                  <g transform={`translate(${labelW},0)`}>
                    {/* square at the baseline, 4px rounded data-end */}
                    <path
                      d={`M0,${y} H${w - r} Q${w},${y} ${w},${y + r} V${y + barH - r} Q${w},${y + barH} ${w - r},${y + barH} H0 Z`}
                      fill={SLOT.blue}
                    />
                    {d.lo != null && d.hi != null ? (
                      <g stroke={INK.primary} strokeWidth={1.5}>
                        <line x1={x(d.lo)} x2={x(d.hi)} y1={y + barH / 2} y2={y + barH / 2} />
                        <line x1={x(d.lo)} x2={x(d.lo)} y1={y + 3} y2={y + barH - 3} />
                        <line x1={x(d.hi)} x2={x(d.hi)} y1={y + 3} y2={y + barH - 3} />
                      </g>
                    ) : null}
                    <text x={x(d.hi ?? d.value) + 8} y={y + barH / 2 + 4} fontSize={12} fontWeight={600} fill={INK.primary} className="tabular-nums">
                      {pct(d.value)}
                    </text>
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

export function AncestryComposition({ admixture, id }: { admixture: Admixture; id?: string }) {
  const data = parts(admixture)
  const top = data[0]
  const table = (
    <DataTable
      columns={[
        { key: 'source', label: 'Ancestral population' },
        { key: 'share', label: 'Share', align: 'right' },
        { key: 'ci', label: '95% range', align: 'right' },
        { key: 'ref', label: 'Reference genomes', align: 'right' },
      ]}
      rows={data.map((d) => ({
        source: `${sourceName(d.key)} (${d.key})`,
        share: pct(d.value, 1),
        ci: d.lo != null && d.hi != null ? `${pct(d.lo, 1)}–${pct(d.hi, 1)}` : '—',
        ref: admixture.sources[d.key]?.n_individuals?.toLocaleString() ?? '—',
      }))}
    />
  )

  return (
    <ChartCard
      id={id}
      title="Your deep ancestry"
      subtitle={
        <>
          Modelled as a mix of six ancient source populations. Your largest component is{' '}
          <strong className="font-semibold text-[#191919]">{sourceName(top.key)}</strong> at {pct(top.value)}.
        </>
      }
      table={table}
      footer={
        <>
          Fitted on {admixture.n_snps_used.toLocaleString()} SNPs with non-negative least squares. Ranges are 95% intervals from{' '}
          {admixture.n_bootstrap} chromosome-block bootstrap resamples. Model residual {admixture.residual.toFixed(3)}: lower means the
          six sources explain your genome better.
        </>
      }
    >
      <SegmentedBar data={data} />
      <ul className="mt-3 flex flex-wrap gap-x-4 gap-y-1.5 text-xs text-[#666666]">
        {data.map((d) => (
          <li key={d.key} className="flex items-center gap-1.5">
            <span className="inline-block h-2.5 w-3.5 rounded-sm" style={{ background: d.color }} />
            {sourceName(d.key)}
          </li>
        ))}
      </ul>

      <div className="mt-6 grid gap-6 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
        <div>
          <h4 className="mb-2 text-sm font-medium text-[#191919]">Share and uncertainty</h4>
          <RankedBars data={data} />
        </div>
        <div className="grid content-start gap-3 sm:grid-cols-2 lg:grid-cols-1 xl:grid-cols-2">
          {data.slice(0, 4).map((d) => {
            const info = SOURCE_INFO[d.key]
            return (
              <article key={d.key} className="rounded-lg border bg-slate-50/60 p-3">
                <div className="flex items-center gap-2">
                  <span className="inline-block h-2.5 w-2.5 rounded-full" style={{ background: d.color }} />
                  <h5 className="text-sm font-semibold text-[#191919]">{info?.name ?? d.key}</h5>
                  <span className="ml-auto text-sm font-semibold tabular-nums text-[#191919]">{pct(d.value)}</span>
                </div>
                {info ? (
                  <>
                    <p className="mt-0.5 text-xs text-[#666666]">{info.era}</p>
                    <p className="mt-1.5 text-xs leading-relaxed text-[#444]">{info.blurb}</p>
                  </>
                ) : null}
              </article>
            )
          })}
        </div>
      </div>
    </ChartCard>
  )
}
