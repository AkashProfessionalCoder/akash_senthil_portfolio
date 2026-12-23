import type { PlaygroundExperiment } from '../domain/entities/playgroundEntities'

// The experiments listed in the Playground section. Each one is its own
// full-screen route (see AppRoutes.tsx); add new ones here.
export const playgroundExperiments: PlaygroundExperiment[] = [
  {
    id: 'hot-reload',
    title: 'Hot Reload Lab',
    description: 'Edit a running Flutter app and compare hot reload, hot restart and a full restart: what keeps your state, what loses it, and what needs a rebuild.',
    path: '/playground/hot-reload',
    tags: ['Flutter', 'Hot reload', 'Dev tools'],
  },
  {
    id: 'melon-jelly',
    title: 'Melon Jelly',
    description: 'A glossy jelly watermelon slice you can pick up, stretch, fling and cut into pieces with a swipe of the knife.',
    path: '/playground/melon-jelly',
    tags: ['three.js', 'Soft body', 'Shaders'],
  },
]
