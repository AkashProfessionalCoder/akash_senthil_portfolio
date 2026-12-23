// The model behind the Hot Reload Lab. Pure functions, no React, so the
// rules can be tested on their own (reloadEngine.test.ts).
//
// It follows how Flutter behaves (docs.flutter.dev/tools/hot-reload):
// - Hot reload injects the changed Dart code into the running VM and
//   rebuilds the widget tree. State objects survive, so their values stay,
//   but code that only runs once (main(), field initialisers, initState)
//   is not run again. A compile error rejects the reload and the app keeps
//   running the old code.
// - Hot restart loads the new Dart code and restarts the app from main():
//   every bit of state is lost, but native code is not rebuilt.
// - A full restart stops the app and builds it again, native code included.

/** Why a change needs what it needs. */
export type ChangeKind = 'build' | 'stateInit' | 'main' | 'native' | 'syntax'

export type ChangeId = 'color' | 'title' | 'step' | 'initial' | 'flavor' | 'haptics' | 'typo'

export interface ChangeDef {
  id: ChangeId
  kind: ChangeKind
  /** Plain words for what tapping the token does. */
  label: string
  /** What the code reads for each option. */
  options: readonly string[]
}

export const CHANGES: Record<ChangeId, ChangeDef> = {
  color: {
    id: 'color',
    kind: 'build',
    label: 'Change the theme colour',
    options: ['Colors.teal', 'Colors.deepPurple', 'Colors.orange', 'Colors.pink'],
  },
  title: {
    id: 'title',
    kind: 'build',
    label: 'Change the title text',
    options: ["'Tap counter'", "'Tap tap tap'", "'Count my taps'"],
  },
  step: { id: 'step', kind: 'build', label: 'Change how much one tap adds', options: ['1', '5', '10'] },
  initial: { id: 'initial', kind: 'stateInit', label: 'Change the starting count', options: ['0', '100'] },
  flavor: { id: 'flavor', kind: 'main', label: 'Change the flavor passed in main()', options: ["'dev'", "'prod'"] },
  haptics: { id: 'haptics', kind: 'native', label: 'Add the vibration plugin and a Buzz button', options: ['off', 'on'] },
  typo: { id: 'typo', kind: 'syntax', label: 'Break the code with a typo', options: ['return', 'retrun'] },
}

export const CHANGE_IDS = Object.keys(CHANGES) as ChangeId[]

/** The code, as option indexes per change. */
export type Source = Record<ChangeId, number>

export const INITIAL_SOURCE: Source = { color: 0, title: 0, step: 0, initial: 0, flavor: 0, haptics: 0, typo: 0 }

export const THEME_COLORS = ['#0f9d8a', '#673ab7', '#f57c00', '#e91e63'] as const
export const STEPS = [1, 5, 10] as const
export const INITIAL_COUNTS = [0, 100] as const
export const TITLES = ['Tap counter', 'Tap tap tap', 'Count my taps'] as const
export const FLAVORS = ['dev', 'prod'] as const

export interface AppState {
  count: number
  name: string
}

export interface Runtime {
  /** False after a full restart whose build failed. */
  running: boolean
  /** The Dart code the VM is running (what build() and methods use). */
  code: Source
  /** The code as it was when main() last ran: main() and field initialisers. */
  boot: Source
  /** Whether the native side of the vibration plugin is compiled into the app. */
  nativeHaptics: boolean
  state: AppState
}

export type Action = 'reload' | 'restart' | 'full'

export const freshState = (boot: Source): AppState => ({ count: INITIAL_COUNTS[boot.initial], name: '' })

export const createRuntime = (source: Source = INITIAL_SOURCE): Runtime => ({
  running: true,
  code: { ...source },
  boot: { ...source },
  nativeHaptics: source.haptics === 1,
  state: freshState(source),
})

/** What the running app shows, derived from the runtime. */
export interface AppView {
  color: string
  title: string
  step: number
  flavor: string
  /** The Dart side of the plugin is loaded, so the Buzz button shows. */
  hasBuzzButton: boolean
}

export const viewOf = (rt: Runtime): AppView => ({
  color: THEME_COLORS[rt.code.color],
  title: TITLES[rt.code.title],
  step: STEPS[rt.code.step],
  flavor: FLAVORS[rt.boot.flavor],
  hasBuzzButton: rt.code.haptics === 1,
})

/**
 * Where a change in the editor stands against the running app.
 * live: what you see is what the code says. reload / restart / full: the
 * least it takes to see it. error: the code doesn't compile.
 */
export type Liveness = 'live' | 'reload' | 'restart' | 'full' | 'error'

