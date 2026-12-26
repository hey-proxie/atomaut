/**
 * The readings a claim's stall check takes from outside the process: when herdr last started, whether a pane was interrupted or thrashed, the deliveries a restart
 * killed, and whether a path exists or was last changed when.
 */
import { existsSync, statSync } from "node:fs";
import { DONE_FOOTER, INTERRUPTED_TEXT, RESTART_RESEND_WINDOW_MS, THRASH_TEXT } from "../claim-stall/stall-causes-and-claim-readings.ts";
import type { KilledDeliveriesInput, SystemctlRun, TimedDelivery } from "./pane-and-restart-reads.types.ts";

/**
 * When `herdr.service` last STARTED, as epoch ms -- or `null` for anything that is not a time (the unit is not active, the
 * property is empty, `systemctl` would not answer). It answers only for the LATEST start; what is done for an earlier one
 * is `RESTART_STATE_FILE`, which keeps the last restart already acted on.
 *
 * `--timestamp=utc` because the default prints the host's zone as an abbreviation (`BST`) that no parser here can read.
 * @param run `systemctl`'s stdout
 * @returns
 */
export function readHerdrRestart(run: SystemctlRun): number | null {
  try {
    return herdrRestartIn(run(["--user", "show", "herdr.service", "-p", "ActiveEnterTimestamp", "--timestamp=utc"]));
  } catch {
    return null;
  }
}

function herdrRestartIn(out: string): number | null {
  const activeEnterMatch = /^ActiveEnterTimestamp=\w{3} (\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2}):(\d{2}) UTC$/m.exec(out);
  return activeEnterMatch === null ? null : Date.UTC(+activeEnterMatch[1], +activeEnterMatch[2] - 1, +activeEnterMatch[3], +activeEnterMatch[4], +activeEnterMatch[5], +activeEnterMatch[6]);
}

const INPUT_BOX_RULE = /^─{8,}$/;

/**
 * Does this pane's LAST LINE OF OUTPUT read `Interrupted`? "Last line" means the last non-empty line ABOVE the input box:
 * Claude Code draws a rule, the `❯` prompt and a second rule under everything it has printed, then a status footer, so
 * the bottom of the pane is never the answer. A pane with no box (a bare shell) is read from its own last line.
 *
 * `idle` is NOT the signal (#2470 measured herdr calling every interrupted pane `idle`), and the needle is anchored to the
 * LAST line so a session merely QUOTING the sentence earlier in its output is not resumed.
 * @param text @returns {boolean}
 */
// eslint-disable-next-line unicorn/prefer-default-parameters -- null means the pane could not be read, and a default parameter would only cover undefined
export function isPaneInterrupted(text: string | null | undefined): boolean {
  const lines = String(text ?? "").split("\n").map((line) => line.trimEnd());
  const rules = lines.flatMap((line, i) => (INPUT_BOX_RULE.test(line.trim()) ? [i] : []));
  const content = rules.length >= 2 ? lines.slice(0, rules.at(-2)) : lines;
  const last = content.findLast((line) => line.trim() !== "");
  return last !== undefined && last.includes(INTERRUPTED_TEXT);
}

/**
 * Did this pane's LAST TURN end in the autocompact thrash guard? Above the input box exactly as {@link isPaneInterrupted}
 * reads it, but over the last PARAGRAPH (the trailing run of non-empty lines), not the last line: {@link THRASH_TEXT}'s
 * message wraps, so one line is not enough. A trailing {@link DONE_FOOTER} line is Claude Code's own completion chrome,
 * never the message, and is dropped first so the paragraph it belongs to is not mistaken for the one before it.
 *
 * Anchored to the last paragraph for the same reason `isPaneInterrupted` anchors to the last line: a session merely
 * DISCUSSING this string (this very row, read into its own pane) is not this turn's.
 * @param text @returns {boolean}
 */
// eslint-disable-next-line unicorn/prefer-default-parameters -- null means the pane could not be read, and a default parameter would only cover undefined
export function isPaneThrashed(text: string | null | undefined): boolean {
  const lines = String(text ?? "").split("\n").map((line) => line.trimEnd());
  const rules = lines.flatMap((line, i) => (INPUT_BOX_RULE.test(line.trim()) ? [i] : []));
  const content = rules.length >= 2 ? lines.slice(0, rules.at(-2)) : lines;
  return lastParagraphOf(content).includes(THRASH_TEXT);
}

function lastParagraphOf(content: string[]): string {
  let end = content.length;
  while (end > 0 && content[end - 1].trim() === "") end--;
  if (end > 0 && DONE_FOOTER.test(content[end - 1])) end--;
  while (end > 0 && content[end - 1].trim() === "") end--;
  let start = end;
  while (start > 0 && content[start - 1].trim() !== "") start--;
  return content.slice(start, end).join(" ");
}

/**
 * Deliveries a restart (or an interruption) killed: inside `windowMs` before `at`, and whose target made no move from the delivery until
 * `until`. `until` is `at` for an interruption noticed as it happens, and NOW for a restart: a tick that notices a restart LATE (the tick was
 * down, or this shipped after it) must not re-send what the session has since answered, so "no move before the restart" is read through to the
 * moment of asking. `moved` is asked only of a delivery inside the window.
 *
 * @template D a delivery, with its session and its time
 * @param given the deliveries and the moments they are read at
 * @param given.deliveries the deliveries to test
 * @param given.at the restart or interruption moment, epoch ms
 * @param given.until the last moment a move is read, `at` unless given
 * @param given.moved whether the session moved between two moments
 * @param given.windowMs how far before `at` a delivery counts
 */
export function killedDeliveries<D extends TimedDelivery>({ deliveries, at, until = at, moved, windowMs = RESTART_RESEND_WINDOW_MS }: KilledDeliveriesInput<D>): D[] {
  return deliveries.filter((d) => d.at >= at - windowMs && d.at < at && !moved(d.session, d.at, until));
}

/** @param path @returns {number | null} the mtime in ms, `null` for a path that is gone */
export function statMtime(path: string): number | null {
  try {
    return statSync(path).mtimeMs;
  } catch (error) {
    if ((error as any)?.code === "ENOENT" || (error as any)?.code === "ENOTDIR") return null;
    throw error;
  }
}

/** @param path @returns {boolean} */
export const doesPathExist = (path: string): boolean => existsSync(path);
