/**
 * Clearing or compacting a session's context before its order (HEY-91): `/clear` or `/compact`, the settle that follows, and the choice between them.
 *
 * Moved, unchanged, from `wake/fyi-queue.ts` and `wake/fyi-delivery-and-limits.ts`.
 *
 * @module
 */

import { herdrAgentName, herdrReason, ORG_SESSION, type SessionOption } from "../../herdr-agents.ts";
import { CONTEXT_ACTION, keepsContext, overThreshold, recentOrderAction } from "./context-window.ts";
import { sessionsFile } from "./handoff-queue.ts";
import { NO_CLOCK, type OrderClock } from "./order-clock.ts";

/** How long to wait for a busy agent to reach a settled state before giving up on the clear. */
export const CLEAR_TIMEOUT_MS = 30_000;

/**
 * THE SETTLE'S TEST CLOCK (#3769): a test that spawns the tick as a PROCESS cannot inject `sleep`, so each one paid the real
 * {@link CLEAR_SETTLE_MS} (eleven tests, about 40 s of wall). The spawning test sets this variable to a number of milliseconds and
 * the tick's blocking sleep waits that long instead.
 *
 * ABSENT IN PRODUCTION, AND IT CAN ONLY SHORTEN: no unit file names it (`wake-settle-test-clock.test.ts` reads them all), and a
 * value above the real settle is ignored, so a stray export on a host cannot make the tick slower. The default is still the real
 * five seconds, which the two `THE DEFAULT IS REAL` tests in `wake-clear-settle.test.ts` measure.
 */
export const SETTLE_TEST_CLOCK_ENV = "ATOMAUT_TEST_SETTLE_MS";

/** `/clear`'s refusal is reported inside a longer sentence, so it quotes less of the failure. */
export const CLEAR_REFUSAL_EXCERPT = 80;

/**
 * How long to let a `/clear` land before typing the order after it.
 *
 * A DELAY, NOT A SYNCHRONISATION PRIMITIVE, and named honestly because there is nothing to synchronise
 * on: `/clear` moves neither the agent's status nor its `state_change_seq`. Measured on the live org,
 * 2s and 5s both produced clean prompts where 0s produced `Unknown command: /clearYou are...`. Five is
 * the one with margin, and it costs five seconds of a tick that runs every two minutes.
 */
export const CLEAR_SETTLE_MS = 5_000;

/**
 * WHAT HAPPENS TO THE WINDOW BEFORE AN ORDER, FOR EVERY PATH THAT DELIVERS ONE (`deliver` here, `clearThenPrompt` in
 * `prompt-session.ts`): a per-row instance ({@link isPerRowInstance}) and a PERSISTENT seat ({@link isPersistentRole}) keep it and are
 * `/compact`ed over {@link COMPACT_THRESHOLD_TOKENS} (#2483, #2688, #3415); any OTHER standing seat reads the clock second
 * ({@link recentOrderAction}, #3440) -- a persistent seat never reaches it. Both callers go through here, because fixing one leaves the
 * reviewer wiped by its own author.
 *
 * AN UNREADABLE TRANSCRIPT HAS TWO OPPOSITE DEFAULTS, one for each reason a window is kept: an instance's is not assumed large
 * (nothing is sent, #2688), a lead's is not assumed small (it is cleared, #3440), because each is the one that costs less when the reading is wrong.
 *
 *
 *
 *   `sleep` is `clearContext`'s settle, passed on as it came; `contextRoot` is {@link instanceCacheRead}'s transcript root;
 *   `sessions` the roster {@link isPersistentRole} reads; `clock` the seat's last-order record and the time, all injectable;
 *   `session` is the herdr session the seat lives in, `org` by default (HEY-103)
 * @returns what was done ({@link CONTEXT_ACTION}), the refusal of
 *   the command that did it, and why a state file kept a clear from being chosen (#4072)
 */
export function prepareContext(run: (args: string[]) => string, label: string, { sleep, contextRoot, sessions = sessionsFile(), clock = NO_CLOCK, session }: { sleep?: (ms: number) => void; contextRoot?: string; sessions?: string | URL; clock?: OrderClock; } & SessionOption = {}): { action: string; refusal: string | null; stateRefusal?: string; } {
  const { action, stateRefusal } = keepsContext(label, sessions)
    ? { action: overThreshold(label, contextRoot), stateRefusal: null } : recentOrderAction(label, clock, contextRoot);
  // `stateRefusal` rides along only when there is one, so every caller and test that reads the old two-key shape reads it unchanged.
  const why = stateRefusal === null ? {} : { stateRefusal };
  if (action === CONTEXT_ACTION.CLEARED) return { action, refusal: settleAfter(run, label, "/clear", sleep ?? sleepSync, session), ...why };
  if (action === CONTEXT_ACTION.COMPACTED) return { action, refusal: settleAfter(run, label, "/compact", sleep ?? sleepSync, session), ...why };
  return { action, refusal: null };
}

