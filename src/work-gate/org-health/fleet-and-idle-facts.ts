/**
 * The fleet's captures from its ledger, the rows waiting on the fleet, the engineer seats, and the idle and shelved-circle facts over the gate's own offer.
 */
import { REPO_CHECKOUT } from "../reads.ts";
import { HOUR_MS, labelsOf } from "../vocabulary.ts";
import { fleetBatchRows } from "../causes/rows-fleet-batch.ts";
import { partitionUnclaimed } from "../causes/rows-claims.ts";
import { familyNumber } from "../../pulls/arm-pr-program.ts";
import { idleWithOpenRowsReading } from "../../idle-with-open-rows.ts";
import { roleBriefPath } from "../../project/project-roles.ts";
import { SESSION_PREFIX } from "../../project/project-vocabulary.ts";
import { FLEET_IDLE_HOURS } from "../../org-health/thresholds.ts";
import { shelvedCircles } from "../../org-health/board-truth-and-access-readings.ts";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { FleetCaptureReadOptions, FleetCaptures, FleetWaiting, IdleFactInput, LedgerWorker, ShelvedCircleInput, ShelvingInput } from "./fleet-and-idle-facts.types.ts";

/**
 * #2980: WHAT THE FLEET CAPTURED IN THE LAST `FLEET_IDLE_HOURS`, read from the ledger `fleet-watch.mjs` keeps (#2979), as
 * `{ captures24h, lastCaptureAt }`.
 *
 * READ HERE, NOT IMPORTED: `readCaptureTimes` lives in `packages/control`, and `agent-org-outward-edges.test.ts` (#2658) forbids the
 * tool importing the product tree. The ledger's field names are therefore a contract between two files, and
 * `org-health-fleet-wiring.test.ts` runs both over the same ledger so a rename on either side is red.
 *
 * THREE ANSWERS, AND THE TWO NON-VALUES ARE NOT THE SAME. `null` is a stated unknown: the file is missing or corrupt (one bad worker
 * entry makes the whole file null, as in the writer, because an empty ledger would answer "zero captures", a claim about the fleet nobody
 * read). `undefined` is NO READING: the ledger is YOUNGER than the window and holds no capture, and a zero from a ledger started a
 * minute ago is not a day of idleness -- but it is not a fault either, and `orgHealthReadings` reads an omitted fleet as silent, so
 * the first day does not log an UNKNOWN every tick for `repeating-lines.ts` to offer at 30 ticks (`copiesToCompare`'s reason). A capture
 * inside a young ledger is still a capture.
 * @param input the clock, the ledger's path and its reader
 * @param input.now the tick's clock, in epoch milliseconds
 * @param input.path the capture ledger's file
 * @param input.read reads the file's text
 */
// eslint-disable-next-line clean-code/ts-no-null-and-undefined -- the ledger is a JSON file on disk: null when it is unreadable or malformed (the catch at line 41, and capturesOf at line 125), undefined when it is young with no captures (captureCountOf at line 136)
export function readFleetCaptures({ now, path = join(REPO_CHECKOUT, FLEET_CAPTURES_LEDGER), read = readFileSync }: FleetCaptureReadOptions): FleetCaptures | null | undefined {
  try {
    return capturesOf(read(path, "utf8"), now);
  } catch {
    return null;
  }
}

/** Where the fleet watch writes the capture ledger (#2979), under the project checkout: `packages/control/src/fleet-watch.mjs`'s `DEFAULT_CAPTURES_STATE_PATH`. */
export const FLEET_CAPTURES_LEDGER = "runs/fleet-captures-state.json";

/**
 * #2980: WHAT WAITS FOR THE FLEET, for `fleetIdleReading`: the open `fleet-gated` rows nothing else stops -- `fleetBatchRows`' own
 * selection, so this and `fleet-batch-due` cannot disagree about which rows are waiting. `openRows` is the RAW read, `null` for a
 * refusal, and that is `null` here: an empty list would read as "nobody is waiting".
 *
 * #3007: `labJobs` IS THE LAB JOBS DISPATCHED AND NOT YET ENDED (`dispatchedLabJobsOrSay`), `null` for a refused read. It was always `[]` while
 * the gate read only the jobs that ENDED, so a fleet idle with only a lab job waiting never tripped. A refused job read is not "no
 * jobs": with rows waiting the answer is still known (they trip alone, and the jobs are not claimed empty), and with none it is `null`,
 * unknown. OMITTED is `[]`, the one-argument form the row-only callers use.
 */
export function fleetWaitingFacts(openRows: any[] | null, labJobs: string[] | null = []): FleetWaiting | null {
  if (openRows === null) return null;
  const rows = fleetBatchRows(openRows).map((row) => Number(row.number));
  return labJobs === null && rows.length === 0 ? null : { rows, labJobs: labJobs ?? [] };
}

/**
 * The gate's own B4 / branch shelving list, `number -> reason`: what `partitionUnclaimed` withholds from the ready rows this tick. Read once per tick and shared by the idle reading (#3943) and the circle reading (#4401).
 * The list is read once per tick, because `partitionUnclaimed` reads each ready row's Region from the tree.
 * @param input the ready rows, pull requests, row branches and open rows
 * @param input.readyRows the Ready rows
 * @param input.prFiles the files each pull request changes
 * @param input.rowBranches the branch of each row
 * @param input.openRows the open rows
 */
