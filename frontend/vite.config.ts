import { defineConfig, loadEnv, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import path from 'path'

/**
 * Emits dist/_headers (Cloudflare Pages response headers, SECURITY.md O4).
 * The CSP's connect-src is derived from VITE_API_BASE_URL so it can never
 * drift from the API the bundle actually calls, and no deployment URL is
 * hard-coded in the repo. R2's S3 endpoint is allowed for the presigned PUT.
 */
function securityHeaders(apiBase: string): Plugin {
  const apiOrigin = new URL(apiBase).origin
  const csp = [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: https://*.tile.openstreetmap.org",
    `connect-src 'self' ${apiOrigin} https://*.r2.cloudflarestorage.com`,
    "font-src 'self'",
    "frame-ancestors 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "object-src 'none'",
  ].join('; ')
  const headers = [
    '/*',
    `  Content-Security-Policy: ${csp}`,
    '  Strict-Transport-Security: max-age=31536000; includeSubDomains',
    '  X-Content-Type-Options: nosniff',
    '  Referrer-Policy: no-referrer',
    '  Permissions-Policy: camera=(), microphone=(), geolocation=()',
    '',
  ].join('\n')
  return {
    name: 'kinection-security-headers',
    apply: 'build',
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: '_headers', source: headers })
    },
  }
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), 'VITE_')
  const apiBase = env.VITE_API_BASE_URL || 'http://localhost:8787'
  return {
    plugins: [react(), securityHeaders(apiBase)],
    resolve: {
      alias: {
        '@': path.resolve(__dirname, './src'),
      },
    },
    build: {
      rollupOptions: {
        output: {
          // Separately cacheable vendor chunks. Recharts/d3 and Leaflet are
          // only needed by the (lazy-loaded) report page; shared utilities like
          // clsx go to `vendor` so the upload page never pulls in the charts.
          manualChunks(id: string) {
            if (!id.includes('node_modules')) return undefined
            if (/[\\/]node_modules[\\/](recharts|d3-[^\\/]+|victory-vendor|internmap|decimal\.js-light|lodash|recharts-scale|react-smooth|eventemitter3|fast-equals|tiny-invariant)[\\/]/.test(id)) return 'charts'
            if (/[\\/]node_modules[\\/](leaflet|react-leaflet|@react-leaflet)[\\/]/.test(id)) return 'map'
            return 'vendor'
          },
        },
      },
    },
  }
})
