import { useEffect, useMemo } from 'react'
import { CircleMarker, MapContainer, Popup, TileLayer, useMap } from 'react-leaflet'
import { latLngBounds } from 'leaflet'
import 'leaflet/dist/leaflet.css'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import type { GeoJsonFeatureCollection } from '@/types/report'

type MatchType = 'autosomal' | 'y_tmrca' | 'mt_tmrca'

const LAYERS: Record<MatchType, { label: string; color: string }> = {
  autosomal: { label: 'Genome-wide match (ASD)', color: '#2a6fdb' },
  y_tmrca: { label: 'Paternal lineage (Y TMRCA)', color: '#d9622b' },
  mt_tmrca: { label: 'Maternal lineage (mt TMRCA)', color: '#1d9a6c' },
}

interface Point {
  key: string
  lat: number
  lon: number
  type: MatchType
  props: Record<string, unknown>
}

function toPoints(geojson: GeoJsonFeatureCollection | null): Point[] {
  if (!geojson) return []
  const out: Point[] = []
  geojson.features.forEach((f, i) => {
    const coords = f.geometry?.coordinates
    const type = f.properties?.match_type as MatchType
    if (!Array.isArray(coords) || coords.length < 2 || !(type in LAYERS)) return
    const [lon, lat] = coords as [number, number]
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) return
    out.push({ key: `${type}-${f.properties.genetic_id ?? i}-${i}`, lat, lon, type, props: f.properties })
  })
  return out
}

function FitBounds({ points }: { points: Point[] }) {
  const map = useMap()
  useEffect(() => {
    if (points.length === 0) return
    const bounds = latLngBounds(points.map((p) => [p.lat, p.lon] as [number, number]))
    map.fitBounds(bounds, { padding: [24, 24], maxZoom: 6 })
  }, [map, points])
  return null
}

function fmt(v: unknown, digits = 0): string {
  return typeof v === 'number' && Number.isFinite(v) ? v.toLocaleString(undefined, { maximumFractionDigits: digits }) : '—'
}

function PopupBody({ p }: { p: Point }) {
  const s = (k: string) => (p.props[k] == null || p.props[k] === '' ? '—' : String(p.props[k]))
  return (
    <div className="space-y-0.5 text-xs">
      <div className="font-semibold">{s('population')}</div>
      <div>
        {s('genetic_id')} · {s('date_display')}
      </div>
      <div className="text-muted-foreground">{s('locality')}</div>
      {p.type === 'autosomal' ? (
        <div>
          ASD {fmt(p.props.asd_distance, 4)} · rank {s('rank')} · {fmt(p.props.snps_compared)} SNPs
        </div>
      ) : (
        <div>
          {p.type === 'y_tmrca' ? `Y ${s('ancient_y_haplogroup')}` : `mt ${s('ancient_mt_haplogroup')}`} · TMRCA ≈{' '}
          {fmt(p.props.tmrca_yr)} y (95% CI {fmt(p.props.tmrca_lo_95)}–{fmt(p.props.tmrca_hi_95)})
        </div>
      )}
    </div>
  )
}

export function MatchMap({ geojson }: { geojson: GeoJsonFeatureCollection | null }) {
  const points = useMemo(() => toPoints(geojson), [geojson])
  const present = (Object.keys(LAYERS) as MatchType[]).filter((t) => points.some((p) => p.type === t))

  return (
    <Card>
      <CardHeader>
        <CardTitle>Where your closest ancient matches lived</CardTitle>
        <p className="text-sm text-muted-foreground">
          {points.length > 0
            ? `${points.length} ancient samples with known coordinates. Click a point for details.`
            : 'No match locations are available for this report.'}
        </p>
      </CardHeader>
      <CardContent>
        {points.length > 0 ? (
          <>
            <div className="h-96 w-full overflow-hidden rounded-md border">
              <MapContainer center={[45, 20]} zoom={3} className="h-full w-full" scrollWheelZoom={false}>
                <TileLayer
                  attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
                  url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
                />
                <FitBounds points={points} />
                {points.map((p) => (
                  <CircleMarker
                    key={p.key}
                    center={[p.lat, p.lon]}
                    radius={p.type === 'autosomal' ? 6 : 8}
                    pathOptions={{ color: '#ffffff', weight: 1.5, fillColor: LAYERS[p.type].color, fillOpacity: 0.85 }}
                  >
                    <Popup>
                      <PopupBody p={p} />
                    </Popup>
                  </CircleMarker>
                ))}
              </MapContainer>
            </div>
            <ul className="mt-3 flex flex-wrap gap-x-5 gap-y-1 text-xs text-muted-foreground">
              {present.map((t) => (
                <li key={t} className="flex items-center gap-1.5">
                  <span className="inline-block h-2.5 w-2.5 rounded-full" style={{ background: LAYERS[t].color }} />
                  {LAYERS[t].label}
                </li>
              ))}
            </ul>
          </>
        ) : null}
      </CardContent>
    </Card>
  )
}
