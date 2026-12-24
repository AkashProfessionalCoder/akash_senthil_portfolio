import { describe, expect, it } from 'vitest'
import { buildSample, frameworks, workComment } from './codeSamples'
import { highlightLine } from './highlight'

const base = { workMs: 21, spikes: false, offload: false, budgetHz: 60 }

describe('code samples', () => {
  it('puts the current work and its effect in every sample', () => {
    for (const f of frameworks) {
      const code = buildSample(f.id, base).join('\n')
      expect(code, f.id).toContain('21')
      expect(code, f.id).toContain('misses 1 vsync')
    }
  })

  it('adds the spike only when it is on', () => {
    for (const f of frameworks) {
      expect(buildSample(f.id, base).join('\n'), f.id).not.toMatch(/spike/i)
      expect(buildSample(f.id, { ...base, spikes: true }).join('\n'), f.id).toContain('spike')
    }
  })

  it('switches every sample to a background thread when offloaded', () => {
    const markers: Record<string, string> = {
      web: 'postMessage',
      flutter: 'Isolate.run',
      'react-native': 'HeavyWork.run',
      compose: 'Dispatchers.Default',
      'android-views': 'worker.execute',
      swift: 'Task.detached',
    }
    for (const f of frameworks) {
      expect(buildSample(f.id, { ...base, offload: true }).join('\n'), f.id).toContain(markers[f.id])
      expect(buildSample(f.id, base).join('\n'), f.id).not.toContain(markers[f.id])
    }
  })

  it('says when the work fits', () => {
    expect(workComment({ ...base, workMs: 10 })).toBe('10 ms fits the 16.7 ms budget, 6.7 ms left')
    expect(workComment({ ...base, workMs: 10, budgetHz: 120 })).toContain('misses 1 vsync')
  })
})

describe('highlightLine', () => {
  it('keeps every character and finds comments, strings and keywords', () => {
    const line = `  const x = 'hi'; busyWork(21); // done`
    const tokens = highlightLine(line, 'js')
    expect(tokens.map((t) => t.text).join('')).toBe(line)
    expect(tokens.find((t) => t.kind === 'comment')?.text).toBe('// done')
    expect(tokens.find((t) => t.kind === 'string')?.text).toBe(`'hi'`)
    expect(tokens.find((t) => t.kind === 'keyword')?.text).toBe('const')
    expect(tokens.find((t) => t.kind === 'number')?.text).toBe('21')
  })
})
