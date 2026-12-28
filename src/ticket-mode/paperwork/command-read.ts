/**
 * `ticket:paperwork` started as a child, by the board here and by the worker's Stop hook in `hook.ts` (HEY-375), so git and the code host stay off the caller's thread and both read the same way.
 */
import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { withoutKeys } from "../../lib/values/without-keys.ts";
import type { PaperworkRead } from "./read.types.ts";
import type { PaperworkAnswer, PaperworkReader } from "./command-read.types.ts";
import type { ErrorStderr } from "./command-read.types.ts";

/** The hook gives the command this long, since Claude Code ends the whole hook at 30 s. */
export const HOOK_READ_MS = 20_000;
const BOARD_READ_MS = 120_000;

/** The command's file, to be run by this Node. */
export const PAPERWORK_COMMAND = fileURLToPath(new URL("../paperwork-command.ts", import.meta.url));

/**
 * The board's read, which holds no thread while git works. A ticket is named only by the argument, never by the board's environment.
 * @param url the pull request's address
 * @param ticket the key of the run that holds it, or null
 */
export const paperworkViaCommand: PaperworkReader = async (url, ticket) => {
  const commandArguments = [PAPERWORK_COMMAND, url, ...(ticket === null ? [] : ["--ticket", ticket])];
  try {
    const { stdout } = await promisify(execFile)(process.execPath, commandArguments, { encoding: "utf8", timeout: BOARD_READ_MS, env: withoutKeys(process.env, "ATOMAUT_TICKET") });
    return paperworkAnswerOf(stdout);
  } catch (error) {
    return unreadOf(error);
  }
};

/**
 * The command's answer as it printed it, or why `out` is none. Throws when `out` is not JSON. PURE.
 * @param out what the command wrote to standard output
 */
export function paperworkAnswerOf(out: string): PaperworkAnswer {
  const read = JSON.parse(out) as Partial<PaperworkRead>;
  if (typeof read.head !== "string" || !Array.isArray(read.misses)) return { unread: "the command printed no answer" };
  return { head: read.head, misses: read.misses, unchecked: read.unchecked ?? [], ...(read.isSettled ? { isSettled: true } : {}) };
}

const ERROR_LINE = /^[A-Z]\w*(?: \[\w+\])?: /;

/**
 * Why there is no answer: the line of standard error that names an error, since Node ends a crash with its own version, else its last line, else the last line of `error` itself. PURE.
 * @param error what starting or reading the command threw
 */
export function unreadOf(error: unknown): PaperworkAnswer {
  const said = (error as ErrorStderr).stderr;
  const words = typeof said === "string" && said.trim() !== "" ? said : (error as Error).message;
  const lines = words.trim().split("\n");
  return { unread: lines.find((line) => ERROR_LINE.test(line)) ?? lines.at(-1) ?? "" };
}
