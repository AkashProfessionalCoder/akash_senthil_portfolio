// The thresholds Flutter's gesture recognizers use, with the same names and
// values as packages/flutter/lib/src/gestures/constants.dart. Distances are
// logical pixels, which match CSS pixels closely enough for this page.

/** How far a touch can travel and still be a tap; also the drag hit slop. */
export const kTouchSlop = 18
/** How far a touch must travel before it counts as a pan. */
export const kPanSlop = kTouchSlop * 2
/** How far the fingers' span must change before it counts as a scale. */
export const kScaleSlop = kTouchSlop
/** How long a second tap has to arrive to make a double tap. */
export const kDoubleTapTimeout = 300
/** How far apart the two taps of a double tap can land. */
export const kDoubleTapSlop = 100
/** How far each tap of a double tap can travel. */
export const kDoubleTapTouchSlop = kTouchSlop
/** How long a press has to last before a long press tries to win. */
export const kLongPressTimeout = 500

/** Mice and trackpads are precise, so drags start after a pixel or two. */
export const kPrecisePointerHitSlop = 1
export const kPrecisePointerPanSlop = kPrecisePointerHitSlop * 2
export const kPrecisePointerScaleSlop = kPrecisePointerHitSlop

export type PointerKind = 'touch' | 'mouse' | 'pen'

export interface Slops {
  /** Distance a drag needs to win (computeHitSlop). */
  hit: number
  /** Distance the focal point needs to move for a scale to win (computePanSlop). */
  pan: number
  /** Change in finger span for a scale to win (computeScaleSlop). */
  scale: number
}

export const TOUCH_SLOPS: Slops = { hit: kTouchSlop, pan: kPanSlop, scale: kScaleSlop }
export const PRECISE_SLOPS: Slops = {
  hit: kPrecisePointerHitSlop,
  pan: kPrecisePointerPanSlop,
  scale: kPrecisePointerScaleSlop,
}

/** Flutter gives mice the precise slops and everything else the touch ones. */
export const slopsFor = (kind: PointerKind): Slops => (kind === 'mouse' ? PRECISE_SLOPS : TOUCH_SLOPS)
