/** A name in a module, by the module's repo-relative path. */
export type Home = Readonly<{ file: string; name: string }>;
/** The names a module takes from others: local or exported name -> where it says it comes from. */
export type Links = Map<string, Home>;

/** A module as the resolver reads it: what it declares, what it links to, and the modules it re-exports whole. */
export type Linked = Readonly<{ declares: (name: string) => boolean; links: Links; stars: readonly string[] }>;
