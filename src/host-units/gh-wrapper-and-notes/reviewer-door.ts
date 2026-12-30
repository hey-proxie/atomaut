/** The reviewers' verdict door: whether the installed one is the shipped one, and its install. */

import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

import { activeCodeHost } from "../../plugins/active.ts";
import type { VerdictDoor } from "../../plugins/contracts/code-host/review.types.ts";
import { reviewerDoorPath } from "../../reviewer/reviewer-door-path.ts";
import type { ReviewerDoorInstallOptions, ReviewerDoorReading, ReviewerDoorStateName, ReviewerDoorStateOptions } from "../gh-wrapper-and-notes.types.ts";
import type { Finding } from "../host-drift-findings-and-notes/index.types.ts";
import { changedLines, textIfThere, withoutSecret } from "../keep-previous.ts";
import { textOf } from "../shipped-unit-texts-and-declarations.ts";

/**
 * The door as the code host ships it, and the installer that puts it where it runs, or undefined for a code host that ships none.
 * The door posts verdicts through GitHub, so the GitHub plugin owns it.
 */
const verdictDoor = (): VerdictDoor | undefined => activeCodeHost().verdictDoor;

/**
 * The door against the repository's: nothing when CURRENT.
 * @param dependencies where the shipped door and the installed one are read from, by default the host's
 */
export function reviewerDoorDrift(dependencies: Parameters<typeof reviewerDoorState>[0] = {}): Finding[] {
  if (dependencies.source === undefined && verdictDoor() === undefined) return [];
  const { state, target, shippedBytes, installedBytes } = reviewerDoorState(dependencies);
  if (state === "CURRENT") return [];
  const detail = {
    "SOURCE UNREADABLE": "the repository's pr-review-verdict.sh could not be read, so the installed door cannot be compared to it.",
    "NOT INSTALLED": `the repository ships the reviewers' door and this host has none at ${target}: a reviewer cannot post a verdict.`,
    DRIFTED: `the installed door is ${installedBytes} bytes and the shipped one ${shippedBytes}: reviewers run a door that was not the one `
      + "reviewed and tested (#3316). `host:install` runs install-reviewer-bin.sh, which keeps the previous copy beside it as `.bak-<stamp>`.",
  }[state];
  return [{ unit: target, problem: state, detail }];
}

/**
 * Is the installed door the shipped one: `CURRENT`, `DRIFTED` (present and different), `NOT INSTALLED`, or `SOURCE UNREADABLE` --
 * which is NOT the same as drifted, because two unreadable files must not compare equal.
 * @param dependencies where the installed door and its shipped source are read from
 */
export function reviewerDoorState(dependencies: ReviewerDoorStateOptions = {}): ReviewerDoorReading {
  const { read = readFileSync, source = verdictDoor()?.source } = dependencies;
  const target = reviewerDoorPath(dependencies);
  const shipped = source === undefined ? null : textOf(source, read);
  const installed = textOf(target, read);
  return { state: doorStateOf(shipped, installed), target, shippedBytes: byteCount(shipped) ?? 0, installedBytes: byteCount(installed) };
}

/**
 * The byte length of a file's text, or null when there is no text.
 * @param text the file's text, or null when it could not be read
 */
const byteCount = (text: string | null) => (text === null ? null : Buffer.byteLength(text));

/**
 * The state of the installed door against the shipped one, given both texts (null when one could not be read).
 * @param shipped the shipped door's text, or null when it could not be read
 * @param installed the installed door's text, or null when it could not be read
 */
function doorStateOf(shipped: string | null, installed: string | null): ReviewerDoorStateName {
  if (shipped === null) return "SOURCE UNREADABLE";
  if (installed === null) return "NOT INSTALLED";
  return installed === shipped ? "CURRENT" : "DRIFTED";
}

/**
 * Install the door by running the installer the repository ships, with the destination THIS file decided so the check and the install
 * cannot name two places. The installer reads the copy back and fails unless it is byte-identical, which is why this does not reimplement it.
 * `onlyChanged` leaves a door that is CURRENT alone (the org's own unattended pass), and a door it replaces has its changed lines said before the installer keeps the previous copy.
 * @param dependencies where the door goes, and the runner, output and reader it uses, all optional
 * @param dependencies.run the runner the installer is run with
 * @param dependencies.out where output is written
 * @param dependencies.onlyChanged whether a CURRENT door is left alone
 * @param dependencies.read reads the door's texts
 * @returns the path it installed, or null when the code host ships no door or the door was already current and `onlyChanged` was given
 */
export function reviewerDoorInstall({ run = (file, arguments_) => execFileSync("bash", [file, ...arguments_], { encoding: "utf8" }), out = (line) => process.stdout.write(line), onlyChanged = false, read = readFileSync, ...rest }: ReviewerDoorInstallOptions = {}): string | null {
  const door = verdictDoor();
  if (door === undefined) return null;
  const options = { ...rest, run, out, onlyChanged, read };
  const target = reviewerDoorPath(options);
  const { state } = reviewerDoorState({ ...options, source: door.source });
  if (onlyChanged && state === "CURRENT") return null;
  if (state === "DRIFTED") for (const line of doorChangeLines(target, door.source, read)) out(`  ${target}: ${withoutSecret(line)}\n`);
  out(run(door.installer, [target]));
  return target;
}

/**
 * The changed lines of the installed door at `target` against the shipped `source`, reading a missing side as empty.
 * @param target the installed door's path
 * @param source the shipped door's path
 * @param read reads the doors' texts
 */
function doorChangeLines(target: string, source: string, read: NonNullable<ReviewerDoorInstallOptions["read"]>): string[] {
  return changedLines(textIfThere(target, read) ?? "", textIfThere(source, read) ?? "");
}
