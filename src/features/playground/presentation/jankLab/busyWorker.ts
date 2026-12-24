// The Jank Lab's background thread: does the same work the UI thread would,
// one job at a time, and says when each is done.
import { spin } from './busyWork'

const scope = self as unknown as {
  onmessage: ((event: MessageEvent<number>) => void) | null
  postMessage: (message: number) => void
}

scope.onmessage = (event) => {
  spin(event.data)
  scope.postMessage(event.data)
}
