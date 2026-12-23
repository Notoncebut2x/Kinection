import { CartesianGrid, ResponsiveContainer, Scatter, ScatterChart, Tooltip, XAxis, YAxis, ZAxis } from 'recharts'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import type { Pca, PcaPoint } from '@/types/report'

const COLORS = {
  background: '#c3cad6',
  topPopulation: '#2a6fdb',
  you: '#d9622b',
}

interface Datum {
  x: number
  y: number
  label: string
  detail: string
}

const toDatum = (p: PcaPoint): Datum => ({
  x: p.pc1,
  y: p.pc2,
  label: p.population || p.id,
  detail: p.date_bp != null ? `${p.id} · ${Math.round(p.date_bp).toLocaleString()} BP` : p.id,
})

function PcaTooltip({ active, payload }: { active?: boolean; payload?: Array<{ payload: Datum }> }) {
  if (!active || !payload?.length) return null
  const d = payload[0].payload
  return (
    <div className="rounded-md border bg-card px-2 py-1 text-xs shadow-sm">
      <div className="font-semibold">{d.label}</div>
      <div className="text-muted-foreground">{d.detail}</div>
    </div>
  )
}

export function PcaChart({ pca }: { pca: Pca }) {
  const modern = pca.modern_coords
  const points = pca.ancient_points ?? []
  const hasData = modern != null && modern.length >= 2 && modern[0] != null && modern[1] != null && points.length > 0

  const varPct = (i: number) => {
    const v = pca.variance_explained?.[i]
    return v != null ? ` (${(v * 100).toFixed(1)}%)` : ''
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Genetic map (PCA)</CardTitle>
        <p className="text-sm text-muted-foreground">
          {hasData
            ? `You, projected onto the first two principal components of ${(pca.n_ancient_total ?? points.length).toLocaleString()} high-coverage ancient genomes (${points.length.toLocaleString()} shown). Nearby points have similar genome-wide ancestry.`
            : 'PCA was not computed for this report (too few high-coverage reference samples).'}
        </p>
      </CardHeader>
      {hasData ? (
        <CardContent>
          <div className="h-96 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <ScatterChart margin={{ top: 8, right: 16, bottom: 24, left: 8 }}>
                <CartesianGrid strokeDasharray="3 3" />
                <XAxis type="number" dataKey="x" name="PC1" fontSize={12} tickFormatter={(v: number) => v.toFixed(0)}
                  label={{ value: `PC1${varPct(0)}`, position: 'insideBottom', offset: -12, fontSize: 12 }} />
                <YAxis type="number" dataKey="y" name="PC2" fontSize={12} tickFormatter={(v: number) => v.toFixed(0)}
                  label={{ value: `PC2${varPct(1)}`, angle: -90, position: 'insideLeft', fontSize: 12 }} />
                <ZAxis range={[14, 14]} />
                <Tooltip content={<PcaTooltip />} cursor={false} />
                <Scatter name="Ancient samples" data={points.filter((p) => !p.top_population).map(toDatum)}
                  fill={COLORS.background} fillOpacity={0.6} isAnimationActive={false} />
                <Scatter name="Your closest populations" data={points.filter((p) => p.top_population).map(toDatum)}
                  fill={COLORS.topPopulation} isAnimationActive={false} />
                <Scatter name="You"
                  data={[{ x: modern![0] as number, y: modern![1] as number, label: 'You', detail: 'Projected modern sample' }]}
                  fill={COLORS.you} shape="star" isAnimationActive={false} legendType="star">
                </Scatter>
              </ScatterChart>
            </ResponsiveContainer>
          </div>
          <ul className="mt-3 flex flex-wrap gap-x-5 gap-y-1 text-xs text-muted-foreground">
            <li className="flex items-center gap-1.5"><span className="inline-block h-2.5 w-2.5 rounded-full" style={{ background: COLORS.you }} />You</li>
            <li className="flex items-center gap-1.5"><span className="inline-block h-2.5 w-2.5 rounded-full" style={{ background: COLORS.topPopulation }} />Your closest ancient populations</li>
            <li className="flex items-center gap-1.5"><span className="inline-block h-2.5 w-2.5 rounded-full" style={{ background: COLORS.background }} />Other ancient samples</li>
          </ul>
        </CardContent>
      ) : null}
    </Card>
  )
}
