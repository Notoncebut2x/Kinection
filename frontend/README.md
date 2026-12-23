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

Build for production:

```bash
npm run build      # tsc -b && vite build -> dist/
npm run preview    # serve the production build locally
```

## Environment

The API base URL is read from `VITE_API_BASE_URL`. Copy `.env.example` to
`.env` and adjust as needed:

```
VITE_API_BASE_URL=http://localhost:8787
```

If unset, the client defaults to `http://localhost:8787` (local Worker dev).

## Flow

1. `/` — pick a raw DNA `.txt` file (AncestryDNA or 23andMe), optional label,
   upload. The client calls `POST /uploads/url` (receives a presigned R2 URL and
   the job's **access token**), `PUT`s the file directly to R2, then calls
   `POST /jobs/:id/upload-complete`.
2. `/jobs/:id#t=<token>` — polls `GET /jobs/:id` every 3 s; shows status; has a
   "Delete my upload" button (`DELETE /jobs/:id/upload`).
3. `/jobs/:id/report#t=<token>` — fetches `report.json` + `map_data.geojson`
   and renders admixture, lineage TMRCA, haplogroup / population / individual
   matches (each individual linked to its source article by DOI), a Leaflet map of match locations (`MatchMap.tsx`) and a PCA scatter
   (`PcaChart.tsx`).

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
