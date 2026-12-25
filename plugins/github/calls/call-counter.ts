import type { GithubCallCounts } from "../../../src/plugins/contracts/call-counts.types.ts";
import type { PluginDeps } from "../../../src/plugins/manifest.types.ts";
import type { ExecResult } from "../../../src/plugins/manifest.types.ts";
import type { ExecOptions } from "../../../src/plugins/manifest.types.ts";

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

type Log = (line: string) => void;

class Tally {
  private readonly byKind: Record<CallKind, number> = { graphql: 0, rest: 0, cli: 0 };
  private total = 0;
  private unchanged = 0;
  private recent: number[] = [];
  private sweepStart: number | null = null;
  private sweepCalls = 0;
  private lastSweep: GithubCallCounts["lastSweep"] = null;
  private readonly since: number;
  private readonly log: Log;
  private minuteLogged: number;

  constructor(since: number, log: Log) {
    this.since = since;
    this.log = log;
    this.minuteLogged = since;
  }

  record(args: readonly string[], at: number): void {
    this.settle(at);
    this.byKind[kindOf(args)] += 1;
    this.total += 1;
    this.recent.push(at);
    this.sweepStart ??= at;
    this.sweepCalls += 1;
  }

  notModified(): void {
    this.unchanged += 1;
  }

  countsAt(at: number): GithubCallCounts {
    this.prune(at);
    const { total, unchanged, recent, byKind, sweepStart, sweepCalls, lastSweep } = this;
    return { since: new Date(this.since).toISOString(), total, perMinute: recent.length, notModified: unchanged, byKind: { ...byKind },
      currentSweep: sweepStart === null ? null : { at: new Date(sweepStart).toISOString(), calls: sweepCalls }, lastSweep };
  }

  private settle(at: number): void {
    if (this.sweepStart !== null && at - this.sweepStart >= SWEEP_MS) this.closeSweep(this.sweepStart);
    if (at - this.minuteLogged >= MINUTE_MS) this.logMinute(at);
  }

  private closeSweep(start: number): void {
    this.lastSweep = { at: new Date(start).toISOString(), calls: this.sweepCalls };
    this.log(`github: sweep of ${new Date(start).toISOString()} made ${plural(this.sweepCalls)}`);
    this.sweepStart = null;
    this.sweepCalls = 0;
  }

  private logMinute(at: number): void {
    this.prune(at);
    this.log(`github: ${plural(this.recent.length)} in the last minute (${this.total} since start, ${this.unchanged} answered 304)`);
    this.minuteLogged = at;
  }

  private prune(at: number): void {
    this.recent = this.recent.filter((stamp) => stamp > at - MINUTE_MS);
  }
}

/**
 * A counter of the plugin's calls. It writes its lines when the next call arrives, with no timer, so a quiet plugin writes nothing.
 * @param deps the clock and the line writer, both optional
 * @param deps.now the clock, in ms
 * @param deps.log where each line goes
 */
export function createCallCounter({ now = Date.now, log = () => undefined }: CallCounterDeps = {}): CallCounter {
  const tally = new Tally(now(), log);
  return {
    record: (args) => tally.record(args, now()),
    notModified: () => tally.notModified(),
    read: () => tally.countsAt(now()),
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
    exec: countingGh(counter, (file: string, args: readonly string[], options?: ExecOptions): ExecResult => deps.exec(file, args, options)),
    execAsync: countingGh(counter, (file: string, args: readonly string[], options?: ExecOptions): Promise<ExecResult> => deps.execAsync(file, args, options)),
  };
}

function countingGh<Result>(counter: CallCounter, run: (file: string, args: readonly string[], options?: ExecOptions) => Result) {
  return (file: string, args: readonly string[], options?: ExecOptions): Result => {
    if (file === "gh") counter.record(args);
    return run(file, args, options);
  };
}
