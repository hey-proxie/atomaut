/**
 * The dependencies the MCP, repository-move and settings routes are built from, each read from the board that holds them.
 */
import { boardGuard } from "../missing-tickets/board.ts";
import { forgetMissing } from "../missing-tickets/post.ts";
import { existsSync } from "node:fs";
import { boardKeyPath } from "../remote-access/board-key.ts";
import { type McpRouteDeps } from "../board-routes/mcp-routes.ts";
import { withBoardRecord } from "../decisions/board-records.ts";
import { releaseWait } from "../queue/queue-blocker-wait.ts";
import { heldRuns } from "../queue/queue-pins.ts";
import { hostTreeOf } from "../settings/unknown-settings.ts";
import { runKnowledge } from "../settings-view/run-knowledge.ts";
import { TOOL_ROOT } from "../../install/paths.ts";
import { versionSettingsOf } from "../../install/tool-copy/version-settings.ts";
import { type MoveRouteDeps } from "../repo-holds/move-route.ts";
import { fileOnOwningBoard, movedRepoNamed, owningBoardDeps, type OwningBoardDeps } from "../repo-holds/owning-board.ts";
import { reviewedRepositoriesOf, warmOrigins, realOriginRun } from "../reviewer-port/reviewer-port.ts";
import { hostFilePath, type TicketSettings } from "../settings/settings.ts";
import type { View } from "../settings-view/settings-view.ts";
import { pageAddressOf } from "../board-routes/page-address-route.ts";
import { defaultHostDeps, readHost } from "../board-routes/host-route.ts";
import { reviewLimitsReaderOf } from "../review-limits/board-reader.ts";
import { noteFiled, noteRefused } from "../tracker-upkeep/sweep.ts";
import { recentlyArchivedIn } from "../tracker-upkeep/state.ts";
import { readRoute } from "../read-routes.ts";
import type { Board, BoardDeps } from "./board-types.ts";

/**
 * What the MCP routes act on (A11-476, A11-477): the tracker, the clock, the code host, and the repositories a bare `repo#n` is resolved against, the dependency sweep's when a test names them, else the reviewer gate's;
 * the pool's read of a run's terminal (A11-479) and its review by hand (HEY-5) and its following of a pull request no run opened, when the pool has them; the address of the board's page (A11-480), from the exposure, as the terminal's is; and the host file a setting is read and set in (A11-504).
 *
 * @param board the board the MCP routes act on
 */
export function mcpDepsOf(board: Board): McpRouteDeps {
  const { deps } = board;
  const { readPane, review, following } = board.pool;
  return { source: board.source, now: board.now, queue: () => board.store.get(), stateDir: board.settings.stateDir, codeHost: deps.codeHost, repositories: async () => deps.repositories?.() ?? gateRepositories(deps.settings.clones),
    pageAddress: () => pageAddressOf(deps.exposure, deps.settings.uiPort), monitoringLogs: deps.settings.monitoring?.logs ?? null, ...(readPane === undefined ? {} : { pane: readPane }), ...(review === undefined ? {} : { review }), ...(following === undefined ? {} : { following }), ...hostReaderOf(deps), settings: settingKeysOf(board), ...limitNotesOf(board),
    say: (line) => void process.stderr.write(`ticket:serve: ${line}\n`),
    movedRepo: (repo) => movedRepoNamed(board.store.get(), repo), fileElsewhere: (movedTo, filing) => fileOnOwningBoard(owningDepsOf(board), movedTo, filing),
    recorded: (key, text) => board.store.set(withBoardRecord(board.store.get(), key, text)),
    unlinked: (blocker, waiter) => releaseUnlinked(board, blocker, waiter),
    commented: (key) => forgetMissing(boardGuard(board.settings.stateDir, board.now), key) };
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

/** The host's health as this board reads it, with its `pressure` when the board has a jobserver (HEY-143), and its reviewer's Codex limits when the reviewer its `settings` name is the atomic one (HEY-397). */
function hostReaderOf({ pressure, settings }: BoardDeps): Pick<McpRouteDeps, "host"> {
  const limits = reviewLimitsReaderOf(settings.providers.blocks.reviewer);
  return pressure === undefined && limits === undefined ? {} : { host: () => readHost(defaultHostDeps(pressure, limits)) };
}

/**
 * How this board finds and reaches the board that owns a moved repository (HEY-138).
 *
 * @param board its settings name this instance's port and key file
 */
function owningDepsOf(board: Pick<Board, "settings">): OwningBoardDeps {
  return owningBoardDeps({ port: board.settings.port, keyPath: boardKeyPath(board.settings.stateDir) });
}

/**
 * What the move of a ticket to the board that owns its repository acts on (HEY-138, HEY-318): the queue, the tracker, the pool's Remove, Dismiss and hold on starts, the owning board and the record of moves.
 *
 * @param board what holds them
 */
export function moveDepsOf(board: Board): MoveRouteDeps {
  const { store, source, now, pool, wake } = board;
  return { store, source, now, remove: (key) => pool.remove(key), dismiss: (key) => pool.dismiss(key), holdStart: (key) => pool.holdStart?.(key) ?? (() => {}), wake, stateDir: board.settings.stateDir, owning: owningDepsOf(board) };
}

/** What the write route tells of the tracker's plan limit (A11-535), into `stateDir`'s record at `now`: a refused new ticket is reported in `needs_attention` at once, and a filed one ends the report. */
function limitNotesOf({ settings: { stateDir }, now }: Pick<Board, "settings" | "now">): Pick<McpRouteDeps, "noteRefused" | "noteFiled" | "recentlyArchived"> {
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
  } catch (err) {
    void err;
    return [];
  }
}

/**
 * What `atomaut mcp`'s `config` reads and sets a host setting through (A11-504): the host file and the queue file this board reads, and the Settings page's own view of them, read by the page's own `GET /api/settings`.
 *
 * @param board the board whose files are read
 */
function settingKeysOf(board: Board): NonNullable<McpRouteDeps["settings"]> {
  const { paths } = board;
  return { hostPath: paths.hostPath ?? hostFilePath(), ...(paths.queuePath === undefined ? {} : { queuePath: paths.queuePath }), exists: existsSync, runKnowledge: (key, value) => runKnowledge({ runs: heldRuns(board.store.get()), ownRoot: TOOL_ROOT, known: hostTreeOf(), settingsOf: versionSettingsOf }, key, value),
    view: async () => ((await readRoute(board, { method: "GET", path: "/api/settings", query: new URLSearchParams() })) as [number, View])[1] };
}
