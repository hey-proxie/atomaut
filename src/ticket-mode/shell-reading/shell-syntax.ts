/**
 * A Bash command as the shell cuts it up (HEY-299): its commands, each with the words the shell would pass, what it substitutes and what it is fed. A quoted word is one word with its quotes and
 * escapes gone, a comment is gone, and a heredoc body is its command's input rather than more commands. It knows the syntax only: which program runs what it is given is `shell-handoffs.ts`'s to say.
 *
 * @module
 */
import { ScriptBuilder } from "./shell-script.ts";
import type { PendingHeredoc, ShellCommand, ShellScript } from "./shell-script.types.ts";
import type { Word } from "./shell-syntax.types.ts";

const REDIRECTION = /<<<|<<-|<<|>>|>\||>&|<&|<>|&>>|&>|<|>/y;
const ENDS_A_WORD = /[ \t\r\n;&|()<>]/;
/** What a backslash escapes between double quotes and in a heredoc body; before any other character it stays. */
const ESCAPABLE = /[$`"\\\n]/;
const ANSI_ESCAPES: Readonly<Record<string, string>> = { n: "\n", t: "\t", r: "\r" };
/** The target of `>&2` or `>&-`, which is no file. */
const DESCRIPTOR_TARGET = /^(?:\d+|-)$/;
/** The digit of `2>&1`, which names a file descriptor and is no argument. */
const DESCRIPTOR = /(?:^|[ \t\n;&|(])\d$/;
/** How deep a substitution is still read as a script of its own. Deeper, its parentheses cut it into commands, and reading it cannot exhaust the stack. */
const MAX_NESTING = 100;

class Reader {
  private at = 0;
  private readonly text: string;
  private level: number;

  constructor(text: string, level = 0) {
    this.text = text;
    this.level = level;
  }

  /** The script from here to the end of the text. */
  script(): ShellScript {
    const builder = new ScriptBuilder();
    while (this.more()) this.token(builder);
    return this.finished(builder);
  }

  /** The script from here to the parenthesis that closes it. */
  private enclosed(): ShellScript {
    const builder = new ScriptBuilder();
    this.level += 1;
    while (this.more() && !(builder.isOutermost && this.text[this.at] === ")")) this.token(builder);
    this.level -= 1;
    this.at += 1;
    return this.finished(builder);
  }

  private more(): boolean {
    return this.at < this.text.length;
  }

  private finished(builder: ScriptBuilder): ShellScript {
    builder.end();
    this.heredocBodies(builder);
    return builder.script;
  }

  private token(builder: ScriptBuilder): void {
    const next = this.text.slice(this.at, this.at + 2);
    if (next === "\\\n") this.at += 2;
    else if (this.opensProcess(next)) this.processInput(builder.command);
    else if (next === "((" && this.arithmetic(builder.command, 0)) return;
    else if (next === "&>" || next[0] === "<" || next[0] === ">") this.redirection(builder);
    else if (ENDS_A_WORD.test(next[0])) this.separator(builder, next);
    else this.commentOrWord(builder);
  }

  private opensProcess(next: string): boolean {
    return this.level < MAX_NESTING && (next === "<(" || next === ">(");
  }

  private commentOrWord(builder: ScriptBuilder): void {
    if (this.text[this.at] === "#") this.at = this.lineEnd();
    else builder.command.words.push(this.word(builder.command).value);
  }

  private separator(builder: ScriptBuilder, next: string): void {
    const isDouble = ["||", "&&", "|&"].includes(next);
    this.at += isDouble ? 2 : 1;
    const [first] = next;
    if (first === "(" || first === ")") builder.parenthesis(first);
    else if (first === "\n") this.newline(builder);
    else if (first === "|" && next !== "||") builder.pipe();
    else if (next === "||") builder.orElse();
    else if (next === "&&") builder.andThen();
    else if (first === "&") builder.background();
    else if (/[;&|]/.test(first)) builder.separate();
  }

  private newline(builder: ScriptBuilder): void {
    builder.end();
    this.heredocBodies(builder);
    builder.startLine();
  }

  private lineEnd(): number {
    const end = this.text.indexOf("\n", this.at);
    return end === -1 ? this.text.length : end;
  }

  private processInput(command: ShellCommand): void {
    if (this.text[this.at] === ">") command.unfollowed.push("output into a process");
    this.at += 2;
    command.substituted.push(this.enclosed());
  }

  /** Read into `command` the `((...))` that opens `ahead` characters on, where a `<<` shifts and opens no heredoc. False when it is two subshells instead. */
  private arithmetic(command: ShellCommand, ahead: number): boolean {
    const open = this.at + ahead;
    const close = this.matching(open, "()");
    if (close < 0 || this.matching(open + 1, "()") !== close - 1) return false;
    this.skipArithmetic(command, open + 2, close - 1);
    this.at = close + 1;
    return true;
  }

  /** The shell still substitutes between `from` and `to` in arithmetic, for the words of `command`. */
  private skipArithmetic(command: ShellCommand, from: number, to: number): void {
    new Reader(this.text.slice(from, to), this.level + 1).expanded(command);
  }

  /** Where the bracket of `pair` that opens at `open` closes, or -1. */
  private matching(open: number, pair: "()" | "[]"): number {
    let depth = 0;
    for (let at = open; at < this.text.length; at += 1) {
      depth += Number(this.text[at] === pair[0]) - Number(this.text[at] === pair[1]);
      if (depth === 0) return at;
    }
    return -1;
  }

  /** A redirection and its target, which is no word of the command of `builder`; a heredoc or a here-string is its input. */
  private redirection(builder: ScriptBuilder): void {
    const operator = this.operator();
    if (DESCRIPTOR.test(this.text.slice(Math.max(0, this.at - 2), this.at))) builder.command.words.pop();
    this.at += operator.length;
    this.skipBlanks();
    if (!this.more() || ENDS_A_WORD.test(this.text[this.at])) return;
    const target = this.word(builder.command);
    if (operator === "<<<") builder.command.hereStrings.push(target.value);
    else if (operator === "<<" || operator === "<<-") builder.awaitHeredoc({ ...target, indented: operator === "<<-" });
    else this.fileRedirection(builder.command, operator, target.value);
  }

  /** The file `target` that `command` reads or writes by `operator`; `<>` does both, and `>&2` neither. */
  private fileRedirection(command: ShellCommand, operator: string, target: string): void {
    if (operator.startsWith("<")) command.reads.push(target);
    if (operator.includes(">") && !(operator.endsWith("&") && DESCRIPTOR_TARGET.test(target))) command.writes.push(target);
  }

  private operator(): string {
    REDIRECTION.lastIndex = this.at;
    return (REDIRECTION.exec(this.text) as RegExpExecArray)[0];
  }

  private skipBlanks(): void {
    while (this.text[this.at] === " " || this.text[this.at] === "\t") this.at += 1;
  }

  /** The bodies of the heredocs the line just ended opened in `builder`, in order. */
  private heredocBodies(builder: ScriptBuilder): void {
    for (const heredoc of builder.takeHeredocs()) this.readHeredoc(heredoc, builder);
  }

  /** The shell substitutes in the body of a `heredoc` of `builder` whose marker is not quoted. */
  private readHeredoc(heredoc: PendingHeredoc, builder: ScriptBuilder): void {
    const body = this.heredocBody(heredoc);
    heredoc.command.heredocs.push({ body, line: builder.lineCommands });
    if (!heredoc.literal) new Reader(body, this.level + 1).expanded(heredoc.command);
  }

  private heredocBody(heredoc: PendingHeredoc): string {
    const lines: string[] = [];
    while (this.more() && !this.closes(heredoc)) lines.push(this.takeLine());
    this.takeMarker(heredoc);
    return lines.join("\n");
  }

  private closes({ delimiter, indented }: PendingHeredoc): boolean {
    const written = this.text.slice(this.at, this.lineEnd());
    const line = indented ? written.replace(/^\t+/, "") : written;
    return line === delimiter || (this.level > 0 && line.startsWith(`${delimiter})`));
  }

  /** Past the closing marker, the `delimiter`: its line, or inside `$(...)` the marker alone when the `)` follows it. */
  private takeMarker({ delimiter }: PendingHeredoc): void {
    const at = this.text.indexOf(delimiter, this.at);
    if (at !== -1 && this.level > 0 && this.text[at + delimiter.length] === ")") this.at = at + delimiter.length;
    else this.takeLine();
  }

  private takeLine(): string {
    const end = this.lineEnd();
    const line = this.text.slice(this.at, end);
    this.at = end + 1;
    return line;
  }

  private word(command: ShellCommand): Word {
    let value = "";
    let isQuoted = false;
    while (this.more() && !ENDS_A_WORD.test(this.text[this.at])) {
      isQuoted ||= /^(?:["'\\]|\$')/.test(this.text.slice(this.at, this.at + 2));
      value += this.piece(command);
    }
    return { value, quoted: isQuoted };
  }

  private piece(command: ShellCommand): string {
    const next = this.text.slice(this.at, this.at + 2);
    if (next === "$'") return this.ansiQuoted();
    if (next[0] === "'") return this.singleQuoted();
    if (next[0] === '"') return this.doubleQuoted(command);
    if (next[0] === "\\") return this.escaped();
    if (next === "${") return this.braced(command);
    return this.plain(command);
  }

  /** A `${...}` of a word of `command`, where a space or a `#` ends no word. */
  private braced(command: ShellCommand): string {
    let value = "${";
    this.at += 2;
    while (this.more() && this.text[this.at] !== "}") value += this.piece(command);
    this.at += 1;
    return `${value}}`;
  }

  private doubleQuoted(command: ShellCommand): string {
    this.at += 1;
    return this.expanded(command, '"');
  }

  /** The character after a backslash, or nothing when it joins two lines. */
  private escaped(): string {
    const after = this.text[this.at + 1] ?? "";
    this.at += 2;
    return after === "\n" ? "" : after;
  }

  private plain(command: ShellCommand): string {
    return this.substitution(command) ?? this.text[this.at++];
  }

  /** Text the shell expands, up to the `closing` quote or the end: its value, adding what it substitutes to `command`. */
  private expanded(command: ShellCommand, closing?: string): string {
    let value = "";
    while (this.more() && this.text[this.at] !== closing) value += this.expandedPiece(command);
    this.at += 1;
    return value;
  }

  private expandedPiece(command: ShellCommand): string {
    const isEscape = this.text[this.at] === "\\" && ESCAPABLE.test(this.text[this.at + 1] ?? "");
    return isEscape ? this.escaped() : this.plain(command);
  }

  /** The `$(...)`, arithmetic or backquotes that start here, read into `command` and returned as written, or null when none does. */
  private substitution(command: ShellCommand): string | null {
    const from = this.at;
    if (this.text.startsWith("$((", from) && this.arithmetic(command, 1)) return this.text.slice(from, this.at);
    if (this.text.startsWith("$[", from) && this.bracketArithmetic(command)) return this.text.slice(from, this.at);
    if (this.text.startsWith("$(", from) && this.level < MAX_NESTING) command.substituted.push(this.dollarScript());
    else if (this.text[from] === "`") command.substituted.push(new Reader(this.backquoted(), this.level + 1).script());
    else return this.leaveUnread(command);
    return this.text.slice(from, this.at);
  }

  /** Null, marking `command` when a substitution starts here that is nested too deeply to be read. */
  private leaveUnread(command: ShellCommand): null {
    if (this.text.startsWith("$(", this.at)) command.unfollowed.push("a substitution nested too deeply");
    return null;
  }

  private bracketArithmetic(command: ShellCommand): boolean {
    const close = this.matching(this.at + 1, "[]");
    if (close < 0) return false;
    this.skipArithmetic(command, this.at + 2, close);
    this.at = close + 1;
    return true;
  }

  private dollarScript(): ShellScript {
    this.at += 2;
    return this.enclosed();
  }

  private backquoted(): string {
    let inner = "";
    this.at += 1;
    while (this.more() && this.text[this.at] !== "`") inner += this.backquotedCharacter();
    this.at += 1;
    return inner;
  }

  private backquotedCharacter(): string {
    if (this.text[this.at] === "\\" && /[`\\$]/.test(this.text[this.at + 1] ?? "")) this.at += 1;
    return this.text[this.at++];
  }

  private singleQuoted(): string {
    const found = this.text.indexOf("'", this.at + 1);
    const end = found === -1 ? this.text.length : found;
    const value = this.text.slice(this.at + 1, end);
    this.at = end + 1;
    return value;
  }

  private ansiQuoted(): string {
    let value = "";
    this.at += 2;
    while (this.more() && this.text[this.at] !== "'") value += this.ansiCharacter();
    this.at += 1;
    return value;
  }

  private ansiCharacter(): string {
    if (this.text[this.at] !== "\\") return this.text[this.at++];
    const after = this.text[this.at + 1] ?? "";
    this.at += 2;
    return ANSI_ESCAPES[after] ?? after;
  }
}

/** `text` cut up as the shell would. A quote or a substitution left open runs to the end of the text. PURE. */
export function parseShell(text: string): ShellScript {
  return new Reader(text).script();
}
