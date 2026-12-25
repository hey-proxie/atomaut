// @ts-check
import { dirname, join } from "node:path";
import type { CodeHost } from "../../plugins/contracts/code-host.ts";
import type { Queue, RunChoice } from "../queue/queue-entries-and-outcomes.ts";
import { cloneKeyForRepository, reviewedRepositoriesOf, warmOrigins, realOriginRun } from "../reviewer-port/reviewer-port.ts";
import type { OriginReader } from "../reviewer-port/reviewer-port.types.ts";
import type { TicketSettings } from "../settings/index.types.ts";
import type { Ticket, TicketSource } from "../ticket-source/source.ts";
import { dependencyUpdateSweep, type DependencySweepDeps } from "./sweep.ts";
import { defectRequests } from "../instance-health/watchdog-defect.ts";
import { readRecord, watchdogPath } from "../instance-health/watchdog-record.ts";
import { fixRequests } from "../main-red/fix-request.ts";
import { scheduledFixRequestsOf } from "../scheduled-runs/fix-request.ts";
import { scheduledRunsPath } from "../scheduled-runs/state.ts";

/** The file the sweep keeps what it asked for in: beside the queue, in the board's tickets directory. */
export const DEPENDENCY_TICKETS_FILE = "dependency-tickets.json";

/** What the board gives the sweep: its settings, tracker, code host, queue and the one queue add, and where its queue file and saved choice are. */
export type BoardDependencies = Readonly<{
  settings: TicketSettings;
  source: TicketSource;
  codeHost: CodeHost;
  store: Readonly<{ get: () => Queue; set: (next: Queue) => void }>;
  queuePath: string;
  /** The saved choice, read fresh: the model and effort a queued ticket runs with, and the writer's own when one is chosen. */
  choice: () => Readonly<{ model: string; effort: string; writerModel?: string; writerEffort?: string }>;
  queueTickets: (tickets: readonly Ticket[], choice: RunChoice, options: { plan: boolean }) => void;
  wake: () => void;
  now: () => number;
  /** The repositories (`owner/name`) to watch: the ones the reviewer gate names, unless a test names its own. */
  repositories?: () => readonly string[];
  /** Further requests for the writer, given what the sweep has recorded, such as the kinds of unrouted wait (A11-461). Absent: none. */
  moreRequests?: NonNullable<DependencySweepDeps["requests"]>;
}>;

/** The defect requests the watchdog's record at `path` calls for. A record that cannot be read asks for none, and the board says so (once for each reason): unknown history is not "no restarts" (A11-363). */
const saidUnreadable = new Set<string>();

/**
 * The sweep over the board's own collaborators. Its writer is `tickets.writer` on the model and effort the Settings page chose for it, and a ticket it queues runs on the saved choice. The clones' origins are read before each sweep, so its repositories and clone keys come from that cache rather than from a `git` it waits on for each clone.
 * @param board what the board gives the sweep
 */
export function boardDependencySweep(board: BoardDependencies): () => Promise<void> {
  const { settings } = board;
  let remote: OriginReader = () => undefined;
  const sweep = dependencyUpdateSweep(sweepDependenciesOf(board, () => remote));
  return async () => {
    remote = await warmOrigins(settings.clones, realOriginRun);
    return sweep();
  };
}

function sweepDependenciesOf(board: BoardDependencies, readRemote: () => OriginReader): DependencySweepDeps {
  const { settings, choice } = board;
  return {
    codeHost: board.codeHost, source: board.source, store: board.store, statePath: join(dirname(board.queuePath), DEPENDENCY_TICKETS_FILE),
    repositories: board.repositories ?? (() => reviewedRepositoriesOf(settings.clones, readRemote())), clones: settings.clones, cloneKeyOf: (repository) => gateCloneKeyOf(settings.clones, repository, readRemote()),
    dependencyEpic: settings.dependencyEpic ?? null, toolRepository: settings.toolRepository ?? null,
    writer: () => (settings.writer === null ? null : { model: choice().writerModel ?? settings.writer.model, effort: choice().writerEffort ?? settings.writer.effort }),
    runChoice: () => ({ model: choice().model, effort: choice().effort }),
    queueTickets: board.queueTickets, wake: board.wake, now: board.now, log: (line) => process.stderr.write(`ticket:serve: ${line}\n`),
    requests: (tickets) => [...defectRequestsOf(watchdogPath(settings.stateDir), board.now()), ...(settings.fixRedMain === true ? [...fixRequests(board.store.get(), tickets), ...scheduledFixRequestsOf(scheduledRunsPath(settings.stateDir))] : []), ...(board.moreRequests?.(tickets) ?? [])],
  };
}

export function defectRequestsOf(path: string, now: number): ReturnType<typeof defectRequests> {
  try {
    return defectRequests(readRecord(path), now);
  } catch (err) {
    noteUnreadableRecord(err);
    return [];
  }
}

function noteUnreadableRecord(err: unknown): void {
  const why = String((err as Error)?.message ?? err).split("\n")[0] ?? "it cannot be read";
  if (!saidUnreadable.has(why)) process.stderr.write(`ticket:serve: the watchdog's record cannot be read (${why}), so no defect ticket is asked for from it until it can\n`);
  saidUnreadable.add(why);
}

/**
 * The key the clone of `repository` is listed under, or undefined when the reviewer gate is not loaded: the form then names the repository's own name. A host that cannot load the gate is told so by the sweep's own read of the repositories, so the error is not said here.
 * @param clones the clone path of each repository key
 * @param repository the repository, as `owner/name`
 * @param remote the reader of the clones' origins
 */
function gateCloneKeyOf(clones: Readonly<Record<string, string>>, repository: string, remote: OriginReader): string | undefined {
  try {
    return cloneKeyForRepository(clones, repository, remote);
  } catch (err) {
    void err;
    return undefined;
  }
}
