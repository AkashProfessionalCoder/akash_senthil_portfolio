import { describe, expect, it } from 'vitest'
import {
  INITIAL_SOURCE,
  buzz,
  createRuntime,
  livenessOf,
  neededAction,
  perform,
  questsDoneBy,
  setName,
  tap,
  viewOf,
  type Source,
} from './reloadEngine'

const edit = (patch: Partial<Source>): Source => ({ ...INITIAL_SOURCE, ...patch })
// A running app with some state on screen: count 3, a name typed.
const playedRuntime = () => setName(tap(tap(tap(createRuntime()))), 'Ana')

describe('hot reload', () => {
  it('applies build() changes and keeps state', () => {
    const r = perform('reload', edit({ color: 2, step: 1 }), playedRuntime())
    expect(r.ok).toBe(true)
    expect(r.state).toBe('kept')
    expect(r.runtime.state).toEqual({ count: 3, name: 'Ana' })
    expect(viewOf(r.runtime).color).toBe('#f57c00')
    expect(r.changes.map((c) => c.outcome)).toEqual(['applied', 'applied'])
  })

  it('uses new method code on the next tap', () => {
    const r = perform('reload', edit({ step: 2 }), playedRuntime())
    expect(tap(r.runtime).state.count).toBe(13)
  })

  it('does not rerun field initialisers or main()', () => {
    const r = perform('reload', edit({ initial: 1, flavor: 1 }), playedRuntime())
    expect(r.runtime.state.count).toBe(3)
    expect(viewOf(r.runtime).flavor).toBe('dev')
    expect(r.changes.map((c) => c.outcome)).toEqual(['hidden', 'hidden'])
    expect(livenessOf('initial', edit({ initial: 1, flavor: 1 }), r.runtime)).toBe('restart')
  })

  it('loads the plugin’s Dart side but not its native side', () => {
    const src = edit({ haptics: 1 })
    const r = perform('reload', src, playedRuntime())
    expect(viewOf(r.runtime).hasBuzzButton).toBe(true)
    expect(r.changes[0].outcome).toBe('needsFull')
    expect(buzz(r.runtime).ok).toBe(false)
    expect(buzz(r.runtime).message).toMatch(/MissingPluginException/)
  })

  it('is rejected by a typo and leaves the app as it was', () => {
    const rt = playedRuntime()
    const r = perform('reload', edit({ typo: 1, color: 1 }), rt)
    expect(r.ok).toBe(false)
    expect(r.runtime).toBe(rt)
    expect(r.state).toBe('kept')
    expect(r.changes[0]).toMatchObject({ id: 'color', outcome: 'rejected' })
  })
})

describe('hot restart', () => {
  it('reruns main() and initialisers, and resets state', () => {
    const r = perform('restart', edit({ initial: 1, flavor: 1, color: 3 }), playedRuntime())
    expect(r.state).toBe('reset')
    expect(r.runtime.state).toEqual({ count: 100, name: '' })
    expect(viewOf(r.runtime)).toMatchObject({ flavor: 'prod', color: '#e91e63' })
  })

  it('still lacks native plugin code', () => {
    const r = perform('restart', edit({ haptics: 1 }), playedRuntime())
    expect(r.changes[0].outcome).toBe('needsFull')
    expect(buzz(r.runtime).ok).toBe(false)
    expect(livenessOf('haptics', edit({ haptics: 1 }), r.runtime)).toBe('full')
  })
})

describe('full restart', () => {
  it('builds native code too', () => {
    const r = perform('full', edit({ haptics: 1 }), playedRuntime())
    expect(r.ok).toBe(true)
    expect(buzz(r.runtime).ok).toBe(true)
    expect(neededAction(edit({ haptics: 1 }), r.runtime)).toBeNull()
  })

  it('stops the app when the build fails, and only a full restart starts it again', () => {
    const stopped = perform('full', edit({ typo: 1 }), playedRuntime())
    expect(stopped.ok).toBe(false)
    expect(stopped.runtime.running).toBe(false)
    expect(perform('reload', INITIAL_SOURCE, stopped.runtime).ok).toBe(false)
    expect(tap(stopped.runtime)).toBe(stopped.runtime)
    expect(perform('full', INITIAL_SOURCE, stopped.runtime).runtime.running).toBe(true)
  })
})

describe('what to press', () => {
  it('asks for the biggest step any change needs', () => {
    const rt = createRuntime()
    expect(neededAction(INITIAL_SOURCE, rt)).toBeNull()
    expect(neededAction(edit({ color: 1 }), rt)).toBe('reload')
    expect(neededAction(edit({ color: 1, initial: 1 }), rt)).toBe('restart')
    expect(neededAction(edit({ color: 1, haptics: 1 }), rt)).toBe('full')
  })

  it('marks a typo as an error but leaves it out of the needed press', () => {
    expect(livenessOf('typo', edit({ typo: 1 }), createRuntime())).toBe('error')
    expect(neededAction(edit({ typo: 1 }), createRuntime())).toBeNull()
  })
})

describe('quests', () => {
  it('keep your score: a reload that applies a build change over a played count', () => {
    const r = perform('reload', edit({ color: 1 }), playedRuntime())
    expect(questsDoneBy({ type: 'action', result: r })).toContain('keepScore')
    const fresh = perform('reload', edit({ color: 1 }), createRuntime())
    expect(questsDoneBy({ type: 'action', result: fresh })).not.toContain('keepScore')
  })

  it('start at 100: needs a restart, not a reload', () => {
    const src = edit({ initial: 1 })
    expect(questsDoneBy({ type: 'action', result: perform('reload', src, createRuntime()) })).not.toContain('startAt100')
    expect(questsDoneBy({ type: 'action', result: perform('restart', src, createRuntime()) })).toContain('startAt100')
  })

  it('survive a typo and make it buzz', () => {
    const r = perform('reload', edit({ typo: 1 }), playedRuntime())
    expect(questsDoneBy({ type: 'action', result: r })).toEqual(['typo'])
    expect(questsDoneBy({ type: 'buzz', ok: true })).toEqual(['buzz'])
    expect(questsDoneBy({ type: 'buzz', ok: false })).toEqual([])
  })
})

describe('removing the plugin', () => {
  it('drops the Dart side at once but leaves native code until a full restart', () => {
    const withPlugin = perform('full', edit({ haptics: 1 }), createRuntime()).runtime
    const r = perform('reload', INITIAL_SOURCE, withPlugin)
    expect(viewOf(r.runtime).hasBuzzButton).toBe(false)
    expect(r.changes[0].outcome).toBe('needsFull')
    expect(perform('full', INITIAL_SOURCE, r.runtime).runtime.nativeHaptics).toBe(false)
  })

  it('says so when a press finds no code changes', () => {
    expect(perform('reload', INITIAL_SOURCE, playedRuntime()).summary).toMatch(/Nothing changed/)
    expect(perform('restart', INITIAL_SOURCE, playedRuntime()).summary).toMatch(/Same code/)
  })
})
