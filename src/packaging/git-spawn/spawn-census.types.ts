/** The types of spawn-census.ts. */

/**
 * What a spawn's command can be, as far as its file shows: a literal, `process.execPath`, a `git` name, or a name the file binds.
 * `unresolved` is not a verdict of git. It is the admission that the guard cannot tell, and such a file must scrub or be exempted.
 */
export type CommandVerdict = "git" | "not-git" | "unresolved";

/** One spawn call in a file: the text of its command argument and what that command can be. */
export type SpawnCommand = { argument: string; verdict: CommandVerdict };