/**
 * WHY EVERY DELIVERY CLEARS FIRST, and it is the largest single saving this system has made.
 *
 * A standing session's context only grows. Measured on the live org, 2026-09-18, within one session:
 *
 *   turn 1    37k cache-read        turn 548   895k cache-read
 *
 * Every turn re-reads the whole accumulated conversation, so turn 548 pays 24 times what turn 1 paid to
 * produce the same few hundred output tokens. Across the org that day: 786M input tokens against 782k
 * output -- a thousand to one -- and 7% of a weekly allowance for a day in which very little shipped.
 * The work was never the cost. Carrying yesterday into every turn was.
 *
 * `/clear` IS THE REPOSITORY'S OWN ANSWER, not an invention: `.claude/rules/agent-practices.md` says
 * *"`/clear` between unrelated topics; a fresh window beats stale history"*. It was a habit nobody could
 * keep because nothing reminded anyone. Here it is mechanical.
 *
 * WHO IS CLEARED, AND WHO IS NOT (#2483). `wake` only ever delivers to a session herdr reports `idle` or
 * `done`, so it is between tasks by definition. What that says about the NEXT order depends on the seat:
 *
 *   a STANDING seat (`ceo`, `product-manager`, `orchestrator`, `worker-capture`, `worker-tooling`,
 *   `worker-judge`) is cleared. Its orders really are unrelated topics -- the exact "unrelated topic" the
 *   rule is about -- and the row is the state (`agent-practices.md` again), so it carries nothing across
 *   tasks worth keeping.
 *
 *   a PER-ROW INSTANCE (a spawned `worker-<n>`, a `reviewer-<n>`; {@link isPerRowInstance}) is NOT. Its one
 *   row is its whole life, so a failing check, a refusal or a conflict on ITS pull request is the SAME task
 *   and not an unrelated one: wiping the window discards exactly what the order is about (chairman, via
 *   `ceo`, 2026-09-25). The cost is bounded by one row's lifetime, which is why `/compact` is not added either.
 *
 * NOT `agent start`. Spawning a fresh worker per cause reaches the same context floor and costs a process
 * restart, a pane at a shell prompt, and a window where the session is neither old nor new. `/clear`
 * reaches the floor -- measured 690k -> 37k on worker-capture -- without any of that.
 *
 * MEASURED, NOT ASSUMED: 690k -> 37k on a real session, an 18x cut in per-turn input.
 *
 * THE SETTLE IS A SEAM, AND THE DEFAULT IS THE REAL SLEEP (#2546). `sleep` is what waits `CLEAR_SETTLE_MS`; production passes
 * nothing and blocks for the measured five seconds, exactly as before. A test that drives a clear for some OTHER
 * property injects a recording fake and does not pay it -- `wake-clear-settle.test.ts` pins the order (clear, wait, settle,
 * order), the exact value, and ONE test with no injection that measures the real delay, so a default that quietly became
 * a no-op is caught there and not by a fast suite going green.
 *
 * THE SUBMIT/SETTLE MECHANISM ITSELF IS {@link settleAfter}, shared with `/compact` ({@link compactContext},
 * #2688): the incident that shaped it, and why the wait is a delay rather than a signal, are on that
 * function rather than repeated here.
 *
 *
 * @param run runs a herdr command and returns what it printed
 * @param label the seat's roster label, the agent herdr prompts
 * @param [sleep] blocks for `ms`; real by default
 * @returns a refusal to report, or `null` when the context was reset in the org's herdr session ({@link prepareContext} resets in the seat's own through {@link settleAfter})
 */
export function clearContext(run: (args: string[]) => string, label: string, sleep: (ms: number) => void = sleepSync): string | null {
  return settleAfter(run, label, "/clear", sleep);
}

/**
 * `/compact` BEFORE AN OVER-THRESHOLD INSTANCE'S ORDER (#2688) -- the same submit/settle/order sequence as
 * `clearContext`, and for the same reason: `/compact` returns to a prompt with no observable
 * state-change signal either.
 *
 * ONLY {@link prepareContext} CALLS THIS, for a seat whose window is kept (a per-row instance, a persistent seat) or recent
 * (a standing lead, #3440) and over its threshold. A standing lead that is not recent is `/clear`ed to the floor, which has nothing to compact.
 *
 * COMPACTION KEEPS THE THREAD; A CLEAR DOES NOT. #2483 stands unchanged -- a per-row instance is still
 * never `/clear`ed, because its one row is its whole life and a failing check on its own pull request is
 * the same task, not an unrelated one. `/compact` summarises that same window rather than wiping it.
 *
 *
 * @param run runs a herdr command and returns what it printed
 * @param label the seat's roster label, the agent herdr prompts
 * @param [sleep] blocks for `ms`; real by default
 * @returns a refusal to report, or `null` when the command landed in the org's herdr session ({@link prepareContext} compacts in the seat's own through {@link settleAfter})
 */
