#!/usr/bin/env node
// @ts-check
/**
 * `atomaut ticket:plant-failure`: make one harmless systemd user unit fail, see `atomaut errors` list it, and leave nothing behind (HEY-412).
 *
 * A run may not manage the host's services, so a check that asks for a planted failure had no way to make one. This command owns the unit it makes: a oneshot under a fresh name that exits 1 the first time,
 * which systemd starts again (`Restart=on-failure`) to finish successfully, so it is not "failing now", and then keeps nothing of (`--collect`). Both runs are systemd's from the one launch, so a command that is
 * killed, even by SIGKILL, leaves nothing to clear. Where that second run has not finished 10 s after the listing is decided, the command stops that one unit and clears its failed state itself, and says
 * `NOT cleared`, with the command that clears it, only when that fails too. It takes no argument, so it cannot start anything else.
 * Exit 0 listed within a minute and finished; exit 1 planted but not listed within a minute, or its successful run did not come; exit 2 for any argument; exit 3 when it could not plant or could not read.
 */
import { randomBytes } from "node:crypto";
import { existsSync, realpathSync, rmdirSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { attempt, attemptAsync, messageOf } from "../lib/attempt.ts";
import { readBoardClients } from "../mcp/board-client.ts";
import type { BoardClient } from "../mcp/board-client.types.ts";
import { askErrors } from "../mcp/errors-tool.ts";
import type { ErrorsRead } from "./failure-alerts/errors.types.ts";
import { liveMachine, liveUnitCleaner } from "./ticket-process/machine.ts";
import type { Attempted } from "../lib/attempt.types.ts";
import type { BoardTry, Clearance, Listing, ListingVerdict, PlantDependencies, PlantedUnit, PlantResult } from "./plant-failure-command.types.ts";

export const UNIT_PREFIX = "atomaut-planted-failure-";
/** How long the errors read has to list the failure, from the plant. */
const LISTED_WITHIN_MS = 60_000;
const POLL_MS = 2_000;
/** How long before the plant the read looks: the unit's name is new, so nothing else can be in it. */
const SINCE_SLACK_MS = 5_000;
/** How long systemd is given to show its successful run once the listing is decided: it starts it 100 ms after the failure. */
const CLEAR_POLLS = 10;
const CLEAR_POLL_MS = 1_000;
/** How often the read before the plant is tried: a busy board refuses one for a moment, and giving up costs the check a try. */
const READ_TRIES = 3;
/** A oneshot has no time limit of its own. */
const UNIT_LIMIT = "TimeoutStartSec=30";
const MS_PER_SECOND = 1_000;
const USAGE = "usage: atomaut ticket:plant-failure (it takes no argument)";

const EXIT = { listed: 0, failed: 1, usage: 2, cannot: 3 } as const;

/** The command on this machine, on its arguments `argv`. */
async function runCommand(argv: readonly string[]): Promise<void> {
  const result = await main(argv, {
    machine: { ...liveMachine(), ...liveUnitCleaner() },
    board: () => readBoardClients().board,
    suffix: () => randomBytes(6).toString("hex"),
    markerDir: process.env.XDG_RUNTIME_DIR ?? "/tmp",
    isMarked: existsSync,
    removeMark: (marker) => void attempt(() => rmdirSync(marker)),
  });
  (result.refused ? process.stderr : process.stdout).write(`${result.out}\n`);
  process.exitCode = result.code;
}

/** Run the command on its arguments `argv`, with what `dependencies` reads and does. */
export async function main(argv: readonly string[], dependencies: PlantDependencies): Promise<PlantResult> {
  if (argv.length > 0) return { code: EXIT.usage, out: USAGE, refused: true };
  const unit = `${UNIT_PREFIX}${dependencies.suffix()}.service`;
  const read = await attemptAsync(() => answeringBoard(unit, dependencies));
  if (!read.ok) return cannot(`the board's errors read did not answer, so nothing was planted: ${messageOf(read.error)}`);
  return plant(read.value, unit, dependencies);
}

/** The board of `dependencies`, once its errors read for `unit` has answered in one of `tries`. THROWS what the last try said. */
async function answeringBoard(unit: string, dependencies: PlantDependencies, tries: number = READ_TRIES): Promise<BoardClient> {
  let read = await readBoardOnce(unit, dependencies);
  for (let left = tries; !read.answer.ok && left > 1; left -= 1) {
    await dependencies.machine.wait(POLL_MS);
    read = await readBoardOnce(unit, dependencies);
  }
  if (!read.answer.ok) throw read.answer.error;
  return read.board;
}

/** One try at the errors read for `unit` on the board of `dependencies`: the board, and what its read said. */
async function readBoardOnce(unit: string, dependencies: PlantDependencies): Promise<BoardTry> {
  const board = dependencies.board();
  const answer = await attemptAsync(() => errorsOf(board, unit, dependencies.machine.now()));
  return { board, answer };
}

const cannot = (why: string): PlantResult => ({ code: EXIT.cannot, out: `ticket:plant-failure: ${why}`, refused: true });

/** What the errors read of `board` holds for `unit` since just before `plantedAt`. */
const errorsOf = (board: BoardClient, unit: string, plantedAt: number): Promise<ErrorsRead> => askErrors(board, { sinceMs: plantedAt - SINCE_SLACK_MS, unit });

/** Plant `unit` on the machine of `dependencies`, wait for `board` to list it, and leave it finished or cleared whether it was listed or not. */
async function plant(board: BoardClient, unit: string, dependencies: PlantDependencies): Promise<PlantResult> {
  const plantedAt = dependencies.machine.now();
  const marker = `${dependencies.markerDir}/${unit}`;
  const planted = await attemptAsync(() => dependencies.machine.launch(unitArguments(unit, marker)));
  if (!planted.ok) return cannot(`this host has no systemd user units to plant in: ${messageOf(planted.error)}`);
  const listing = await awaitListing(board, { unit, plantedAt }, dependencies);
  return resultOf(unit, listing, await clearanceOf(unit, marker, dependencies));
}

/** The `systemd-run` arguments of `unit`, whose two runs `marker` tells apart. */
const unitArguments = (unit: string, marker: string): string[] => [`--unit=${unit}`, "--collect", "--no-block", "--description=atomaut planted failure", "--property=Type=oneshot", `--property=${UNIT_LIMIT}`,
  "--property=Restart=on-failure", "/bin/sh", "-c", failsOnce(marker)];

/** The shell script that exits 1 when `marker` is not there, leaving it, and 0 when it is, removing it. A `marker` that cannot be made succeeds, so systemd never restarts it for ever. PURE. */
export const failsOnce = (marker: string): string => `mkdir '${marker}' 2>/dev/null && exit 1; rmdir '${marker}' 2>/dev/null; exit 0`;

/** Poll the errors read of `board` until it lists what was `planted` (its `unit`, at `plantedAt`) as failed, or a minute has passed on the clock of `dependencies`. */
async function awaitListing(board: BoardClient, planted: PlantedUnit, dependencies: PlantDependencies): Promise<Listing> {
  for (;;) {
    const listing = await pollListing(board, planted, dependencies);
    if (listing !== null) return listing;
  }
}

/** One poll of the errors read of `board` for the listing of `planted`, on the clock of `dependencies`: its listing when it is decided, else null once the wait for the next poll is over. */
async function pollListing(board: BoardClient, planted: PlantedUnit, dependencies: PlantDependencies): Promise<Listing | null> {
  const answer = await attemptAsync(() => errorsOf(board, planted.unit, planted.plantedAt));
  const elapsed = dependencies.machine.now() - planted.plantedAt;
  const listing = listingWhen(answer, planted.unit, elapsed);
  if (listing !== null) return listing;
  await dependencies.machine.wait(Math.min(POLL_MS, LISTED_WITHIN_MS - elapsed));
  return null;
}

/** The listing that the errors read `answer` gives `elapsed` after the plant of `unit`, or null while it is not decided yet. PURE. */
function listingWhen(answer: Attempted<ErrorsRead>, unit: string, elapsed: number): Listing | null {
  if (answer.ok && elapsed <= LISTED_WITHIN_MS && listsFailed(answer.value, unit)) return { kind: "listed", afterMs: elapsed };
  if (elapsed < LISTED_WITHIN_MS) return null;
  return answer.ok ? { kind: "not-listed" } : { kind: "unknown", why: `the board's errors read stopped answering: ${messageOf(answer.error)}` };
}

function listsFailed({ failedUnits }: ErrorsRead, unit: string): boolean {
  return failedUnits.some((row) => row.unit === unit && row.failed > 0);
}

/** How `unit`, whose runs `marker` tells apart, ends on the machine of `dependencies`: it is cleared only where its second run does not come. */
async function clearanceOf(unit: string, marker: string, dependencies: PlantDependencies): Promise<Clearance> {
  if (await hasSecondRun(marker, dependencies)) return { kind: "finished" };
  return cleanUp(unit, marker, dependencies);
}

/** Whether the successful run has removed `marker`, after asking `dependencies` up to `polls` more times. */
async function hasSecondRun(marker: string, dependencies: PlantDependencies, polls: number = CLEAR_POLLS): Promise<boolean> {
  for (let left = polls; dependencies.isMarked(marker); left -= 1) {
    if (left === 0) return false;
    await dependencies.machine.wait(CLEAR_POLL_MS);
  }
  return true;
}

/** Stop `unit` and clear its failed state on the machine of `dependencies`. Its state after decides, since systemd refuses to reset a unit it no longer holds. `marker` goes with a cleared unit. */
async function cleanUp(unit: string, marker: string, dependencies: PlantDependencies): Promise<Clearance> {
  const stopped = await attemptAsync(() => dependencies.machine.stop(unit));
  const reset = await attemptAsync(() => dependencies.machine.resetFailed(unit));
  const state = await attemptAsync(() => dependencies.machine.activeState(unit));
  if (state.ok && state.value === "inactive") {
    dependencies.removeMark(marker);
    return { kind: "cleared" };
  }
  const refused = [stopped, reset, state].flatMap((step) => (step.ok ? [] : [messageOf(step.error)]));
  return { kind: "stuck", why: [...(state.ok ? [`the unit is ${state.value}`] : []), ...refused].join("; ") };
}

/** What is printed and exited with for `unit`, its `listing` and its `clearance`. PURE. */
function resultOf(unit: string, listing: Listing, clearance: Clearance): PlantResult {
  const { code, said } = verdictOf(listing);
  const exit = clearance.kind === "finished" ? code : EXIT.failed;
  return { code: exit, out: [`planted ${unit}`, said, clearanceLine(unit, clearance)].join("\n"), ...(exit === EXIT.listed ? {} : { refused: true }) };
}

/** The line that says how `unit` ended, from its `clearance`. PURE. */
function clearanceLine(unit: string, clearance: Clearance): string {
  if (clearance.kind === "finished") return "cleared: the unit has since finished successfully";
  const late = `its successful run did not come within ${(CLEAR_POLLS * CLEAR_POLL_MS) / MS_PER_SECOND} s`;
  if (clearance.kind === "cleared") return `${late}, so the command cleared the unit: it is stopped, and no failed unit of that name is left`;
  return `NOT cleared: ${late}, and clearing ${unit} failed (${clearance.why}). Clear it with: systemctl --user stop ${unit}; systemctl --user reset-failed ${unit}`;
}

/** The exit code and the line that `listing` earns. PURE. */
function verdictOf(listing: Listing): ListingVerdict {
  if (listing.kind === "listed") return { code: EXIT.listed, said: `listed as failed after ${Math.round(listing.afterMs / MS_PER_SECOND)} s` };
  if (listing.kind === "not-listed") return { code: EXIT.failed, said: "not listed as failed within a minute" };
  return { code: EXIT.cannot, said: listing.why };
}

if (import.meta.url === pathToFileURL(process.argv[1] ? realpathSync(process.argv[1]) : "").href) await runCommand(process.argv.slice(2));
