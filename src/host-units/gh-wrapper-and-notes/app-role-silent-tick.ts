/** The tick's detector of a declared app role whose calls were none of them made as its app. */

import { readFileSync } from "node:fs";
import { join } from "node:path";

import { FAILURE_LEDGER_FILE, recordFailures } from "../../failures/failure-ledger.ts";
import { appRoleSilent, appRoleSilentEvents } from "../../gh/app-role-silent.ts";
import type { LedgerSource, MintFailure, SilentRole } from "../../gh/app-role-silent.types.ts";
import { GITHUB_ROLES, type GithubRole, homeHostConfig, roleIdentity, stateEntryPath } from "../../host/host-config.ts";
import type { CodedError, SilentRoleTick, SilentRoleTickOptions } from "../gh-wrapper-and-notes.types.ts";
import { type HostConfig } from "../shipped-unit-texts-and-declarations.ts";

/**
 * The mint's reason as the report names it: the failed mint's time, reason and exit status, or the reading that the ledger holds none (an absence, not a failure).
 * @param mint the failed mint from the ledger, or null when it holds none
 */
const mintReport = (mint: MintFailure | null): string => mint === null ? "no app-token incident in the ledger" : `the mint failed at ${mint.at}: ${mint.reason}${mint.exit === null ? "" : ` (exit ${mint.exit})`}`;

/**
 * THE DETECTOR FOR THE CASE WHERE THE RE-RENDER DID NOT TAKE EFFECT: a role `host.json` declares `github-apps` whose calls, for ten minutes, were none of them as its app
 * (a mint that fails falls back to the shared account by design, so the wrapper works and the app is silently not in use). Reads each account's call ledger, asks `appRoleSilent`, and
 * files each role through `recordFailures`, which skips an episode it already holds: a standing one is one line however many ticks see it. A host that declares no app reads nothing at all.
 *
 * AN UNREADABLE LEDGER IS SAID AND NOT COUNTED: no file is a role that made no call (`appRoleSilent` returns nothing for it), and a file that fails to read is reported on `err`, never a
 * silent role. Never throws: a recorder can only ever be missing an event, never stop the tick that called it.
 * @param [deps]
 * @param deps.host the HostConfig
 * @param deps.now the number
 * @param deps.read the read
 * @param deps.logPath the string
 * @param deps.record the record
 * @param deps.err AN UNREADABLE LEDGER IS SAID AND NOT COUNTED: no file is a role that made no call (`appRoleSilent` returns nothing for it), and a file that fails to read is reported on `err`, never a silent role.
 * @returns the roles it found silent, recorded or not
 */
export function tickAppRoleSilent({ host = homeHostConfig(), now = Date.now(), read = readFileSync, logPath, record = recordFailures,
  err: reportLine = (line) => process.stderr.write(line) }: SilentRoleTickOptions = {}): SilentRole[] {
  try {
    return recordSilentRoles({ host, now, read, logPath, record, err: reportLine });
  } catch (error) {
    reportLine(`app-role-silent: could not read the declaration: ${String((error as Error)?.message ?? error).split("\n", 1)[0]}\n`);
    return [];
  }
}

function recordSilentRoles({ host, now, read, logPath = stateEntryPath(FAILURE_LEDGER_FILE, { host }), record, err }: SilentRoleTick): SilentRole[] {
  const declared = GITHUB_ROLES.filter((role: GithubRole) => roleIdentity(host, role).mode === "github-apps");
  if (declared.length === 0) return [];
  const silent = appRoleSilent(ledgerSources(host, { read, err }), declared, now);
  for (const { role, calls, lastApp, mint } of silent) {
    err(`app-role-silent: ${role} is declared github-apps and made ${calls} call(s) in 10 minutes, none as app:${role} (its last app line: ${lastAppLine(lastApp)}); ${mintReport(mint)}\n`);
  }
  if (silent.length > 0) record({ logPath, events: appRoleSilentEvents(silent), now });
  return silent;
}

const lastAppLine = (lastApp: string | null): string => { if (lastApp === null) return "none in the ledger"; return lastApp; };

function ledgerSources(host: HostConfig, { read, err }: Pick<SilentRoleTick, "read" | "err">): LedgerSource[] {
  const sources: LedgerSource[] = [];
  for (const [role, directory] of [["workers", host.gh.workers], ["managers", host.gh.leads]] as const) {
    const lines = ledgerLinesOf(join(directory, "gh", "gh-calls.tsv"), read, err);
    if (lines !== null) sources.push({ role, lines });
  }
  return sources;
}

/**
 * The lines of a ledger file, or null when it cannot be read (a missing file is quiet, any other failure is reported).
 * @param path the ledger file
 * @param read reads the file
 * @param report writes a line of the report
 */
function ledgerLinesOf(path: string, read: Pick<SilentRoleTick, "read">["read"], report: SilentRoleTick["err"]): string[] | null {
  try {
    return String(read(path, "utf8")).split("\n");
  } catch (error) {
    if ((error as CodedError).code !== "ENOENT") report(`app-role-silent: could not read ${path}: ${String((error as Error)?.message ?? error).split("\n", 1)[0]}\n`);
    return null;
  }
}
