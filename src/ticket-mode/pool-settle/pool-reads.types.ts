/** Reads one item of a sweep, given the item and its index in the sweep, and answers with the read's value. */
export type ReadOne<T, R> = (item: T, at: number) => Promise<R>;

/** A sweep's run, which resolves when the sweep ends. */
export type SweepRun = () => Promise<void>;

/** A release that lets a held read finish. */
export type Release = () => void;
