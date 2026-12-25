/** The two clones a host file names, by the names the test gives them. */
export type TwoClones = { alpha: string; beta: string };

/** Writes the text of a Codex config file for the two clones a test names. */
export type CodexConfigOf = (clones: TwoClones) => string;
