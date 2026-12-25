/** One step of a read, which may be refused. */
export type ReadStep = () => unknown;

/** The runner a fake GitHub test hands to the code under test. */
export type Run = (arguments_: string[]) => string;
