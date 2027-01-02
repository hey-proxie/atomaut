/** The board's terminals on herdr, as it is called today (HEY-697). herdr's errors pass through as they are: callers read their `stderr`, exit and cause. */
import { readAgentsAsync } from "../../agents/herdr-agents.ts";
import { defaultServiceDependencies } from "../../install/service.ts";
import { defaultStartServer, defaultWait,HERDR_CALL_MS, herdrServiceOf } from "../pool/pool-herdr.ts";
import { claudePidIn, shellPidIn } from "../run-environment/pane-process.ts";
import { herdrListings } from "./herdr-listings.ts";
import { startOnHerdr } from "./herdr-start.ts";
import type { HerdrHost } from "./herdr-terminals.types.ts";
import type { PromptOptions, ScreenPart, StatRead, Terminals } from "./index.types.ts";

/** The listing that says whether the server is up is given this long. */
const READY_MS = 30_000;
/** A server that was just started is asked this often, this many times. */
const SERVER_TRY_MS = 250;
const SERVER_TRIES = 20;

/**
 * herdr's implementation over `host`'s own herdr calls. An operation that only passes herdr's answer on returns the call's own promise, so it adds no turn to a caller.
 * @param host a pool's context, or a smaller host
 */
export function herdrTerminals(host: HerdrHost): Terminals {
  return {
    ...herdrListings(host),
    ready: () => ensureServer(host),
    start: (order) => startOnHerdr(host, order),
    ...herdrPanes(host),
  };
}

/** The operations of `host` on one pane or workspace. */
function herdrPanes(host: HerdrHost): Pick<Terminals, "read" | "prompt" | "press" | "shellPid" | "claudePid" | "close"> {
  const call = (verb: readonly string[], ...said: PromptOptions[]): Promise<string> => host.herdrCall(["--session", host.settings.herdrSession, ...verb], HERDR_CALL_MS, ...said);
  const pidAsk = (pane: string, read: StatRead) => ({ herdrCall: host.herdrCall, herdrSession: host.settings.herdrSession, pane, read });
  return {
    read: (pane, what) => call(readVerb(pane, what)),
    prompt: (pane, text, options) => ignored(call(["agent", "prompt", pane, text], ...(options === undefined ? [] : [options]))),
    press: (pane, keys) => ignored(call(["agent", "send-keys", pane, ...keys])),
    shellPid: (pane, read) => shellPidIn(pidAsk(pane, read)),
    claudePid: (pane, read) => claudePidIn(pidAsk(pane, read)),
    close: (workspace) => ignored(call(["workspace", "close", workspace])),
  };
}

/** The caller's own `answer`, typed as one whose value nobody reads: a `then` would add a turn, which the order of closes at a run's end counts on. */
const ignored = (answer: Promise<string>): Promise<void> => answer as Promise<unknown> as Promise<void>;

function readVerb(pane: string, what: ScreenPart): string[] {
  if (what.part === "screen") return ["agent", "read", pane, "--source", "visible"];
  if (what.part === "screenTail") return ["pane", "read", pane, "--source", "visible", "--lines", String(what.lines)];
  return ["agent", "read", pane, "--source", "recent", "--lines", String(what.lines)];
}

/** Make sure the server of `host` answers. Asked over `herdrProbe`, outside herdr's breaker: the tries while a server starts must not open it. */
async function ensureServer(host: HerdrHost): Promise<void> {
  const session = host.settings.herdrSession;
  const probe = host.herdrProbe ?? host.herdrCall;
  const isAnswering = async (): Promise<boolean> => (await readAgentsAsync({ run: (arguments_) => probe(arguments_, READY_MS), session })) !== null;
  if (await isAnswering()) return;
  startServer(host);
  for (let attempt = 0; attempt < SERVER_TRIES; attempt += 1) {
    await (host.wait ?? defaultWait)(SERVER_TRY_MS);
    if (await isAnswering()) return;
  }
  throw new Error(`herdr's ${session} session did not start; start it with: herdr --session ${session} server`);
}

/** herdr's registered unit is started, so the server is never this process's child; a machine with no herdr service spawns it. Both are read off the `host`. */
function startServer(host: HerdrHost): void {
  const dependencies = host.deps ?? {};
  const service = dependencies.herdrService ?? (dependencies.startServer === undefined ? herdrServiceOf(defaultServiceDependencies()) : undefined);
  if (service?.registered()) service.start();
  else (dependencies.startServer ?? defaultStartServer)(host.settings.herdrSession);
}
