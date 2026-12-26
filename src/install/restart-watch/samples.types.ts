/** One sample of a service's starts: the service, when it was taken, and how many starts it had then. */
export type Sample = Readonly<{ service: string; at: number; runs: number }>;
