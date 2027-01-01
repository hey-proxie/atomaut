/**
 * The dependencies the MCP, repository-move and settings routes are built from, each read from the board that holds them.
 */
import { existsSync } from "node:fs";

import { TOOL_ROOT } from "../../install/paths.ts";
import { versionSettingsOf } from "../../install/tool-copy/version-settings.ts";
import { defaultHostDependencies, hostReader } from "../board-routes/host-route.ts";
import type { HostReader } from "../board-routes/host-route.types.ts";
import type { McpRouteDependencies } from "../board-routes/mcp-routes.types.ts";
import { pageAddressOf } from "../board-routes/page-address-route.ts";
import { readClaudeLimits } from "../claude-limits/reading.ts";
import type { ReadWindows } from "../claude-limits/reading.types.ts";
import { boardRecorderOf } from "../decisions/board-records.ts";
import { hostFilePath } from "../jobserver/ticket-state-directory.ts";
import { boardGuard } from "../missing-tickets/board.ts";
import { forgetMissing } from "../missing-tickets/post.ts";
import { messageOf } from "../pool/pool-state.ts";
import type { Queue } from "../queue/queue-entries-and-outcomes.ts";
import { heldRuns } from "../queue/queue-pins.ts";
import { forgetTrackerState } from "../queue/steps/queue-next-step/early-completion.ts";
import { releaseWait } from "../queue/waits/queue-blocker-wait.ts";
import type { BlockersUnread, LinkWrite } from "../queue/waits/queue-start-reads.types.ts";
import { readRoute } from "../read-routes.ts";
import { boardKeyPath } from "../remote-access/board-key.ts";
import type { MoveRouteDependencies } from "../repo-holds/move-route.types.ts";
import { fileOnOwningBoard, movedRepositoryNamed, owningBoardDependencies } from "../repo-holds/owning-board.ts";
import type { OwningBoardDependencies } from "../repo-holds/owning-board.types.ts";
import { reviewLimitsReaderOf } from "../review-limits/board-reader.ts";
import { realOriginRun, reviewedRepositoriesOf, warmOrigins } from "../reviewer-port/reviewer-port/clone-repositories.ts";
import type { TicketSettings } from "../settings/index.types.ts";
import { hostTreeOf } from "../settings/unknown-settings.ts";
import { runKnowledge } from "../settings-view/run-knowledge.ts";
import type { View } from "../settings-view/settings-view.types.ts";
import { recentlyArchivedIn } from "../tracker-upkeep/state.ts";
import { noteFiled, noteRefused } from "../tracker-upkeep/sweep.ts";
import type { Board } from "./board-types.types.ts";

/**
 * What the MCP routes act on (A11-476, A11-477): the tracker, the clock, the code host, and the repositories a bare `repo#n` is resolved against, the dependency sweep's when a test names them, else the reviewer gate's;
 * the pool's read of a run's terminal (A11-479) and of when its transcripts last grew (HEY-427) and its review by hand (HEY-5) and its following of a pull request no run opened, when the pool has them; the address of the board's page (A11-480), from the exposure, as the terminal's is; and the host file a setting is read and set in (A11-504).
 *
 * @param board the board the MCP routes act on
 */
export function mcpDependenciesOf(board: Board): McpRouteDependencies {
  const { deps } = board;
  const { readPane, review, following, personHold, transcriptAt } = board.pool;
  return { source: board.source, now: board.now, queue: () => board.store.get(), stateDir: board.settings.stateDir, codeHost: deps.codeHost, repositories: async () => deps.repositories?.() ?? gateRepositories(deps.settings.clones),
    pageAddress: () => pageAddressOf(deps.exposure, deps.settings.uiPort), monitoringLogs: deps.settings.monitoring?.logs ?? undefined, monitoringMetrics: deps.settings.monitoring?.metrics ?? undefined, ...(readPane !== undefined && { pane: readPane }), ...(review !== undefined && { review }), ...(following !== undefined && { following }), ...(personHold !== undefined && { personHold }), ...(transcriptAt !== undefined && { transcriptAt }), ...hostReaderOf(board), settings: settingKeysOf(board), ...limitNotesOf(board),
    say: (line) => void process.stderr.write(`ticket:serve: ${line}\n`),
    movedRepo: (repository) => movedRepositoryNamed(board.store.get(), repository), fileElsewhere: (movedTo, filing) => fileOnOwningBoard(owningDependenciesOf(board), movedTo, filing),
    recorded: boardRecorderOf(board.store),
    unlinked: (blocker, waiter) => releaseUnlinked(board, blocker, waiter), linkWritten: (write) => rereadLinked(board, write),
    commented: (key) => forgetMissing(boardGuard(board.settings.stateDir, board.now), key),
    moved: (key) => board.store.set(forgetTrackerState(board.store.get(), key)) };
}

/** A person removed the relation `blocker` blocks `waiter` on `board` (HEY-248): the waiter's queued run, if the board stopped it for a wait on `blocker`, no longer waits on it, and the pool is woken to start it. */
function releaseUnlinked(board: Board, blocker: string, waiter: string): void {
  const { store, now, wake } = board;
  const before = store.get();
  const after = releaseWait(before, { key: waiter, blockers: [blocker], by: "unlink", now: now() });
  if (after === before) return;
  store.set(after);
  process.stderr.write(`ticket:serve: ${waiter} no longer waits on ${blocker}: a person removed the relation\n`);
  wake();
}

