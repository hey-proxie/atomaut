/** The import graph the funnels are read in: each file, to the files it imports. */
export type Forward = ReadonlyMap<string, string[]>;

/** Whether a file is one of the funnels that a chain of imports must not reach. */
export type IsFunnel = (path: string) => boolean;
