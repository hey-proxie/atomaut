// @ts-check
/**
 * How open checks stand: a row's age, which are the org's to settle and which have stood too long (A11-302), and the audit of a file of them.
 */
import { escalationItem } from "../../decisions/escalation.ts";
import type { CheckRecord, ChecksFile } from "../check-record.types.ts";
import type { CheckAudit, OrgCounts } from "../checks.types.ts";
import { windowEnd } from "../observe/watch-model.ts";

const MINUTE_MS = 60_000;

const HOUR_MS = 60 * MINUTE_MS;

const DAY_MS = 24 * HOUR_MS;

/**
 * How old a row is, in its largest whole unit: "12 min", "5 h", "3 d". PURE.
 * @param listedAt when the check was listed
 * @param now the time the age is read at
 */
export function ageOf(listedAt: number, now: number): string {
  const ms = Math.max(0, now - listedAt);
  if (ms >= DAY_MS) return `${Math.floor(ms / DAY_MS)} d`;
  return ms >= HOUR_MS ? `${Math.floor(ms / HOUR_MS)} h` : `${Math.floor(ms / MINUTE_MS)} min`;
}

/** How long an open check of the org's may stand before the pool bar counts it (A11-302). */
export const ORG_STALE_MS = 3 * DAY_MS;

/**
 * Whether an open check is the org's to settle: any check that does not wait on the person for an item of the escalation list. That includes a record still on the retired `session` runner, and a `person` record naming no
 * item, which the one-time migration rewrites. PURE.
 * @param check a check record, as the file holds it
 */
export const isOrgCheck = (check: CheckRecord): boolean => check.runner !== "person" || escalationItem(check.escalation) === undefined;

/**
 * Whether an open check still has the runner an older record had: the retired `session`, or a `person` that names no item of the escalation list. The one-time migration rewrites it. PURE.
 * @param check a check record, as the file holds it
 */
export const isUnmigrated = (check: CheckRecord): boolean => check.state === "open" && check.migrated === undefined && (check.runner === "session" || (check.runner === "person" && escalationItem(check.escalation) === undefined));

/**
 * When an org check's clock started: its listing, or the migration that gave it a runner, whichever is later. PURE.
 * @param check a check record, as the file holds it
 */
const orgSince = (check: CheckRecord): number => Math.max(check.listedAt, check.migrated?.at ?? 0);

/**
 * Whether `now` is inside a check's window: the board watches it and its window is not closed, or an agent's check is scheduled for a due time that has not come. PURE.
 * @param check a check record, as the file holds it
 * @param now the time it is read at
 */
const isInsideWindow = (check: CheckRecord, now: number): boolean =>
  (check.observe !== undefined && check.runner === "board" && windowEnd(check.observe) > now) || (check.runner === "agent" && check.dueAt !== undefined && check.dueAt > now);

/**
 * Whether a check cannot run on this host, or needs work first, and the ticket for that is filed: it waits on that ticket, which no sweep can hurry, so the pool bar does not count it stale. PURE.
 * @param check a check record, as the file holds it
 */
const isAwaitingFiledTicket = (check: CheckRecord): boolean => typeof check.needs?.request === "string" || (check.runner === "ticket" && check.work?.request !== undefined);

/**
 * The open org checks older than {@link ORG_STALE_MS} and not inside their watched window, which the pool bar counts. PURE.
 * @param file the checks on record
 * @param now the time the staleness is read at
 */
export const staleOrgChecks = (file: ChecksFile, now: number): CheckRecord[] =>
  Object.values(file.checks).filter((check) => check.state === "open" && isOrgCheck(check) && now - orgSince(check) > ORG_STALE_MS && !isInsideWindow(check, now) && !isAwaitingFiledTicket(check));

/**
 * How many org checks are open, and how many of them the pool bar counts as stale. PURE.
 * @param file the checks on record
 * @param now the time the counts are read at
 */
export const orgCounts = (file: ChecksFile, now: number): OrgCounts =>
  ({ open: Object.values(file.checks).filter((check) => check.state === "open" && isOrgCheck(check)).length, stale: staleOrgChecks(file, now).length });

/**
 * The audit of a file of checks at `now`. It holds when every open check has a runner of the org's (or the person's, on an item of the list) and none of the org's is overdue. PURE.
 * @param file the checks on record
 * @param now the time of the audit
 */
export function auditChecks(file: ChecksFile, now: number): CheckAudit {
  const unmigrated = Object.values(file.checks).filter(isUnmigrated).map(({ id }) => id);
  const stale = staleOrgChecks(file, now).map(({ id }) => id);
  return { ok: unmigrated.length === 0 && stale.length === 0, unmigrated, stale };
}
