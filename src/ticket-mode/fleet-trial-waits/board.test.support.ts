/** A board whose fleet client is a stand-in `fleet` script (HEY-558). */
import { utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import { herdrName } from "../pool/pool.ts";
import { poolFixture } from "../pool/pool-fixture.ts";
import { poolWorkSettled } from "../pool-settle/pool-settled-fixture.ts";
import { ticketDirectory } from "../ticket-source/ticket-paths.ts";
import { fleetTrialVia } from "./call.ts";
import { stubClient } from "./client.test.support.ts";
import type { FleetTrial } from "./index.types.ts";
import type { Board, BoardOptions, HerdrRun, Refusing, Rig } from "./sync.e2e.types.ts";

const HALF_MINUTE = 30_000;
const T0 = Date.UTC(2026, 11, 28, 14, 0, 0);
export const HOLDER = "NBF-3";
export const TEXT = `a11y-worker-10, on your trial (${HOLDER}), has been idle (42 min), and NBF-1 waits for a box. To keep it: fleet trial keep a11y-worker-10 --label ${HOLDER} --for 1h --reason "<why you need it>"`;
export const ASK = { id: "ta-1a2b3c4d", holder: HOLDER, box: "a11y-worker-10", toldAt: null, text: TEXT };
export const NOTICE_TEXT = `Idle on your trial (${HOLDER}): a11y-worker-10 (42 min). Job fj-1 (NBF-1) is queued and has no box it can use. Nothing is put back unless you do it.`;
export const NOTICE = { id: "tn-5e6f7a8b", holder: HOLDER, toldAt: null, text: NOTICE_TEXT };

/**
 * The runs of `waits` wrote `working` declaring a box wait and went idle, and {@link HOLDER} is at work (or parked). One pass has registered the waits.
 * @param options what the test sets up
 */
export async function boardOf(options: BoardOptions): Promise<Board> {
  const rig = rigOf(options);
  await startRuns(rig, options);
  await declareWaits(rig, options);
  return boardOver(rig);
}

/** The pool over a stand-in client, a herdr that can refuse prompts, and a clock the test moves, as `options` says. */
function rigOf(options: BoardOptions): Rig {
  const { waits, client } = options;
  const stub = stubFor(options);
  const clock = { at: T0 };
  const herdr: Refusing = { refusing: false };
  const made = poolFixture({ keys: [...new Set([...Object.keys(waits), "NBF-2", HOLDER])], now: () => clock.at });
  const run = refusablePrompts(herdr, made);
  const fleetTrial = noticesBy(options, fleetTrialVia({ command: [client ?? stub.script] }));
  const pool = made.restart({ codeHost: createFakeCodeHost(), herdr: run, fleetTrial, waitSeams: { fleetLeases: async () => stub.leases(), fleetJobStatus: async () => "{}" } });
  return { stub, clock, herdr, made, pool };
}

/** A stand-in client that lists the asks of `asks`, and knows no `trial notices` when `withoutNotices` says so. */
function stubFor({ asks = [], withoutNotices = false }: BoardOptions): Rig["stub"] {
  const stub = stubClient();
  if (withoutNotices) stub.set("no-notices");
  stub.asks(asks);
  return stub;
}

/** `client`, whose notices call is answered with none in this process unless `realNotices` asks for the program: a board makes it every minute, and a test file may start only so many programs. */
function noticesBy({ realNotices = false }: BoardOptions, client: FleetTrial): FleetTrial {
  if (realNotices) return client;
  return async (trialArguments) => (trialArguments[0] === "notices" ? '{"asks":[],"unread":null}' : client(trialArguments));
}

/** The herdr of `made`, which refuses a prompt while `herdr` says so. */
function refusablePrompts(herdr: Refusing, made: Rig["made"]): HerdrRun {
  return (arguments_) => {
    if (herdr.refusing && arguments_.includes("prompt")) throw new Error("the pane is busy");
    return made.herdr.run(arguments_);
  };
}

/** Starts every run of `rig`, and parks the holder when `options` says so. */
async function startRuns(rig: Rig, options: BoardOptions): Promise<void> {
  const { made, pool } = rig;
  const { parked = false } = options;
  await pool.tick();
  setStatus(rig, "working", made.store.get().entries.map((entry) => entry.ticket.key));
  await pool.tick();
  if (parked) park(rig);
  await pool.tick();
  await poolWorkSettled();
}

/** The holder of `rig` asks for a person and goes idle. */
function park(rig: Rig): void {
  writeOutcome(rig, HOLDER, { kind: "needs-human", reason: "a key is needed", escalation: "access" });
  setStatus(rig, "idle", [HOLDER]);
}

/** Each waiter of `rig` declares its wait and goes idle, then one pass runs with what `options` breaks. */
async function declareWaits(rig: Rig, options: BoardOptions): Promise<void> {
  const { waits, refused = false, broken, settle = true } = options;
  const { herdr } = rig;
  herdr.refusing = refused;
  if (broken !== undefined) rig.stub.set(broken);
  for (const [key, boxes] of Object.entries(waits)) declare(rig, key, boxes);
  setStatus(rig, "idle", Object.keys(waits));
  await rig.pool.tick();
  if (settle) await poolWorkSettled();
}

function boardOver(rig: Rig): Board {
  const { stub, clock, herdr, made, pool } = rig;
  const prompts = (key: string) => made.herdr.calls.filter((call) => call.includes("prompt") && call.includes(made.entry(key).pane ?? "no pane")).map((call) => String(call.at(-1)));
  const advance = (ms: number) => { clock.at += ms; };
  const pass = async () => { advance(HALF_MINUTE); await pool.tick(); await poolWorkSettled(); };
  const passes = async (count: number) => {
    for (let index = 0; index < count; index += 1) await pass();
  };
  const told = (key: string) => prompts(key).filter((text) => text.includes("on your trial"));
  const acceptPrompts = () => { herdr.refusing = false; };
  return { stub, acceptPrompts, calls: stub.calls, prompts, told, pass, passes, advance, tick: pool.tick, waitFor: (key, boxes) => declare(rig, key, boxes) };
}

function declare(rig: Rig, key: string, boxes: number | readonly string[]): void {
  writeOutcome(rig, key, { kind: "working", reason: "waiting for boxes", waitingOn: [{ fleetBoxes: boxes }] });
}

function writeOutcome({ made, clock }: Rig, key: string, outcome: object): void {
  const file = join(ticketDirectory(made.settings, key), "outcome.json");
  writeFileSync(file, JSON.stringify(outcome));
  utimesSync(file, new Date(clock.at), new Date(clock.at));
}

function setStatus({ made }: Rig, status: string, keys: readonly string[]): void {
  for (const key of keys) made.status.set(herdrName(key), status);
}
