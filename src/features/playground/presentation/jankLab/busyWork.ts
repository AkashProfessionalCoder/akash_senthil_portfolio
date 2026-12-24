// Real CPU work for the Jank Lab: keeps the calling thread busy for `ms`
// milliseconds. Used on the UI thread to make frames late, and inside the
// worker to show the same work done somewhere else.

let sink = 0

export function spin(ms: number): number {
  if (ms <= 0) return sink
  const end = performance.now() + ms
  let i = 0
  while (performance.now() < end) {
    for (let k = 0; k < 200; k++) sink += Math.sqrt(i + k)
    i++
  }
  // Keeps the loop from being optimised away.
  if (sink > 1e15) sink = 0
  return sink
}
