// @ts-check
import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { userInfo } from "node:os";
import { isAbsolute, join, relative, resolve } from "node:path";
import { OPENED_FILE } from "../worker-files/worker-files.ts";

/**
 * A pull request a run opened: its repository (`owner/name`) and its address. A run that wrote `working` has no outcome that lists its pull requests, so this record is the board's only list of them.
 */
export type OpenedPull = Readonly<{ repo: string; url: string }>;

/** A command that creates a pull request and prints its address: `gh pr create`, and the tool's own `pr:open create`, at the head of a command (after `cd x &&`, a pipe or a new line), not named inside another's arguments. */
const CREATING = /(?:^|[;&|(\n])\s*(?:\w+=\S*\s+)*(?:gh\s+pr\s+create\b|(?:\S+\s+){0,2}\S*pr:open\b[^\n;&|]*\bcreate\b)/;

/**
 * A line of output that is a pull request's address and nothing else, and the repository it names. A creating command prints the new address on a line of its own (`gh pr create`, and `pr:open create`), whereas an address a test log or a
 * page prints sits inside a longer line (A11-550: the fixture addresses a suite printed were taken for the new pull request, since the hook was given only the first 30,000 characters of an output that ended with the real address).
 */
const PULL_LINE = /^\s*(https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/pull\/(\d+))\s*$/;

/** Whether `command` creates a pull request and prints its address: `gh pr create`, and the tool's own `pr:open create`. PURE. */
export const createsPull = (command: string): boolean => CREATING.test(command);

/**
 * The pull request a creating command made, read from what it printed: the last line that is a pull request address and nothing else, which is the new pull request's. Null when the command creates none, or printed no such line (it failed, or its
 * output was cut short before the address, or the address sits inside a longer line that is not the new pull request's): the caller tells the two apart with {@link createsPull}. PURE.
 * @param command the command that ran
 * @param response the Bash tool's response, read for its `stdout`
 */
export function createdPullOf(command: string, response: unknown): OpenedPull | null {
  if (!createsPull(command)) return null;
  const found = outputOf(response).split("\n").map((line) => PULL_LINE.exec(line)).filter((match) => match !== null).at(-1);
  return found === undefined ? null : { repo: found[2], url: found[1] };
}

/**
 * The text a Bash tool response holds: its `stdout` when it is an object, else the response itself when it is a string. PURE.
 * @param response the Bash tool's response, a string or an object with `stdout`
 */
function outputOf(response: unknown): string {
  if (typeof response === "string") return response;
  const stdout = (response as { stdout?: unknown } | null)?.stdout;
  return typeof stdout === "string" ? stdout : "";
}

/**
 * Append `pull` to the record in `ticketDir`, once: an address already there is not written again. Throws when the record cannot be written, and, while `ATOMAUT_UNDER_TEST` is set (the rstest config sets it for every test worker and child),
 * when `ticketDir` is inside the live state directory: nothing is written. A test takes its ticket folder from a temporary directory. Only the hook writes the file.
 */
export function recordOpenedPull(ticketDir: string, pull: OpenedPull): void {
  if (process.env.ATOMAUT_UNDER_TEST !== undefined && insideLiveState(ticketDir)) {
    throw new Error(`${ticketDir} is in the board's live state directory, which a test run may not write: take the ticket folder from a temporary directory`);
  }
  if (readOpenedPulls(ticketDir).some(({ url }) => url === pull.url)) return;
  appendFileSync(join(ticketDir, OPENED_FILE), `${JSON.stringify(pull)}\n`);
}

/** The board's own state directory on this machine: where a test must never write. The account's home, not `HOME`, which a test run replaces (A11-587). */
const liveStateDir = (): string => join(userInfo().homedir, ".local", "state", "atomaut");

/** Whether `path` is the live state directory or inside it. */
function insideLiveState(path: string): boolean {
  const from = relative(liveStateDir(), resolve(path));
  return from === "" || (!from.startsWith("..") && !isAbsolute(from));
}

/**
 * What the record in `ticketDir` holds, oldest first, and what is wrong with it: `problem` is null for a record that read whole (or is not there yet), and otherwise says why part of it was not read, so the caller can say so. A record that cannot be
 * read at all holds no pulls, and a line it cannot parse is left out; neither is read as "the run opened none".
 */
export type OpenedRecord = Readonly<{ pulls: readonly OpenedPull[]; problem: string | null }>;

/** The pull requests the record in `ticketDir` holds, for a caller that has nowhere to say what is wrong with it (the hook, which only lets a URL through when it is on the record). */
export const readOpenedPulls = (ticketDir: string): readonly OpenedPull[] => readOpenedRecord(ticketDir).pulls;

/** The pull requests the record in `ticketDir` holds, and the problem reading it had, if any. */
export function readOpenedRecord(ticketDir: string): OpenedRecord {
  const file = join(ticketDir, OPENED_FILE);
  if (!existsSync(file)) return { pulls: [], problem: null };
  const read = recordTextOf(file);
  if ("problem" in read) return { pulls: [], problem: read.problem };
  const lines = read.text.split("\n").filter((line) => line.trim() !== "");
  const pulls = lines.flatMap((line) => pullOf(line));
  return { pulls, problem: pulls.length === lines.length ? null : `${lines.length - pulls.length} of ${lines.length} lines of ${OPENED_FILE} are not a pull request` };
}

/**
 * The text of the record file at `file`, or why it cannot be read.
 * @param file the record's path
 */
function recordTextOf(file: string): { text: string } | { problem: string } {
  try {
    return { text: readFileSync(file, "utf8") };
  } catch (err) {
    return { problem: `${OPENED_FILE} cannot be read (${String((err as Error)?.message ?? err).split("\n")[0]})` };
  }
}

/**
 * The pull request a line of the record holds, as a list of none or one.
 * @param line one line of the record, a JSON object with `repo` and `url`
 */
function pullOf(line: string): readonly OpenedPull[] {
  try {
    const { repo, url } = JSON.parse(line) as Partial<OpenedPull>;
    return typeof repo === "string" && typeof url === "string" ? [{ repo, url }] : [];
  } catch {
    return [];
  }
}
