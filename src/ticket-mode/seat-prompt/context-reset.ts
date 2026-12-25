/**
 * Clearing or compacting a session's context before its order: `/clear` or `/compact`, the settle that follows, and the choice between them.
 *
 * @module
 */

import { herdrAgentName, herdrReason, ORG_SESSION } from "../../agents/herdr-agents.ts";
import type { SessionOption } from "../../agents/herdr-agents.types.ts";
import { CONTEXT_ACTION, keepsContext, overThreshold, recentOrderAction } from "./context-window.ts";
import { sessionsFile } from "./handoff-queue.ts";
import { NO_CLOCK, type OrderClock } from "./order-clock.ts";

/** How long to wait for a busy agent to reach a settled state before giving up on the clear. */
export const CLEAR_TIMEOUT_MS = 30_000;

/**
 * A test that spawns the tick as a PROCESS cannot inject `sleep`, so it sets this variable to a number of milliseconds and the tick's blocking sleep waits that long instead of {@link CLEAR_SETTLE_MS}.
 * Absent in production, and it can only shorten: no unit file may name it (`wake-settle-test-clock.test.ts` reads them all), and a value above the real settle is ignored, so a stray export on a host cannot make the tick slower.
 * The default stays the real five seconds, which the tests in `wake-clear-settle.test.ts` measure.
 */
export const SETTLE_TEST_CLOCK_ENV = "ATOMAUT_TEST_SETTLE_MS";

/** `/clear`'s refusal is reported inside a longer sentence, so it quotes less of the failure. */
export const CLEAR_REFUSAL_EXCERPT = 80;

/**
 * How long to let a `/clear` land before typing the order after it. A DELAY, NOT A SYNCHRONISATION PRIMITIVE: `/clear` moves neither the agent's status nor its `state_change_seq`, so there is nothing to wait for.
 * Measured on the live org, 2s and 5s both produced clean prompts where 0s did not, and five is the one with margin, at a cost of five seconds of a tick that runs every two minutes.
 */
export const CLEAR_SETTLE_MS = 5_000;

/**
 * What happens to the window before an order, for every path that delivers one (`deliver` here, `clearThenPrompt` in `prompt-session.ts`): a per-row instance ({@link isPerRowInstance}) and a persistent seat ({@link isPersistentRole}) keep it and are `/compact`ed over {@link COMPACT_THRESHOLD_TOKENS}; any other standing seat reads the clock second ({@link recentOrderAction}), since a persistent seat never reaches it. Both callers go through here, because fixing one leaves the reviewer wiped by its own author.
 * An unreadable transcript has two opposite defaults: an instance's is not assumed large, and a lead's is not assumed small, because each is the one that costs less when the reading is wrong. The `stateRefusal` key rides along only when there is one, so every caller and test that reads the old two-key shape reads it unchanged.
 * @param run runs a herdr command and returns what it printed
 * @param label the seat's roster label, the agent herdr prompts
 * @param given the seat's settle, transcript, roster, clock and session
 * @param given.sleep blocks for `ms`, the settle that {@link clearContext} passes on; real by default
 * @param given.contextRoot the transcript root that {@link instanceCacheRead} reads
 * @param given.sessions the roster that {@link isPersistentRole} reads
 * @param given.clock the seat's last-order record and the time, both injectable
 * @param given.session the herdr session the seat lives in, `org` by default
 * @returns what was done ({@link CONTEXT_ACTION}), the refusal of the command that did it, and why a state file kept a clear from being chosen
 */
export function prepareContext(run: (args: string[]) => string, label: string, { sleep, contextRoot, sessions = sessionsFile(), clock = NO_CLOCK, session }: { sleep?: (ms: number) => void; contextRoot?: string; sessions?: string | URL; clock?: OrderClock; } & SessionOption = {}): { action: string; refusal: string | null; stateRefusal?: string; } {
  const { action, stateRefusal } = keepsContext(label, sessions)
    ? { action: overThreshold(label, contextRoot), stateRefusal: null } : recentOrderAction(label, clock, contextRoot);
  const why = stateRefusal === null ? {} : { stateRefusal };
  if (action === CONTEXT_ACTION.CLEARED) return { action, refusal: settleAfter(run, label, { command: "/clear", sleep: sleep ?? sleepSync, session }), ...why };
  if (action === CONTEXT_ACTION.COMPACTED) return { action, refusal: settleAfter(run, label, { command: "/compact", sleep: sleep ?? sleepSync, session }), ...why };
  return { action, refusal: null };
}

