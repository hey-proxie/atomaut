/** One command of `atomaut`. */
export interface Command {
  /** The program it runs, as a path from `src/`. */
  readonly program: string;
  /** What it does, in one line, for `atomaut --help`. */
  readonly description: string;
  /** The arguments it adds before the caller's own, where one program serves several commands. */
  readonly fixedArguments?: readonly string[];
  /** Words a caller may give first in place of the fixed arguments. */
  readonly modes?: readonly string[];
}
