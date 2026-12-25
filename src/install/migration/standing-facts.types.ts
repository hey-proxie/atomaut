/** Says `line` on `say` unless `key` has been said since it began to hold; a null `line` says the fact holds no longer. */
export type StandingFacts = (key: string, line: string | null, say: (line: string) => void) => void;
