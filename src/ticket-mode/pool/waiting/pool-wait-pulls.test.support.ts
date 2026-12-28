/** A run that waits on a pull request, as the tests of the wait's watch build it. */
import { utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { present } from "../../../lib/present.ts";
import { createFakeCodeHost } from "../../../plugins/fakes/code-host.ts";
import { poolWorkSettled } from "../../pool-settle/pool-settled-fixture.ts";
import type { Entry } from "../../queue/queue-entries-and-outcomes.ts";
import { ticketDirectory } from "../../ticket-source/ticket-paths.ts";
import { herdrName } from "../pool.ts";
import { poolFixture } from "../pool-fixture.ts";
import type { PoolDependencies } from "../pool-seams.types.ts";
import type { PromptRefusal, TestClock, TickingPool, WaitingRunOptions, WrittenTo } from "./pool-wait-pulls.types.ts";

export const NAME = herdrName("NBF-1");
export const PANE = "w1:p1";
export const MIN = 60_000;
export const T0 = Date.UTC(2026, 9, 27, 10, 0, 0);
export const TOOLCHAIN = "a11ign/toolchain";
export const flush = () => poolWorkSettled();
export const CHANGES = { verdictAtHead: "changes-requested" } as const;

/**
 * The reason a run ended `needs-human` with, or "" for a run that ended any other way.
 *
 * @param entry the run
 * @param entry.outcome the run's outcome, when it has one
 */
export const reasonOf = ({ outcome }: Entry): string => (outcome?.kind === "needs-human" ? outcome.reason : "");

/** NBF-1 as the board holds it once its worker wrote `working` and went idle: a pool over a code host that holds toolchain#60, and the clock a test moves.
 *
 * @param options what the test sets up, all optional
 * @param options.waits what the worker declared it waits on; the pull request merged by default
 * @param options.feedback what the code host says of the pull request
 * @param options.state whether the pull request is open or merged
 * @param options.refusePrompts whether herdr refuses every prompt
 * @param options.promptAsync answers a prompt sent through the async herdr seam; the fixture answers when none is given
 */
export async function waitingRun({ waits, feedback = {}, state = "open", refusePrompts = false, promptAsync }: WaitingRunOptions = {}) {
  const board = boardOnPull({ feedback, state, refusePrompts, promptAsync });
  const run = await startedRun(board);
  await run.write({ kind: "working", reason: `waits for ${board.url}`, waitingOn: waits ?? [{ pullRequest: board.url, until: "merged" }], until: "2026-10-28T10:00:00Z" });
  return { ...run, ...passing(board, run.pool), ...readingsOf(board) };
}

/**
 * A board over a code host that holds toolchain#60, with a clock at {@link T0} that the test moves.
 * @param options what the test sets up of the pull request and of herdr
 * @param options.feedback what the code host says of the pull request
 * @param options.state whether the pull request is open or merged
 * @param options.refusePrompts whether herdr refuses every prompt
 * @param options.promptAsync answers a prompt sent through the async herdr seam
 */
function boardOnPull({ feedback, state, refusePrompts = false, promptAsync }: WaitingRunOptions) {
  const clock = testClock();
  const host = createFakeCodeHost();
  const { url } = host.seedPull(TOOLCHAIN, 60, { feedback, state });
  const refusal = promptRefusal({ on: refusePrompts });
  const made = poolFixture({ now: () => clock.ms, tickets: {} });
  return { clock, host, url, refusal, made, seams: { codeHost: host, herdr: refusing(made, refusal), ...asyncSeam(made, promptAsync) } };
}

/** A clock at {@link T0} that moves only when a test moves it. */
function testClock(): TestClock {
  const clock: TestClock = { ms: T0, advance: (ms) => { clock.ms += ms; } };
  return clock;
}

/**
 * Whether herdr refuses prompts, which a test may change, and how many it has refused.
 * @param start whether it refuses from the start
 * @param start.on true when it does
 */
function promptRefusal({ on }: Pick<PromptRefusal, "on">): PromptRefusal {
  const refusal: PromptRefusal = { on, attempts: 0, count: () => { refusal.attempts += 1; } };
  return refusal;
}

/**
 * The herdr call of `made`, refusing each prompt while `refusal` is on and counting the tries.
 * @param made the pool fixture
 * @param refusal whether prompts are refused, and how many were
 */
const refusing = (made: ReturnType<typeof poolFixture>, refusal: PromptRefusal) => (arguments_: string[]) => {
  if (refusal.on && arguments_.includes("prompt")) {
    refusal.count();
    throw new Error("herdr refused the prompt");
  }
  return made.herdr.run(arguments_);
};

/**
 * The async herdr seam of a test that answers prompts itself, and none otherwise.
 * @param made the pool fixture
 * @param promptAsync answers a prompt
 */
function asyncSeam(made: ReturnType<typeof poolFixture>, promptAsync: WaitingRunOptions["promptAsync"]): Pick<PoolDependencies, "herdrAsync"> | Record<string, never> {
  if (promptAsync === undefined) return {};
  return { herdrAsync: async (arguments_) => (arguments_.includes("prompt") ? promptAsync(arguments_) : made.herdr.run(arguments_)) };
}

/**
 * NBF-1 started and seen working, with the writer of its outcome file.
 * @param board the board over the pull request
 */
async function startedRun(board: ReturnType<typeof boardOnPull>) {
  const { made, seams } = board;
  const pool = made.restart(seams);
  await pool.tick();
  made.status.set(NAME, "working");
  await pool.tick();
  const directory = ticketDirectory(made.settings, "NBF-1");
  return { ...made, pool, write: outcomeWriter(board, { directory, pool }), dir: directory, run: () => made.entry("NBF-1") };
}

/**
 * Writes the outcome file of NBF-1 at the board's time, leaves its agent idle and runs one pass.
 * @param board the board over the pull request
 * @param board.made the pool fixture
 * @param board.clock its clock
 * @param written where the file is, and the pool that reads it
 * @param written.directory the ticket's folder
 * @param written.pool the board's pool
 */
const outcomeWriter = ({ made, clock }: ReturnType<typeof boardOnPull>, { directory, pool }: WrittenTo) => async (outcome: Record<string, unknown>) => {
  const file = join(directory, "outcome.json");
  writeFileSync(file, JSON.stringify(outcome));
  utimesSync(file, new Date(clock.ms), new Date(clock.ms));
  made.status.set(NAME, "idle");
  await pool.tick();
  await flush();
};

/**
 * The passes of `pool`, each moving the board's clock on.
 * @param board the board over the pull request
 * @param board.clock its clock
 * @param pool the board's pool
 */
function passing({ clock }: ReturnType<typeof boardOnPull>, pool: TickingPool) {
  const pass = async (ms = MIN) => { clock.advance(ms); await pool.tick(); await flush(); };
  const passes = async (count: number, ms = MIN) => { for (let i = 0; i < count; i += 1) await pass(ms); };
  return { pass, passes };
}

/**
 * What a test reads of the board's pull request, and the prompts its worker was sent.
 * @param board the board over the pull request
 * @param board.host its code host
 * @param board.url the pull request
 * @param board.refusal whether herdr refuses prompts
 * @param board.made the pool fixture
 */
function readingsOf({ host, url, refusal, made }: ReturnType<typeof boardOnPull>) {
  const prompts = () => made.herdr.calls.filter((arguments_) => arguments_.includes("prompt") && arguments_.includes(PANE)).map((arguments_) => String(arguments_.at(-1)));
  return { host, url, pull: present(host.pullAt(url), "the pull request at the url"), refusal, prompts };
}
