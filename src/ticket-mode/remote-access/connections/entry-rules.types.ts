/** A connection's fields that the connection kind does not take: the connection's name, its fields, and the fields it allows. */
export type UnknownFieldsRefusal = Readonly<{ name: string; fields: Record<string, unknown>; allowed: readonly string[]; kind: string }>;

/** The repositories a connection is limited to, when its entry names any. */
export type OwnedRepos = Readonly<{ repos?: readonly string[] }>;
