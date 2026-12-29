import type { CodeHost } from "../../plugins/contracts/code-host.ts";
import type { TicketSource } from "../../plugins/contracts/tracker.types.ts";
import type { Ticket } from "../../plugins/contracts/tracker-records.types.ts";
import type { Queue, RunChoice } from "../queue/queue-entries-and-outcomes.ts";
import type { RepeatedReads } from "../repeated-reads/repeated-reads.ts";
import type { NothingToFile } from "../run-filing/nothing-to-file.types.ts";
import type { DependencyState, Entry } from "./filed.types.ts";
import type { TicketRequest } from "./request.types.ts";

/** What the dependency sweep is given: the code host, the tracker and the queue, the state file, the repositories and the board's settings, and the clock and log. */
export type DependencySweepDependencies = Readonly<{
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
  /** The rule for the reads the sweep asks again by itself (HEY-448). */
  reads: Pick<RepeatedReads, "missed" | "answered">;
  /** What the writer run `writerRun` found when it ended with nothing to file and has since been cleared off the board (HEY-555), or null. Absent: such a run is asked again. */
  foundNothing?: (writerRun: string) => Promise<NothingToFile | null>;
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
  deps: DependencySweepDependencies;
  state: DependencyState;
  commit: () => void;
  memory: Memory;
  record: (key: string, entry: Entry) => void;
  recordRerun: (recorded: string, head: string) => void;
  forgetReruns: (recorded: readonly string[]) => void;
}>;