export const livenessOf = (id: ChangeId, source: Source, rt: Runtime): Liveness => {
  const kind = CHANGES[id].kind
  const v = source[id]
  if (kind === 'syntax') return v === 1 ? 'error' : 'live'
  if (!rt.running) return 'full'
  switch (kind) {
    case 'build':
      return v === rt.code[id] ? 'live' : 'reload'
    case 'stateInit':
    case 'main':
      return v === rt.boot[id] ? 'live' : 'restart'
    case 'native':
      if ((v === 1) !== rt.nativeHaptics) return 'full'
      return v === rt.code[id] ? 'live' : 'reload'
  }
}

const RANK: Record<Liveness, number> = { live: 0, reload: 1, restart: 2, full: 3, error: 4 }

/** The least you need to press to see every change, ignoring a typo. */
export const neededAction = (source: Source, rt: Runtime): Action | null => {
  let worst: Liveness = 'live'
  for (const id of CHANGE_IDS) {
    if (CHANGES[id].kind === 'syntax') continue
    const l = livenessOf(id, source, rt)
    if (RANK[l] > RANK[worst]) worst = l
  }
  return worst === 'live' ? null : (worst as Action)
}

/** What a press did to one change that was waiting. */
export type ChangeOutcome = 'applied' | 'hidden' | 'needsRestart' | 'needsFull' | 'rejected'

export interface ChangeResult {
  id: ChangeId
  outcome: ChangeOutcome
  why: string
}

export type StateOutcome = 'kept' | 'reset' | 'stopped'

export interface ActionResult {
  action: Action
  ok: boolean
  runtime: Runtime
  state: StateOutcome
  before: AppState
  changes: ChangeResult[]
  /** Short headline for the result card. */
  summary: string
}

const WHY = {
  buildReload: 'build() ran again with the new code.',
  stateInitReload: 'The State object already exists, so its field initialiser does not run again.',
  mainReload: 'Hot reload does not run main() again.',
  nativeReload: 'Hot reload only swaps Dart code. The plugin’s native Android and iOS code is not in the app yet.',
  nativeRestart: 'Hot restart reruns the Dart code but does not rebuild the native app, so the plugin’s native side is missing.',
  nativeLeftover: 'The Buzz button is gone, but the plugin’s native code stays in the app until a full rebuild.',
  restartApplied: 'The app started again from main() with the new code.',
  fullApplied: 'The whole app, native code included, was built and installed again.',
  typo: 'The code does not compile, so nothing new was loaded.',
} as const

const changedIds = (source: Source, rt: Runtime): ChangeId[] =>
  CHANGE_IDS.filter((id) => CHANGES[id].kind !== 'syntax' && livenessOf(id, source, rt) !== 'live')

