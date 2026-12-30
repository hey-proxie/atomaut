// @ts-check
import { BLOCKED_FILE } from "../blocked-file.ts";

/**
 * What the reviewer is told about an acceptance command that installs packages (HEY-275): with an unchanged lockfile it counts as met, and every other command still runs. The checkout's packages are mostly links into the shared clone,
 * which the sandbox may only read, so pnpm fails there with EROFS, and under `set -e` nothing after it runs: reviewers of control#210 and screenreader-fleet#106 ended with no verdict there. An unchanged lockfile does not prove that the
 * install would pass (a dependency added without it), and a checkout can lack a package, so the rule sends the reviewer to the pull request's checks for both.
 */
export const INSTALL_LINE_RULE = "An acceptance command that installs packages (`pnpm install` or `pnpm i`, with any flags, `--dir ui` included) counts as met when the pull request changes no `pnpm-lock.yaml`: "
  + "the board gives this checkout its packages, and you may not be able to write to them. Do not run that command. Run every other command of the block, including what follows it on the same line after `&&`. "
  + "Say in your verdict that the install was taken as met. An install that fails because the packages are read-only is not a finding, and not a reason to give no verdict. "
  + "When it changes dependencies in a `package.json`, a `pnpm-workspace.yaml` or an `.npmrc` but no `pnpm-lock.yaml`, check that an install passed in the pull request's own checks: a lockfile it forgot to update is a finding. "
  + "When a command fails because this checkout lacks a package, that is not a finding either: judge that command from the pull request's checks, and say so. "
  + "When the pull request changes a `pnpm-lock.yaml`, run the command as written; if it fails because the packages are read-only, judge the change of packages from the pull request's checks, and say so.";

/**
 * What the reviewer is told to do when it cannot give a verdict (HEY-275): write why to a file the board reads (`blocked-file.ts`), never to a GitHub issue. A role file sends it to an issue, which reaches nobody where issues are
 * disabled. A command that cannot run is no reason to give none while the rest lets it judge.
 */
export const BLOCKED_RULE = "If one command cannot run but the others and the pull request's checks still let you judge it, give a verdict and say in it what did not run. "
  + `Only if you cannot give a verdict, write \`${BLOCKED_FILE}\` at the top of your checkout, where a verdict file goes, and end your turn: `
  + "`{ \"head\": \"<the full commit you reviewed, all 40 characters>\", \"fault\": \"acceptance\", \"command\": \"<the command that could not run>\", \"reason\": \"<why, in one or two sentences>\" }`. "
  + "`fault` is `acceptance` when the command would fail in any clean checkout, which the worker must mend, or `environment` when this checkout, its sandbox or the host stops it. "
  + "The board reads that file, tells who can mend it, and starts no other reviewer for this commit by itself. "
  + "Do not open, edit or comment on a GitHub issue to report it: this replaces any escalation your role file names.";

/**
 * What the board says of the packages of the checkout it made, its `note` (HEY-275), or nothing when it has nothing to say.
 * @param note the board's note on the checkout's packages, when it made one
 */
export const checkoutNoteWords = (note: string | undefined): string[] => (note === undefined ? [] : [`About the packages of this checkout: ${note}`]);
