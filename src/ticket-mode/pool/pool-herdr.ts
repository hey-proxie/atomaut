// @ts-check

import { herdrAgentName, herdrAnswer, herdrRun } from "../../agents/herdr-agents.ts";
export { herdrRefusal } from "../../agents/herdr-agents.ts";
import { spawn } from "node:child_process";
import { hasOldUnit, oldUnitNames, serviceState, unitFor, type ServiceDeps as ServiceDependencies, type Unit } from "../../install/service.ts";
import { realExecAsync } from "../../plugins/real-seams.ts";
import { outsideClient } from "../outside-calls/outside-client.ts";
import type { Herdr, HerdrThroughClientOptions, HerdrServerCommand, HerdrExecResult } from "./pool-herdr.types.ts";
import type { HerdrAsync } from "./pool-herdr.types.ts";
import type { HerdrService } from "./pool-herdr.types.ts";


/**
 * herdr called synchronously: it makes its call once, since a retry's wait would hold the loop, and is counted by `herdrRun`.
 * @param args herdr's arguments
 * @param timeoutMs how long the call may run, in ms
 */
// eslint-disable-next-line unicorn/name-replacements -- the board-thread guard looks for the call text `herdrRun(args, timeoutMs)`, so the parameter keeps its name
export const defaultHerdr: Herdr = (args, timeoutMs = 30_000) => herdrRun(args, timeoutMs);

/** How long the board thread waits for one asynchronous herdr call, in ms: the cut the synchronous call has always had. The wait holds no loop (A11-282). */
export const HERDR_CALL_MS = 30_000;


/**
 * How much later than the program's own cut the client cuts an attempt, in ms: a herdr that runs past its time is stopped by `exec` and answers `ETIMEDOUT`, as it always did, and the client's cut only ends an
 * attempt whose `exec` never answers.
 */
const CLIENT_CUT_GRACE_MS = 1_000;


/**
 * herdr through the board's outside client (A11-436 step 3), the way the code host's `gh` goes through it: each attempt is cut at the call's own time, herdr's breaker refuses at once while herdr keeps failing
 * (the client's `ServiceUnavailable`, transient, which says herdr is unavailable), and the call counts once in the `herdr` figure, so `exec` is told not to count it again. A failure rejects with
 * {@link herdrAnswer}'s error, which carries the exit the one rule classes it by: a herdr that never answers fails as transient. `echo` says a refusal on this process's stderr.
 *
 * EVERY herdr CALL IS MADE ONCE: herdr is this host's own server, and a herdr that does not answer within a call's 30 s does not answer 200 ms later. Tried again, a hung herdr's listing would hold the pass four
 * times as long (about two minutes) before the pool reads the run as unknown and reads again on its next pass, which every caller of a herdr read already does.
 * @param options the board's outside client, how a call runs, and whether a refusal is said
 * @param options.outside the client the calls go through
 * @param options.exec how a herdr call runs
 * @param options.echo whether a refusal is said on this process's stderr
 */
export function herdrThroughClient({ outside = outsideClient, exec = realExecAsync, echo = true }: HerdrThroughClientOptions = {}): HerdrAsync {
  return async (arguments_, timeoutMs) => {
    const answer = await outside.call("herdr", () => exec("herdr", arguments_, { timeoutMs, countedByCaller: true }),
      { exitOf: (result) => result, attemptMs: timeoutMs + CLIENT_CUT_GRACE_MS, once: true });
    return herdrAnswer(arguments_, answer, { echo });
  };
}

/** `agent start` through the board's outside client. Its refusal is not said: the busy-pane retry waits through `agent_pane_busy`, which it reads off the error's `stderr`. */
export const defaultHerdrAsync: HerdrAsync = herdrThroughClient({ echo: false });

