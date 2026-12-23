import { useEffect, useMemo, useState } from 'react'
import { CircleMarker, MapContainer, Popup, TileLayer, Tooltip as LeafletTooltip, useMap } from 'react-leaflet'
import { latLngBounds } from 'leaflet'
import 'leaflet/dist/leaflet.css'
import type { Report } from '@/types/report'
import { ERAS, INK, SLOT, inEra, parseDisplayYear, prettyPopulation, yearFromBp, type EraId } from '@/lib/viz'
import { ChartCard, DataTable, LegendItem } from '@/components/viz/primitives'
import { PaperLink } from '@/components/report/Matches'
import { cn } from '@/lib/utils'

type Layer = 'individual' | 'population' | 'lineage'

// Three layers = the three slots validated all-pairs for maps.
const LAYERS: Record<Layer, { label: string; color: string; radius: number }> = {
  individual: { label: 'Closest individuals', color: SLOT.blue, radius: 6 },
  population: { label: 'Closest populations', color: SLOT.orange, radius: 8 },
  lineage: { label: 'Share your Y or mt lineage', color: SLOT.aqua, radius: 6 },
}

interface Pt {
  key: string
  layer: Layer
  lat: number
  lon: number
  year: number | null
  title: string
  date: string
  place: string
  detail: string
  report: Report['top_individual_matches'][number] | null
}

function buildPoints(r: Report): Pt[] {
  const ok = (lat: unknown, lon: unknown) => typeof lat === 'number' && typeof lon === 'number' && Number.isFinite(lat) && Number.isFinite(lon)
  const out: Pt[] = []
  r.top_individual_matches.forEach((m) => {
    if (!ok(m.lat, m.lon)) return
    out.push({
      key: `i-${m.genetic_id}`, layer: 'individual', lat: m.lat, lon: m.lon, year: yearFromBp(m.date_bp),
      title: prettyPopulation(m.population), date: m.date_display, place: [m.locality, m.political_entity].filter(Boolean).join(', '),
      detail: `#${m.rank} closest individual · ${m.genetic_id} · distance ${m.asd.toFixed(4)}`, report: m,
    })
  })
  r.top_population_matches.forEach((p) => {
    if (!ok(p.lat, p.lon)) return
    out.push({
      key: `p-${p.population}`, layer: 'population', lat: p.lat, lon: p.lon, year: parseDisplayYear(p.date_display),
      title: prettyPopulation(p.population), date: p.date_display, place: p.political_entity,
      detail: `#${p.rank} closest population · ${p.n_individuals} ${p.n_individuals === 1 ? 'genome' : 'genomes'} · mean distance ${p.mean_distance.toFixed(4)}`, report: null,
    })
  })
  r.haplogroup_matches.forEach((h) => {
    if (!ok(h.lat, h.lon)) return
    const hg = [h.ancient_y_haplogroup && `Y ${h.ancient_y_haplogroup}`, h.ancient_mt_haplogroup && `mt ${h.ancient_mt_haplogroup}`].filter(Boolean).join(' · ')
    out.push({
      key: `h-${h.genetic_id}`, layer: 'lineage', lat: h.lat, lon: h.lon, year: yearFromBp(h.date_bp),
      title: prettyPopulation(h.population), date: h.date_display, place: [h.locality, h.political_entity].filter(Boolean).join(', '),
      detail: `${h.genetic_id} · ${hg}`, report: null,
    })
  })
  return out
}

/** Frame the closest matches; far-flung lineage sharers stay reachable by panning. */
function fitTo(points: Pt[]): Pt[] {
  const core = points.filter((p) => p.layer !== 'lineage')
  return core.length >= 3 ? core : points
}

function FitBounds({ points }: { points: Pt[] }) {
  const map = useMap()
  const sig = points.map((p) => p.key).join('|')
  useEffect(() => {
    if (points.length === 0) return
    map.fitBounds(latLngBounds(points.map((p) => [p.lat, p.lon] as [number, number])), { padding: [32, 32], maxZoom: 6 })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [map, sig])
  return null
}

function Chip({ active, onClick, children, swatch }: { active: boolean; onClick: () => void; children: React.ReactNode; swatch?: string }) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={cn(
        'inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium transition-colors',
        active ? 'border-slate-900 bg-slate-900 text-white' : 'bg-white text-[#444] hover:bg-slate-100',
      )}
    >
      {swatch ? <span className="inline-block h-2.5 w-2.5 rounded-full ring-2 ring-white" style={{ background: swatch }} /> : null}
      {children}
    </button>
  )
}

