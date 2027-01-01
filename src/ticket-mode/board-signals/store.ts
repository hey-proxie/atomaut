// @ts-check
/**
 * The board's signals (A11-533): what the board's own reads found that needs attention, one list per source, in one file. THE SHARED POINT FOR A11-535 AND A11-534: a tracker near its issue limit (A11-535) and a workflow
 * whose runs never start (A11-534) are each found by a read on the board's side, not in the queue. Each source writes its own list here (`setSignals`), `GET /api/board-signals` serves them all, and `needs_attention` lists
 * each as an item. A new source adds its kind and its source name, and edits nothing else.
 */
import { join } from "node:path";

import { readKept, writeKept } from "../../lib/state-files/kept-writes.ts";
import type { BoardSignal, BoardSignalsFile } from "./store.types.ts";

export type { BoardSignal } from "./store.types.ts";

/** The kinds of signal, each one item kind of `needs_attention`. */
export const BOARD_SIGNAL_KINDS = ["tracker-full", "workflow-not-starting", "ticketless-pull", "approval-not-covering-head", "unread-pull", "stalled", "target-missed", "filing-held", "idle-fill-cap", "claude-login", "needs-you", "run-frozen", "pressure-cause", "unblocked-idle", "long-wait", "reviewer-stalled", "board-load", "auto-update-stopped", "failure-repeats", "round-not-done", "release-failed", "scheduled-run-failed", "scheduled-run-no-machine", "followed-pull", "followed-pull-waiting", "review-hold-failed", "reviewer-missing", "store-restarted", "dashboard-not-installed", "github-allowance-low", "github-allowance-unread"] as const;
export type BoardSignalKind = (typeof BOARD_SIGNAL_KINDS)[number];

/** The sources that write signals, each replacing its own list. */
export const BOARD_SIGNAL_SOURCES = ["tracker-upkeep", "workflow-startups", "ticketless-pulls", "approval-coverage", "unread-pulls", "stalls", "readings", "board-filing", "idle-fill", "claude-login", "repo-moves", "run-frozen", "pressure-watch", "unblocked", "fleet-boxes", "suite-slots", "reviewer-stalls", "review-checkouts", "review-blocks", "board-load", "auto-update", "failure-alerts", "dropped-rounds", "release-runs", "unreviewed-greens", "scheduled-runs", "followed-pulls", "review-holds", "unacquired-jobs", "reviewer-missing", "store-restarts", "dashboard-files", "github-allowances"] as const;
export type BoardSignalSource = (typeof BOARD_SIGNAL_SOURCES)[number];

/** Sources no longer written, whose list is dropped from the file at the next write: `host-memory`, the fixed hold the pressure guard replaced (HEY-143). */
const RETIRED_SOURCES: ReadonlySet<string> = new Set(["host-memory"]);

/** The file the signals are kept in, in the board's state directory `stateDirectory`. */
export const boardSignalsPath = (stateDirectory: string): string => join(stateDirectory, "board-signals.json");

const isPlainObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

const isSignal = (value: unknown): value is BoardSignal => isPlainObject(value) && typeof value.kind === "string" && (value.key === null || typeof value.key === "string")
  && typeof value.reason === "string" && (value.since === null || typeof value.since === "number") && typeof value.act === "string" && (value.target === undefined || typeof value.target === "string");

/**
 * Whether `value` is what {@link setSignals} writes: each known source a list of signals. A source this version does not know (one a newer release wrote, before a roll back) is left unread rather than refused: refused,
 * it would stop every source's signals being read or written until the file was deleted (A11-542). A kind it does not know is read for the same reason (HEY-369), and is listed as watching.
 */
const isSignalsFile = (value: unknown): value is BoardSignalsFile => isPlainObject(value)
  && BOARD_SIGNAL_SOURCES.every((source) => value[source] === undefined || (Array.isArray(value[source]) && value[source].every(isSignal)));

/** Every source's signals in `stateDirectory`, in the order of {@link BOARD_SIGNAL_SOURCES}; none for a missing file. A file that cannot be read THROWS. */
export const loadSignals = (stateDirectory: string): BoardSignal[] => {
  const file = loadFile(stateDirectory);
  return BOARD_SIGNAL_SOURCES.flatMap((source) => file[source] ?? []);
};

/**
 * Replace `source`'s signals in `stateDirectory` with `signals`, leaving the other sources' as they are: the whole file is written beside the old one, to a temporary file of the source's own, then renamed over it. The read, the write and
 * the rename are one synchronous step, and the sweep runs its sources one at a time (`syncBoardSignals`), so no source's list is lost to another's write.
 */
export function setSignals(stateDirectory: string, source: BoardSignalSource, signals: readonly BoardSignal[]): void {
  const path = boardSignalsPath(stateDirectory);
  const kept = Object.fromEntries(Object.entries(loadFile(stateDirectory)).filter(([each]) => !RETIRED_SOURCES.has(each)));
  void writeKept(path, `${JSON.stringify({ ...kept, [source]: signals }, null, 2)}\n`);
}

/** The file in `stateDirectory` as written, or none when there is no file. One that cannot be read THROWS: read as empty it would say nothing needs attention. */
function loadFile(stateDirectory: string): BoardSignalsFile {
  const path = boardSignalsPath(stateDirectory);
  const text = readKept(path);
  if (text === null) return {};
  const parsed: unknown = JSON.parse(text);
  if (!isSignalsFile(parsed)) throw new Error(`${path} is not a record of the board's signals`);
  return parsed;
}
