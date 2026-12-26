/** A repository seeded for the tests: its folder, and the commit at the head of its `origin/main`. */
export type SeededRepository = { dir: string; head: string };

/** A body of work run in a folder, whose result is `T`. */
export type WorkBody<T> = () => T;
