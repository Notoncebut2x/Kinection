import { describe, expect, it, vi, beforeEach } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import App from '@/App'

// Leaflet needs real layout, which jsdom lacks; the map itself is checked in a
// real browser. Stub it so the rest of the report renders around it.
vi.mock('react-leaflet', () => ({
  MapContainer: ({ children, className }: { children: React.ReactNode; className?: string }) => (
    <div className={className} data-testid="map">{children}</div>
  ),
  TileLayer: () => null,
  CircleMarker: () => <span data-testid="marker" />,
  Tooltip: () => null,
  Popup: () => null,
  useMap: () => ({ fitBounds: () => {} }),
}))

beforeEach(() => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) =>
      String(url).endsWith('/dataset/version')
        ? new Response('{"version":"v66"}', { status: 200, headers: { 'Content-Type': 'application/json' } })
        : new Response('{"error":"not found"}', { status: 404, headers: { 'Content-Type': 'application/json' } }),
    ),
  )
})

const at = (path: string) => {
  window.history.pushState({}, '', path)
  return render(<App />)
}

describe('routes', () => {
  it('landing page sells the product and links to upload and sample', async () => {
    at('/')
    expect(await screen.findByRole('heading', { level: 1, name: /ancient people in your DNA/i })).toBeInTheDocument()
    const main = screen.getByRole('main')
    expect(within(main).getAllByRole('link', { name: /analyse my dna/i })[0]).toHaveAttribute('href', '/upload')
    expect(within(main).getAllByRole('link', { name: /sample report/i })[0]).toHaveAttribute('href', '/sample')
    for (const id of ['report', 'how', 'privacy', 'faq']) expect(document.getElementById(id)).not.toBeNull()
  })

  it('upload page renders the form, gated on file and consent', async () => {
    at('/upload')
    expect(await screen.findByRole('heading', { name: /upload your raw dna file/i })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /upload & analyse/i })).toBeDisabled()
  })

  it('sample report renders every section with charts, map and tables', async () => {
    at('/sample')
    expect(await screen.findByText(/sample report built from synthetic data/i, {}, { timeout: 5000 })).toBeInTheDocument()
    for (const id of ['ancestry', 'lineages', 'matches', 'map', 'pca', 'methods']) expect(document.getElementById(id)).not.toBeNull()
    expect(screen.getAllByRole('img').length).toBeGreaterThan(2) // SVG charts
    expect(document.querySelector('.kin-map')).not.toBeNull()
    expect(screen.getAllByTestId('marker').length).toBeGreaterThan(10)
    // Top individual links to its paper.
    const paper = screen.getAllByRole('link', { name: /Margaryan et al\. 2020/ })[0]
    expect(paper.getAttribute('href')).toMatch(/^https:\/\/doi\.org\//)
    expect(paper).toHaveAttribute('rel', 'noopener noreferrer')
  })

  it('report route shows a clear error when the report is missing', async () => {
    at('/jobs/abc/report')
    expect(await screen.findByText(/report not found/i, {}, { timeout: 5000 })).toBeInTheDocument()
  })

  it('unknown routes 404', async () => {
    at('/nope')
    expect(await screen.findByRole('heading', { name: /page not found/i })).toBeInTheDocument()
  })
})