/** Runs one press against the code in the editor. */
export const perform = (action: Action, source: Source, rt: Runtime): ActionResult => {
  const before = { ...rt.state }
  const waiting = changedIds(source, rt)

  if (source.typo === 1) {
    if (action === 'full') {
      return {
        action,
        ok: false,
        runtime: { ...rt, running: false, state: { count: 0, name: '' } },
        state: 'stopped',
        before,
        changes: waiting.map((id) => ({ id, outcome: 'rejected', why: WHY.typo })),
        summary: 'Build failed. The old app was stopped, so nothing is running now.',
      }
    }
    // Hot reload and hot restart both compile first; a compile error rejects
    // them and the running app carries on untouched.
    return {
      action,
      ok: false,
      runtime: rt,
      state: rt.running ? 'kept' : 'stopped',
      before,
      changes: waiting.map((id) => ({ id, outcome: 'rejected', why: WHY.typo })),
      summary: rt.running
        ? `${action === 'reload' ? 'Hot reload' : 'Hot restart'} was rejected. The app keeps running the old code.`
        : 'Nothing is running to update. Fix the typo, then do a full restart.',
    }
  }

  if (action === 'full') {
    const next = createRuntime(source)
    return {
      action,
      ok: true,
      runtime: next,
      state: 'reset',
      before,
      changes: waiting.map((id) => ({ id, outcome: 'applied', why: WHY.fullApplied })),
      summary: 'Full restart. Everything is fresh, native code included.',
    }
  }

  if (!rt.running) {
    return {
      action,
      ok: false,
      runtime: rt,
      state: 'stopped',
      before,
      changes: waiting.map((id) => ({ id, outcome: 'needsFull', why: 'The app is not running. Start it with a full restart.' })),
      summary: 'The app is not running, so there is nothing to reload. Do a full restart.',
    }
  }

  if (action === 'restart') {
    const next: Runtime = {
      running: true,
      code: { ...source },
      boot: { ...source },
      nativeHaptics: rt.nativeHaptics,
      state: freshState(source),
    }
    return {
      action,
      ok: true,
      runtime: next,
      state: 'reset',
      before,
      changes: waiting.map((id): ChangeResult => {
        if (CHANGES[id].kind !== 'native') return { id, outcome: 'applied', why: WHY.restartApplied }
        if (source.haptics === 1 && !rt.nativeHaptics) return { id, outcome: 'needsFull', why: WHY.nativeRestart }
        if (source.haptics === 0 && rt.nativeHaptics) return { id, outcome: 'needsFull', why: WHY.nativeLeftover }
        return { id, outcome: 'applied', why: WHY.restartApplied }
      }),
      summary:
        waiting.length > 0
          ? 'Hot restart. New code from main(), and all state was reset.'
          : 'Hot restart. Same code, but the app started again, so all state was reset.',
    }
  }

  // Hot reload
  const next: Runtime = { ...rt, code: { ...source }, state: { ...rt.state } }
  return {
    action,
    ok: true,
    runtime: next,
    state: 'kept',
    before,
    changes: waiting.map((id): ChangeResult => {
      switch (CHANGES[id].kind) {
        case 'stateInit':
          return { id, outcome: 'hidden', why: WHY.stateInitReload }
        case 'main':
          return { id, outcome: 'hidden', why: WHY.mainReload }
        case 'native':
          if (source.haptics === 1 && !rt.nativeHaptics) return { id, outcome: 'needsFull', why: WHY.nativeReload }
          if (source.haptics === 0 && rt.nativeHaptics) return { id, outcome: 'needsFull', why: WHY.nativeLeftover }
          return { id, outcome: 'applied', why: WHY.buildReload }
        default:
          return { id, outcome: 'applied', why: WHY.buildReload }
      }
    }),
    summary:
      waiting.length > 0
        ? 'Hot reload. New code is in, and your state was kept.'
        : 'Hot reload. Nothing changed in the code, and your state was kept.',
  }
}

/** Tapping the + button: uses the step from the code that is running. */
export const tap = (rt: Runtime): Runtime =>
  rt.running ? { ...rt, state: { ...rt.state, count: rt.state.count + STEPS[rt.code.step] } } : rt

export const setName = (rt: Runtime, name: string): Runtime =>
  rt.running ? { ...rt, state: { ...rt.state, name } } : rt

/** Tapping Buzz. Without the native side, the call fails like it does in a real app. */
export const buzz = (rt: Runtime): { ok: boolean; message: string } =>
  rt.nativeHaptics
    ? { ok: true, message: 'Buzz.' }
    : {
        ok: false,
        message: 'MissingPluginException(No implementation found for method vibrate on channel vibration)',
      }

// Quests: small goals that walk through each idea in turn.
export type QuestId = 'keepScore' | 'startAt100' | 'buzz' | 'typo'

export interface Quest {
  id: QuestId
  title: string
  hint: string
}

export const QUESTS: readonly Quest[] = [
  {
    id: 'keepScore',
    title: 'Keep your score',
    hint: 'Tap + a few times, change the colour, then hot reload. The count stays.',
  },
  {
    id: 'startAt100',
    title: 'Start at 100',
    hint: 'Set the starting count to 100. Hot reload won’t show it; find out what will.',
  },
  {
    id: 'buzz',
    title: 'Make it buzz',
    hint: 'Add the vibration plugin and tap Buzz. Read the error, then fix it.',
  },
  {
    id: 'typo',
    title: 'Survive a typo',
    hint: 'Add the typo with some count on screen and hot reload. Nothing is lost.',
  },
]

export type LabEvent =
  | { type: 'action'; result: ActionResult }
  | { type: 'buzz'; ok: boolean }

/** Which quest, if any, this event completes. */
export const questsDoneBy = (event: LabEvent): QuestId[] => {
  if (event.type === 'buzz') return event.ok ? ['buzz'] : []
  const r = event.result
  const done: QuestId[] = []
  if (
    r.ok &&
    r.action === 'reload' &&
    r.before.count > INITIAL_COUNTS[r.runtime.boot.initial] &&
    r.changes.some((c) => c.outcome === 'applied' && CHANGES[c.id].kind === 'build')
  ) {
    done.push('keepScore')
  }
  if (r.ok && r.action !== 'reload' && r.runtime.state.count === 100 && r.runtime.boot.initial === 1) {
    done.push('startAt100')
  }
  if (!r.ok && r.action === 'reload' && r.state === 'kept' && r.before.count > 0) done.push('typo')
  return done
}
