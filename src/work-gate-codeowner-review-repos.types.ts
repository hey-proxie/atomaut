/** A pull request as the gate reads it, with its files, reviews and author. */
export type Pr = Record<string, unknown>;

/** The other repository a pull request is of: its full name and the short key the gate files it under. */
export type SiblingRepository = { repo: string; repoKey: string };
