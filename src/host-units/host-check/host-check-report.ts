/**
 * The text `host:check` and `host:install` print: the drift report, the line for a machine that is not an agent host, and the line that names the checkout the project's units were read from.
 */
import { execFileSync } from "node:child_process";
import { readdirSync } from "node:fs";

import { sandboxGitEnvironment } from "../../lib/git-environment.ts";
import type { Finding } from "../host-drift-findings-and-notes/index.types.ts";
import { remedy } from "../host-drift-findings-and-notes/remedy-text.ts";
import { namesIn } from "../shipped-unit-texts-and-declarations.ts";
import type { CheckoutReading, ReadDirectoryOption } from "./host-check-report.types.ts";

export function driftReport(drift: Finding[], notes: Finding[] = []) {
  const noted = notes.length === 0 ? "" : "notes (not failures):\n"
    + notes.map((d) => `  ${d.unit}: ${d.problem}\n    ${d.detail}\n`).join("");
  if (drift.length === 0) {
    return `host units: every shipped unit is installed, current and running, the gh identity files match, and the reviewer door is CURRENT.\n${noted}`;
  }
  return `host units: ${drift.length} problem(s).\n`
    + drift.map((d) => `  ${d.unit}: ${d.problem}\n    ${d.detail}\n`).join("")
    + remedy(drift) + noted;
}

/**
 * NOT ASKED and ALL CORRECT read identically as an empty list, so the report must not say the second
 * when it means the first -- that substitution is this repository's most-repeated defect.
 * @param {Finding[]} drift

 * @param {Finding[]} [notes] what is reported and is NOT a failure (#2332): they never enter the count, the
 *   exit code or the remedy line, and are printed even when nothing else drifted.
 */
/** The report for a machine that systemd could not be asked about: it says so, and claims nothing about any host. */
export function hostUnitsNotChecked(): string {
  return "host units: NOT CHECKED -- this machine runs no systemd user manager, so it is not an "
    + "agent host. That is not a claim that any host is correct.\n";
}

/**
 * THE FIRST LINE OF `host:check` AND `host:install` (#1505): which checkout the project's units were read from, and its HEAD. Two directories on one
 * host gave one reading `1 problem` and another `14 files not shipped`, and neither said which checkout it had read. The checkout is the one `dir`
 * belongs to (`git rev-parse --show-toplevel`), so the line names the directory actually read, even one a test hands in.
 * @param directory the project's units directory, or null for a run that reads none
 * @param given the seam that lists the directory
 * @param given.read lists the directory's names
 * @returns the line that names the checkout and its HEAD
 */
export function projectUnitsLine(directory: string | null, { read = readdirSync }: ReadDirectoryOption = {}): string {
  if (directory === null) return "project units: none read -- this run reads no project units directory.\n";
  const files = namesIn(directory, read).length;
  const { checkout, head } = checkoutAndHead(directory);
  return `project units read from ${checkout} @ ${head}, ${files} files\n`;
}

/**
 * The checkout a units directory belongs to and its HEAD. A missing or unversioned directory is the case the line exists to show, so it keeps the directory it tried and says there is no HEAD.
 * @param directory the project's units directory
 */
function checkoutAndHead(directory: string): CheckoutReading {
  try {
    const [top, sha] = execFileSync("git", ["-C", directory, "rev-parse", "--show-toplevel", "--short", "HEAD"],
      { encoding: "utf8", env: sandboxGitEnvironment(), stdio: ["ignore", "pipe", "ignore"] }).trim().split("\n", 2);
    return { checkout: top, head: sha };
  } catch {
    return { checkout: directory, head: "no HEAD (not a git checkout)" };
  }
}
