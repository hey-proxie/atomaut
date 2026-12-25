export type Call = Readonly<{ verb: string; units: string[] }>;

export type Environment = Readonly<Record<string, string | undefined>>;

/** How one manager's arguments are read: its verbs that change nothing, its flags whose value is the next argument, and the unit a plain argument names, or null for none. */
export type Grammar = Readonly<{ reads: ReadonlySet<string>; valued: ReadonlySet<string>; unitOf: (word: string) => string | null }>;
