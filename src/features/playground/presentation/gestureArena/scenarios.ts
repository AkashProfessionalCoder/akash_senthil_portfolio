// Scripted gestures for the "Watch it" buttons. They run through the same
// engine as real fingers, so they double as a way in for keyboard and screen
// reader users. Positions are fractions of the phone screen.

import type { RecognizerId } from './arena'
import type { PointerKind } from './constants'

export interface ScenarioStep {
  /** Milliseconds from the start of the scenario. */
  at: number
  type: 'down' | 'move' | 'up'
  pointer: number
  x: number
  y: number
}

export interface Scenario {
  id: string
  title: string
  /** What to try with your own finger. */
  tryIt: string
  /** The one thing this teaches. */
  lesson: string
  enabled: RecognizerId[]
  /** Who should win, checked by the tests. */
  winner: RecognizerId
  kind: PointerKind
  steps: ScenarioStep[]
}

const ALL: RecognizerId[] = ['tap', 'doubleTap', 'longPress', 'horizontalDrag', 'scale']

function press(pointer: number, at: number, x: number, y: number, hold: number): ScenarioStep[] {
  return [
    { at, type: 'down', pointer, x, y },
    { at: at + hold, type: 'up', pointer, x, y },
  ]
}

/** A straight move, sampled every 16 ms like a 60 Hz touch screen. */
function path(pointer: number, at: number, from: [number, number], to: [number, number], ms: number): ScenarioStep[] {
  const steps: ScenarioStep[] = []
  const n = Math.max(1, Math.round(ms / 16))
  for (let i = 1; i <= n; i++) {
    const k = i / n
    steps.push({ at: at + (ms * i) / n, type: 'move', pointer, x: from[0] + (to[0] - from[0]) * k, y: from[1] + (to[1] - from[1]) * k })
  }
  return steps
}

export const scenarios: Scenario[] = [
  {
    id: 'tap-delay',
    title: 'The 300 ms tap delay',
    tryIt: 'Tap the photo once.',
    lesson: 'With onDoubleTap set, onTap has to wait until no second tap can come.',
    enabled: ['tap', 'doubleTap'],
    winner: 'tap',
    kind: 'touch',
    steps: press(1, 0, 0.5, 0.45, 70),
  },
  {
    id: 'double-tap',
    title: 'Double tap to like',
    tryIt: 'Tap twice, quickly, in the same spot.',
    lesson: 'Double tap holds the arena after the first tap, then wins on the second.',
    enabled: ALL,
    winner: 'doubleTap',
    kind: 'touch',
    steps: [...press(1, 0, 0.5, 0.45, 70), ...press(2, 200, 0.52, 0.46, 70)],
  },
  {
    id: 'long-press',
    title: 'Hold for the menu',
    tryIt: 'Press and keep still for half a second.',
    lesson: 'Long press claims the win itself when its 500 ms timer runs out.',
    enabled: ALL,
    winner: 'longPress',
    kind: 'touch',
    steps: press(1, 0, 0.5, 0.45, 800),
  },
  {
    id: 'beat-long-press',
    title: 'Swipe before 500 ms',
    tryIt: 'Press, then slide sideways before the menu opens.',
    lesson: 'Moving past the slop knocks out tap and long press; the drag claims the win.',
    enabled: ALL,
    winner: 'horizontalDrag',
    kind: 'touch',
    steps: [
      { at: 0, type: 'down', pointer: 1, x: 0.3, y: 0.45 },
      ...path(1, 200, [0.3, 0.45], [0.75, 0.47], 260),
      { at: 480, type: 'up', pointer: 1, x: 0.75, y: 0.47 },
    ],
  },
  {
    id: 'vertical-scale',
    title: 'Why did Scale win?',
    tryIt: 'Drag one finger straight up or down.',
    lesson: 'Scale follows a single finger as a pan, so it claims a vertical move at 36 px.',
    enabled: ALL,
    winner: 'scale',
    kind: 'touch',
    steps: [
      { at: 0, type: 'down', pointer: 1, x: 0.5, y: 0.6 },
      ...path(1, 120, [0.5, 0.6], [0.5, 0.35], 300),
      { at: 520, type: 'up', pointer: 1, x: 0.5, y: 0.35 },
    ],
  },
  {
    id: 'pinch',
    title: 'Pinch to zoom',
    tryIt: 'Two fingers on the photo, then spread them. With a mouse, hold Alt or Shift and drag.',
    lesson: 'Only Scale follows a second finger, so it takes the gesture the moment one lands.',
    enabled: ALL,
    winner: 'scale',
    kind: 'touch',
    steps: [
      { at: 0, type: 'down', pointer: 1, x: 0.42, y: 0.42 },
      { at: 60, type: 'down', pointer: 2, x: 0.58, y: 0.5 },
      ...path(1, 160, [0.42, 0.42], [0.28, 0.34], 420),
      ...path(2, 160, [0.58, 0.5], [0.72, 0.58], 420),
      { at: 760, type: 'up', pointer: 1, x: 0.28, y: 0.34 },
      { at: 770, type: 'up', pointer: 2, x: 0.72, y: 0.58 },
    ],
  },
  {
    id: 'alone',
    title: 'Alone in the arena',
    tryIt: 'Switch everything off but Tap, then touch the photo.',
    lesson: "A recognizer that's alone in the arena wins the moment the finger lands.",
    enabled: ['tap'],
    winner: 'tap',
    kind: 'touch',
    steps: press(1, 0, 0.5, 0.45, 300),
  },
  {
    id: 'mouse-slop',
    title: 'A mouse drags after 1 px',
    tryIt: 'With a mouse, click and wobble by a pixel or two.',
    lesson: 'Flutter gives mice a 1 px hit slop, so a tiny wobble already starts a drag.',
    enabled: ['tap', 'horizontalDrag'],
    winner: 'horizontalDrag',
    kind: 'mouse',
    steps: [
      { at: 0, type: 'down', pointer: 1, x: 0.5, y: 0.45 },
      { at: 40, type: 'move', pointer: 1, x: 0.507, y: 0.45 },
      { at: 120, type: 'up', pointer: 1, x: 0.507, y: 0.45 },
    ],
  },
]

/** Length of a scenario in milliseconds. */
export const scenarioLength = (scenario: Scenario) => Math.max(...scenario.steps.map((s) => s.at))
