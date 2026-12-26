/** A piece of work run while the sweep-wait override is set, which gives back a `T`. */
export type OverrideBody<T> = () => T;
