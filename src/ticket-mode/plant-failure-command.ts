#!/usr/bin/env node
// @ts-check
/**
 * `atomaut ticket:plant-failure`: make one harmless systemd user unit fail, see `atomaut errors` list it, and leave nothing behind (HEY-412).
 *
 * A run may not manage the host's services, so a check that asks for a planted failure had no way to make one. This command owns the unit it makes: a oneshot under a fresh name that exits 1, which systemd
 * keeps nothing of (`--collect`), then the same name run once more, successfully, so it is not "failing now". It takes no argument, so it cannot start anything else.
 * Exit 0 listed within a minute and cleared; exit 1 planted but not listed within a minute, or listed and not cleared; exit 2 for any argument; exit 3 when it could not plant, could not read, or was stopped before it knew.
 */
import { randomBytes } from "node:crypto";
import { realpathSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { attemptAsync, messageOf } from "../lib/attempt.ts";
import { type BoardClient, readBoardClients } from "../mcp/board-client.ts";
import { askErrors } from "../mcp/errors-tool.ts";
import type { ErrorsRead } from "./failure-alerts/errors.ts";
import { liveMachine, type ProcessMachine } from "./ticket-process/machine.ts";

export const UNIT_PREFIX = "atomaut-planted-failure-";
/** How long the errors read has to list the failure, from the plant. */
const LISTED_WITHIN_MS = 60_000;
const POLL_MS = 2_000;
/** How long before the plant the read looks: the unit's name is new, so nothing else can be in it. */
const SINCE_SLACK_MS = 5_000;
/** How often the successful run is tried: systemd may still hold the failed unit for a moment. */
const CLEAR_TRIES = 5;
const CLEAR_RETRY_MS = 1_000;
/** How often the read before the plant is tried: a busy board refuses one for a moment, and giving up costs the check a try. */
const READ_TRIES = 3;
/** A oneshot has no time limit of its own. */
const UNIT_LIMIT = "TimeoutStartSec=30";
const MS_PER_SECOND = 1_000;
const USAGE = "usage: atomaut ticket:plant-failure (it takes no argument)";
const SIGNALS = ["SIGINT", "SIGTERM", "SIGHUP"] as const;

const EXIT = { listed: 0, failed: 1, usage: 2, cannot: 3 } as const;

/** What the command reads and does: the machine's systemd and clock, the board's errors read, the new unit's suffix, and whether it was asked to stop. */
export type PlantDeps = Readonly<{
  machine: Pick<ProcessMachine, "launch" | "now" | "wait">;
  board: () => BoardClient;
  suffix: () => string;
  isInterrupted: () => boolean;
}>;

/** The command's exit code, and what it prints: on stderr when it could not do its job (`refused`), else on stdout. */
export type PlantResult = Readonly<{ code: number; out: string; refused?: true }>;

/** What the wait for the listing came to: listed after so long, not listed, or not known because the read stopped answering or the command was stopped. */
type Listing = Readonly<{ kind: "listed"; afterMs: number } | { kind: "not-listed" } | { kind: "unknown"; why: string }>;

/** The command on this machine, on its arguments `argv`. A signal ends the wait, not the clearing run. */
async function runCommand(argv: readonly string[]): Promise<void> {
  let interrupted = false;
  for (const signal of SIGNALS) process.on(signal, () => { interrupted = true; });
  const result = await main(argv, { machine: liveMachine(), board: () => readBoardClients().board, suffix: () => randomBytes(6).toString("hex"), isInterrupted: () => interrupted });
  (result.refused ? process.stderr : process.stdout).write(`${result.out}\n`);
  process.exitCode = result.code;
}

/** Run the command on its arguments `argv`, with what `deps` reads and does. */
export async function main(argv: readonly string[], deps: PlantDeps): Promise<PlantResult> {
  if (argv.length > 0) return { code: EXIT.usage, out: USAGE, refused: true };
  const unit = `${UNIT_PREFIX}${deps.suffix()}.service`;
  const read = await attemptAsync(() => answeringBoard(unit, deps));
  if (!read.ok) return cannot(`the board's errors read did not answer, so nothing was planted: ${messageOf(read.error)}`);
  return plant(read.value, unit, deps);
}

/** The board of `deps`, once its errors read for `unit` has answered in one of `tries`. THROWS what the last try said. */
async function answeringBoard(unit: string, deps: PlantDeps, tries: number = READ_TRIES): Promise<BoardClient> {
  const board = deps.board();
  const answer = await attemptAsync(() => errorsOf(board, unit, deps.machine.now()));
  if (answer.ok) return board;
  if (tries <= 1) throw answer.error;
  await deps.machine.wait(POLL_MS);
  return answeringBoard(unit, deps, tries - 1);
}

const cannot = (why: string): PlantResult => ({ code: EXIT.cannot, out: `ticket:plant-failure: ${why}`, refused: true });

/** What the errors read of `board` holds for `unit` since just before `plantedAt`. */
const errorsOf = (board: BoardClient, unit: string, plantedAt: number): Promise<ErrorsRead> => askErrors(board, { sinceMs: plantedAt - SINCE_SLACK_MS, unit });

/** Plant `unit` on the machine of `deps`, wait for `board` to list it, and clear it whether it did or not. */
async function plant(board: BoardClient, unit: string, deps: PlantDeps): Promise<PlantResult> {
  const plantedAt = deps.machine.now();
  const planted = await attemptAsync(() => deps.machine.launch([...unitArgs(unit), "--no-block", "/bin/false"]));
  if (!planted.ok) return cannot(`this host has no systemd user units to plant in: ${messageOf(planted.error)}`);
  const listing = await awaitListing(board, { unit, plantedAt }, deps);
  const notCleared = await clear(unit, deps.machine);
  return resultOf(unit, listing, notCleared);
}

/** The `systemd-run` arguments of both runs of `unit`. */
const unitArgs = (unit: string): string[] => [`--unit=${unit}`, "--collect", "--description=atomaut planted failure", "--property=Type=oneshot", `--property=${UNIT_LIMIT}`];

/** Poll the errors read of `board` until it lists what was `planted` (its `unit`, at `plantedAt`) as failed, a minute has passed, or `deps` says the command is asked to stop. */
async function awaitListing(board: BoardClient, planted: Readonly<{ unit: string; plantedAt: number }>, deps: PlantDeps): Promise<Listing> {
  const { unit, plantedAt } = planted;
  const answer = await attemptAsync(() => errorsOf(board, unit, plantedAt));
  const elapsed = deps.machine.now() - plantedAt;
  if (answer.ok && elapsed <= LISTED_WITHIN_MS && listsFailed(answer.value, unit)) return { kind: "listed", afterMs: elapsed };
  if (deps.isInterrupted()) return { kind: "unknown", why: "the command was stopped before the failure was listed" };
  if (elapsed >= LISTED_WITHIN_MS) return answer.ok ? { kind: "not-listed" } : { kind: "unknown", why: `the board's errors read stopped answering: ${messageOf(answer.error)}` };
  await deps.machine.wait(Math.min(POLL_MS, LISTED_WITHIN_MS - elapsed));
  return awaitListing(board, planted, deps);
}

const listsFailed = ({ failedUnits }: ErrorsRead, unit: string): boolean => failedUnits.some((row) => row.unit === unit && row.failed > 0);

/** Run `unit` once more on `machine`, successfully: null when it finished, else why it did not after `tries` tries. */
async function clear(unit: string, machine: PlantDeps["machine"], tries: number = CLEAR_TRIES): Promise<string | null> {
  const cleared = await attemptAsync(() => machine.launch([...unitArgs(unit), "/bin/true"]));
  if (cleared.ok) return null;
  if (tries <= 1) return messageOf(cleared.error);
  await machine.wait(CLEAR_RETRY_MS);
  return clear(unit, machine, tries - 1);
}

/** What is printed and exited with for `unit`, its `listing`, and why it was `notCleared`, or null when it was. PURE. */
function resultOf(unit: string, listing: Listing, notCleared: string | null): PlantResult {
  const { code, said } = verdictOf(listing);
  const cleanup = notCleared === null
    ? "cleared: the unit has since finished successfully"
    : `NOT cleared, so it may still show as failing: the successful run did not finish: ${notCleared}`;
  const exit = code === EXIT.listed && notCleared !== null ? EXIT.failed : code;
  return { code: exit, out: [`planted ${unit}`, said, cleanup].join("\n"), ...(exit === EXIT.listed ? {} : { refused: true }) };
}

/** The exit code and the line that `listing` earns. PURE. */
function verdictOf(listing: Listing): Readonly<{ code: number; said: string }> {
  if (listing.kind === "listed") return { code: EXIT.listed, said: `listed as failed after ${Math.round(listing.afterMs / MS_PER_SECOND)} s` };
  if (listing.kind === "not-listed") return { code: EXIT.failed, said: "not listed as failed within a minute" };
  return { code: EXIT.cannot, said: listing.why };
}

if (import.meta.url === pathToFileURL(process.argv[1] ? realpathSync(process.argv[1]) : "").href) await runCommand(process.argv.slice(2));
