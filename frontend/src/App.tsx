import { Suspense, lazy, useEffect, useState } from 'react'
import { BrowserRouter, Link, NavLink, Route, Routes, useLocation } from 'react-router-dom'
import { api } from '@/api/client'
import { LandingPage } from '@/pages/LandingPage'
import { UploadPage } from '@/pages/UploadPage'
import { StatusPage } from '@/pages/StatusPage'
import type { DatasetVersion } from '@/types/api'
import { cn } from '@/lib/utils'

// The report pages pull in Leaflet + Recharts; load them only when needed.
const ReportPage = lazy(() => import('@/pages/ReportPage').then((m) => ({ default: m.ReportPage })))
const SampleReportPage = lazy(() => import('@/pages/ReportPage').then((m) => ({ default: m.SampleReportPage })))

function useDatasetVersion() {
  const [version, setVersion] = useState<string | null>(null)
  useEffect(() => {
    let cancelled = false
    api
      .getDatasetVersion()
      .then((m: DatasetVersion) => {
        if (cancelled) return
        const v = typeof m.version === 'string' ? m.version : typeof m.aadr_version === 'string' ? (m.aadr_version as string) : null
        setVersion(v)
      })
      .catch(() => {
        /* dataset version is best-effort */
      })
    return () => {
      cancelled = true
    }
  }, [])
  return version
}

/** Scroll to top on route change (but let in-page #anchors on the landing page work). */
function ScrollManager() {
  const { pathname, hash } = useLocation()
  useEffect(() => {
    if (!hash || hash.startsWith('#t=')) window.scrollTo(0, 0)
  }, [pathname, hash])
  return null
}

function Logo() {
  return (
    <Link to="/" className="flex items-center gap-2 text-slate-950" aria-label="Kinection home">
      <svg viewBox="0 0 32 32" className="h-7 w-7" aria-hidden>
        <rect width="32" height="32" rx="8" fill="#0f172a" />
        <path d="M10 7c6 4 6 14 12 18M22 7c-6 4-6 14-12 18" stroke="#fff" strokeWidth="2.2" fill="none" strokeLinecap="round" />
        <path d="M12 11h8M11.5 16h9M12 21h8" stroke="#84b9f3" strokeWidth="1.8" strokeLinecap="round" />
      </svg>
      <span className="text-lg font-semibold tracking-tight">Kinection</span>
    </Link>
  )
}

const NAV = [
  { to: '/#report', label: 'Your report' },
  { to: '/#how', label: 'How it works' },
  { to: '/#privacy', label: 'Privacy' },
  { to: '/#faq', label: 'FAQ' },
  { to: '/sample', label: 'Sample report' },
]

function Header() {
  const [open, setOpen] = useState(false)
  const { pathname, hash } = useLocation()
  useEffect(() => setOpen(false), [pathname, hash])
  return (
    <header className="sticky top-0 z-40 border-b bg-white/85 backdrop-blur">
      <div className="container flex h-14 items-center justify-between gap-4">
        <Logo />
        <nav aria-label="Main" className="hidden items-center gap-1 md:flex">
          {NAV.map((n) =>
            n.to.startsWith('/#') ? (
              <Link key={n.to} to={n.to} className="rounded-md px-3 py-1.5 text-sm text-[#444] hover:bg-slate-100 hover:text-slate-950">
                {n.label}
              </Link>
            ) : (
              <NavLink
                key={n.to}
                to={n.to}
                className={({ isActive }) =>
                  cn('rounded-md px-3 py-1.5 text-sm hover:bg-slate-100', isActive ? 'font-medium text-slate-950' : 'text-[#444]')
                }
              >
                {n.label}
              </NavLink>
            ),
          )}
        </nav>
        <div className="flex items-center gap-2">
          <Link to="/upload" className="hidden rounded-lg bg-slate-900 px-3.5 py-2 text-sm font-semibold text-white hover:bg-slate-800 sm:inline-block">
            Analyse my DNA
          </Link>
          <button
            type="button"
            className="inline-flex h-9 w-9 items-center justify-center rounded-md hover:bg-slate-100 md:hidden"
            aria-expanded={open}
            aria-controls="mobile-nav"
            aria-label="Menu"
            onClick={() => setOpen((o) => !o)}
          >
            <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth={2} aria-hidden>
              <path strokeLinecap="round" d={open ? 'M6 6l12 12M18 6 6 18' : 'M4 7h16M4 12h16M4 17h16'} />
            </svg>
          </button>
        </div>
      </div>
      {open ? (
        <nav id="mobile-nav" aria-label="Main" className="border-t bg-white md:hidden">
          <ul className="container space-y-1 py-3">
            {[...NAV, { to: '/upload', label: 'Analyse my DNA' }].map((n) => (
              <li key={n.to}>
                <Link to={n.to} className="block rounded-md px-3 py-2 text-sm text-[#333] hover:bg-slate-100">
                  {n.label}
                </Link>
              </li>
            ))}
          </ul>
        </nav>
      ) : null}
    </header>
  )
}

