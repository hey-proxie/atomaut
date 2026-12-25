/** The described keys as a tree of their segments: a node with no segment under it is a whole value, `*` stands for any one name and `[]` for a list item. */
export type KnownTree = ReadonlyMap<string, KnownTree>;

/** The host file without the settings this version does not know, and their dotted names. */
export type KnownHostFile = Readonly<{ host: unknown; unknown: readonly string[] }>;

/** A tree of described keys still being built, whose nodes may take more segments. */
export type GrowingTree = Map<string, GrowingTree>;

/** Where a value sits in the host file while its unknown settings are taken out: the described node, its dotted name and the names found unknown. */
export type KnownPlace = Readonly<{ node: KnownTree; at: string; unknown: string[] }>;
