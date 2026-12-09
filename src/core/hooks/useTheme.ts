import { useSyncExternalStore } from 'react'
import { getTheme, subscribeToTheme, type Theme } from '@core/theme/theme'

// The server snapshot is always 'dark' (the prerendered default), so hydration
// matches; React then re-renders with the real attribute if a saved light
// choice was applied by the head script.
export const useTheme = (): Theme => useSyncExternalStore(subscribeToTheme, getTheme, () => 'dark')
