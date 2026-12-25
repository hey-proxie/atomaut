/** What `noted` runs: a call that answers `T`. */
export type NotedRun<T> = () => Promise<T>;

/** What `noted` answers: the answer of the run, and the notes made while it ran, each with a leading space. */
export type NotedAnswer<T> = Readonly<{ answer: T; note: string }>;
