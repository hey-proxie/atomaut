/** A check that a wait polls until it holds. */
export type Condition = () => boolean;

/** Makes a new empty directory under its root, named after the given name. */
export type FreshDirectory = (name: string) => string;
