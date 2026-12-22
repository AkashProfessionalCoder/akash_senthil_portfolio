import type { PlaygroundExperiment } from '../domain/entities/playgroundEntities'

// The experiments listed in the Playground section. Each one is its own
// full-screen route (see AppRoutes.tsx); add new ones here.
export const playgroundExperiments: PlaygroundExperiment[] = [
  {
    id: 'melon-jelly',
    title: 'Melon Jelly',
    description: 'A glossy jelly watermelon slice you can spin, poke until it wobbles, and cut into pieces with a swipe of the knife.',
    path: '/playground/melon-jelly',
    tags: ['three.js', 'WebGL', 'Shaders'],
  },
]
