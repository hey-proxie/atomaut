/**
 * It is a leaf: its only value import is `gh-ledger/parse-ledger.ts`, and it must not import `org-health.ts`, which imports it through the registry.
 */

import { parseLine } from "../gh-ledger/parse-ledger.ts";
import type { GithubRole } from "../host/host-config.ts";
import type { LedgerEntry } from "../gh-ledger/index.types.ts";
import type { AuthorLedger, AuthorLineInput } from "./gh-author-fallback.types.ts";

/**
 * The switch. A `_FLAG` constant, so `flag-switch-ledger.ts` finds it and `machinery:flag` names it. The plugin's script holds the same name (`plugins/github/wrapper.test.ts` holds the two to one).
 * The wrapper reads it from the canary state (`machinery-canary.json`), where it is OFF when absent, by running the GitHub plugin's script once per authoring call under an app role.
 */
export const REFUSE_AUTHOR_FALLBACK_FLAG = "gh.refuseFallbackAuthor";

/** THE ROW'S FIGURE: an account-attributed authoring call older than this is not counted (the tick that sees it is ten minutes late, and not later). */
export const AUTHOR_FALLBACK_MINUTES = 10;
export const AUTHOR_FALLBACK_MS = AUTHOR_FALLBACK_MINUTES * 60_000;

/** The authoring calls, as the ledger's command field spells them (`argv` joined, so a flag may follow the verb). */
const AUTHORING = /^pr (create|merge|review)(\s|$)/;
const INCIDENT_RESOURCE = "incident";
const APP_ACCOUNT = "app:";
const NO_WORKSPACE = "-";

/**
 * Whether the call's first two words are an authoring call: the wrapper's `"$1 $2"`, passed as its two arguments. A write is refused rather than sent as the shared account when every mint of its App token fails, since the account would author it; reads still fall back to the account.
 * @param first the call's first word
 * @param second the call's second word
 * @returns whether the two words are an authoring call
 */
export const isAuthoringCall = (first = "", second = ""): boolean => AUTHORING.test(`${first} ${second}`);

/**
 * The times (epoch ms) of the authoring calls the account sent for a role the host declares `github-apps`, one per line that shows one: not an app's, not an incident's,
 * and not a line that does not parse. A line that is an authoring call as the APP is the app's and is not counted, and a read is never an authoring call, whoever sent it.
 * A role that is NOT `github-apps` has no app to fall back from: its account is the identity it always had, so its authoring calls are not a fallback and are not counted.
 * @param ledgers the ledger files read, each with the role its un-app'd workspace calls belong to
 * @param declaredRoles the roles `host.json` declares `github-apps`
 */
export function accountAuthoringTimes(ledgers: readonly AuthorLedger[], declaredRoles: readonly GithubRole[]): number[] {
  const times: number[] = [];
  for (const { home, lines } of ledgers) {
    for (const line of lines) noteAuthoringTime({ line, home, declaredRoles, times });
  }
  return times;
}

/**
 * Whether a ledger line is an authoring call the account itself sent: not an incident's, not an app's, and an authoring command.
 * @param entry the parsed ledger line
 */
const isAuthoredByAccount = (entry: LedgerEntry): boolean => entry.resource !== INCIDENT_RESOURCE && !entry.account.startsWith(APP_ACCOUNT) && AUTHORING.test(entry.command);

function noteAuthoringTime({ line, home, declaredRoles, times }: AuthorLineInput): void {
  const entry = parseLine(line);
  if (entry === null || !isAuthoredByAccount(entry)) return;
  const role: GithubRole = entry.workspace === NO_WORKSPACE ? "scheduler" : home;
  if (!declaredRoles.includes(role)) return;
  const at = Date.parse(entry.time);
  if (!Number.isNaN(at)) times.push(at);
}
