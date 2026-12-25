/** The part of a settings row a search reads: its name and what it says. */
export type Searchable = Readonly<{ key: string; explanation: string }>;

/** A group of settings rows, as the Settings page draws it. */
export type Searched<T extends Searchable> = Readonly<{ group: string; rows: readonly T[] }>;

/** The groups a test reads the keys of: each row's key. */
export type KeyedGroups = readonly { rows: readonly { key: string }[] }[];
