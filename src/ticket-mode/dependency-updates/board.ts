// @ts-check
import { dirname, join } from "node:path";

import { defectRequests } from "../instance-health/watchdog-defect.ts";
import { readRecord, watchdogPath } from "../instance-health/watchdog-record.ts";
import { fixRequests } from "../main-red/fix-request.ts";
import { callOutcomes } from "../outside-calls/call-outcomes.ts";
import { log } from "../pool/pool-state.ts";
import { readsOf } from "../repeated-reads/board-reads.ts";
import type { OriginReader } from "../reviewer-port/reviewer-port.types.ts";
import { cloneKeyForRepository, realOriginRun, reviewedRepositoriesOf, warmOrigins } from "../reviewer-port/reviewer-port/clone-repositories.ts";
import { nothingFoundIn } from "../run-filing/nothing-to-file.ts";
import { scheduledFixRequestsOf } from "../scheduled-runs/fix-request.ts";
import { scheduledRunsPath } from "../scheduled-runs/state.ts";
import { writerDirectory } from "../ticket-source/ticket-paths.ts";
import type { BoardDependencies, ReadRemote } from "./board.types.ts";
import type { DependencySweepDependencies } from "./context.types.ts";
import { dependencyUpdateSweep } from "./sweep.ts";
import type { DependencySweep } from "./sweep.types.ts";

/** The origin reader before the first sweep has read the clones: it finds none. */
const noRemote: OriginReader = () => undefined;

/** The file the sweep keeps what it asked for in: beside the queue, in the board's tickets directory. */
export const DEPENDENCY_TICKETS_FILE = "dependency-tickets.json";

/** The defect requests the watchdog's record at `path` calls for. A record that cannot be read asks for none, and the board says so (once for each reason): unknown history is not "no restarts" (A11-363). */
const saidUnreadable = new Set<string>();

/**
 * The sweep over the board's own collaborators. Its writer is `tickets.writer` on the model and effort the Settings page chose for it, and a ticket it queues runs on the saved choice. The clones' origins are read before each sweep, so its repositories and clone keys come from that cache rather than from a `git` it waits on for each clone.
 * @param board what the board gives the sweep
 */
export function boardDependencySweep(board: BoardDependencies): DependencySweep {
  const { settings } = board;
  let remote: OriginReader = noRemote;
  const sweep = dependencyUpdateSweep(sweepDependenciesOf(board, () => remote));
  return async () => {
    remote = await warmOrigins(settings.clones, realOriginRun);
    return sweep();
  };
}

function sweepDependenciesOf(board: BoardDependencies, readRemote: ReadRemote): DependencySweepDependencies {
  const { settings, choice } = board;
  return {
    codeHost: board.codeHost, source: board.source, store: board.store, statePath: join(dirname(board.queuePath), DEPENDENCY_TICKETS_FILE),
    repositories: board.repositories ?? (() => reviewedRepositoriesOf(settings.clones, readRemote())), clones: settings.clones, cloneKeyOf: (repository) => gateCloneKeyOf(settings.clones, repository, readRemote()),
    dependencyEpic: settings.dependencyEpic ?? null, toolRepository: settings.toolRepository ?? null,
    writer: () => (settings.writer === null ? null : { model: choice().writerModel ?? settings.writer.model, effort: choice().writerEffort ?? settings.writer.effort }),
    runChoice: () => ({ model: choice().model, effort: choice().effort }),
    foundNothing: (writerRun) => nothingFoundIn(writerDirectory(settings, writerRun)), queueTickets: board.queueTickets, wake: board.wake, now: board.now, log, reads: readsOf({ now: board.now, calls: callOutcomes }),
    requests: (tickets) => [...defectRequestsOf(watchdogPath(settings.stateDir), board.now()), ...(settings.fixRedMain === true ? [...fixRequests(board.store.get(), tickets), ...scheduledFixRequestsOf(scheduledRunsPath(settings.stateDir))] : []), ...(board.moreRequests?.(tickets) ?? [])],
  };
}

export function defectRequestsOf(path: string, now: number): ReturnType<typeof defectRequests> {
  try {
    return defectRequests(readRecord(path), now);
  } catch (error) {
    noteUnreadableRecord(error);
    return [];
  }
}

function noteUnreadableRecord(error: unknown): void {
  const why = String((error as Error)?.message ?? error).split("\n", 1)[0] ?? "it cannot be read";
  if (!saidUnreadable.has(why)) log(`the watchdog's record cannot be read (${why}), so no defect ticket is asked for from it until it can`);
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
  } catch (error) {
    void error;
    return undefined;
  }
}
