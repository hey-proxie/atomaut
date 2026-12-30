/** A program a plugin's step runs: its name, its arguments, and what it was given on standard input. */
export type Program = Readonly<{ file: string; args: readonly string[]; input: string | undefined }>;
