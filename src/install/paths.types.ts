/** The process environment, or a copy of it: the variables a command reads. */
export type Environment = Readonly<Record<string, string | undefined>>;

/** A file's text, or null when it cannot be read: the reader the host file's fallbacks are asked through. */
export type ReadOrNull = (path: string) => string | null;

/** The part of a code host's settings that names the workers' `gh` config folder. */
export type DeclaredGhSettings = { workers?: unknown };