export function compactContext(run: (args: string[]) => string, label: string, sleep: (ms: number) => void = sleepSync): string | null {
  return settleAfter(run, label, "/compact", sleep);
}

/**
 * Block for `ms` (or what {@link settleWaitMs} makes of it). Synchronous on purpose: `deliver` is synchronous, and making it async
 * to hold a five-second pause would turn every caller and every test async for one `sleep`.
 */
export function sleepSync(ms: number) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, settleWaitMs(ms));
}

/**
 * The wait to actually perform for a settle of `ms`: the test clock's value when one is set to a whole number of milliseconds,
 * else `ms`. Anything that is not a plain non-negative integer is ignored, so a typo waits the real time rather than none.
 */
export function settleWaitMs(ms: number, env: NodeJS.ProcessEnv = process.env) {
  const set = env[SETTLE_TEST_CLOCK_ENV];
  return set !== undefined && /^\d+$/.test(set) ? Math.min(ms, Number(set)) : ms;
}

/**
 * SUBMIT A COMMAND, SETTLE, RETURN -- the shape behind both `/clear` ({@link clearContext}) and `/compact`
 * ({@link compactContext}), because the reason to wait is the same for either: neither moves the agent's
 * status or its `state_change_seq`, so there is nothing to wait FOR but a bounded delay (see
 * {@link clearContext}'s own comment for the measurement that set it). `session` is the herdr session the seat lives in, `org` by default (HEY-103).
 *
 *
 * @returns a refusal to report, or `null` when the command landed
 */
export function settleAfter(run: (args: string[]) => string, label: string, command: string, sleep: (ms: number) => void, session: string = ORG_SESSION): string | null {
  try {
    // SUBMIT, SETTLE, THEN THE ORDER -- AND THE SETTLE IS A DELAY BECAUSE THERE IS NO SIGNAL.
    //
    // `agent prompt` SUBMITS text and returns without waiting for the agent to consume it. Sending the
    // order straight after typed it into the same input the command was still sitting in, and `ceo`
    // received one concatenated line:
    //
    //     Unknown command: /clearYou are `ceo`, an org session in this repository...
    //
    // TWO REPAIRS FAILED BEFORE THIS ONE, and each failed for its own reason:
    //
    //   `prompt --wait --until idle`   herdr's help: *"--wait first requires an observed state change
    //                                  within 5000ms"*. A `/clear` to an already-`done` agent changes
    //                                  nothing observable, so two of three live wakes returned
    //                                  `agent_prompt_stalled`.
    //   `agent wait --until idle`      an ALREADY-idle agent satisfies it instantly, before it has
    //                                  consumed anything. Still mangled.
    //
    // `state_change_seq` does not move for `/clear` either -- measured, it sat at 6221 across one. Claude
    // Code processes it without any transition herdr can see, and the same is true of `/compact` (#2688):
    // there is nothing to wait FOR. A bounded delay is the honest mechanism, and calling it a delay rather
    // than dressing it as a synchronisation primitive is the point: 2s and 5s both produced clean prompts
    // on the live org, and 5s is the one with margin.
    //
    // The `agent wait` first is still worth its cost: it catches an agent that was mid-turn when the
    // command arrived, where the delay alone would not be enough.
    run(["--session", session, "agent", "prompt", herdrAgentName(label), command]);
    run(["--session", session, "agent", "wait", herdrAgentName(label), "--until", "idle", "--until", "done",
      "--timeout", String(CLEAR_TIMEOUT_MS)]);
    sleep(CLEAR_SETTLE_MS);
    return null;
  } catch (err) {
    // A REFUSED COMMAND IS NOT A REFUSED WAKE. The order still goes, on a context this command would have
    // shrunk: expensive is strictly better than undelivered, and the refusal is reported rather than
    // swallowed.
    // herdr's OWN WORDS (`herdrReason`), not the command we sent: `Command failed: herdr ... agent prompt X /compact` named
    // neither `agent_not_found` nor `agent_blocked`, and {@link contextBefore} needs the code to tell a gone agent from a busy one.
    return `${label}: ${command} refused (${herdrReason(err, CLEAR_REFUSAL_EXCERPT)})`;
  }
}