function Footer({ version }: { version: string | null }) {
  return (
    <footer className="mt-16 border-t bg-white">
      <div className="container grid gap-8 py-10 text-sm md:grid-cols-[1.5fr_1fr_1fr]">
        <div>
          <Logo />
          <p className="mt-3 max-w-sm text-[#666666]">
            Compare your DNA with the ancient world. For education and curiosity; not medical or genealogical advice.
          </p>
        </div>
        <div>
          <p className="font-medium text-slate-950">Product</p>
          <ul className="mt-2 space-y-1.5 text-[#666666]">
            <li><Link to="/upload" className="hover:text-slate-950">Analyse my DNA</Link></li>
            <li><Link to="/sample" className="hover:text-slate-950">Sample report</Link></li>
            <li><Link to="/#how" className="hover:text-slate-950">How it works</Link></li>
            <li><Link to="/#privacy" className="hover:text-slate-950">Privacy</Link></li>
          </ul>
        </div>
        <div>
          <p className="font-medium text-slate-950">Data</p>
          <p className="mt-2 text-[#666666]">
            Ancient genomes from the{' '}
            <a href="https://doi.org/10.7910/DVN/FFIDCW" target="_blank" rel="noopener noreferrer" className="underline underline-offset-4 hover:text-slate-950">
              Allen Ancient DNA Resource
            </a>
            {version ? ` (${version})` : ''}, compiled from published studies.
          </p>
        </div>
      </div>
    </footer>
  )
}

function NotFound() {
  return (
    <div className="mx-auto max-w-xl space-y-3 py-16 text-center">
      <h1 className="text-2xl font-semibold">Page not found</h1>
      <p className="text-[#666666]">That page doesn’t exist.</p>
      <Link to="/upload" className="inline-block text-sm font-medium text-[#1b64be] underline-offset-4 hover:underline">
        ← Upload a DNA file
      </Link>
    </div>
  )
}

function Loading({ text }: { text: string }) {
  return <p className="py-16 text-center text-sm text-[#666666]">{text}</p>
}

export default function App() {
  const version = useDatasetVersion()
  return (
    <BrowserRouter>
      <ScrollManager />
      <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-3 focus:z-50 focus:rounded focus:bg-white focus:px-3 focus:py-2 focus:shadow">
        Skip to content
      </a>
      <div className="flex min-h-screen flex-col bg-[#f9f9f9]">
        <Header />
        <main id="main" className="container flex-1 py-8">
          <Routes>
            <Route path="/" element={<LandingPage />} />
            <Route path="/upload" element={<UploadPage />} />
            <Route path="/sample" element={<Suspense fallback={<Loading text="Loading sample report…" />}><SampleReportPage /></Suspense>} />
            <Route path="/jobs/:id" element={<StatusPage />} />
            <Route path="/jobs/:id/report" element={<Suspense fallback={<Loading text="Loading report…" />}><ReportPage /></Suspense>} />
            <Route path="*" element={<NotFound />} />
          </Routes>
        </main>
        <Footer version={version} />
      </div>
    </BrowserRouter>
  )
}
