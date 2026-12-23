import type { GithubCallCounts } from "../../src/plugins/contracts/call-counts.ts";
import type { ExecOptions, ExecResult, PluginDeps } from "../../src/plugins/manifest.ts";

export type { GithubCallCounts };

/**
 * The length of a sweep window and the repository snapshot's life, in ms.
 * Every reader in a window shares the snapshot the first one made, so the calls in a window are the calls of one sweep.
 */
export const SWEEP_MS = 30_000;

/** The span the per-minute figure covers, in ms. */
export const MINUTE_MS = 60_000;

/**
 * The kinds a call is counted under. A `cli` call is any other `gh` command, which spends the same pools on its own.
 */
export type CallKind = "graphql" | "rest" | "cli";

export type CallCounter = Readonly<{
  /**
   * Counts one call that is about to be made.
   * @param args the arguments the `gh` call is started with
   */
  record(args: readonly string[]): void;
  /** Counts that a call just counted was a conditional read GitHub answered with 304, because that is the call whose cost is nil. */
  notModified(): void;
  /** The counts now. */
  read(): GithubCallCounts;
}>;

export type CallCounterDeps = Readonly<{ now?: () => number; log?: (line: string) => void }>;

const plural = (calls: number): string => `${calls} call${calls === 1 ? "" : "s"}`;

/**
 * A counter of the plugin's calls. It writes its lines when the next call arrives, with no timer, so a quiet plugin writes nothing.
 * @param deps the clock and the line writer, both optional
 * @param deps.now the clock, in ms
 * @param deps.log where each line goes
 */
export function createCallCounter({ now = Date.now, log = () => undefined }: CallCounterDeps = {}): CallCounter {
  const since = now();
  const byKind: Record<CallKind, number> = { graphql: 0, rest: 0, cli: 0 };
  let total = 0;
  let unchanged = 0;
  let recent: number[] = [];
  let sweepStart: number | null = null;
  let sweepCalls = 0;
  let lastSweep: GithubCallCounts["lastSweep"] = null;
  let minuteLogged = since;

  const prune = (at: number): void => { recent = recent.filter((stamp) => stamp > at - MINUTE_MS); };

  function settle(at: number): void {
    if (sweepStart !== null && at - sweepStart >= SWEEP_MS) closeSweep(sweepStart);
    if (at - minuteLogged >= MINUTE_MS) logMinute(at);
  }

  function closeSweep(start: number): void {
    lastSweep = { at: new Date(start).toISOString(), calls: sweepCalls };
    log(`github: sweep of ${new Date(start).toISOString()} made ${plural(sweepCalls)}`);
    sweepStart = null;
    sweepCalls = 0;
  }

  function logMinute(at: number): void {
    prune(at);
    log(`github: ${plural(recent.length)} in the last minute (${total} since start, ${unchanged} answered 304)`);
    minuteLogged = at;
  }

  return {
    record(args) {
      const at = now();
      settle(at);
      byKind[kindOf(args)] += 1;
      total += 1;
      recent.push(at);
      sweepStart ??= at;
      sweepCalls += 1;
    },
    notModified() {
      unchanged += 1;
    },
    read() {
      const at = now();
      prune(at);
      return { since: new Date(since).toISOString(), total, perMinute: recent.length, notModified: unchanged, byKind: { ...byKind },
        currentSweep: sweepStart === null ? null : { at: new Date(sweepStart).toISOString(), calls: sweepCalls }, lastSweep };
    },
  };
}

/**
 * The kind of a `gh` call, from its arguments.
 * @param args the arguments of the `gh` call
 */
export function kindOf(args: readonly string[]): CallKind {
  if (args[0] !== "api") return "cli";
  return args.includes("graphql") ? "graphql" : "rest";
}

/**
 * `deps` with `gh` counted: `exec` and `execAsync` tell `counter` of every `gh` they start. Any other program is not a call to GitHub.
 * Every `gh` the plugin starts goes through this one seam, so a reader added later is counted without being told to.
 * @param deps the plugin's own dependencies, which still run each call
 * @param counter the counter each `gh` call is recorded in
 */
export function countingDeps(deps: PluginDeps, counter: CallCounter): PluginDeps {
  return {
    ...deps,
    exec: (file: string, args: readonly string[], options?: ExecOptions): ExecResult => {
      if (file === "gh") counter.record(args);
      return deps.exec(file, args, options);
    },
    execAsync: (file: string, args: readonly string[], options?: ExecOptions): Promise<ExecResult> => {
      if (file === "gh") counter.record(args);
      return deps.execAsync(file, args, options);
    },
  };
}
