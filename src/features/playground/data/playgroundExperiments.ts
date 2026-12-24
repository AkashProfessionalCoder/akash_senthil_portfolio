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
    id: 'gesture-arena',
    title: 'Gesture Arena',
    description: 'Tap, double tap, hold, swipe or pinch a phone and watch Flutter\'s gesture recognizers fight over your finger, live, with the reason each one wins or drops out.',
    path: '/playground/gesture-arena',
    tags: ['Flutter', 'Gestures', 'Interactive'],
  },
]
