/** A command name -> the program under the tool's `src/` that runs it: `src/commands.ts`'s `COMMANDS` (#3068). */
export type CommandTable = Record<string, string>;

/** An error as the module loader reports it: the `code` it carries, when it carries one. */
export type ErrorWithCode = { code?: string; };
