/** A read taken while the process works in one directory, such as a checkout a test made. */
export type WorkingDirectoryRead<T> = () => T;

/** A directory of its own that a test made for a checkout, with the path that names it. */
export type CheckoutHolding = { dir: string };
