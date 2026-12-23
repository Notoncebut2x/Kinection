import { useEffect } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { PREVIEW } from '@/demo/preview'
import { SegmentedBar } from '@/components/report/AncestryComposition'
import { SOURCE_INFO, pct, sourceColor, sourceName } from '@/lib/viz'

const STATS = [
  { value: '23,250', label: 'ancient genomes' },
  { value: '1.2M', label: 'DNA positions in the reference panel' },
  { value: '350+', label: 'published studies' },
  { value: '10,000+', label: 'years of human history' },
]

function ReportPreview() {
  const parts = PREVIEW.admixture.map((p) => ({ ...p, lo: null, hi: null, color: sourceColor(p.key) }))
  return (
    <div className="relative">
      <div className="absolute -inset-4 -z-10 rounded-[2rem] bg-gradient-to-br from-blue-500/20 via-transparent to-orange-400/20 blur-2xl" aria-hidden />
      <div className="rounded-2xl border bg-white p-5 shadow-xl ring-1 ring-black/5 sm:p-6">
        <div className="flex items-center justify-between">
          <p className="text-xs font-semibold uppercase tracking-wider text-[#1b64be]">Sample report</p>
          <span className="rounded-full bg-amber-50 px-2 py-0.5 text-[11px] font-medium text-amber-800 ring-1 ring-amber-200">synthetic data</span>
        </div>
        <p className="mt-3 text-sm text-[#555]">Deep ancestry</p>
        <div className="mt-2">
          <SegmentedBar data={parts} />
        </div>
        <ul className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-[#666666]">
          {parts.slice(0, 4).map((p) => (
            <li key={p.key} className="flex items-center gap-1">
              <span className="inline-block h-2 w-2.5 rounded-sm" style={{ background: p.color }} />
              {sourceName(p.key)}
            </li>
          ))}
        </ul>
        <div className="mt-5 grid grid-cols-2 gap-3">
          <div className="rounded-lg bg-slate-50 p-3">
            <p className="text-[11px] uppercase tracking-wide text-[#666666]">Paternal line</p>
            <p className="text-xl font-semibold">{PREVIEW.y}</p>
          </div>
          <div className="rounded-lg bg-slate-50 p-3">
            <p className="text-[11px] uppercase tracking-wide text-[#666666]">Maternal line</p>
            <p className="text-xl font-semibold">{PREVIEW.mt}</p>
          </div>
        </div>
        <p className="mt-5 text-sm text-[#555]">Closest ancient individuals</p>
        <ol className="mt-2 divide-y rounded-lg border">
          {PREVIEW.matches.map((m, i) => (
            <li key={m.population} className="flex items-center gap-3 px-3 py-2.5">
              <span className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-slate-900 text-xs font-semibold text-white">{i + 1}</span>
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium">{m.population}</p>
                <p className="truncate text-xs text-[#666666]">
                  {m.date} · {m.place}
                </p>
              </div>
              <span className="hidden shrink-0 text-xs text-[#1b64be] sm:block">{m.citation}</span>
            </li>
          ))}
        </ol>
      </div>
    </div>
  )
}

const FEATURES = [
  {
    title: 'Your deep ancestry',
    body: 'How much of your genome traces to Ice Age hunter-gatherers, the first farmers and Bronze Age steppe herders, with honest confidence ranges.',
    icon: 'M4 18h16M4 18V9m5 9V5m5 13v-7m5 7V8',
  },
  {
    title: 'Paternal & maternal lines',
    body: 'Your Y-DNA and mtDNA haplogroups, the ancient people who carried them, and roughly when you shared an ancestor.',
    icon: 'M12 3v6m0 0-4 4m4-4 4 4M8 13v8m8-8v8',
  },
  {
    title: 'Closest ancient individuals',
    body: 'The single ancient genomes most like yours, from Viking warriors to Neolithic farmers, each linked to the study that published it.',
    icon: 'M16 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0ZM4 21a8 8 0 0 1 16 0',
  },
  {
    title: 'A map through time',
    body: 'See where your matches lived and filter by period, from the Mesolithic to the Middle Ages.',
    icon: 'M9 4 3 6v14l6-2 6 2 6-2V4l-6 2-6-2Zm0 0v14m6-12v14',
  },
  {
    title: 'Your place on the genetic map',
    body: 'A principal-component plot of thousands of ancient genomes, with you projected among them.',
    icon: 'M5 19 19 5M7 7h.01M12 15h.01M17 11h.01M9 13h.01M15 17h.01',
  },
  {
    title: 'Methods you can check',
    body: 'Every number explained in plain language, with caveats, reference counts and downloadable data.',
    icon: 'M9 12h6m-6 4h6M7 4h7l5 5v11a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1Z',
  },
]

const STEPS = [
  {
    n: '1',
    title: 'Download your raw data',
    body: 'From AncestryDNA or 23andMe, request your raw DNA download in account settings. You will get a .txt file (or a .zip containing one).',
  },
  {
    n: '2',
    title: 'Upload it here',
    body: 'Your file goes straight to encrypted storage through a single-use link. You get a private report link; no account needed.',
  },
  {
    n: '3',
    title: 'We compare it',
    body: 'Your genome is compared against every ancient genome in the Allen Ancient DNA Resource. This usually takes 30–50 minutes.',
  },
  {
    n: '4',
    title: 'Explore your report',
    body: 'Your raw file is deleted as soon as the analysis finishes. The report stays at your private link.',
  },
]

const FAQ = [
  {
    q: 'Which DNA files work?',
    a: 'Raw data downloads from AncestryDNA and 23andMe. If your file is zipped, unzip it first and upload the .txt inside.',
  },
  {
    q: 'Will this tell me who my ancestors were?',
    a: 'No test can name ancient ancestors. Kinection shows which ancient populations and individuals your genome most resembles, which is a picture of deep ancestry shared by many people, not a family tree.',
  },
  {
    q: 'How accurate is it?',
    a: 'Ancestry proportions come with 95% confidence ranges, and every result notes its limits. Consumer DNA arrays read only part of the genome, so lineage results are coarser than dedicated Y-DNA or full-mtDNA tests.',
  },
  {
    q: 'What happens to my DNA file?',
    a: 'It is uploaded directly to encrypted storage, read once by the analysis, and then deleted. Every deletion is recorded. Files that are never analysed are removed by a daily cleanup once they are a day old, and you can delete yours at any time from the status page.',
  },
  {
    q: 'Who can see my report?',
    a: 'Only people with your private link. Its access key sits after the “#”, so it stays out of web addresses that servers log, and we store only a hashed form of it. Anyone you share the link with can view the report.',
  },
  {
    q: 'Where does the ancient DNA come from?',
    a: 'The Allen Ancient DNA Resource, a curated compendium of published ancient human genomes maintained at Harvard. Each match links to its original study.',
  },
]

export function LandingPage() {
  const { hash } = useLocation()
  useEffect(() => {
    if (!hash) return
    const el = document.getElementById(hash.slice(1))
    if (el) requestAnimationFrame(() => el.scrollIntoView({ behavior: 'smooth' }))
  }, [hash])

  return (
    <div className="-mt-8">
      {/* Hero */}
      <section className="relative isolate overflow-hidden">
        <div className="absolute inset-0 -z-10 bg-[radial-gradient(60rem_30rem_at_80%_-10%,rgba(37,125,224,0.12),transparent),radial-gradient(40rem_24rem_at_0%_10%,rgba(244,114,48,0.08),transparent)]" aria-hidden />
        <div className="grid items-center gap-12 py-14 lg:grid-cols-[1.05fr_1fr] lg:py-20">
          <div>
            <p className="inline-flex items-center gap-2 rounded-full border bg-white px-3 py-1 text-xs font-medium text-[#444] shadow-sm">
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" aria-hidden />
              Built on 23,250 published ancient genomes
            </p>
            <h1 className="mt-5 text-4xl font-semibold leading-[1.08] tracking-tight text-slate-950 sm:text-5xl lg:text-6xl">
              Meet the ancient people in your DNA.
            </h1>
            <p className="mt-5 max-w-xl text-lg leading-relaxed text-[#555]">
              Upload your AncestryDNA or 23andMe raw data and see how your genome compares with hunter-gatherers, the first farmers, Bronze Age
              herders and Viking-age travellers, drawn from more than 350 published studies.
            </p>
            <div className="mt-8 flex flex-wrap gap-3">
              <Link to="/upload" className="rounded-lg bg-slate-900 px-5 py-3 text-sm font-semibold text-white shadow-sm hover:bg-slate-800">
                Analyse my DNA
              </Link>
              <Link to="/sample" className="rounded-lg border bg-white px-5 py-3 text-sm font-semibold text-slate-900 shadow-sm hover:bg-slate-50">
                See a sample report →
              </Link>
            </div>
            <p className="mt-4 text-xs text-[#666666]">No account needed · Raw file deleted after analysis · Results usually in under an hour</p>
          </div>
          <ReportPreview />
        </div>
      </section>

      {/* Stats */}
      <section className="border-y bg-white/60">
        <dl className="grid grid-cols-2 gap-6 py-8 md:grid-cols-4">
          {STATS.map((s) => (
            <div key={s.label} className="text-center">
              <dt className="sr-only">{s.label}</dt>
              <dd className="text-3xl font-semibold tracking-tight text-slate-950">{s.value}</dd>
              <dd className="mt-1 text-sm text-[#666666]">{s.label}</dd>
            </div>
          ))}
        </dl>
      </section>

      {/* Features */}
      <section id="report" className="scroll-mt-20 py-20">
        <div className="max-w-2xl">
          <p className="text-xs font-semibold uppercase tracking-wider text-[#1b64be]">Your report</p>
          <h2 className="mt-2 text-3xl font-semibold tracking-tight text-slate-950 sm:text-4xl">Ten thousand years, one report.</h2>
          <p className="mt-4 text-[#555]">Every report is interactive, explained in plain language, and backed by the published science.</p>
        </div>
        <div className="mt-12 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
          {FEATURES.map((f) => (
            <article key={f.title} className="rounded-xl border bg-white p-6 shadow-sm transition-shadow hover:shadow-md">
              <span className="inline-flex h-10 w-10 items-center justify-center rounded-lg bg-slate-900 text-white">
                <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                  <path d={f.icon} />
                </svg>
              </span>
              <h3 className="mt-4 font-semibold text-slate-950">{f.title}</h3>
              <p className="mt-2 text-sm leading-relaxed text-[#555]">{f.body}</p>
            </article>
          ))}
        </div>
        <div className="mt-10">
          <Link to="/sample" className="text-sm font-semibold text-[#1b64be] underline-offset-4 hover:underline">
            Explore the full sample report →
          </Link>
        </div>
      </section>

      {/* Ancestral populations */}
      <section className="rounded-3xl bg-slate-950 px-6 py-16 text-white sm:px-10">
        <div className="max-w-2xl">
          <p className="text-xs font-semibold uppercase tracking-wider text-blue-300">The science</p>
          <h2 className="mt-2 text-3xl font-semibold tracking-tight sm:text-4xl">Most Europeans descend from three ancient peoples.</h2>
          <p className="mt-4 text-slate-300">
            Ancient DNA has revealed that today’s populations formed from waves of migration. Kinection measures how much of each is in you.
          </p>
        </div>
        <div className="mt-10 grid gap-4 md:grid-cols-3">
          {(['WHG', 'EEF', 'Steppe'] as const).map((k) => (
            <article key={k} className="rounded-xl bg-white/5 p-6 ring-1 ring-white/10">
              <span className="inline-block h-1.5 w-10 rounded-full" style={{ background: sourceColor(k) }} aria-hidden />
              <h3 className="mt-4 text-lg font-semibold">{SOURCE_INFO[k].name}</h3>
              <p className="text-sm text-slate-400">{SOURCE_INFO[k].era}</p>
              <p className="mt-3 text-sm leading-relaxed text-slate-300">{SOURCE_INFO[k].blurb}</p>
            </article>
          ))}
        </div>
        <p className="mt-8 text-sm text-slate-400">
          Reports also measure Eastern Hunter-Gatherer, Iranian Neolithic and Levantine Neolithic ancestry. In the sample report, Steppe is{' '}
          {pct(PREVIEW.admixture[0].value)} and Early Farmer {pct(PREVIEW.admixture[1].value)}.
        </p>
      </section>

      {/* How it works */}
      <section id="how" className="scroll-mt-20 py-20">
        <div className="max-w-2xl">
          <p className="text-xs font-semibold uppercase tracking-wider text-[#1b64be]">How it works</p>
          <h2 className="mt-2 text-3xl font-semibold tracking-tight text-slate-950 sm:text-4xl">From raw file to report, usually in under an hour.</h2>
        </div>
        <ol className="mt-12 grid gap-5 md:grid-cols-2 lg:grid-cols-4">
          {STEPS.map((s) => (
            <li key={s.n} className="relative rounded-xl border bg-white p-6 shadow-sm">
              <span className="text-sm font-semibold text-[#1b64be]">Step {s.n}</span>
              <h3 className="mt-2 font-semibold text-slate-950">{s.title}</h3>
              <p className="mt-2 text-sm leading-relaxed text-[#555]">{s.body}</p>
            </li>
          ))}
        </ol>
      </section>

      {/* Privacy */}
      <section id="privacy" className="scroll-mt-20 grid gap-10 rounded-3xl border bg-white p-8 shadow-sm sm:p-12 lg:grid-cols-2">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-[#1b64be]">Privacy by design</p>
          <h2 className="mt-2 text-3xl font-semibold tracking-tight text-slate-950">Your DNA isn’t kept.</h2>
          <p className="mt-4 text-[#555]">
            Kinection was built so that your raw genetic data exists only long enough to be analysed. There are no accounts, no profiles and no
            database of customer genomes.
          </p>
        </div>
        <ul className="space-y-4 text-sm">
          {[
            ['Deleted after analysis', 'Your raw file is deleted as soon as your report is built, and every deletion is logged with a receipt.'],
            ['Straight to encrypted storage', 'Your browser uploads the file directly to encrypted storage using a single-use link, never via our API.'],
            ['Private by link', 'Only someone with your private link can open your report. We keep only a scrambled (hashed) form of its access key.'],
            ['Delete any time', 'Remove your upload from the status page before analysis, or let the daily automatic cleanup do it.'],
          ].map(([t, d]) => (
            <li key={t} className="flex gap-3">
              <svg viewBox="0 0 20 20" className="mt-0.5 h-5 w-5 shrink-0 text-emerald-600" fill="currentColor" aria-hidden>
                <path fillRule="evenodd" d="M16.7 5.3a1 1 0 0 1 0 1.4l-8 8a1 1 0 0 1-1.4 0l-4-4a1 1 0 1 1 1.4-1.4L8 12.6l7.3-7.3a1 1 0 0 1 1.4 0Z" clipRule="evenodd" />
              </svg>
              <div>
                <p className="font-semibold text-slate-950">{t}</p>
                <p className="text-[#555]">{d}</p>
              </div>
            </li>
          ))}
        </ul>
      </section>

      {/* FAQ */}
      <section id="faq" className="scroll-mt-20 py-20">
        <div className="max-w-2xl">
          <p className="text-xs font-semibold uppercase tracking-wider text-[#1b64be]">Questions</p>
          <h2 className="mt-2 text-3xl font-semibold tracking-tight text-slate-950">Frequently asked</h2>
        </div>
        <div className="mt-10 grid gap-x-10 gap-y-2 md:grid-cols-2">
          {FAQ.map((f) => (
            <details key={f.q} className="group border-b py-4">
              <summary className="flex cursor-pointer list-none items-center justify-between gap-4 font-medium text-slate-950">
                {f.q}
                <span className="text-xl leading-none text-[#666666] transition-transform group-open:rotate-45" aria-hidden>
                  +
                </span>
              </summary>
              <p className="mt-3 text-sm leading-relaxed text-[#555]">{f.a}</p>
            </details>
          ))}
        </div>
      </section>

      {/* CTA */}
      <section className="mb-8 overflow-hidden rounded-3xl bg-slate-950 px-6 py-14 text-center text-white sm:px-10">
        <h2 className="text-3xl font-semibold tracking-tight sm:text-4xl">Your ancient story is already in your DNA.</h2>
        <p className="mx-auto mt-4 max-w-xl text-slate-300">Bring the raw data file you already have and see it in a new light.</p>
        <div className="mt-8 flex flex-wrap justify-center gap-3">
          <Link to="/upload" className="rounded-lg bg-white px-5 py-3 text-sm font-semibold text-slate-950 hover:bg-slate-100">
            Analyse my DNA
          </Link>
          <Link to="/sample" className="rounded-lg px-5 py-3 text-sm font-semibold text-white ring-1 ring-white/30 hover:bg-white/10">
            See a sample report
          </Link>
        </div>
      </section>
    </div>
  )
}
