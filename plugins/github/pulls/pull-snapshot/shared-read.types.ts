/** Starts one read, which answers later. */
export type ReadStarter<T> = () => Promise<T>;

/** The arguments of `settleAndForget`: the reads in flight, the key of the read, the read itself, and the read that is current under the key. */
export type SettleOptions<T> = { running: Map<string, Promise<T>>; key: string; load: ReadStarter<T>; currentRead: ReadStarter<T> };
