/* eslint-disable no-undef */
import path from "path"
import tailwindcss from "@tailwindcss/vite"
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { helpPdfPlugin } from './build/help-pdf.mjs'

// Published sites share the editor's origin: /<public-slug>, its concept pages,
// its reader API and the root /robots.txt and /sitemap.xml belong to the
// backend, which serves them under /published. The dev and preview servers
// forward exactly what Nginx forwards (my-react-flow-app/nginx/default.conf.template).
// Keep RESERVED_NAMES in sync with RESERVED_PUBLIC_LABELS in
// backend/app/services/publication.py.
const RESERVED_NAMES = [
  "api", "collab", "collab-status", "www", "assets", "static", "fonts", "admin",
  "mail", "status", "kennisbaas", "app", "editor", "public", "published", "help",
  "docs", "login", "logout", "forgot-password", "reset-password", "accept-invite",
  "accept-invitation", "decline-invitation", "teams", "knowledgebases", "kb",
  "src", "node-modules", "sitemap", "robots",
]

// Project directories the dev server serves itself (test files, Playwright
// specs). They are not reserved public labels, so they are excluded here only.
const DEV_SERVED_DIRS = ["tests", "e2e"]

// Not exact `/`, not `/<segment>/editor...`, not a reserved name, and the first
// segment is a lowercase label, which excludes Vite internals (`/@vite`,
// `/@fs`, `/@id`, `/@react-refresh`, `/node_modules/...`) and every file with
// an extension. req.url includes the query string.
const SLUG_PATH =
  `^/(?!(?:${[...RESERVED_NAMES, ...DEV_SERVED_DIRS].join("|")})(?:[/?]|$))[a-z0-9][a-z0-9-]*` +
  "(?:/(?!editor(?:[/?]|$))[^?]*)?(?:\\?.*)?$"
const ROOT_FILE = "^/(?:robots\\.txt|sitemap\\.xml)(?:\\?.*)?$"

// Vitest serves its test files and browser-mode helpers from this same Vite
// server, so the proxy must not exist while it runs.
const publishedSiteProxy = process.env.VITEST ? undefined : Object.fromEntries(
  [SLUG_PATH, ROOT_FILE].map((pattern) => [
    pattern,
    {
      target: process.env.PUBLISHED_SITE_PROXY_TARGET || "http://localhost:8000",
      xfwd: true,
      rewrite: (p) => "/published" + p,
    },
  ]),
)

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), tailwindcss(), helpPdfPlugin()],
  resolve: {
    alias: {
      // eslint-disable-next-line no-undef
      "@": path.resolve(__dirname, "./src"),
    },
  },
  server: { proxy: publishedSiteProxy },
  preview: { proxy: publishedSiteProxy },
  build: {
    // The backend reads /.vite/manifest.json to find the published-site
    // reader's fingerprinted assets when it renders published pages.
    manifest: true,
    rollupOptions: {
      input: {
        // The editor and the reader for published sites.
        main: path.resolve(__dirname, "index.html"),
        published: path.resolve(__dirname, "published.html"),
      },
    },
  },
})
