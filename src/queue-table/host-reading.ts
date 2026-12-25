/**
 * The host's CPU, memory-paging and git-process readings, and the verdict on whether the host is contended, with the remedy for who is using it.
 */
import { execFileSync } from "node:child_process";
import { ask } from "./read-or-null.ts";

/** How many processes to name. Enough to see a pattern, few enough to read in a table. */
const CONSUMERS_SHOWN = 5;

/** Concurrent git processes above which a carry is contending rather than working. */
export const GIT_PROCESS_CEILING = 10;

/** Load average above which the gate is slow because the host is, not because anything is wrong. */
export const LOAD_CEILING = 12;

/** Processes that are this org's own work, so the relief advice can tell ours from everyone else's. */
const OURS = /^(node|npm|git|tsc|tsx|esbuild|Claude|claude)/;

/** A user application whose presence means a person is USING this machine, not just sharing it. */
const A_PERSON_IS_USING_THIS_MACHINE = /^(zoom\.us|Google Chrome|Safari|Firefox|Slack|Teams|obs|QuickTime)/i;

/**
 * `load` and `gitProcesses` are nullable even though `os.loadavg()` cannot fail today, so a reader cannot take a missing reading for `false` in `host.load > LOAD_CEILING`.
 */
export type HostState = {compressedMb: number, inactiveMb: number, freeMb: number, pageouts: number, load: number | null, gitProcesses: number | null, worktrees: number, topConsumers?: {pid: string, cpu: number, command: string}[] | null};

export function memoryReadings(stat: string) {
  const pageSize = Number((/page size of (\d+)/.exec(stat) ?? [])[1] ?? 16384);
  return {
    compressedMb: pagesMb(stat, pageSize, "Pages occupied by compressor"),
    inactiveMb: pagesMb(stat, pageSize, "Pages inactive"),
    freeMb: pagesMb(stat, pageSize, "Pages free"),
    pageouts: countOf(stat, "Pageouts"),
  };
}

function pagesMb(stat: string, pageSize: number, label: string): number {
  const match = new RegExp(`${label}:\\s+(\\d+)`).exec(stat);
  return match ? Math.round((Number(match[1]) * pageSize) / 1048576) : 0;
}

function countOf(stat: string, label: string): number {
  const match = new RegExp(`${label}:\\s+(\\d+)`).exec(stat);
  return match ? Number(match[1]) : 0;
}

/**
 * @param host the host's reading from `hostState`, or null when it could not be read
 * @param previousPageouts a prior table's reading, so paging reads as a DELTA
 */
export function renderHost(host: HostState | null, previousPageouts: number | null = null): { lines: string[]; incomplete: boolean; } {
  if (!host) return { lines: ["   ? could not read the host"], incomplete: true };
  const consumers = host.topConsumers ?? null;
  const lines = [...hostReadingLines(host, previousPageouts), ...consumerLines(consumers)];
  const { contended, unknown } = hostContention(host);
  if (unknown.length > 0) lines.push(...unknownLines(unknown));
  if (contended) lines.push(...contendedLines(consumers));
  return { lines, incomplete: false };
}

function hostReadingLines(host: HostState, previousPageouts: number | null): string[] {
  const delta = previousPageouts === null
    ? "(no baseline yet)"
    : `+${host.pageouts - previousPageouts} since the last table`;
  return [
    `   compressed ${host.compressedMb} MB   inactive ${host.inactiveMb} MB   free ${host.freeMb} MB`,
    `   pageouts ${delta}   load ${host.load === null ? "?" : host.load.toFixed(2)}   `
      + `git ${host.gitProcesses ?? "?"}   `
      + `worktrees ${host.worktrees}`,
  ];
}

function consumerLines(consumers: ReturnType<typeof topConsumers>): string[] {
  if (consumers === null) return ["   ? could not read the CPU consumers -- contention below is a verdict without a cause"];
  if (consumers.length === 0) return [];
  return ["   using the CPU: "
    + consumers.map((c) => `${c.command} ${c.cpu.toFixed(0)}%`).join("   ")];
}

function unknownLines(unknown: string[]): string[] {
  return [`   ^ COULD NOT READ: ${unknown.join(", ")} -- not a reading of zero, and not a`,
    "     verdict that the host is fine. Every threshold below is answered on what was read."];
}

function contendedLines(consumers: ReturnType<typeof topConsumers>): string[] {
  return ["   ^ THE HOST IS CONTENDED. A carry is a merge plus a pre-push gate running lint and",
    "     typecheck; at this load those are minutes rather than seconds. A PR that is not carried",
    "     right now is a busy machine, NOT an idle owner -- do not name people for it.",
    ...reliefFor(consumers)];
}

