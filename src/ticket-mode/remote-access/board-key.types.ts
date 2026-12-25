/** What to do about a key file that is missing, and about one that is someone else's or holds no key. */
export type KeyRemedies = Readonly<{ missing: string; remake: string }>;

/** The options of reading a key file: the user id it must belong to, and what to tell the person about a bad file. */
export type BoardKeyReadOptions = Readonly<{ owner?: number | undefined; remedies?: KeyRemedies }>;

/** A key file as it is read: its path, the user id it must belong to, and what to tell the person about it. */
export type KeyFile = Readonly<{ path: string; owner: number | undefined; remedies: KeyRemedies }>;