/**
 * A standing session's context only grows, since every turn re-reads the whole accumulated conversation, so every delivery clears the window first. The repository's rule `.claude/rules/agent-practices.md` says to `/clear` between unrelated topics.
 * A standing seat is cleared, since its orders really are unrelated topics. A per-row instance is not: its one row is its whole life, so a failing check on its own pull request is the same task, not an unrelated one.
 * Not a fresh `agent start`, which reaches the same floor at the cost of a process restart and a window that is neither old nor new. The settle is a seam so a test can inject a fake `sleep`, while production blocks for the real delay.
 * @param run runs a herdr command and returns what it printed
 * @param label the seat's roster label, the agent herdr prompts
 * @param sleep blocks for `ms`; real by default
 * @returns a refusal to report, or `null` when the context was reset in the org's herdr session ({@link prepareContext} resets in the seat's own through {@link settleAfter})
 */
export function clearContext(run: (args: string[]) => string, label: string, sleep: (ms: number) => void = sleepSync): string | null {
  return settleAfter(run, label, { command: "/clear", sleep });
}

/**
 * `/compact` before an over-threshold instance's order: the same submit/settle/order sequence as `clearContext`, since `/compact` also returns to a prompt with no observable state-change signal. Only {@link prepareContext} calls this.
 * Compaction keeps the thread, unlike a clear: `/compact` summarises the same window rather than wiping it.
 * @param run runs a herdr command and returns what it printed
 * @param label the seat's roster label, the agent herdr prompts
 * @param sleep blocks for `ms`; real by default
 * @returns a refusal to report, or `null` when the command landed in the org's herdr session ({@link prepareContext} compacts in the seat's own through {@link settleAfter})
 */
export function compactContext(run: (args: string[]) => string, label: string, sleep: (ms: number) => void = sleepSync): string | null {
  return settleAfter(run, label, { command: "/compact", sleep });
}

/**
 * Block for `ms` (or what {@link settleWaitMs} makes of it). Synchronous on purpose: `deliver` is synchronous, and making it async
 * to hold a five-second pause would turn every caller and every test async for one `sleep`.
 * @param ms how long to block, in milliseconds
 */
export function sleepSync(ms: number) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, settleWaitMs(ms));
}

/**
 * The wait to actually perform for a settle of `ms`: the test clock's value when one is set to a whole number of milliseconds,
 * else `ms`. Anything that is not a plain non-negative integer is ignored, so a typo waits the real time rather than none.
 * @param ms the settle the caller asked for, in milliseconds
 * @param env the environment the test clock is read from
 */
export function settleWaitMs(ms: number, env: NodeJS.ProcessEnv = process.env) {
  const set = env[SETTLE_TEST_CLOCK_ENV];
  return set !== undefined && /^\d+$/.test(set) ? Math.min(ms, Number(set)) : ms;
}

/**
 * SUBMIT A COMMAND, SETTLE, RETURN -- the shape behind both `/clear` ({@link clearContext}) and `/compact` ({@link compactContext}). The settle is a bounded delay, since neither command moves the agent's status or its `state_change_seq`, so there is nothing to wait for.
 * `agent prompt` submits text and returns without waiting for the agent to consume it, so an order sent straight after would be typed into the same input the command still sits in. The `agent wait` first catches an agent that was mid-turn when the command arrived, where the delay alone would not be enough.
 * A refused command is not a refused wake: the order still goes, on a context this command would have shrunk, since expensive is strictly better than undelivered. The refusal quotes herdr's own words, not the command sent, since only they name `agent_not_found` or `agent_blocked`, which {@link contextBefore} reads.
 * @param run runs a herdr command and returns what it printed
 * @param label the seat's roster label, the agent herdr prompts
 * @param settle the command to submit, and how the settle waits for it
 * @param settle.command the command to submit, `/clear` or `/compact`
 * @param settle.sleep blocks for `ms`; real by default
 * @param settle.session the herdr session the seat lives in, `org` by default
 * @returns a refusal to report, or `null` when the command landed
 */
export function settleAfter(run: (args: string[]) => string, label: string, settle: { command: string; sleep: (ms: number) => void; session?: string }): string | null {
  const { command, sleep, session = ORG_SESSION } = settle;
  try {
    submitAndSettle({ run, label, command, sleep, session });
    return null;
  } catch (err) {
    return `${label}: ${command} refused (${herdrReason(err, CLEAR_REFUSAL_EXCERPT)})`;
  }
}

function submitAndSettle({ run, label, command, sleep, session }: { run: (args: string[]) => string; label: string; command: string; sleep: (ms: number) => void; session: string; }): void {
  run(["--session", session, "agent", "prompt", herdrAgentName(label), command]);
  run(["--session", session, "agent", "wait", herdrAgentName(label), "--until", "idle", "--until", "done",
    "--timeout", String(CLEAR_TIMEOUT_MS)]);
  sleep(CLEAR_SETTLE_MS);
}
