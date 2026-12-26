/** The files of a tree, by their names: each name with its text. */
export type Files = Record<string, string>;

/** One path staged by `add`: its name, and its text, or `undefined` when it is staged as deleted. */
export type StagedPath = { path: string; text: string | undefined };
