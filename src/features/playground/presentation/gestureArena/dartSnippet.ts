import type { RecognizerId } from './arena'
import { RECOGNIZER_ORDER } from './engine'

// The GestureDetector a Flutter app would need for the gestures that are
// switched on, so the page shows what the arena looks like in real code.
const callbackLines: Record<RecognizerId, string> = {
  tap: '  onTap: () => openPhoto(),',
  doubleTap: '  onDoubleTap: () => like(),',
  longPress: '  onLongPress: () => showMenu(),',
  horizontalDrag: '  onHorizontalDragUpdate: (d) => slide(d.delta.dx),',
  scale: '  onScaleUpdate: (d) => zoom(d.scale),',
}

export function dartSnippet(enabled: readonly RecognizerId[]): string {
  const on = RECOGNIZER_ORDER.filter((id) => enabled.includes(id))
  const lines = ['GestureDetector(']
  if (on.length === 0) lines.push('  // Nothing is listening, so no gesture can win.')
  for (const id of on) lines.push(callbackLines[id])
  if (on.includes('tap') && on.includes('doubleTap')) {
    lines.push('  // onTap now waits 300 ms (kDoubleTapTimeout) to rule out a double tap.')
  }
  lines.push('  child: PhotoCard(),', ')')
  return lines.join('\n')
}
