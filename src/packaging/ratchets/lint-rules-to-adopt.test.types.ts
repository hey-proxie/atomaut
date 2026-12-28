/** The part of a lint config's entry that says which rules it turns on or off, and for which files. */
export type RuleSettings = { rules?: object; files?: readonly (string | readonly string[])[] };
