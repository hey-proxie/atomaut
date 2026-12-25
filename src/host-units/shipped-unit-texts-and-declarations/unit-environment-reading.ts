/**
 * What a unit's `Environment=` lines leave in force: a unit's logical lines, and the words of each assignment, read the way systemd reads them.
 */
import type { EnvironmentDeclaration, EnvironmentWords, UnitScan } from "./unit-environment-reading.types.ts";

/** The variable that says which `gh` config, and so which account, a unit acts as. */
const IDENTITY_ENV = "GH_CONFIG_DIR";

/**
 * The `gh` config, and so the account, a unit's `Environment=` lines leave in force. A unit that declares none inherits the person's own gh account, so each unit must say which account it acts as.
 * @param unitText the unit's text, or null when it cannot be read
 */
export const identityDeclarations = (unitText: string | null) => environmentDeclarations(unitText, IDENTITY_ENV);

/**
 * EVERY DECLARATION OF `variable` A UNIT'S `Environment=` LINES LEAVE IN FORCE, in order, each with the
 * logical line it came from. An `Environment=` with NO value empties the list (systemd's reset), so a
 * declaration before one is not a declaration. `EnvironmentFile=` is NOT read: the file lives on the host,
 * so a unit that takes its value from one shows here as declaring none -- which is reported as such.
 * @param unitText the unit's text, or null when it cannot be read
 * @param variable the variable whose declarations are read
 */
export function environmentDeclarations(unitText: string | null, variable: string): EnvironmentDeclaration[] {
  let declared: EnvironmentDeclaration[] = [];
  for (const line of logicalLines(unitText)) {
    const assignment = /^Environment\s*=(.*)$/.exec(line);
    if (assignment) declared = declaredAfter(declared, { words: systemdWords(assignment[1]), line }, variable);
  }
  return declared;
}

function declaredAfter(declared: EnvironmentDeclaration[], { words, line }: EnvironmentWords, variable: string): EnvironmentDeclaration[] {
  if (words.length === 0) return [];
  const assigned = words
    .filter((word) => word.indexOf("=") > 0 && word.slice(0, word.indexOf("=")) === variable)
    .map((word) => ({ value: word.slice(word.indexOf("=") + 1), line }));
  return [...declared, ...assigned];
}

/**
 * `Environment=`'s WORDS, as systemd splits them (`systemd.exec(5)`, `extract_first_word` with UNQUOTE and
 * CUNESCAPE): whitespace separates, a quote may open ANYWHERE in a word and is dropped, a backslash escapes
 * the next character. So `"GH_CONFIG_DIR=/x"`, `GH_CONFIG_DIR="/x"` and `PATH=/bin GH_CONFIG_DIR=/x` all
 * declare the same thing, and a matcher anchored on `Environment=GH_CONFIG_DIR=` read none of them (#2336
 * review): the person's account could be declared in a spelling `host:check` never looked at.
 * @param text @returns {string[]}
 */
function systemdWords(text: string): string[] {
  let scan: UnitScan = { words: [], word: null, quote: null, next: 0 };
  while (scan.next < text.length) scan = readUnitChar(text, scan);
  return scan.word === null ? scan.words : [...scan.words, scan.word];
}

function readUnitChar(text: string, scan: UnitScan): UnitScan {
  const { words, word, quote, next } = scan;
  const char = text[next];
  if (char === "\\" && next + 1 < text.length) return { ...scan, word: (word ?? "") + escapedCharacter(text[next + 1]), next: next + 2 };
  const advanced = { ...scan, next: next + 1 };
  if (quote !== null) return char === quote ? { ...advanced, quote: null } : { ...advanced, word: (word ?? "") + char };
  if (char === '"' || char === "'") return { ...advanced, quote: char, word: word ?? "" };
  if (/\s/.test(char)) return { ...advanced, words: word === null ? words : [...words, word], word: null };
  return { ...advanced, word: (word ?? "") + char };
}

/**
 * The single character a C-style escape stands for; anything unrecognised stands for itself.
 * @param char @returns {string}
 */
function escapedCharacter(char: string): string {
  const named: Record<string, string> = { n: "\n", t: "\t", s: " " };
  return named[char] ?? char;
}

/**
 * A unit's LOGICAL lines: a trailing backslash continues onto the next line (systemd joins them with a
 * space), and a `#` or `;` line is a comment, so a commented-out declaration is not one.
 * @param unitText @returns {string[]}
 */
// eslint-disable-next-line unicorn/prefer-default-parameters -- a null unit text is a real input (a unit that cannot be read), and a default parameter covers only undefined
export function logicalLines(unitText: string | null | undefined): string[] {
  let pending = "";
  const joined = String(unitText ?? "").split("\n").map((raw) => {
    const line = (pending + raw).trim();
    pending = line.endsWith("\\") ? `${line.slice(0, -1)} ` : "";
    return pending === "" ? line : "";
  });
  const lines = joined.filter((line) => line !== "" && !/^[#;]/.test(line));
  return pending.trim() === "" ? lines : [...lines, pending.trim()];
}
