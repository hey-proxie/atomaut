/**
 * The parts a Bash script is cut into (HEY-299), and the one object that puts them together as `shell-syntax.ts` reads them.
 *
 * @module
 */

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
};

/** A script in the order the shell reads it: its commands, and the parentheses that open and close a subshell. */
export type ShellScript = ReadonlyArray<"(" | ")" | ShellCommand>;

/** A heredoc whose marker was read and whose body starts after the line ends. */
export type PendingHeredoc = Readonly<{ delimiter: string; literal: boolean; indented: boolean; command: ShellCommand }>;

const emptyCommand = (): ShellCommand => ({ words: [], substituted: [], heredocs: [], hereStrings: [], writes: [], reads: [], unfollowed: [] });

/** How many `case`s a command opens, less those it closes, as its `first` word says. */
function casesOpened({ words: [first] }: ShellCommand): number {
  if (first === "case") return 1;
  return first === "esac" ? -1 : 0;
}

/** One script being read: its steps so far, the command being read, and the pipe, parentheses and heredocs that wait. */
export class ScriptBuilder {
  private readonly steps: ("(" | ")" | ShellCommand)[] = [];
  private current = emptyCommand();
  private line: ShellCommand[] = [];
  private pending: PendingHeredoc[] = [];
  private depth = 0;
  private isFed = false;
  private cases = 0;

  /** The command the words read now belong to. */
  get command(): ShellCommand {
    return this.current;
  }

  /** The script as read so far. */
  get script(): ShellScript {
    return this.steps;
  }

  /** Whether a `)` here closes nothing this script opened: no parenthesis and no pattern of a `case`. */
  get isOutermost(): boolean {
    return this.depth === 0 && this.cases + casesOpened(this.current) <= 0;
  }

  /** A `|`: the command ends, and the next one reads what it writes. */
  pipe(): void {
    this.end();
    this.isFed = true;
  }

  /** A `;`, `&`, `&&` or `||`: the command ends, and nothing is piped past it. */
  separate(): void {
    this.end();
    this.isFed = false;
  }

  parenthesis(sign: "(" | ")"): void {
    this.end();
    this.steps.push(sign);
    this.depth = Math.max(0, this.depth + (sign === "(" ? 1 : -1));
  }

  /** The command ends here; one with nothing in it is none. */
  end(): void {
    if (this.isEmpty()) return;
    if (this.isFed) this.current.piped = true;
    this.isFed = false;
    this.cases += casesOpened(this.current);
    this.steps.push(this.current);
    this.line.push(this.current);
    this.current = emptyCommand();
  }

  private isEmpty(): boolean {
    const { words, substituted, hereStrings, writes, reads } = this.current;
    return [words, substituted, hereStrings, writes, reads].every((part) => part.length === 0) && !this.pending.some(({ command }) => command === this.current);
  }

  /** A heredoc whose marker is the word `marker`: a quoted one keeps the shell out of its body. */
  awaitHeredoc(marker: Readonly<{ value: string; quoted: boolean; indented: boolean }>): void {
    this.pending.push({ delimiter: marker.value, literal: marker.quoted, indented: marker.indented, command: this.current });
  }

  /** The heredocs the line opened, in order, which are waited for no longer. */
  takeHeredocs(): PendingHeredoc[] {
    return this.pending.splice(0);
  }

  /** The commands of the line being read. */
  get lineCommands(): readonly ShellCommand[] {
    return this.line;
  }

  startLine(): void {
    this.line = [];
  }
}
