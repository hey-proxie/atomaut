/** A metrics store on this machine: where it listens, and the bodies of the requests it was sent. */
export type MetricsStore = Readonly<{ metrics: string; bodies: string[] }>;