export function shelvingListOf({ readyRows, prFiles = [], rowBranches, openRows }: ShelvingInput): Map<number, string> {
  return new Map(partitionUnclaimed(readyRows, prFiles, { rowBranches: rowBranches ?? undefined, openRows }).blocked.map((b) => [b.number, b.reason]));
}

/**
 * #3943: THE IDLE READING over the rows and the gate's own offer, both already in hand. A tick whose pull-request or Ready read was refused cannot say which
 * rows the gate shelves, so it says UNREAD (`shelved` is `null`): every ready row would otherwise read as `READY_UNOFFERED`, a false defect.
 * @param input the open rows, pull requests, ready rows, shelving list and clock
 * @param input.openRowsRead the open rows, `null` when refused
 * @param input.prsRead the open pull requests, `null` when refused
 * @param input.readyRead the Ready rows, `null` when refused
 * @param input.shelved the gate's shelving list, `null` when it could not be read
 * @param input.now the tick's clock, in epoch milliseconds
 */
export function idleFact({ openRowsRead, prsRead, readyRead, shelved, now }: IdleFactInput) {
  if (openRowsRead === null) return idleWithOpenRowsReading({ now, engineers: null, openRows: null });
  if (prsRead === null || readyRead === null || shelved === null) return { kind: "unread" as const, why: "the gate's own offer could not be read, so which ready rows it withholds is not known" };
  return idleWithOpenRowsReading({ now, engineers: engineerSeats(openRowsRead), openRows: openRowsRead, shelved });
}

/**
 * #3943: THE ENGINEER SEATS: the standing roles `sessions.json` marks `engineer` and every spawned `worker-<n>` a row names (a spawned seat exists only while it
 * holds one, so the rows are where it is read from). `null` is a roster that could not be read, which is unknown and never "no engineer".
 * @param openRows the open rows, whose spawned seats are named
 * @param path the roster file, by default the `sessions.json` of the role briefs
 */
export function engineerSeats(openRows: any[], path: string = roleBriefPath("sessions.json").absolute): string[] | null {
  try {
    return rosterSeats(readFileSync(path, "utf8"), openRows);
  } catch {
    return null;
  }
}

/**
 * #4401: THE CIRCLE READING over the same shelving list, the open pull requests of every declared repository (`keyedPrsRead` is the others', tagged `repo`) and the open rows. `null` is a refused read of any of them: unknown, never clear.
 * A keyed pull request carries no check rollup here, so it is read as red only if it is held or parked too.
 * @param input the open rows, pull requests and shelving list
 * @param input.openRowsRead the open rows, `null` when refused
 * @param input.prsRead the open pull requests, `null` when refused
 * @param input.keyedPrsRead the open pull requests of the other declared repositories
 * @param input.shelved the gate's shelving list, `null` when unknown
 */
export function shelvedCircleFact({ openRowsRead, prsRead, keyedPrsRead, shelved }: ShelvedCircleInput) {
  if (openRowsRead === null || prsRead === null || shelved === null) return null;
  return shelvedCircles({ shelved, prs: [...prsRead, ...keyedPrsRead], rows: openRowsRead });
}

type RosterRows = Parameters<typeof engineerSeats>[0];

// eslint-disable-next-line clean-code/ts-no-null-and-undefined -- the ledger is a JSON file on disk: null when it is malformed (line 125), undefined when captureCountOf finds it young with no captures (line 136)
function capturesOf(text: string, now: number): FleetCaptures | null | undefined {
  const ledger = JSON.parse(text);
  const workers = ledger?.workers;
  const isMalformedLedger = !Number.isFinite(ledger?.since) || !workers || typeof workers !== "object" || Array.isArray(workers)
    || !Object.values(workers).every(isLedgerWorker);
  if (isMalformedLedger) return null;
  return captureCountOf(ledger.since, Object.values(workers) as LedgerWorker[], now);
}

const isLedgerWorker = (worker: any) => Boolean(worker) && Array.isArray(worker.rises)
  && (worker.lastRoseAt === null || Number.isFinite(worker.lastRoseAt))
  && worker.rises.every((rise: any) => Boolean(rise) && Number.isFinite(rise.at) && Number.isFinite(rise.by));

function captureCountOf(since: number, all: LedgerWorker[], now: number): FleetCaptures | undefined {
  const windowMs = FLEET_IDLE_HOURS * HOUR_MS;
  const captures24h = all.flatMap((w) => w.rises).filter((rise) => now - rise.at < windowMs).reduce((sum, rise) => sum + rise.by, 0);
  if (captures24h === 0 && now - since < windowMs) return undefined;
  const rose = all.flatMap((w) => (w.lastRoseAt === null ? [] : [w.lastRoseAt]));
  return { captures24h, lastCaptureAt: rose.length > 0 ? Math.max(...rose) : null };
}

function rosterSeats(text: string, openRows: RosterRows): string[] {
  const { live } = JSON.parse(text);
  const standing = live.filter((s: any) => s.role === "engineer" && s.family === undefined).map((s: any) => s.name);
  const spawned = openRows.flatMap((row) => labelsOf(row).filter((label) => label.startsWith(SESSION_PREFIX)).map((label) => label.slice(SESSION_PREFIX.length)))
    .filter((name) => familyNumber(name) !== null);
  return [...new Set([...standing, ...spawned])];
}
