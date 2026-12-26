
/** The host file the tests read from the project: any of its keys, with its primary project's id and every project's id. */
export type DeclaredHostConfig = Record<string, unknown> & { primary: string; projects: { id: string }[] };
