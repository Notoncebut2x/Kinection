# Kinection — Frontend

Web frontend for Kinection, a personal ancient-DNA comparison platform.
Vite + React + TypeScript SPA, styled with Tailwind and shadcn/ui-style
components. Targets Cloudflare Pages.

## Run

```bash
cd frontend
npm install
npm run dev        # http://localhost:5173
```

Build and test:

```bash
npm test           # vitest + jsdom: helpers and a render of every route
npm run build      # tsc -b && vite build -> dist/
npm run preview    # serve the production build locally
```

Requires Node 22.12+ (Vite 7, jsdom).

## Environment

The API base URL is read from `VITE_API_BASE_URL`. Copy `.env.example` to
`.env` and adjust as needed:

```
VITE_API_BASE_URL=http://localhost:8787
```

If unset, the client defaults to `http://localhost:8787` (local Worker dev).

## Pages

| Route | File | What it is |
|---|---|---|
| `/` | `pages/LandingPage.tsx` | Marketing home: hero with a live report preview, what's in a report, the science, how it works, privacy, FAQ |
| `/upload` | `pages/UploadPage.tsx` | Drag-and-drop upload with a client-side file check, consent, and where-to-find-your-file help |
| `/jobs/:id#t=<token>` | `pages/StatusPage.tsx` | Progress stepper; polls `GET /jobs/:id` every 3 s; "Delete my upload" |
| `/jobs/:id/report#t=<token>` | `pages/ReportPage.tsx` | The report (lazy-loaded with the chart and map code) |
| `/sample` | `pages/ReportPage.tsx` | The same report view over `demo/sample-report.json` |

Upload flow: `POST /uploads/url` (presigned R2 URL plus the job's **access
token**), `PUT` the file straight to R2, then `POST /jobs/:id/upload-complete`.

### Report

`ReportView` renders `report.json` as six sections with a sticky section nav
(`components/report/`):

- `ReportFrame.tsx`: summary hero, section nav and headings, methods and caveats
- `AncestryComposition.tsx`: segmented bar plus ranked bars with 95% CIs and source cards
- `Lineages.tsx`: Y/mt cards, a lineage timeline and TMRCA dot-and-range charts
- `Matches.tsx`: population dot plot and top-individual cards, each linked to its paper by DOI
- `MatchMap.tsx`: Leaflet map with layer and period filters
- `PcaChart.tsx`: PCA scatter with you projected among ancient genomes

Every chart has a Chart/Table toggle. Shared chart pieces (tooltip, card,
legend, table) are in `components/viz/primitives.tsx`; colours, labels and date
helpers are in `lib/viz.ts`. Colours follow the entity, never the rank, from a
palette checked for colour-vision deficiency.

### Sample report

`demo/sample-report.json` is **synthetic**. The ancient individuals, sites,
dates and papers are real public AADR metadata, but every result about "you"
(ancestry, haplogroups, distances, TMRCAs, PCA position) is invented. It is
labelled as such in the UI. It never contains anyone's real genome or results,
and must not be regenerated from a real report. `demo/preview.ts` holds the few
numbers the landing page shows, so the home page doesn't load the whole file.

The access token is sent as `X-Job-Token` (`src/lib/jobToken.ts`). It lives in
the URL fragment, which is never sent to servers, and in localStorage, so the
links can be bookmarked and shared.

## Security headers

The build emits `dist/_headers` (CSP and other security headers for Cloudflare
Pages) from a plugin in `vite.config.ts`. The CSP's `connect-src` is derived
from `VITE_API_BASE_URL`, so the two can't drift apart.

## Deploy (Cloudflare Pages)

Direct upload to the `kinection` Pages project. `VITE_API_BASE_URL` **must** be
set at build time: without it the bundle and CSP point at `localhost:8787`.

```bash
VITE_API_BASE_URL=https://<your-worker>.workers.dev npm run build
npx wrangler pages deploy dist --project-name kinection --branch main
```

`public/_redirects` provides the SPA catch-all rewrite to `/index.html`.
