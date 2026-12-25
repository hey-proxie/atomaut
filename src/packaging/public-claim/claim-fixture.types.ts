/** Reads a project file by its path, or returns undefined when it is absent. */
export type ProjectFileReader = (relative: string) => string | undefined;
