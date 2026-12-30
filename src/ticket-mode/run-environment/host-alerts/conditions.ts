// @ts-check
/** Which alerts the last reading, the held Claude login and the exposure's last check raise, and what each says. */

import { loginSentence } from "../../claude-account/claude-login.ts";
import type { PoolContext } from "../../pool/pool-context.types.ts";
import type { HostReading, TemporaryWriter } from "../host-alerts.types.ts";
import type { Condition } from "./conditions.types.ts";

/** The most entries `/tmp` may hold before the board says so: the chairman's limit (A11-279). */
export const TMP_ENTRY_LIMIT = 1000;

/**
 * The janitor that clears `/tmp`, named in the alert so a person reads which job to look at (A11-348): the units `host/tmp-prune.*.in` ship, under the project's unit prefix, so the name is one the
 * host has (HEY-35), `prefix` being that one. The service's user journal holds the `tmp-entries:` count of every run. A project that declares no units has no such job, and nothing is said of one.
 */
const pruningJobSentence = (prefix: string | undefined): string => (prefix === undefined ? ""
  : ` ${prefix}tmp-prune.timer removes the entries of the agent user that nothing has written for 24 hours and no running process holds; if the count stays up, read \`journalctl --user -u ${prefix}tmp-prune.service\`.`);

const SERVICE_NAME: Readonly<Record<string, string>> = { ui: "board", terminal: "terminal" };

/** The alerts the last `reading` raises, the pruning job named under `unitPrefix`. PURE. */
export function readingConditions(reading: HostReading, unitPrefix: string | undefined): readonly Condition[] {
  const { tmpEntries, tmpWriters, softLockupAt, hangSettings, projectCheckouts } = reading;
  return [
    ...(tmpEntries !== null && tmpEntries > TMP_ENTRY_LIMIT ? [{ id: "tmp-entries", sentence: `/tmp holds ${tmpEntries.toLocaleString("en-US")} entries, over the ${TMP_ENTRY_LIMIT.toLocaleString("en-US")} it should stay under. Listing a directory that size stalled the host's kernel on 2026-10-25.${pruningJobSentence(unitPrefix)}${writersSentence(tmpWriters)}` }] : []),
    ...(softLockupAt === null ? [] : [{ id: "soft-lockup", at: softLockupAt, sentence: "The kernel logged a soft lockup this boot (a CPU stuck in the kernel for seconds). The host is not rebooted for one: look at the kernel log (journalctl -k -b --grep 'soft lockup')." }]),
    ...(hangSettings === null ? [] : [{ id: "hang-settings", sentence: hangSettings }]),
    ...(projectCheckouts === null ? [] : projectCheckouts).map(({ id, sentence }) => ({ id: `project-checkout:${id}`, sentence })),
  ];
}

/** What the alert says of who is writing to `/tmp`: the prefixes of the last hour's entries, or that there are none (then what is there is old, and the sweep is what clears it). Nothing when the writers were not read. PURE.
 * @param writers the prefixes of the last hour's entries, or null when they were not read
 */
function writersSentence(writers: readonly TemporaryWriter[] | null): string {
  if (writers === null) return "";
  if (writers.length === 0) return " Nothing in it was modified in the last hour: it is all old.";
  return ` Entries modified in the last hour start with ${writers.map(({ prefix, count }) => `${prefix} (${count.toLocaleString("en-US")})`).join(", ")}.`;
}

/**
 * The alert the expired Claude login of the host raises in the pool `ctx` (HEY-120): the ticket's own sentence, from when the board first held on it, which goes when the hold does. PURE.
 * @param context the pool whose held login is read
 */
export function loginConditions(context: PoolContext): readonly Condition[] {
  const hold = context.store.get().claudeLogin;
  return hold === undefined ? [] : [{ id: "claude-login", at: hold.since, sentence: loginSentence(hold.host) }];
}

/**
 * The alerts the exposure's last check raises: a serve that is not in place and could not be put back, and a port another entry holds, which the board leaves alone. Each is the service's and clears when its serve is present. It reads the exposure the tick already holds, so a serve that comes back clears its alert in the same pass. PURE.
 * @param context the pool's context
 */
export function serveConditions(context: PoolContext): readonly Condition[] {
  return context.exposure.checks.flatMap((check) => {
    const where = `${SERVICE_NAME[check.service] ?? check.service} serve${check.port === null ? "" : ` on port ${check.port}`}`;
    if (check.state === "refused") return { id: `serve:${check.service}`, sentence: `The ${where} is not in place, and the board could not put it back: ${check.why}. Terminal links stop working until it is.` };
    if (check.state === "foreign") return { id: `serve:${check.service}`, sentence: `The ${where} is held by another entry, which the board leaves alone: ${check.why}.` };
    return [];
  });
}
