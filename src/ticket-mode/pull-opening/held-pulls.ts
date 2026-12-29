/**
 * The record of a run's holds on purpose (HEY-561), `held-pulls.jsonl` in its ticket folder, and the words of a hold that `pr:open`, the hook and the board share. It imports little, as the hook, a process started for every tool call, reads it.
 *
 * @module
 */
import { join } from "node:path";

import { readKept, writeKept } from "../../lib/state-files/kept-writes.ts";
import { HELD_PULLS_FILE } from "../worker-files/run-file-names.ts";
import type { HeldPullLine, HeldPullsRead } from "./held-pulls.types.ts";

/** The most characters a reason to hold may have. */
const MAX_REASON = 300;

/** What the body of a held pull request says of it, before the reason. */
const BODY_PREFIX = "Held until the owner releases it: ";

/** Why `reason` is no reason to hold, or null when it is one: a single line of 1 to 300 characters. PURE. */
export function holdReasonRefusal(reason: unknown): string | null {
  if (typeof reason !== "string" || reason.trim() === "") return "the reason to hold is blank: say what the pull request waits for";
  if (/[\r\n]/.test(reason)) return "the reason to hold must be one line";
  return reason.length > MAX_REASON ? `the reason to hold is over ${MAX_REASON} characters` : null;
}

/** `body` with the one line that says it is held for `reason`, in place of any such line it had. PURE. */
export function bodyWithHold(body: string, reason: string): string {
  const kept = body.split("\n").filter((line) => !line.startsWith(BODY_PREFIX)).join("\n").trimEnd();
  return `${kept}\n\n${BODY_PREFIX}${reason}\n`;
}

/** Append `line` to the record in `ticketDirectory`, making the folder when it is not there yet. THROWS when it cannot be written. */
export function appendHeldPull(ticketDirectory: string, line: HeldPullLine): void {
  const path = join(ticketDirectory, HELD_PULLS_FILE);
  void writeKept(path, `${readKept(path) ?? ""}${JSON.stringify(line)}\n`);
}

/** The record in `ticketDirectory`, the newest line of each address. A record that is not there is empty; one that cannot be read, or holds a line that is no change of a hold, says so. */
export function readHeldPulls(ticketDirectory: string): HeldPullsRead {
  const path = join(ticketDirectory, HELD_PULLS_FILE);
  try {
    return heldPullsOf(readKept(path) ?? "", path);
  } catch (error) {
    return { pulls: new Map(), problem: `${path} cannot be read (${String((error as Error).message).split("\n", 1)[0]})` };
  }
}

/** What `text`, the record at `path`, holds. PURE. */
function heldPullsOf(text: string, path: string): HeldPullsRead {
  const lines = text.split("\n").filter((line) => line.trim() !== "");
  const read = lines.flatMap((line) => lineOf(line));
  const problem = read.length === lines.length ? null : `${lines.length - read.length} of ${lines.length} lines of ${path} are no change of a hold`;
  return { pulls: new Map(read.map((line) => [line.url, line])), problem };
}

/** The change the line `text` of the record holds, as a list of none or one. PURE. */
function lineOf(text: string): readonly HeldPullLine[] {
  try {
    return changeOf(JSON.parse(text) as Partial<HeldPullLine>);
  } catch {
    return [];
  }
}

/** `given` as a change of a hold, as a list of none or one. PURE. */
function changeOf(given: Partial<HeldPullLine>): readonly HeldPullLine[] {
  const { url, held, reason, who, at } = given;
  const isLine = typeof url === "string" && typeof held === "boolean" && typeof reason === "string" && typeof at === "string";
  return isLine ? [{ url, held, reason, who: typeof who === "string" ? who : null, at }] : [];
}

/** The addresses that `pulls` of `read` says are held now. PURE. */
export const heldUrls = (read: HeldPullsRead): string[] => read.pulls.values().filter(({ held }) => held).map(({ url }) => url).toArray();
