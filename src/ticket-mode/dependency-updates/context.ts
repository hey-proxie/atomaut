// @ts-check
import type { CodeHost } from "../../plugins/contracts/code-host.types.ts";
import type { Queue, RunChoice } from "../queue/queue-entries-and-outcomes.ts";
import type { Ticket, TicketSource } from "../ticket-source/source.ts";
import { runningToolVersion } from "../../install/tool-copy/tool-versions.ts";
import type { TicketRequest } from "./request.ts";
import type { DependencyState, Entry } from "./filed.ts";

/** How long after a writer run made no ticket the same request is made again. */
export const RETRY_MS = 60 * 60 * 1000;
/** How many runs a request gets at that pace. */
export const MAX_ATTEMPTS = 3;
/** How long it waits between runs after that. */
export const SLOW_RETRY_MS = 24 * 60 * 60 * 1000;

export type DependencySweepDeps = Readonly<{
  codeHost: Pick<CodeHost, "readOwnLogin" | "readPullFeedback" | "readCheckLog" | "rerunFailedChecks" | "openDependencyPulls">;
  source: Pick<TicketSource, "read">;
  store: Readonly<{ get: () => Queue; set: (next: Queue) => void }>;
  /** `dependency-tickets.json`. */
  statePath: string;
  /** The repositories the board serves, as `owner/name`. */
  repositories: () => readonly string[];
  /** `tickets.dependencyEpic`: the ticket whose team every request is filed in, and which each dependency ticket relates to. Null when unset: then nothing is asked for. */
  dependencyEpic: string | null;
  /** `tickets.toolRepository`: the repository a defect of the tool is filed against, as `owner/name`. Null when unset: then no such defect is asked for. */
  toolRepository: string | null;
  /** The host's clones by name, so a request can name the repository's clone in its form. */
  clones: Readonly<Record<string, string>>;
  /** The key `clones` lists the clone of a repository (`owner/name`) under, when the host knows better than the repository's name. A test that names none is asked nothing. */
  cloneKeyOf?: (repository: string) => string | undefined;
  /** The writer's model and effort, or null when the machine names no `tickets.writer`: then nothing is asked for. */
  writer: () => Readonly<{ model: string; effort: string }> | null;
  /** The model and effort a ticket the sweep queues runs with. */
  runChoice: () => RunChoice;
  /** The board's one queue add (`POST /api/queue` uses it). */
  queueTickets: (tickets: readonly Ticket[], choice: RunChoice, options: { plan: boolean }) => void;
  wake: () => void;
  now: () => number;
  /** The tool's release the sweep runs on, or null when it cannot be read. Absent: the running tool's version (`runningToolVersion`). */
  release?: () => string | null;
  log: (line: string) => void;
  /**
   * Requests that are not a dependency pull request's: the watchdog's defects and the fixes of checks red on main, given what the sweep has recorded, by key. Each is asked for once by its key, as a pull
   * request's are, and settled by the same sweep. Absent: none.
   */
  requests?: (tickets: Readonly<Record<string, Entry>>) => readonly TicketRequest[];
}>;

/** What a sweep remembers between sweeps, in memory only: the lines it has said, and the count that keeps its run ids apart. */
export type Memory = { readonly said: Set<string>; sequence: number };

/**
 * One sweep: the dependencies, the state it read, the way to write it back, and what is remembered. `record` sets a key's entry, written back at the next `commit`; `recordRerun` records the head a group's failed checks were
 * rerun at, and `forgetReruns` forgets the heads of pull requests by their `owner/name#number`, each writing the state back when it changed it.
 */
export type SweepContext = Readonly<{
  deps: DependencySweepDeps;
  state: DependencyState;
  commit: () => void;
  memory: Memory;
  record: (key: string, entry: Entry) => void;
  recordRerun: (recorded: string, head: string) => void;
  forgetReruns: (recorded: readonly string[]) => void;
}>;


/**
 * Says a line once however many sweeps reach it: a skip or a refusal that stands is one line, not one per sweep.
 * @param sweep what the sweep shares: its dependencies and what it remembers
 * @param sweep.deps the sweep's dependencies
 * @param sweep.memory what the sweep remembers between sweeps
 * @param line the line to say
 */
export function sayOnce({ deps, memory }: Pick<SweepContext, "deps" | "memory">, line: string): void {
  if (memory.said.has(line)) return;
  memory.said.add(line);
  deps.log(line);
}

/**
 * The release a sweep runs on: what `release` answers, else the running tool's version. Null when it cannot be read.
 * @param given what the sweep was given
 * @param given.release the release it answers, when one is given
 */
export const releaseOf = ({ release = runningToolVersion }: Pick<DependencySweepDeps, "release">): string | null => release();

/**
 * Whether a key is to be asked for now: it has no entry; or the board could not queue the ticket its run made and has not yet asked again with the refusal, at once; or its last run made no ticket, an hour ago while it has
 * runs left at that pace, and after that a day ago, or at once when `release` is not the one that recorded the failure, so each release gets one more run. The retries run on the board's own clock, since no person is left to look.
 * @param entry the key's entry, or undefined when it has none
 * @param now the time, in milliseconds
 * @param release the running release, or null when it cannot be read
 */
export function due(entry: Entry | undefined, now: number, release: string | null): boolean {
  if (entry === undefined) return true;
  if (entry.state === "filed") return !entry.queue && entry.refusal !== undefined && entry.reasked !== true;
  if (entry.state !== "failed") return false;
  if (entry.attempts < MAX_ATTEMPTS) return now - entry.at >= RETRY_MS;
  return (release !== null && release !== entry.release) || now - entry.at >= SLOW_RETRY_MS;
}

/**
 * The first line of an error's message, for a log line.
 * @param err the error, or what was thrown
 */
export const firstLine = (err: unknown): string => String((err as Error)?.message ?? err).split("\n")[0]!;
