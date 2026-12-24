// Runs after the client build and the SSR build (see the "build" script in
// package.json): imports the SSR bundle that `vite build --ssr
// src/entry-server.tsx` just produced - a plain Node-ready module whose
// asset imports already resolve to the same hashed /assets/... URLs as the
// client build, since both builds hash the same source files - and inlines
// each route's rendered HTML into its own copy of dist/index.html's #root.
// main.tsx hydrates onto this markup instead of replacing it.
//
// Routes other than "/" get their own file at dist/<route>/index.html, with
// the page title, description and canonical URL swapped in. vercel.json
// points those URLs at these files.
//
// Deliberately non-fatal: if anything here throws, it logs a warning and
// leaves dist/index.html exactly as `vite build` produced it (today's
// client-rendered-only behaviour) rather than failing the whole deploy over
// an enhancement that isn't load-bearing. Extra routes still get a file (the
// plain client-rendered page) so their URLs never 404.
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'

const SITE = 'https://akashsenthil.tech'
const MARKER = '<div id="root"></div>'

const EXTRA_ROUTES = [
  {
    url: '/playground/melon-jelly',
    title: 'Melon Jelly · Playground | Akash Senthil',
    description:
      'An interactive 3D jelly watermelon slice: grab any spot to stretch and fling it, and cut it into pieces with a knife. A WebGL playground experiment by Akash Senthil.',
  },
  {
    url: '/playground/jank-lab',
    title: 'Jank Lab · Playground | Akash Senthil',
    description:
      'Watch a phone list drop frames: add real work to every frame, see the frame times break the 16.7 ms budget, and read the same jank and its fix in live Flutter, React Native, Kotlin, Java and Swift code. A playground experiment by Akash Senthil.',
  },
]

const escapeAttr = (value) => value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;')

// Swaps the page-specific head tags (title, description, canonical, social
// cards) in a copy of the home page's index.html.
function withHead(template, { url, title, description }) {
  const fullUrl = `${SITE}${url}`
  const t = escapeAttr(title)
  const d = escapeAttr(description)
  return template
    .replace(/<title>[\s\S]*?<\/title>/, `<title>${t}</title>`)
    .replace(/(<meta name="description" content=")[^"]*(")/, `$1${d}$2`)
    .replace(/(<link rel="canonical" href=")[^"]*(")/, `$1${fullUrl}$2`)
    .replace(/(<meta property="og:url" content=")[^"]*(")/, `$1${fullUrl}$2`)
    .replace(/(<meta property="og:title" content=")[^"]*(")/, `$1${t}$2`)
    .replace(/(<meta property="og:description" content=")[^"]*(")/, `$1${d}$2`)
    .replace(/(<meta name="twitter:url" content=")[^"]*(")/, `$1${fullUrl}$2`)
    .replace(/(<meta name="twitter:title" content=")[^"]*(")/, `$1${t}$2`)
    .replace(/(<meta name="twitter:description" content=")[^"]*(")/, `$1${d}$2`)
}

const routeFile = (url) => path.resolve(process.cwd(), 'dist', `.${url}`, 'index.html')

async function writeRoute(url, html) {
  const file = routeFile(url)
  await mkdir(path.dirname(file), { recursive: true })
  await writeFile(file, html, 'utf-8')
}

async function main() {
  const indexPath = path.resolve(process.cwd(), 'dist/index.html')
  const template = await readFile(indexPath, 'utf-8')
  if (!template.includes(MARKER)) {
    throw new Error(`Could not find ${JSON.stringify(MARKER)} in dist/index.html to prerender into`)
  }

  // Extra routes first get the plain client-rendered page, so they exist
  // even if rendering below fails.
  for (const route of EXTRA_ROUTES) {
    await writeRoute(route.url, withHead(template, route))
  }

  let renderApp
  try {
    ;({ renderApp } = await import('../dist-ssr/entry-server.js'))
  } catch (err) {
    console.warn('[prerender] skipped - the build still shipped the normal client-rendered pages.')
    console.warn(err)
    return
  }

  // Home page: rendered markup plus the data it was rendered from.
  try {
    const { html, data } = await renderApp('/')
    // Escape "<" so a literal "</script>" inside the data can't close this tag
    // early. AppProviders.tsx reads this to seed the client's query cache with
    // the exact data the markup above was rendered from.
    const dataJson = JSON.stringify(data).replace(/</g, '\\u003c')
    const dataScript = `<script id="portfolio-data" type="application/json">${dataJson}</script>`
    const output = template.replace(MARKER, `<div id="root" data-route="/">${html}</div>${dataScript}`)
    await writeFile(indexPath, output, 'utf-8')
    console.log(`[prerender] / - wrote ${html.length} characters of rendered HTML`)
  } catch (err) {
    console.warn('[prerender] / skipped - dist/index.html is the normal client-rendered page.')
    console.warn(err)
  }

  for (const route of EXTRA_ROUTES) {
    try {
      const { html } = await renderApp(route.url)
      const output = withHead(template, route).replace(MARKER, `<div id="root" data-route="${route.url}">${html}</div>`)
      await writeRoute(route.url, output)
      console.log(`[prerender] ${route.url} - wrote ${html.length} characters of rendered HTML`)
    } catch (err) {
      console.warn(`[prerender] ${route.url} skipped - it ships the normal client-rendered page.`)
      console.warn(err)
    }
  }
}

main().catch((err) => {
  console.warn('[prerender] skipped - the build still shipped the normal client-rendered page.')
  console.warn(err)
})