export function MatchMap({ report, id }: { report: Report; id?: string }) {
  const all = useMemo(() => buildPoints(report), [report])
  const [layers, setLayers] = useState<Record<Layer, boolean>>({ individual: true, population: true, lineage: true })
  const [era, setEra] = useState<EraId>('all')
  const present = (Object.keys(LAYERS) as Layer[]).filter((l) => all.some((p) => p.layer === l))
  const shown = all.filter((p) => layers[p.layer] && inEra(p.year, era))
  // Draw larger population markers underneath individuals.
  const ordered = [...shown].sort((a, b) => LAYERS[b.layer].radius - LAYERS[a.layer].radius)

  if (all.length === 0) {
    return (
      <ChartCard id={id} title="Where your matches lived" subtitle="No match locations are available for this report.">
        <span />
      </ChartCard>
    )
  }

  return (
    <ChartCard
      id={id}
      title="Where your matches lived"
      subtitle={`${all.length} ancient individuals and populations with known locations. Filter by layer or period; click a point for details.`}
      table={
        <DataTable
          columns={[
            { key: 'layer', label: 'Layer' },
            { key: 'title', label: 'Population' },
            { key: 'date', label: 'Date' },
            { key: 'place', label: 'Place' },
            { key: 'detail', label: 'Detail' },
          ]}
          rows={shown.map((p) => ({ layer: LAYERS[p.layer].label, title: p.title, date: p.date, place: p.place, detail: p.detail }))}
        />
      }
    >
      <div className="mb-3 flex flex-wrap items-center gap-x-4 gap-y-2" role="toolbar" aria-label="Map filters">
        <div className="flex flex-wrap gap-1.5">
          {present.map((l) => (
            <Chip key={l} active={layers[l]} swatch={LAYERS[l].color} onClick={() => setLayers((s) => ({ ...s, [l]: !s[l] }))}>
              {LAYERS[l].label}
            </Chip>
          ))}
        </div>
        <span className="hidden h-5 w-px bg-slate-200 sm:block" aria-hidden />
        <div className="flex flex-wrap gap-1.5">
          {ERAS.map((e) => (
            <Chip key={e.id} active={era === e.id} onClick={() => setEra(e.id)}>
              {e.label}
            </Chip>
          ))}
        </div>
      </div>

      <div className="relative h-[28rem] w-full overflow-hidden rounded-lg border">
        <MapContainer center={[50, 15]} zoom={4} className="kin-map h-full w-full" scrollWheelZoom={false} worldCopyJump>
          <TileLayer
            attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
            url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
          />
          <FitBounds points={fitTo(shown.length ? shown : all)} />
          {ordered.map((p) => (
            <CircleMarker
              key={p.key}
              center={[p.lat, p.lon]}
              radius={LAYERS[p.layer].radius}
              pathOptions={{ color: INK.surface, weight: 2, fillColor: LAYERS[p.layer].color, fillOpacity: 0.95 }}
            >
              <LeafletTooltip direction="top" offset={[0, -6]}>
                <span className="text-xs font-semibold">{p.title}</span> <span className="text-xs">· {p.date}</span>
              </LeafletTooltip>
              <Popup>
                <div className="min-w-[200px] space-y-1 text-xs">
                  <div className="flex items-center gap-1.5 text-[11px] uppercase tracking-wide text-[#666666]">
                    <span className="inline-block h-2 w-2 rounded-full" style={{ background: LAYERS[p.layer].color }} />
                    {LAYERS[p.layer].label}
                  </div>
                  <div className="text-sm font-semibold text-[#191919]">{p.title}</div>
                  <div>{p.date}</div>
                  <div className="text-[#666666]">{p.place}</div>
                  <div>{p.detail}</div>
                  {p.report?.publication ? (
                    <div className="pt-1">
                      <PaperLink pub={p.report.publication} />
                    </div>
                  ) : null}
                </div>
              </Popup>
            </CircleMarker>
          ))}
        </MapContainer>
        {shown.length === 0 ? (
          <div className="pointer-events-none absolute inset-0 z-[500] flex items-center justify-center">
            <p className="rounded-md bg-white/95 px-3 py-2 text-sm text-[#444] shadow">No matches in this period.</p>
          </div>
        ) : null}
      </div>
      <ul className="mt-3 flex flex-wrap gap-x-5 gap-y-1 text-xs text-[#666666]">
        {present.map((l) => (
          <LegendItem key={l} color={LAYERS[l].color} label={`${LAYERS[l].label} (${shown.filter((p) => p.layer === l).length})`} />
        ))}
      </ul>
    </ChartCard>
  )
}
