export type Theme = 'dark' | 'light'

// The data-theme attribute on <html> is the source of truth: CSS reads it
// directly, and the head script in index.html sets it before first paint.
const STORAGE_KEY = 'theme'
const THEME_COLORS: Record<Theme, string> = { dark: '#050508', light: '#f8fafc' }

export function getTheme(): Theme {
  return document.documentElement.dataset.theme === 'light' ? 'light' : 'dark'
}

export function applyTheme(theme: Theme) {
  document.documentElement.dataset.theme = theme
  try {
    localStorage.setItem(STORAGE_KEY, theme)
  } catch {
    // Storage can throw in private mode; the theme still applies for this visit.
  }
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', THEME_COLORS[theme])
}

// Reveals the new theme as a circle spreading out from (x, y). Falls back to
// an instant swap without View Transitions support or with reduced motion.
export function toggleThemeWithTransition(x: number, y: number) {
  const next: Theme = getTheme() === 'dark' ? 'light' : 'dark'
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches
  if (!('startViewTransition' in document) || reducedMotion) {
    applyTheme(next)
    return
  }

  const root = document.documentElement
  const radius = Math.hypot(Math.max(x, window.innerWidth - x), Math.max(y, window.innerHeight - y))

  // CSS color transitions would still be at their old colors when the browser
  // snapshots the new state, so they're suspended until the reveal finishes.
  root.setAttribute('data-theme-switching', '')
  const transition = document.startViewTransition(() => applyTheme(next))
  transition.ready.then(() => {
    root.animate(
      { clipPath: [`circle(0px at ${x}px ${y}px)`, `circle(${radius}px at ${x}px ${y}px)`] },
      { duration: 550, easing: 'ease-in-out', pseudoElement: '::view-transition-new(root)' },
    )
  })
  transition.finished.finally(() => root.removeAttribute('data-theme-switching'))
}

export function subscribeToTheme(onChange: () => void) {
  const observer = new MutationObserver(onChange)
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] })
  return () => observer.disconnect()
}