/** A `blocks` link `write` was made or removed on `board` (HEY-588): the blocked ticket's blockers are read again, and the pool is woken to look for work, whether or not they could be. */
async function rereadLinked(board: Board, write: LinkWrite): Promise<BlockersUnread | null> {
  const unread = await board.pool.rereadBlockers?.(write) ?? null;
  board.wake();
  return unread;
}

/**
 * The host's health as this board reads it, with its pressure when the board has a jobserver (HEY-143), its reviewer's Codex limits when the reviewer is the atomic one (HEY-397), and Claude's allowance as its live runs last said it (HEY-497).
 * @param board what is read
 * @param board.deps names the jobserver's `pressure` and, in its settings, the reviewer
 * @param board.store holds the runs
 * @param board.settings names the state folder
 */
function hostReaderOf(board: Board): Pick<McpRouteDependencies, "host"> {
  const made = hostReaders.get(board) ?? newHostReader(board);
  hostReaders.set(board, made);
  return { host: made };
}

/** Each board's one kept reader: its parts hold the read under way and the last reading, and these dependencies are built again for every request. */
const hostReaders = new WeakMap<Board, HostReader>();

/** A reader of a board's host: `deps` give its pressure and reviewer, `store` its runs, `settings` its state folder. */
function newHostReader({ deps, store, settings }: Board): HostReader {
  const { pressure } = deps;
  const reviewLimits = reviewLimitsReaderOf(deps.settings.providers.blocks.reviewer);
  const claudeLimits = () => claudeLimitsOrNone(store.get(), settings);
  return hostReader(defaultHostDependencies({ claudeLimits, ...(pressure !== undefined && { pressure }), ...(reviewLimits !== undefined && { reviewLimits }) }));
}

/** Claude's allowance from the live runs of `queue` under the state folder of `settings`, or none, said on the error stream, when a file cannot be read: one file must not cost the whole host read. */
async function claudeLimitsOrNone(queue: Queue, settings: TicketSettings): Promise<ReadWindows | null> {
  try {
    return await readClaudeLimits(queue, settings);
  } catch (error) {
    process.stderr.write(`ticket:serve: Claude's limits could not be read: ${messageOf(error).split("\n", 1)[0]}\n`);
    return null;
  }
}

/**
 * How this board finds and reaches the board that owns a moved repository (HEY-138).
 *
 * @param board its settings name this instance's port and key file
 */
function owningDependenciesOf(board: Pick<Board, "settings">): OwningBoardDependencies {
  return owningBoardDependencies({ port: board.settings.port, keyPath: boardKeyPath(board.settings.stateDir) });
}

/**
 * What the move of a ticket to the board that owns its repository acts on (HEY-138, HEY-318): the queue, the tracker, the pool's Remove, Dismiss and hold on starts, the owning board and the record of moves.
 *
 * @param board what holds them
 */
export function moveDependenciesOf(board: Board): MoveRouteDependencies {
  const { store, source, now, pool, wake } = board;
  return { store, source, now, remove: (key) => pool.remove(key), dismiss: (key) => pool.dismiss(key), holdStart: (key) => pool.holdStart?.(key) ?? (() => {}), wake, stateDir: board.settings.stateDir, owning: owningDependenciesOf(board) };
}

/** What the write route tells of the tracker's plan limit (A11-535), into `stateDir`'s record at `now`: a refused new ticket is reported in `needs_attention` at once, and a filed one ends the report. */
function limitNotesOf({ settings: { stateDir }, now }: Pick<Board, "settings" | "now">): Pick<McpRouteDependencies, "noteRefused" | "noteFiled" | "recentlyArchived"> {
  return { noteRefused: (message) => noteRefused(stateDir, message, now()), noteFiled: () => noteFiled(stateDir), recentlyArchived: () => recentlyArchivedIn(stateDir) };
}

/**
 * The repositories the board works in, as the reviewer gate names them (the clones' origins read first), or none when the gate does not load: a bare `repo#n` then names no repository, and the refusal says so.
 *
 * @param clones the board's clones, whose origins are read
 */
async function gateRepositories(clones: TicketSettings["clones"]): Promise<readonly string[]> {
  try {
    return reviewedRepositoriesOf(clones, await warmOrigins(clones, realOriginRun));
  } catch (error) {
    void error;
    return [];
  }
}

/**
 * What `atomaut mcp`'s `config` reads and sets a host setting through (A11-504): the host file and the queue file this board reads, and the Settings page's own view of them, read by the page's own `GET /api/settings`.
 *
 * @param board the board whose files are read
 */
function settingKeysOf(board: Board): NonNullable<McpRouteDependencies["settings"]> {
  const { paths } = board;
  return { hostPath: paths.hostPath ?? hostFilePath(), ...(paths.queuePath !== undefined && { queuePath: paths.queuePath }), exists: existsSync, runKnowledge: (key, value) => runKnowledge({ runs: heldRuns(board.store.get()), ownRoot: TOOL_ROOT, known: hostTreeOf(), settingsOf: versionSettingsOf }, key, value),
    view: async () => ((await readRoute(board, { method: "GET", path: "/api/settings", query: new URLSearchParams() })) as [number, View])[1] };
}
