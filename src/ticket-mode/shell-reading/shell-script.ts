/**
 * The parts a Bash script is cut into (HEY-299), and the one object that puts them together as `shell-syntax.ts` reads them.
 *
 * @module
 */
import { isCaseHead } from "./shell-scopes.ts";
import type { HeredocMarker, PendingHeredoc, ShellCommand, ShellScript } from "./shell-script.types.ts";

const emptyCommand = (): ShellCommand => ({ words: [], substituted: [], heredocs: [], hereStrings: [], writes: [], reads: [], unfollowed: [] });

/**
 * How many `case`s a command opens, less those it closes: one opens where `case` is its first word, or where it heads a `case` after words such as `{` and `if`.
 * @param command the command read
 */
function casesOpened(command: ShellCommand): number {
  const [first] = command.words;
  if (first === "case" || isCaseHead(command)) return 1;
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
  private isAlternative = false;
  private isChained = false;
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

  /** A `&&`: the next command runs only when this one did not fail. */
  andThen(): void {
    this.separate();
    this.isChained = true;
  }

  /** A `&`: this command, or the one that has just ended, runs apart. */
  background(): void {
    const ran = this.isEmpty() ? this.steps.at(-1) : this.current;
    if (typeof ran === "object") ran.background = true;
    this.separate();
  }

  /** A `||`: the next command runs only when this one failed. */
  orElse(): void {
    this.separate();
    this.isAlternative = true;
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
    this.markCondition();
    this.isFed = false;
    this.cases += casesOpened(this.current);
    this.steps.push(this.current);
    this.line.push(this.current);
    this.current = emptyCommand();
  }

  /** Mark the command as one that may not run, when a `||` or a `&&` stands before it. */
  private markCondition(): void {
    if (this.isAlternative) this.current.alternative = true;
    if (this.isChained) this.current.chained = true;
    this.isAlternative = false;
    this.isChained = false;
  }

  private isEmpty(): boolean {
    const { words, substituted, hereStrings, writes, reads } = this.current;
    return [words, substituted, hereStrings, writes, reads].every((part) => part.length === 0) && this.pending.every(({ command }) => command !== this.current);
  }

  /** A heredoc whose marker is the word `marker`: a quoted one keeps the shell out of its body. */
  awaitHeredoc(marker: HeredocMarker): void {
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
