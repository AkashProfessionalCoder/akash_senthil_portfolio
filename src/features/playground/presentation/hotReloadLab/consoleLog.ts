import type { ActionResult } from './reloadEngine'

// Lines for the flutter run style console. Wording follows what flutter run
// prints; the timings are made up for the lab and much shorter than a real
// native build.

export type LineTone = 'cmd' | 'plain' | 'dim' | 'good' | 'warn' | 'bad'

export interface ConsoleLine {
  text: string
  tone: LineTone
}

/** How long each press takes in the lab, in ms. */
export const ACTION_MS = { reload: 450, restart: 1500, full: 4200 } as const

export const FULL_RESTART_STEPS = [
  'Launching lib/main.dart on Pixel 8 in debug mode...',
  "Running Gradle task 'assembleDebug'...",
  '✓ Built build/app/outputs/flutter-apk/app-debug.apk',
  'Installing build/app/outputs/flutter-apk/app-debug.apk...',
  'Syncing files to device Pixel 8...',
] as const

// Matches the line the typo sits on in CodePanel.
const TYPO_ERROR = "lib/main.dart:15:5: Error: 'retrun' isn't a type."

export const BOOT_LINES: ConsoleLine[] = [
  { text: '$ flutter run', tone: 'cmd' },
  { text: 'Syncing files to device Pixel 8... Done.', tone: 'dim' },
  { text: 'Flutter run key commands.', tone: 'dim' },
  { text: 'r Hot reload. 🔥🔥🔥', tone: 'plain' },
  { text: 'R Hot restart.', tone: 'plain' },
]

export const linesFor = (result: ActionResult): ConsoleLine[] => {
  const ms = ACTION_MS[result.action] - 60 + Math.floor(Math.random() * 120)
  const pretty = ms.toLocaleString('en-US')
  const libraries = 1 + Math.floor(Math.random() * 3)
  const lines: ConsoleLine[] = []
  if (result.action === 'reload') {
    lines.push({ text: 'r', tone: 'cmd' }, { text: 'Performing hot reload...', tone: 'dim' })
    if (!result.ok && result.state === 'kept') {
      lines.push(
        { text: 'Hot reload was rejected:', tone: 'bad' },
        { text: TYPO_ERROR, tone: 'bad' },
      )
    } else if (!result.ok) {
      lines.push({ text: 'No running app to reload. Run flutter run again.', tone: 'bad' })
    } else {
      lines.push({ text: `Reloaded ${libraries} of 612 libraries in ${pretty}ms.`, tone: 'good' })
    }
  } else if (result.action === 'restart') {
    lines.push({ text: 'R', tone: 'cmd' }, { text: 'Performing hot restart...', tone: 'dim' })
    if (!result.ok && result.state === 'kept') {
      lines.push(
        { text: 'Hot restart was rejected:', tone: 'bad' },
        { text: TYPO_ERROR, tone: 'bad' },
      )
    } else if (!result.ok) {
      lines.push({ text: 'No running app to restart. Run flutter run again.', tone: 'bad' })
    } else {
      lines.push({ text: `Restarted application in ${pretty}ms.`, tone: 'good' })
    }
  } else {
    lines.push({ text: 'q', tone: 'cmd' }, { text: 'Application finished.', tone: 'dim' }, { text: '$ flutter run', tone: 'cmd' })
    if (result.ok) {
      lines.push(...FULL_RESTART_STEPS.map((text): ConsoleLine => ({ text, tone: 'dim' })))
      lines.push({ text: 'App started fresh, native code included.', tone: 'good' })
    } else {
      lines.push(
        { text: FULL_RESTART_STEPS[0], tone: 'dim' },
        { text: TYPO_ERROR, tone: 'bad' },
        { text: 'Error: Build failed. Nothing is running.', tone: 'bad' },
      )
    }
  }
  if (result.ok) {
    const hidden = result.changes.filter((c) => c.outcome === 'hidden' || c.outcome === 'needsFull')
    if (hidden.length > 0) {
      lines.push({ text: `${hidden.length} change${hidden.length > 1 ? 's are' : ' is'} loaded but not on screen yet.`, tone: 'warn' })
    }
  }
  return lines
}
