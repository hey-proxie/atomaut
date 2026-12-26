// @ts-check
/**
 * This module never changes a port another entry holds.
 */
import { defaultServiceDependencies, reapplyServes, runWithin } from "../../install/service.ts";
import type { ServeCheck } from "../../install/service.ts";
import { log } from "./pool-state.ts";
import type { PoolContext } from "./pool-context.types.ts";
import type { ExposureState, NotedRun, ServeCheckRead, ServeCheckSeams } from "./pool-exposure.types.ts";
import { setTimeout as sleep } from "node:timers/promises";
import type { Run } from "../../install/service/index.types.ts";
import { isBoardStopping } from "./board-stop.ts";

/** The least time between two checks: the instance ticks every 30 s, and a request to the board wakes a tick sooner, so a check is not made for each. */
export const EXPOSURE_EVERY_MS = 25_000;

/** The longest one `tailscale` call of the check may take: it runs inside the tick, which waits for it. */
const SERVE_CALL_MS = 5_000;

/** How many checks apart the next is when the last one could not read or serve a port: a tailscaled that does not answer is not asked every time, since each call waits for it inside the tick. */
const REFUSED_BACKOFF = 5;

/** How long a check that a signal cut waits before it asks whether the board is stopping: the check's calls hold the event loop, so the board's own signal has not been taken yet. */
const STOP_SIGNAL_MS = 500;

/** A serve check over `seams` (`run`, `check`, `settle` and `isStopping`) that answers null when the board's stop cut one of its calls: what it found then says nothing about the serves. */
export function serveCheckBy({ run, check, settle, isStopping }: ServeCheckSeams): ServeCheckRead {
  return async () => {
    const calls = notingSignals(run);
    const checks = await check(calls.run);
    if (!calls.wasCut()) return checks;
    await settle();
    return isStopping() ? null : checks;
  };
}

/** `run`, noting whether a signal ended any call made through it. */
function notingSignals(run: Run): NotedRun {
  let isCut = false;
  const noting: Run = (file, arguments_) => {
    const result = run(file, arguments_);
    isCut ||= Boolean(result.signal);
    return result;
  };
  return { run: noting, wasCut: () => isCut };
}

/** The machine's own check: the exposure the host file enables, asked about each registered service, with a time limit on every `tailscale` call. The instance passes it as `serveCheck`; no test does. */
export const liveServeCheck = serveCheckBy({
  run: (file, arguments_) => runWithin(file, arguments_, SERVE_CALL_MS),
  check: (run) => reapplyServes({ ...defaultServiceDependencies(), run }),
  settle: () => sleep(STOP_SIGNAL_MS),
  isStopping: isBoardStopping,
});

/**
 * Check the serves if none was checked in the last {@link EXPOSURE_EVERY_MS}, and keep the result. A check that throws is said, and tried again at the next. Null when no check is due (or the pool has none), so a pass
 * that has nothing to check gives up no turn of the event loop: a caller awaits only a promise. A pool made without `deps.serveCheck` checks nothing: every test omits it, and the instance passes the machine's. The first check runs on the instance's first pass, which starts after the host, tailscaled and herdr.
 * @param context the pool's context
 */
export function reconcileExposure(context: PoolContext): Promise<void> | null {
  const { exposure } = context;
  const every = exposure.checks.some(({ state }) => state === "refused") ? EXPOSURE_EVERY_MS * REFUSED_BACKOFF : EXPOSURE_EVERY_MS;
  const isDue = exposure.at === null || context.now() - exposure.at >= every;
  return !isDue || context.deps.serveCheck === undefined ? null : checkServes(context, context.deps.serveCheck);
}

async function checkServes(context: PoolContext, check: ServeCheckRead): Promise<void> {
  const { exposure } = context;
  exposure.at = context.now();
  const checks = await readServeChecks(check);
  if (checks === null) return;
  exposure.checks = checks;
  say(exposure, checks);
}

async function readServeChecks(check: ServeCheckRead): Promise<readonly ServeCheck[] | null> {
  try {
    return await check();
  } catch (error) {
    log(`the serves could not be checked: ${Error.isError(error) ? error.message.split("\n", 1)[0] : String(error)}`);
    return null;
  }
}

/** Say each check's line once: the same line again is not said, and a service that is back in place forgets its last line, so a later loss is said.
 * @param state what the pool last read, and what it said
 * @param checks each service's check
 */
function say(state: ExposureState, checks: readonly ServeCheck[]): void {
  for (const check of checks) {
    const line = lineOf(check);
    if (line === null) state.said.delete(check.service);
    else if (state.said.get(check.service) !== line) {
      state.said.set(check.service, line);
      log(line);
    }
  }
}

/**
 * What the log says of one check, or null when there is nothing to say: this board's entry in its place. PURE.
 * @param check one service's check
 */
function lineOf(check: ServeCheck): string | null {
  const where = check.port === null ? check.service : `${check.service} (port ${check.port})`;
  if (check.state === "reapplied") return `the ${where} serve was gone, and the board put it back`;
  if (check.state === "foreign") return `the ${where} serve is held by another entry, which the board leaves alone: ${check.why}`;
  return check.state === "refused" ? `the ${where} serve is not in place and the board could not put it back: ${check.why}` : null;
}
