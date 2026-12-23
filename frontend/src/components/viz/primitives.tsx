import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { cn } from '@/lib/utils'

/** Width of an element, kept current with a ResizeObserver. */
export function useElementWidth<T extends HTMLElement>() {
  const ref = useRef<T | null>(null)
  const [width, setWidth] = useState(0)
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    setWidth(el.getBoundingClientRect().width)
    const ro = new ResizeObserver((entries) => setWidth(entries[0].contentRect.width))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  return [ref, width] as const
}

export interface TipState {
  x: number
  y: number
  content: ReactNode
}

/**
 * Hover/focus tooltip for custom SVG/HTML charts. Marks call show() from
 * pointer *and* focus handlers, so keyboard users get the same readout.
 */
export function useTooltip() {
  const containerRef = useRef<HTMLDivElement | null>(null)
  const [tip, setTip] = useState<TipState | null>(null)

  const show = useCallback((e: { clientX: number; clientY: number } | Element, content: ReactNode) => {
    const box = containerRef.current?.getBoundingClientRect()
    if (!box) return
    let cx: number, cy: number
    if (e instanceof Element) {
      const r = e.getBoundingClientRect()
      cx = r.left + r.width / 2
      cy = r.top
    } else {
      cx = e.clientX
      cy = e.clientY
    }
    setTip({ x: cx - box.left, y: cy - box.top, content })
  }, [])
  const hide = useCallback(() => setTip(null), [])

  useEffect(() => {
    const onKey = (ev: KeyboardEvent) => ev.key === 'Escape' && setTip(null)
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  return { containerRef, tip, show, hide }
}

export function Tooltip({ tip, width }: { tip: TipState | null; width: number }) {
  if (!tip) return null
  const flip = tip.x > width - 220
  return (
    <div
      role="tooltip"
      className="pointer-events-none absolute z-20 max-w-[240px] rounded-md border bg-white px-3 py-2 text-xs shadow-lg"
      style={{
        left: flip ? undefined : tip.x + 12,
        right: flip ? width - tip.x + 12 : undefined,
        top: Math.max(0, tip.y - 12),
        transform: 'translateY(-100%)',
      }}
    >
      {tip.content}
    </div>
  )
}

/** Tooltip body: value first (strong), label after (secondary). */
export function TipRow({ value, label, swatch }: { value: ReactNode; label: ReactNode; swatch?: string }) {
  return (
    <div className="flex items-baseline gap-2">
      {swatch ? <span className="mt-1 inline-block h-0.5 w-3 shrink-0 self-center" style={{ background: swatch }} /> : null}
      <span className="font-semibold text-[#191919]">{value}</span>
      <span className="text-[#666666]">{label}</span>
    </div>
  )
}

/**
 * Card wrapper for every chart: title, one-line takeaway, and a
 * Chart/Table toggle so no value is reachable only through colour or hover.
 */
export function ChartCard({
  id,
  title,
  subtitle,
  table,
  children,
  footer,
  className,
}: {
  id?: string
  title: string
  subtitle?: ReactNode
  table?: ReactNode
  children: ReactNode
  footer?: ReactNode
  className?: string
}) {
  const [showTable, setShowTable] = useState(false)
  return (
    <section id={id} className={cn('scroll-mt-28 rounded-xl border bg-white p-5 shadow-sm sm:p-6', className)}>
      <header className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="text-base font-semibold text-[#191919]">{title}</h3>
          {subtitle ? <p className="mt-1 max-w-3xl text-sm text-[#666666]">{subtitle}</p> : null}
        </div>
        {table ? (
          <div className="inline-flex rounded-md border p-0.5 text-xs" role="group" aria-label={`${title} view`}>
            {(['Chart', 'Table'] as const).map((v) => {
              const active = (v === 'Table') === showTable
              return (
                <button
                  key={v}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setShowTable(v === 'Table')}
                  className={cn(
                    'rounded px-2.5 py-1 font-medium transition-colors',
                    active ? 'bg-slate-900 text-white' : 'text-[#666666] hover:bg-slate-100',
                  )}
                >
                  {v}
                </button>
              )
            })}
          </div>
        ) : null}
      </header>
      {showTable && table ? <div className="overflow-x-auto">{table}</div> : children}
      {footer ? <div className="mt-4 text-xs text-[#666666]">{footer}</div> : null}
    </section>
  )
}

/** Legend entry: a swatch that mirrors the mark (dot, bar, or line). */
export function LegendItem({ color, label, shape = 'dot', hollow = false }: { color: string; label: ReactNode; shape?: 'dot' | 'bar' | 'line' | 'star'; hollow?: boolean }) {
  return (
    <li className="flex items-center gap-1.5">
      {shape === 'dot' ? (
        <span className="inline-block h-2.5 w-2.5 rounded-full" style={hollow ? { border: `2px solid ${color}` } : { background: color }} />
      ) : shape === 'bar' ? (
        <span className="inline-block h-2.5 w-3.5 rounded-sm" style={{ background: color }} />
      ) : shape === 'star' ? (
        <svg width="12" height="12" viewBox="-6 -6 12 12" aria-hidden>
          <polygon points={starPoints(5.5)} fill={color} />
        </svg>
      ) : (
        <span className="inline-block h-0.5 w-4" style={{ background: color }} />
      )}
      <span>{label}</span>
    </li>
  )
}

export function starPoints(r: number): string {
  const pts: string[] = []
  for (let i = 0; i < 10; i++) {
    const rad = (Math.PI / 5) * i - Math.PI / 2
    const rr = i % 2 === 0 ? r : r * 0.45
    pts.push(`${(Math.cos(rad) * rr).toFixed(2)},${(Math.sin(rad) * rr).toFixed(2)}`)
  }
  return pts.join(' ')
}

/** Simple, accessible data table used by every chart's table view. */
export function DataTable({ columns, rows }: { columns: { key: string; label: string; align?: 'right' }[]; rows: Record<string, ReactNode>[] }) {
  return (
    <table className="w-full text-sm">
      <thead>
        <tr className="border-b text-left text-xs text-[#666666]">
          {columns.map((c) => (
            <th key={c.key} scope="col" className={cn('py-2 pr-4 font-medium', c.align === 'right' && 'text-right')}>
              {c.label}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map((r, i) => (
          <tr key={i} className="border-b last:border-0">
            {columns.map((c) => (
              <td key={c.key} className={cn('py-2 pr-4 align-top', c.align === 'right' && 'text-right tabular-nums')}>
                {r[c.key]}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  )
}
