import type { BoardClient } from "../../mcp/board/board-client.types.ts";
import type { QueueRead } from "../../mcp/board/board-reads.types.ts";
import type { Routes } from "../../mcp/board/fake-board.test.support.types.ts";
import type { TicketSource } from "../../plugins/contracts/tracker.types.ts";
import type { ExecResult } from "../../plugins/manifest.ts";
import type { ViewEntry } from "../board-view/view-types-and-filters.ts";
import type { Queue } from "../queue/queue-entries-and-outcomes.ts";
import type { ClaudeBounds } from "../readiness/headless-claude.types.ts";
import type { OperatorSettings } from "../settings/index.types.ts";
import type { Offered, OperatorItem, OperatorLedger, Routed } from "./index.types.ts";

/** What the sweep needs: the settings (read at each turn), the state directory, the queue as the board holds it (its removals), the tracker's blockers, the board's own API, the headless model, the clock and the log. */
export type OperatorDependencies = Readonly<{
  settings: () => OperatorSettings;
  stateDir: string;
  queue: () => Queue;
  tracker: Pick<TicketSource, "blockers">;
  /** How long the blockers read may take; the board's default when left out. */
  readMs?: number;
  board: BoardClient;
  /** Asks the model `prompt` within `bounds`, headless: the board's is {@link askOperator}. */
  ask: (prompt: string, bounds: ClaudeBounds) => Promise<ExecResult>;
  now: () => number;
  log: (line: string) => void;
}>;

/** What `operatorOf` is given: the instance's settings and its state directory, its tracker, its key and, for tests, its clock. */
export type OperatorOfDependencies = Readonly<{ settings: Readonly<{ port: number; stateDir: string; operator: OperatorSettings }>; source: Pick<TicketSource, "blockers">; key: string; now?: () => number }>;

/** A sweep the board schedules: it runs one turn and settles when the turn ends. */
export type OperatorSweep = () => Promise<void>;

/** What one sweep remembers between its turns: what it said once, and which tickets the tracker did not find open or found blocked. */
export type Memory = Readonly<{ said: Set<string>; leftAlone: Map<string, number> }>;

/** What one turn of the sweep works from: the sweep's deps and memory, the settings and the clock it read, and the ledger's runs of the last 24 hours as they stood. */
export type Turn = Readonly<{ deps: OperatorDependencies; memory: Memory; cfg: OperatorSettings; now: number; ledger: OperatorLedger }>;

/** What a session is started with. */
export type Start = Readonly<{ cfg: OperatorSettings; now: number; offered: readonly Offered[]; routed: readonly Routed[] }>;

/** The chairman's list for one turn: its items, the queue it was worked out from, and the failed reads that said so. */
export type Listed = Readonly<{ items: OperatorItem[]; queue: QueueRead; failures: string[] }>;

/** Whether the pull request at an address was opened by a dependency bot. */
export type BotPullReader = (url: string) => Promise<boolean>;

/** The part of a pull request's record the operator reads: its author's login, when the record names one. */
export type PullRecord = { author?: unknown };

/** Whether a line the operator said is one of a kind, such as a routed line. */
export type LineMatcher = (said: string) => boolean;

/** What a fake exec answers in a sweep test: its status, stdout, signal and spawn error. */
export type ExecOutcome = Partial<{ status: number | null; stdout: string; signal: string; spawnError: string }>;

/** One prompt a sweep test's fake model was asked, with the model and budget it was asked within. */
export type AskedPrompt = { prompt: string; model: string; maxBudgetUsd: number };

/** What a sweep test's `setup` takes: the run's entries and asks, the model's answer or raw reply, the settings it overrides, a ledger, extra board routes, the clock and the exec result's own fields. */
export type Setup = Readonly<{ entries?: readonly ViewEntry[]; asks?: readonly unknown[]; answer?: unknown; raw?: string; cfg?: Partial<OperatorSettings>; ledger?: OperatorLedger; extra?: Routes; now?: number; exec?: Partial<ExecResult> }>;
