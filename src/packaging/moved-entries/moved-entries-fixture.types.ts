/** A list's entries, each path with its number. A list of paths alone gives every path the same one. */
export type Entries = Readonly<Record<string, number>>;

/** The list before and after a change, the checkout that holds the files, and the new path of each file git saw renamed, with its old one. */
export type ListChange = { earlier: Entries; current: Entries; repo: string; renamed?: ReadonlyMap<string, string> };
