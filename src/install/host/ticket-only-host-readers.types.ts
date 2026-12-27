/** What a test runs and gets back: a step that returns its result. */
export type Run<T> = () => T;

/** Makes a new empty folder named after `name` each time it is called, and answers its path. */
export type NamedDirectory = (name: string) => string;
