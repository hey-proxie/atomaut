/** A sweep's one run: it takes no argument and settles on its value. */
export type SweepRun<T> = () => Promise<T>;
