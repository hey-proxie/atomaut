/** Inside double quotes only an escape, the closing quote and a `$(` mean anything. */
const QUOTED = /\\[\s\S]|\$\(|"|[\s\S]/y;
/** `heredoc` is the word whose line closes the body a `<<` opens. */
const CODE = /\\[\s\S]|'[^']*'|"|\$\(|\(|\)|(?<=^|[\s;&|(])#[^\n]*|<<<|<<-?[ \t]*\\?(["']?)(?<heredoc>[A-Za-z_][\w-]*)\1|\n|[\s\S]/y;

/** Where the reading stands: whether each open level is a double-quoted string, and the heredocs whose bodies the next line starts. */
type Reading = { quoted: boolean[]; heredocs: string[] };

/**
 * `command` without what a shell reads as text and not as commands: comments and the bodies of heredocs. Quotes and `$(` are followed, so a `#` or a `<<` inside a string is left alone.
 */
export function codeOf(command: string): string {
  return [...tokensOfCode(command, { quoted: [false], heredocs: [] })].join("");
}

/** What of each token of `command` is code, in order, moving `reading` past it. */
function* tokensOfCode(command: string, reading: Reading): Generator<string> {
  for (let next = 0; next < command.length;) next = yield* tokenAt(command, next, reading);
}

/** Yields what of the token of `command` at `at` is code, moves `reading` past it, and returns where the next one starts. */
function* tokenAt(command: string, at: number, reading: Reading): Generator<string, number> {
  const pattern = reading.quoted.at(-1) ? QUOTED : CODE;
  pattern.lastIndex = at;
  const match = pattern.exec(command) as RegExpExecArray;
  const [token] = match;
  const inString = reading.quoted.at(-1) === true;
  follow(reading, match);
  if (inString || !token.startsWith("#")) yield token;
  return !inString && token === "\n" ? pastBodies(command, pattern.lastIndex, reading.heredocs) : pattern.lastIndex;
}

/** Moves `reading` past one `match`ed token: a quote or parenthesis opens or closes a level, and a `<<` adds a heredoc. */
function follow(reading: Reading, match: RegExpExecArray): void {
  followLevel(reading.quoted, match[0]);
  if (match.groups?.heredoc) reading.heredocs.push(match.groups.heredoc);
}

/** Opens or closes a level of `quoted` for one `token`. */
function followLevel(quoted: boolean[], token: string): void {
  const inString = quoted.at(-1) === true;
  if (token === '"') return void (inString ? quoted.pop() : quoted.push(true));
  if (token === "$(") return void quoted.push(false);
  if (!inString) followParenthesis(quoted, token);
}

/** Opens or closes a level of `quoted` for a parenthesis outside a string, the only place `token` is one. */
function followParenthesis(quoted: boolean[], token: string): void {
  if (token === "(") quoted.push(false);
  else if (token === ")" && quoted.length > 1) quoted.pop();
}

/** Where the bodies of the open `heredocs` of `command` end, the first starting at `at`. Empties the list. */
function pastBodies(command: string, at: number, heredocs: string[]): number {
  return heredocs.splice(0).reduce((from, word) => pastBody(command, from, word), at);
}

/** Past the first line from `at` on that holds only `word`, else the end of `command`. */
function pastBody(command: string, at: number, word: string): number {
  const closer = new RegExp(`^\\t*${word}[ \\t]*$`, "gm");
  closer.lastIndex = at;
  return closer.exec(command) === null ? command.length : Math.min(command.length, closer.lastIndex + 1);
}
