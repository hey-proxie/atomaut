/** A read or a write of GitHub that answers a value, which may be refused. */
export type Attempt<T> = () => Promise<T>;
