/** The values of each variable set so far; undefined for one the text does not give. */
export type Values = Readonly<{ has: (name: string) => boolean; get: (name: string) => readonly string[] | undefined; set: (name: string, value: readonly string[] | undefined) => unknown }>;

/** What a variable was given, and how many forgettings there had been then. */
export type Entry = Readonly<{ value: readonly string[] | undefined; era: number }>;

/** What a text is filled in from. */
export type Filling = Readonly<{ home: string; cwd: readonly string[] | undefined; variables: Values }>;
