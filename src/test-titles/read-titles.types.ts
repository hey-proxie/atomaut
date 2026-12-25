/** One registered test: `text` is its title when `plain`, and otherwise the source text that makes the title, with whitespace collapsed. */
export type Title = Readonly<{ path: string; text: string; plain: boolean }>;

/** The names of one file: every name that registers a test, and those of them that take a modifier such as `.skip`. */
export type Names = Readonly<{ calls: ReadonlySet<string>; modifiable: ReadonlySet<string> }>;

/** A name a file imports from a relative path: the file it names (`target`), the name it has there, and the name it takes here. */
export type Import = Readonly<{ target: string; name: string; local: string }>;
