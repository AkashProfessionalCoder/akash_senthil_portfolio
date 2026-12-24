import type { PlaygroundExperiment } from '../domain/entities/playgroundEntities'

// The experiments listed in the Playground section. Each one is its own
// full-screen route (see AppRoutes.tsx); add new ones here.
export const playgroundExperiments: PlaygroundExperiment[] = [
  {
    id: 'melon-jelly',
    title: 'Melon Jelly',
    description: 'A glossy jelly watermelon slice you can pick up, stretch, fling and cut into pieces with a swipe of the knife.',
    path: '/playground/melon-jelly',
    tags: ['three.js', 'Soft body', 'Shaders'],
  },
  {
    id: 'jank-lab',
    title: 'Jank Lab',
    description: 'A phone list scrolling at 60 fps. Add work to every frame, watch frames drop, and see the same jank and its fix in live Flutter, React Native, Kotlin, Java and Swift code.',
    path: '/playground/jank-lab',
    tags: ['Performance', 'Frame budget', 'Threads'],
  },
]
