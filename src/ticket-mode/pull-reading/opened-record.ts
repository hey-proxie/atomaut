// @ts-check
import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { userInfo } from "node:os";
import { isAbsolute, join, relative, resolve } from "node:path";

import { defaultStateDirectory } from "../../host/default-state-directory.ts";
import { hostFilePath } from "../../install/paths.ts";
import { declaredStateDirectory } from "../jobserver/ticket-state-directory.ts";
import { OPENED_FILE } from "../worker-files/worker-files.ts";
import type { BashOutput, OpenedPull, OpenedRecord, RecordText } from "./opened-record.types.ts";

/** A command that creates a pull request and prints its address: `gh pr create`, and the tool's own `pr:open create`, at the head of a command (after `cd x &&`, a pipe or a new line), not named inside another's arguments. `pr:open edit` creates none, whatever its arguments say. */
const CREATING = /(?:^|[;&|(\n])\s*(?:\w+=\S*\s+)*(?:gh\s+pr\s+create\b|(?:\S+\s+){0,2}\S*pr:open\b(?!\s+edit\b)[^\n;&|]*\bcreate\b)/;

/**
 * A line of output that is a pull request's address and nothing else, and the repository it names. A creating command prints the new address on a line of its own (`gh pr create`, and `pr:open create`), whereas an address a test log or a
 * page prints sits inside a longer line (A11-550: the fixture addresses a suite printed were taken for the new pull request, since the hook was given only the first 30,000 characters of an output that ended with the real address).
 */
const PULL_LINE = /^\s*(https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/pull\/(\d+))\s*$/;

/** Whether `command` creates a pull request and prints its address: `gh pr create`, and the tool's own `pr:open create`. PURE. */
export const doesCreatePull = (command: string): boolean => CREATING.test(command);

/**
 * The pull request a creating command made, read from what it printed: the last line that is a pull request address and nothing else, which is the new pull request's. Null when the command creates none, or printed no such line (it failed, or its
 * output was cut short before the address, or the address sits inside a longer line that is not the new pull request's): the caller tells the two apart with {@link doesCreatePull}. PURE.
 * @param command the command that ran
 * @param response the Bash tool's response, read for its `stdout`
 */
export function createdPullOf(command: string, response: unknown): OpenedPull | null {
  if (!doesCreatePull(command)) return null;
  const found = outputOf(response).split("\n").map((line) => PULL_LINE.exec(line)).findLast((match) => match !== null);
  return found === undefined ? null : { repo: found[2], url: found[1] };
}

/**
 * The text a Bash tool response holds: its `stdout` when it is an object, else the response itself when it is a string. PURE.
 * @param response the Bash tool's response, a string or an object with `stdout`
 */
function outputOf(response: unknown): string {
  if (typeof response === "string") return response;
  const stdout = (response as BashOutput | null)?.stdout;
  return typeof stdout === "string" ? stdout : "";
}

/**
 * Append `pull` to the record in `ticketDirectory`, once: an address already there is not written again. Throws when the record cannot be written, and, while `ATOMAUT_UNDER_TEST` is set (the rstest config sets it for every test worker and child),
 * when `ticketDirectory` is inside a live state directory: nothing is written. A test takes its ticket folder from a temporary directory. Only the hook writes the file.
 * `accountHome` is the account's home, which a test of the guard replaces with a made-up one.
 */
export function recordOpenedPull(ticketDirectory: string, pull: OpenedPull, accountHome: string = userInfo().homedir): void {
  if (process.env.ATOMAUT_UNDER_TEST !== undefined && isInsideLiveState(ticketDirectory, accountHome)) {
    throw new Error(`${ticketDirectory} is in the board's live state directory, which a test run may not write: take the ticket folder from a temporary directory`);
  }
  if (readOpenedPulls(ticketDirectory).some(({ url }) => url === pull.url)) return;
  appendFileSync(join(ticketDirectory, OPENED_FILE), `${JSON.stringify(pull)}\n`);
}

/** Whether `path` is a live state directory of the account at `accountHome`, or inside one. */
function isInsideLiveState(path: string, accountHome: string): boolean {
  return liveStateDirectories(accountHome).some((directory) => {
    const from = relative(directory, resolve(path));
    return from === "" || (!from.startsWith("..") && !isAbsolute(from));
  });
}

/**
 * The board's own state directories on this machine, where a test must never write: the one the machine's host file declares, and the default. The account's home, not `HOME`, and an empty environment:
 * a test run replaces both `HOME` and `$ATOMAUT_HOST` (A11-587).
 * @param accountHome the account's home directory
 */
function liveStateDirectories(accountHome: string): readonly string[] {
  const declared = declaredStateDirectory(hostFilePath({}, accountHome));
  return [defaultStateDirectory(accountHome), ...(declared === undefined ? [] : [declared])];
}

/** The pull requests the record in `ticketDirectory` holds, for a caller that has nowhere to say what is wrong with it (the hook, which only lets a URL through when it is on the record). */
export const readOpenedPulls = (ticketDirectory: string): readonly OpenedPull[] => readOpenedRecord(ticketDirectory).pulls;

/** The pull requests the record in `ticketDirectory` holds, and the problem reading it had, if any. */
export function readOpenedRecord(ticketDirectory: string): OpenedRecord {
  const file = join(ticketDirectory, OPENED_FILE);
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
function recordTextOf(file: string): RecordText {
  try {
    return { text: readFileSync(file, "utf8") };
  } catch (error) {
    return { problem: `${OPENED_FILE} cannot be read (${String((error as Error)?.message ?? error).split("\n", 1)[0]})` };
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
