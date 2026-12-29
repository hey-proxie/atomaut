/**
 * A policy script launched outside a linked worktree is refused, unless a reason is given (#1352).
 */

import { dirname, join, resolve } from "node:path";

import type { LaunchCheckOptions, LaunchCheckTarget, LaunchDecision, LaunchDecisionOptions, LaunchGateOptions } from "./launch-check.types.ts";
import { LIVE_FS } from "./snapshot-directory.ts";
import type { GitFs } from "./snapshot-directory.types.ts";

/** #1352: the local git config key `pnpm run primary:mark` sets on the fleet-driving checkout. */
export const PRIMARY_MARK_KEY = "a11y.primaryCheckout";

/**
 * #1352: A POLICY SCRIPT REFUSES WHEN LAUNCHED OUTSIDE A LINKED WORKTREE -- ceo's ruling, detection (i). The launch
 * directory's checkout has a `.git` DIRECTORY: the primary checkout, or a plain clone. Both are shared or not a
 * session's own, and the 2026-09-11 rule says policy scripts run from a worktree; three sessions had been told it and
 * the primary still held 77 snapshots. When the checkout also carries the `a11y.primaryCheckout` mark, the refusal
 * says so as a second reason, so the mark's ABSENCE (this host's primary is unmarked) never weakens it.
 * @param command the entry point's name, for the message
 * @param [deps]
 * @param deps.cwd the string
 * @param deps.fs the GitFs
 * @returns the refusal, or null to go ahead
 */
export function primaryLaunchRefusal(command: string, { cwd = process.cwd(), fs = LIVE_FS }: LaunchCheckOptions = {}): string | null {
  return launchCheckRefusal(command, { cwd, fs });
}

/** #1352: the printed override, named the way this repository names every other one (`A11Y_*_REASON`). */
export const POLICY_LAUNCH_REASON_ENV = "A11Y_POLICY_LAUNCH_REASON";

/**
 * One call, so an entry point pays one branch for it, since row-claim's `main` sits at the complexity limit.
 * @param command the entry point's name, for the message
 * @param given the object of options, all of them optional
 * @param given.write the function that writes the override notice or the refusal
 * @param given.cwd the directory the launch is from
 * @param given.fs the filesystem reads
 * @param given.env the environment the override reason is read from
 * @returns true when the launch was refused and the caller must exit
 */
export function launchGate(command: string, { write = (text) => { process.stderr.write(text); }, ...dependencies }: LaunchGateOptions = {}): boolean {
  const { refusal, notice } = primaryLaunchDecision(command, dependencies);
  if (notice) write(`${notice}\n`);
  if (refusal) write(`${refusal}\n`);
  return refusal !== null;
}

/**
 * #1352: THE REFUSAL OR ITS PRINTED OVERRIDE. A non-empty `A11Y_POLICY_LAUNCH_REASON` lets a launch outside a linked
 * worktree proceed. The reason is PRINTED rather than merely allowed, so a deliberate exception shows in the log.
 * @param command the entry point's name, for the message
 * @param deps the launch's directory and the filesystem reads
 * @param deps.cwd the directory the launch is from
 * @param deps.fs the filesystem reads, live unless a test passes its own
 * @param deps.env the environment the override reason is read from
 */
export function primaryLaunchDecision(command: string, { cwd = process.cwd(), fs = LIVE_FS, env: environment = process.env }: LaunchDecisionOptions = {}): LaunchDecision {
  const refusal = launchCheckRefusal(command, { cwd, fs });
  const reason = (environment[POLICY_LAUNCH_REASON_ENV] ?? "").trim();
  if (refusal === null || reason === "") return { refusal, notice: null };
  return { refusal: null, notice: `${command}: launched outside a linked worktree, proceeding anyway -- `
    + `${POLICY_LAUNCH_REASON_ENV}="${reason}"` };
}

/**
 * The refusal itself, before any override is considered.
 * @param command the entry point's name, for the message
 * @param deps the launch's directory and the filesystem reads
 * @param deps.cwd the directory the launch is from
 * @param deps.fs the filesystem reads, live unless a test passes its own
 */
function launchCheckRefusal(command: string, { cwd, fs }: LaunchCheckTarget): string | null {
  const top = launchCheckoutOf(cwd, fs);
  if (top === null) return null;
  const dotGit = join(top, ".git");
  if (!fs.isDirectory(dotGit)) return null;
  const config = join(dotGit, "config");
  const markClause = fs.exists(config) && isPrimaryMarkSet(fs.read(config))
    ? `, and it carries ${PRIMARY_MARK_KEY}=true, the fleet-driving primary checkout` : "";
  return refusedLaunchText(command, top, markClause);
}

function refusedLaunchText(command: string, top: string, markClause: string): string {
  return `${command}: REFUSED -- launched from ${top}, which is not a linked worktree: its .git is a directory`
    + markClause
    + ". Policy scripts run from your own worktree, never the primary checkout or a plain clone (the 2026-09-11 "
    + "rule, #1352): what they write -- a board snapshot, an Acceptance run -- would land in a tree other sessions "
    + "share. Nothing was read or written. Run it from a worktree (`git worktree list` names them).";
}

/**
 * Pure: whether git config text sets `a11y.primaryCheckout` true -- section and key case-insensitive, as git reads them.
 * @param configText the text of a git config file
 */
function isPrimaryMarkSet(configText: string): boolean {
  let isInA11y = false;
  for (const line of configText.split("\n")) {
    const section = sectionNameOf(line);
    if (section !== null) {
      isInA11y = section.toLowerCase() === "a11y";
    } else if (isInA11y && /^\s*primarycheckout\s*=\s*true\s*$/i.test(line)) {
      return true;
    }
  }
  return false;
}

function sectionNameOf(line: string): string | null {
  const section = /^\s*\[\s*([^\]\s]+)\s*\]\s*$/.exec(line);
  return section === null ? null : section[1];
}

/**
 * The nearest directory at or above `cwd` holding a `.git`, or null outside any checkout.
 * @param cwd the directory the search starts from
 * @param fs the filesystem reads, live unless a test passes its own
 */
export function launchCheckoutOf(cwd: string, fs: GitFs = LIVE_FS): string | null {
  for (let directory = resolve(cwd); ; directory = dirname(directory)) {
    if (fs.exists(join(directory, ".git"))) return directory;
    if (dirname(directory) === directory) return null;
  }
}
