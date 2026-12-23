import { useMemo } from 'react'
import { CartesianGrid, LabelList, ResponsiveContainer, Scatter, ScatterChart, Tooltip, XAxis, YAxis, ZAxis } from 'recharts'
import type { Pca, PcaPoint } from '@/types/report'
import { INK, SLOT, formatYear, prettyPopulation, yearFromBp } from '@/lib/viz'
import { ChartCard, DataTable, LegendItem, starPoints } from '@/components/viz/primitives'

interface Datum {
  x: number
  y: number
  label: string
  detail: string
}

const toDatum = (p: PcaPoint): Datum => ({
  x: p.pc1,
  y: p.pc2,
  label: prettyPopulation(p.population || p.id),
  detail: p.date_bp != null ? `${p.id} · ${formatYear(yearFromBp(p.date_bp))}` : p.id,
})

function PcaTooltip({ active, payload }: { active?: boolean; payload?: Array<{ payload: Datum }> }) {
  if (!active || !payload?.length) return null
  const d = payload[0].payload
  return (
    <div className="rounded-md border bg-white px-3 py-2 text-xs shadow-lg">
      <div className="font-semibold text-[#191919]">{d.label}</div>
      <div className="text-[#666666]">{d.detail}</div>
      <div className="mt-0.5 tabular-nums text-[#666666]">
        PC1 {d.x.toFixed(2)} · PC2 {d.y.toFixed(2)}
      </div>
    </div>
  )
}

function Star(props: { cx?: number; cy?: number }) {
  const { cx = 0, cy = 0 } = props
  return (
    <g transform={`translate(${cx},${cy})`}>
      <polygon points={starPoints(11)} fill={SLOT.orange} stroke={INK.surface} strokeWidth={2} />
    </g>
  )
}

export function PcaChart({ pca, id }: { pca: Pca; id?: string }) {
  const modern = pca.modern_coords
  const points = useMemo(() => pca.ancient_points ?? [], [pca.ancient_points])
  const hasData = modern != null && modern.length >= 2 && modern[0] != null && modern[1] != null && points.length > 0
  const context = useMemo(() => points.filter((p) => !p.top_population).map(toDatum), [points])
  const top = useMemo(() => points.filter((p) => p.top_population).map(toDatum), [points])

  const varPct = (i: number) => {
    const v = pca.variance_explained?.[i]
    return v != null ? ` · ${(v * 100).toFixed(1)}% of variation` : ''
  }

  if (!hasData) {
    return (
      <ChartCard id={id} title="Your place on the genetic map" subtitle="PCA was not computed for this report (too few high-coverage reference genomes).">
        <span />
      </ChartCard>
    )
  }

  const you: Datum = { x: modern![0] as number, y: modern![1] as number, label: 'You', detail: 'Your genome, projected onto the ancient PCA' }
  const centroids = Object.entries(
    points.filter((p) => p.top_population).reduce<Record<string, { n: number; x: number; y: number }>>((acc, p) => {
      const c = (acc[p.population] ??= { n: 0, x: 0, y: 0 })
      c.n += 1
      c.x += p.pc1
      c.y += p.pc2
      return acc
    }, {}),
  )
    .map(([pop, c]) => ({ pop, n: c.n, x: c.x / c.n, y: c.y / c.n, d: Math.hypot(c.x / c.n - you.x, c.y / c.n - you.y) }))
    .sort((a, b) => a.d - b.d)

  return (
    <ChartCard
      id={id}
      title="Your place on the genetic map"
      subtitle={`Principal component analysis of ${(pca.n_ancient_total ?? points.length).toLocaleString()} high-coverage ancient genomes (${points.length.toLocaleString()} shown), with your genome projected in. Points close together have similar genome-wide ancestry.`}
      table={
        <DataTable
          columns={[
            { key: 'name', label: 'Point' },
            { key: 'n', label: 'Samples shown', align: 'right' },
            { key: 'x', label: 'PC1', align: 'right' },
            { key: 'y', label: 'PC2', align: 'right' },
          ]}
          rows={[
            { name: 'You', n: '—', x: you.x.toFixed(2), y: you.y.toFixed(2) },
            ...centroids.map((c) => ({ name: `${prettyPopulation(c.pop)} (average)`, n: c.n, x: c.x.toFixed(2), y: c.y.toFixed(2) })),
          ]}
        />
      }
      footer={
        <>
          <ul className="mb-2 flex flex-wrap gap-x-5 gap-y-1">
            <LegendItem shape="star" color={SLOT.orange} label="You" />
            <LegendItem color={SLOT.blue} label="Your closest ancient populations" />
            <LegendItem color={INK.muted} label="Other ancient genomes" />
          </ul>
          The first two components capture only a few percent of total genetic variation, so treat this as a rough picture of where you
          sit, not a precise placement.
        </>
      }
    >
      <div className="h-[26rem] w-full">
        <ResponsiveContainer width="100%" height="100%">
          <ScatterChart margin={{ top: 12, right: 16, bottom: 28, left: 4 }}>
            <CartesianGrid stroke={INK.grid} />
            <XAxis
              type="number"
              dataKey="x"
              name="PC1"
              fontSize={11}
              tick={{ fill: INK.secondary }}
              stroke={INK.axis}
              tickFormatter={(v: number) => v.toFixed(0)}
              label={{ value: `PC1${varPct(0)}`, position: 'insideBottom', offset: -16, fontSize: 11, fill: INK.secondary }}
            />
            <YAxis
              type="number"
              dataKey="y"
              name="PC2"
              fontSize={11}
              tick={{ fill: INK.secondary }}
              stroke={INK.axis}
              tickFormatter={(v: number) => v.toFixed(0)}
              label={{ value: `PC2${varPct(1)}`, angle: -90, position: 'insideLeft', fontSize: 11, fill: INK.secondary, dy: 60 }}
            />
            <ZAxis range={[28, 28]} />
            <Tooltip content={<PcaTooltip />} cursor={false} isAnimationActive={false} />
            <Scatter name="Other ancient genomes" data={context} fill={INK.muted} fillOpacity={0.7} isAnimationActive={false} />
            <Scatter name="Closest populations" data={top} fill={SLOT.blue} stroke={INK.surface} strokeWidth={1} isAnimationActive={false} />
            <Scatter name="You" data={[you]} shape={<Star />} isAnimationActive={false}>
              <LabelList dataKey="label" position="right" offset={14} fontSize={12} fontWeight={600} fill={INK.primary} />
            </Scatter>
          </ScatterChart>
        </ResponsiveContainer>
      </div>
    </ChartCard>
  )
}
