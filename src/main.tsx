import { StrictMode } from 'react'
import { createRoot, hydrateRoot } from 'react-dom/client'
import { Analytics } from '@vercel/analytics/react'
import { SpeedInsights } from '@vercel/speed-insights/react'
import '@fontsource-variable/inter'
import '@fontsource-variable/outfit'
import '@fontsource-variable/fira-code'
import './index.css'
import App from './App.tsx'

const container = document.getElementById('root')!
const app = (
  <StrictMode>
    <App />
    <Analytics />
    <SpeedInsights />
  </StrictMode>
)

// The production build prerenders each route into this same container (see
// entry-server.tsx and scripts/prerender.mjs), so it already holds markup by
// the time this script runs. Hydrate onto it instead of replacing it, so the
// prerendered content stays in place rather than flashing and remounting.
// The container's data-route says which route the markup is for; if that
// isn't the page being opened (say a host served the home page's HTML for
// another URL), hydrating would mismatch, so clear it and render fresh.
// In dev, and if prerendering was skipped for any reason, the container is
// empty and this falls back to a normal client render.
const normalizePath = (path: string) => (path.length > 1 ? path.replace(/\/+$/, '') : path)
const prerenderedRoute = container.dataset.route
const markupMatchesRoute =
  prerenderedRoute === undefined || normalizePath(prerenderedRoute) === normalizePath(window.location.pathname)

if (container.hasChildNodes() && markupMatchesRoute) {
  hydrateRoot(container, app)
} else {
  container.replaceChildren()
  createRoot(container).render(app)
}