/**
 * herdr without holding the loop, for the calls whose refusal is read or said (A11-282): the pane a start opens, the listings it settles on and the close of an ended run's workspace. The error carries herdr's own
 * stderr and says it on this process's stderr, as the synchronous `herdrRun` did, so a card quotes herdr's reason and not the command line. Through the board's outside client.
 */
export const defaultHerdrCall: HerdrAsync = herdrThroughClient();

/**
 * herdr asked directly, outside the board's client: the listing that says whether the session's server is up (`ensureSession`). It must say what herdr answers now, while herdr's breaker may be open from the
 * failures that made the board ask, and its tries while a server starts must not open the breaker for the rest of the pool. It is not counted in the figure either: up to twenty refusals of a server that is
 * starting are the board waiting for it, not herdr failing calls.
 * @param arguments_ herdr's arguments
 * @param timeoutMs how long the listing may take, in ms
 */
export const defaultHerdrProbe: HerdrAsync = async (arguments_, timeoutMs) => herdrAnswer(arguments_, await realExecAsync("herdr", arguments_, { timeoutMs, countedByCaller: true }));

export const defaultWait = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * The command that starts a session's headless herdr server directly. It is the way of a machine whose herdr has no service of its own (someone running `ticket:serve` by hand): a machine that
 * runs the services starts herdr's UNIT instead (`herdrServiceOf`, A11-169), because a server the instance spawns lives in the instance's cgroup or in a transient scope the instance made, and carries
 * the instance's working directory, which is a version folder an update prunes. PURE.
 * @param session the session whose server the command starts
 */
export const herdrServerCommand = (session: string): HerdrServerCommand => ({ file: "herdr", args: ["--session", session, "server"] });

/**
 * Start a session's headless herdr server directly, detached so it outlives this process. Only for a machine with no herdr service.
 * @param session the session whose server starts
 */
export const defaultStartServer = (session: string): void => {
  const { file, args } = herdrServerCommand(session);
  spawn(file, args, { detached: true, stdio: "ignore" }).unref();
};


/**
 * This machine's herdr service: registered when its unit file exists, started with `start` (never a restart: a restart ends every pane). While live runs hold herdr in its old-named unit, that one is it (HEY-280):
 * without it the instance would spawn a server in its own cgroup, which its next restart ends.
 * @param services the machine's service-manager dependencies
 */
export function herdrServiceOf(services: ServiceDependencies): HerdrService {
  return {
    registered: () => hasOldUnit("herdr", services) || serviceState("herdr", services) !== "not-registered",
    start: () => {
      const { manager, id } = herdrUnitOf(services);
      if (manager === "launchd") must(services.run("launchctl", ["kickstart", `gui/${services.uid}/${id}`]), `launchctl kickstart ${id}`);
      else must(services.run("systemctl", ["--user", "start", id]), `systemctl --user start ${id}`);
    },
  };
}

/** The service manager and the name of the unit that runs herdr on the machine `services` is: the new one, or the old one while only that stands. */
function herdrUnitOf(services: ServiceDependencies): Pick<Unit, "manager" | "id"> {
  const { manager, id, path } = unitFor("herdr", services);
  if (services.exists(path) || !hasOldUnit("herdr", services)) return { manager, id };
  const old = oldUnitNames("herdr");
  return { manager, id: manager === "launchd" ? old.launchd : old.systemd };
}

const must = (result: HerdrExecResult, what: string): void => {
  if (result.status !== 0) throw new Error(`${what} failed: ${(result.stderr || result.stdout).trim() || `exit ${result.status}`}`);
};

/**
 * A ticket's name in herdr, for its workspace and its agent: herdr refuses an agent name that is not a lowercase letter followed by up to 31
 * lowercase letters, digits, `-` or `_` (measured 2026-10-13, `invalid_agent_name` for `SMOKE-1`), and a tracker's keys are upper case. {@link herdrAgentName} makes it, shortening a long one with a hash (A11-241).
 * @param key the ticket's key, such as `A11-1`
 */
export const herdrName = (key: string): string => herdrAgentName(`t-${key}`);

