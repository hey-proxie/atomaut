/** A heredoc's body, and the commands of the line that opened it, which may pipe it on. */
export type Heredoc = Readonly<{ body: string; line: readonly ShellCommand[] }>;

/**
 * One simple command. `substituted` holds every script the shell runs for it: to make its words, or to feed it as a file (`<(...)`). A `piped` one reads what another writes.
 * `writes` and `reads` are the files its redirections name. `unfollowed` names what of it the reader could not follow: a substitution nested too deeply, or output into a process.
 */
export type ShellCommand = {
  readonly words: string[];
  readonly substituted: ShellScript[];
  readonly heredocs: Heredoc[];
  readonly hereStrings: string[];
  readonly writes: string[];
  readonly reads: string[];
  readonly unfollowed: string[];
  piped?: true;
  /** It follows a `||`, so it may not run. */
  alternative?: true;
  /** It follows a `&&`, so it may not run. */
  chained?: true;
  /** A `&` ends it, so it runs in a shell of its own. */
  background?: true;
};

/** A script in the order the shell reads it: its commands, and the parentheses that open and close a subshell. */
export type ShellScript = ReadonlyArray<"(" | ")" | ShellCommand>;

/** A heredoc whose marker was read and whose body starts after the line ends. */
export type PendingHeredoc = Readonly<{ delimiter: string; literal: boolean; indented: boolean; command: ShellCommand }>;

/** The marker a heredoc opens with: its value, whether any of it was quoted, and whether it is indented. */
export type HeredocMarker = Readonly<{ value: string; quoted: boolean; indented: boolean }>;
