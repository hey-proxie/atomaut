/** The ONE text of a check run for another ticket (HEY-580), which `answer_session_ask` takes as it stands: at most {@link RESULT_CHARS} characters, with no line that looks like a key or a token. PURE. */
// @ts-check
import { secretPatterns } from "../../monitoring/journal.ts";
import { compiledPatterns } from "../../monitoring/scan-program.ts";
import { MAX_RESULT_CHARS } from "../session-asks/session-answers.ts";
import type { BashCall, Block, Redacted, ResultFacts, Trim } from "./check-here.types.ts";
import { HERE_REASON_CHARS } from "./outcome.ts";

/** The most characters the text may be. */
export const RESULT_CHARS = MAX_RESULT_CHARS;

const SECRETS = compiledPatterns(secretPatterns()).map(([, pattern]) => pattern);
const KEY_BEGINS = /-----BEGIN [A-Z ]*PRIVATE KEY(?: BLOCK)?-----/;
const KEY_ENDS = /-----END [A-Z ]*PRIVATE KEY(?: BLOCK)?-----/;
/** A password or key given a value under its variable's name, which the log patterns do not all name. */
const NAMED_VALUES = [/(?:PASS|PASSWD|PWD|SECRET|TOKEN|API_?KEY|ACCESS_KEY)[A-Z0-9_]*\s*=\s*["']?[^\s"'$/]{8,}/, /\b[A-Z0-9_]*(?:SECRET|ACCESS_KEY)[A-Z0-9_]*[ :]+["']?[A-Za-z0-9+/=_-]{16,}/];

/** The least room a command is given: with less left for each, the last ones are counted and not shown. */
const BLOCK_CHARS = 120;
/** The room kept for the two lines that say what was left out. */
const NOTE_CHARS = 140;

/**
 * The result text. The head, the verdict and the reason are whole; the rest is shared between the commands, and those that do not fit are counted in one last line.
 * @param facts the verdict, why, the commands to show and where and when the run was
 */
export function resultText(facts: ResultFacts): string {
  const why = redacted(facts.reason);
  const head = headOf(facts, why.text);
  const blocks = facts.shown.map((call, index) => blockOf(call, index));
  const room = RESULT_CHARS - head.length - NOTE_CHARS;
  const fits = blocks.slice(0, Math.floor(room / BLOCK_CHARS));
  const left = blocks.reduce((sum, block) => sum + block.left, why.left);
  return [head, ...shared(fits, room), ...notesOf(blocks.length - fits.length, left)].join("\n");
}

/** `text` without its secret lines, a private key's lines from its BEGIN to its END among them, and how many were left out. */
export function redacted(text: string): Redacted {
  const lines = text.split("\n");
  const kept = linesWithout(lines);
  return { text: kept.join("\n"), left: lines.length - kept.length };
}

/** The `lines` that hold no key and no token. */
function linesWithout(lines: readonly string[]): string[] {
  let isInKey = false;
  return lines.filter((line) => {
    const isHidden = isInKey || KEY_BEGINS.test(line) || isSecret(line);
    isInKey = (isInKey || KEY_BEGINS.test(line)) && !KEY_ENDS.test(line);
    return !isHidden;
  });
}

/** Whether `line`, indented or not, looks like it holds a key or a token. */
function isSecret(line: string): boolean {
  const bare = line.trim();
  return [...SECRETS, ...NAMED_VALUES].some((secret) => secret.test(bare));
}

/** The first lines of the text, which are always whole, from the `facts` of the run and `why`. */
function headOf(facts: ResultFacts, why: string): string {
  const started = facts.startedAt === undefined ? "did not start" : `started ${iso(facts.startedAt)}`;
  const reason = why.replaceAll("\n", " ").slice(0, HERE_REASON_CHARS) || "(left out)";
  const title = `${facts.verdict.toUpperCase()}: check for ${facts.from}, run on ${facts.host} by its own board`;
  return `${title}\nRelease ${facts.release} · run ${facts.runKey} · ${started} · ended ${clock(facts.endedAt)}\nReason: ${reason}`;
}

/** The time `at` as ISO 8601 to the second. */
function iso(at: number): string {
  return new Date(at).toISOString().replace(/\.\d{3}Z$/, "Z");
}

/** The time of day of `at`. */
function clock(at: number): string {
  return iso(at).slice(11);
}

/** One command's block in full, without its secret lines: the number `index` gives it, the time of the `call`, how long it took, the command and what it printed. */
function blockOf(call: BashCall, index: number): Block {
  const command = redacted(call.command);
  const output = redacted(printed(call));
  const took = call.ms === undefined ? "" : `, ${(call.ms / 1000).toFixed(1)} s`;
  const header = `${index + 1}. ${clock(call.at)}${took}: ${command.text.replaceAll("\n", "\n   ")}`;
  return { header, body: `   ${output.text.replaceAll("\n", "\n   ")}`, left: command.left + output.left };
}

/** What the command of `call` printed, as its block shows it. */
function printed(call: BashCall): string {
  if (call.refused !== undefined) return `(did not run: it ${call.refused})`;
  const code = call.exit === undefined ? "" : `(exit code ${call.exit})`;
  return [code, call.output].filter(Boolean).join("\n") || "(printed nothing)";
}

/** The `blocks` in `room` characters together: a short one gives what it does not use to the others. */
function shared(blocks: readonly Block[], room: number): string[] {
  const smallestFirst = blocks.map((block, index) => ({ block, index })).toSorted((a, b) => sizeOf(a.block) - sizeOf(b.block));
  const texts: string[] = [];
  let rest = room;
  for (const [done, { block, index }] of smallestFirst.entries()) {
    texts[index] = fitted(block, Math.floor(rest / (blocks.length - done)) - 1);
    rest -= texts[index].length + 1;
  }
  return texts;
}

/** The characters a `block` takes in full. */
function sizeOf(block: Block): number {
  return block.header.length + block.body.length + 1;
}

/** A `block` in at most `room` characters: the command keeps up to half of it when the output needs the rest. */
function fitted(block: Block, room: number): string {
  const command = middleCut(block.header, Math.max(Math.floor(room / 2), room - block.body.length - 1));
  return `${command}\n${middleCut(block.body, room - command.length - 1)}`;
}

/** `text` in at most `room` characters: its first and last lines around what was left out. */
function middleCut(text: string, room: number): string {
  if (text.length <= room) return text;
  const half = Math.max(0, Math.floor((room - "\n[000000000 characters left out]\n".length) / 2));
  const first = wholeLines(text.slice(0, half), (head) => head.slice(0, head.lastIndexOf("\n")));
  const last = wholeLines(text.slice(text.length - half), (tail) => tail.slice(tail.indexOf("\n") + 1));
  return `${first}\n[${text.length - first.length - last.length} characters left out]\n${last}`;
}

/** A `part` of a text cut back to whole lines by `trim`, when it holds more than one. */
function wholeLines(part: string, trim: Trim): string {
  return part.includes("\n") ? trim(part) : part;
}

/** The last lines of the text: how many commands (`more`) and lines (`left`) were left out. */
function notesOf(more: number, left: number): string[] {
  const commands = more > 0 ? [`[${more} more commands left out]`] : [];
  return left > 0 ? [...commands, `[${left} lines left out: they look like a key or a token]`] : commands;
}
