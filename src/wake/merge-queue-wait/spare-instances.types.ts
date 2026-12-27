/** A family a spare role declares: the prefix its members share, and the number they count from. */
export type SpareFamily = { prefix: string; from: number; };

/** The spare roles the roster marks: the addresses it names, and the families it declares. */
export type SpareEntries = { addresses: string[]; families: SpareFamily[]; };

/** The roster file as the spare roles are read from it: its live entries, with the fields that mark a spare. */
export type SpareRoster = { live: { name: string, role: string, spare?: boolean, family?: SpareFamily }[] };