/**
 * Whether the host is contended, and which readings are missing. A missing reading is not zero: a metric that fails into the reassuring answer "the host is fine" is worse than no metric, because it is believed.
 * @param host the host's readings
 * @param host.load the one-minute load average, or null when it could not be read
 * @param host.gitProcesses the number of running git processes, or null when it could not be counted
 */
export function hostContention(host: { load: number | null; gitProcesses: number | null; }): { contended: boolean; unknown: string[]; } {
  const unknown = [];
  if (host.load === null || Number.isNaN(host.load)) unknown.push("load");
  if (host.gitProcesses === null) unknown.push("git process count");
  const isContended = (host.load !== null && !Number.isNaN(host.load) && host.load > LOAD_CEILING)
    || (host.gitProcesses !== null && host.gitProcesses > GIT_PROCESS_CEILING);
  return { contended: isContended, unknown };
}

/**
 * What to do, derived from who is using the CPU, because the remedies are disjoint and picking the wrong one costs the whole cycle. Advice that names the wrong cause is worse than none, because sessions act on it and the load does not move.
 * @param consumers the processes using the CPU, most first, or null when they could not be read
 */
export function reliefFor(consumers: { command: string; cpu: number; }[] | null): string[] {
  if (consumers === null) return ["     No CPU reading, so no cause -- do not guess at a remedy."];
  const ours = consumers.filter((c) => OURS.test(c.command));
  const person = consumers.filter((c) => A_PERSON_IS_USING_THIS_MACHINE.test(c.command));
  const spotlight = consumers.filter((c) => c.command.startsWith("mds"));
  return [...personLines(person), ...spotlightLines(spotlight), ...ownLoadLines(ours)];
}

function personLines(person: { command: string; }[]): string[] {
  if (person.length === 0) return [];
  return [`     THROTTLED -- SOMEBODY IS USING THIS MACHINE (${person.map((c) => c.command).join(", ")}).`,
    "     Our load is competing with their session, not just with itself: carries serialise,",
    "     one push at a time across all sessions, no parallel suites from any session, sweeps",
    "     paused -- until this line is gone. The word is here so a reader can SEE the state."];
}

function spotlightLines(spotlight: { command: string; }[]): string[] {
  if (spotlight.length === 0) return [];
  return ["     Spotlight is indexing the worktrees. Prune every one whose PR has merged. The",
    "     `.metadata_never_index` marker does NOT help -- measured, no effect; it is honoured at a",
    "     volume root only, and per-directory exclusion is the Privacy list, a machine-owner action."];
}

function ownLoadLines(ours: { command: string; cpu: number; }[]): string[] {
  if (ours.length === 0) {
    return ["     NONE of the top five is ours. Serialising our own work will not move this load;",
      "     the cost is being paid by something we do not control, so wait rather than throttle harder."];
  }
  return [`     Ours, and stoppable now: ${ours.map((c) => `${c.command} ${c.cpu.toFixed(0)}%`)
    .join(", ")}. A full local suite belongs in CI -- the pre-push gate is enough.`];
}


/**
 * The five processes actually using the CPU. A contended verdict without its consumer has no remedy: serialising pushes fixes nine sessions running tests, and does nothing for Spotlight indexing worktrees.
 * `ps -r` is used, not `top -l 1`, because a single `top` sample has no interval to measure against and reads `0.0` for every process.
 */
export function topConsumers(): { pid: string; cpu: number; command: string; }[] | null {
  const out = ask(() => execFileSync("ps", ["-Ao", "pid,pcpu,comm", "-r"], { encoding: "utf8" }));
  if (out === null) return null;
  return out.split("\n").slice(1, CONSUMERS_SHOWN + 1).flatMap((line) => {
    const match = /^\s*(\d+)\s+([\d.]+)\s+(.+)$/.exec(line);
    return match ? [{ pid: match[1], cpu: Number(match[2]), command: match[3].split("/").pop() ?? match[3] }] : [];
  });
}

/**
 * Concurrent `git` processes, or null when `pgrep` could not be asked. Its own exit status tells the two apart: it exits 1 for "no process matched" and 2 or more for "I could not look", so a control probe would share that failure and could not tell them apart.
 */
export function gitProcessCount(): number | null {
  try {
    return execFileSync("pgrep", ["-x", "git"], { encoding: "utf8" })
      .trim().split("\n").filter(Boolean).length;
  } catch (error) {
    return (error as {status?: number}).status === 1 ? 0 : null;
  }
}