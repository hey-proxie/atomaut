/** What a test asks a temporary store to be: its installed file, and whether it has the collector's unit. */
export type StoreOptions = { installed?: string; unit?: boolean };

/** A store that does not stay up: how, what its containers are, and the reason the refresh gives. */
export type BrokenStore = readonly [string, Answers["containers"], RegExp];

/** What the stand-in `docker` finds: which commands fail and what the containers are, both given the installed file, the second also how often they were looked at. */
export type Answers = {
  refused: (words: string, installed: string) => boolean;
  containers: (installed: string, look: number) => string[];
};
