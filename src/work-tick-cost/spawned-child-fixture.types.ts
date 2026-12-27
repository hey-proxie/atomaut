/** The types of spawned-child-fixture.ts. */

/** A step that is given a temporary directory and gives back a result. */
export type DirectoryUse<T> = (directory: string) => T;
