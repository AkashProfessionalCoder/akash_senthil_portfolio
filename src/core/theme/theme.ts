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

export function subscribeToTheme(onChange: () => void) {
  const observer = new MutationObserver(onChange)
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] })
  return () => observer.disconnect()
}
