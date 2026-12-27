/**
 * A message of the board's as the one journal line it is logged as (HEY-413). The monitoring drops a journal line that holds a secret (`secret-patterns.json`), so joining the lines of a message must neither hide a
 * secret its pattern finds only on a line of its own (a private key's body) nor lose the whole message for one line of it.
 * @module
 */
import { oneLine } from "../../lib/text/level-line.ts";
import { quietRefusedRead } from "../outside-calls/outage-lines.ts";
import { secretPatterns } from "../../monitoring/journal.ts";
import { compiledPatterns } from "../../monitoring/scan-program.ts";
import { STATED_LEVEL, stopLine } from "./board-stop.ts";

const SECRET_PATTERNS = compiledPatterns(secretPatterns()).map(([, pattern]) => pattern);
const GLOBAL_SECRET_PATTERNS = SECRET_PATTERNS.map((pattern) => new RegExp(pattern.source, `${pattern.flags}g`));

/** `line`, or what stands for it when it holds a secret, which keeps the level the line states. PURE. */
const withoutSecretLine = (line: string): string => (SECRET_PATTERNS.some((secret) => secret.test(line)) ? `[withheld: a line holding a secret]${STATED_LEVEL.exec(line)?.[0] ?? ""}` : line);

/** `words` with each secret replaced, for one that only the joined line shows, such as a `token:` whose value was on the next line. PURE. */
const withoutSecrets = (words: string): string => {
  let rest = words;
  for (const secret of GLOBAL_SECRET_PATTERNS) rest = rest.replace(secret, "[withheld: a secret]");
  return rest;
};

/**
 * A line in the board's log, which is its standard error. The journal takes each line break as a new entry and judges it by its own words, so a message is written as one line ({@link journalEntry}).
 * While the board stops, the line states that it is info ({@link stopLine}), and so does one that quotes a read GitHub's breaker refused ({@link quietRefusedRead}).
 * @param line the message to write, which may run over several lines
 */
export const log = (line: string): void => {
  const entry = quietRefusedRead(journalEntry(line));
  process.stderr.write(`ticket:serve: ${stopLine(entry)}\n`);
};

/**
 * `message` as one line, with its end trimmed so that a level it states stays last. A message of several lines has its secrets withheld; a message of one line is left as it is, for the monitoring to drop. PURE.
 * @param message what the board logs, which may run over several lines
 */
export function journalEntry(message: string): string {
  const lines = message.trimEnd().split("\n");
  if (lines.length === 1) return lines[0];
  return withoutSecrets(oneLine(lines.map((line) => withoutSecretLine(line.trimEnd())).join("\n")));
}
