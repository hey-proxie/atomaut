/** The step that installs the browsers `ticket:capture` drives, and their system libraries. */

import type { ChromiumStep } from "../../onboard.types.ts";
import { chromiumProblems, hasMissingLibraries, PLAYWRIGHT_CLI } from "../../programs/chromium.ts";
import type { OnboardOutput } from "../onboard-output.types.ts";
import { firstLine } from "../program-lines.ts";
import type { Session } from "../run-inputs.types.ts";

/**
 * Install the browsers `ticket:capture` drives, as the person who runs onboard, without root, and check that both builds start. The system libraries are
 * installed only when this process is root or `sudo -n` works; otherwise the command is said, as the other steps say theirs, and onboard goes on.
 * An install that reports a problem still says it when the browsers start, since the note is worth reading.
 * @param dependencies the session's dependencies
 * @returns whether both builds start, which is what sets `tickets.capture`.
 */
export function isChromiumSetUp(dependencies: Session): boolean {
  const browsers = dependencies.run("node", [PLAYWRIGHT_CLI, "install", "chromium"]);
  const notes: string[] = browsers.status === 0 ? [] : [`the Chromium browsers did not install: ${firstLine(browsers)}`];
  const { report, notes: libraryNotes } = chromiumAfterLibraries(dependencies);
  notes.push(...libraryNotes);
  return isChromiumReady(chromiumProblems(report), notes, dependencies.say);
}

/**
 * Says whether the browsers for page captures are ready, or the notes of their install when they are not, or when the install reported a problem.
 * @param problems what is not ready, empty when both builds start
 * @param notes the notes of the browsers' install
 * @param say where the lines are said
 * @returns whether both builds start
 */
function isChromiumReady(problems: readonly string[], notes: readonly string[], say: OnboardOutput): boolean {
  if (problems.length > 0) say.failed("Browsers for page captures are not ready", [...notes, ...problems].join("\n"));
  else {
    say.done("Browsers for page captures installed");
    if (notes.length > 0) say.warning("Installing the browsers reported a problem", notes.join("\n"));
  }
  return problems.length === 0;
}

/**
 * The Chromium report, read again after the system libraries are installed when a build lacks them and this process may install them.
 * @param dependencies the session's dependencies
 * @returns the report, and the note of a library install that failed
 */
function chromiumAfterLibraries(dependencies: Session): ChromiumStep {
  const report = dependencies.chromium();
  if (!hasMissingLibraries(report) || !canInstallLibraries(dependencies)) return { report, notes: [] };
  const notes = installLibraries(dependencies);
  return { report: dependencies.chromium(), notes };
}

const canInstallLibraries = (dependencies: Session): boolean => dependencies.isRoot() || dependencies.run("sudo", ["-n", "true"]).status === 0;

/**
 * Installs the browsers' system libraries, as root or through `sudo -n`.
 * @param dependencies the session that runs the installer
 * @returns the note of an install that failed, if it did
 */
function installLibraries(dependencies: Session): string[] {
  const libraries = dependencies.isRoot()
    ? dependencies.run("node", [PLAYWRIGHT_CLI, "install-deps", "chromium"])
    : dependencies.run("sudo", ["-n", "node", PLAYWRIGHT_CLI, "install-deps", "chromium"]);
  return libraries.status === 0 ? [] : [`the Chromium libraries did not install: ${firstLine(libraries)}`];
}
