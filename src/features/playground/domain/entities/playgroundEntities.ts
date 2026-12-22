export interface PlaygroundExperiment {
  id: string;
  title: string;
  description: string;
  /** In-app route the experiment lives at. */
  path: string;
  tags: string[];
}
