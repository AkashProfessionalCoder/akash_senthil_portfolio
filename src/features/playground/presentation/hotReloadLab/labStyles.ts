import type { Action, Liveness } from './reloadEngine'

// One colour per idea, used on the code tokens, buttons and result card.
export const LIVENESS_STYLE: Record<Liveness, { color: string; label: string }> = {
  live: { color: '#34d399', label: 'On screen' },
  reload: { color: '#38bdf8', label: 'Needs hot reload' },
  restart: { color: '#fbbf24', label: 'Needs hot restart' },
  full: { color: '#fb7185', label: 'Needs full restart' },
  error: { color: '#f87171', label: 'Does not compile' },
}

export const ACTION_STYLE: Record<Action, { color: string; label: string; key?: string }> = {
  reload: { color: '#38bdf8', label: 'Hot reload', key: 'r' },
  restart: { color: '#fbbf24', label: 'Hot restart', key: 'R' },
  full: { color: '#fb7185', label: 'Full restart' },
}
