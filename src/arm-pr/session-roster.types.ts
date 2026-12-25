/** A spare family: every `prefix<n>` for n from `from` is an instance of one role. */
export type SpareFamily = { prefix: string, from: number };

/** The roster as sessions.json declares it: the live entries, each with an optional family, and the retired names. */
export type SessionRoster = { live: { name: string, family?: SpareFamily }[], retired: { name: string }[] };

/** A session name read as a member of a spare family: its tracker key and its number. */
export type FamilyMember = { key: string; number: number; };

/** Reads the keys of the trackers declared for the project. */
export type DeclaredKeysReader = () => readonly string[];
