/** Work done while the ticket's processes are locked: it answers what it does. */
export type Task<T> = () => Promise<T>;
