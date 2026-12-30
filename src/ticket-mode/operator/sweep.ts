// @ts-check
/**
 * The operator run (A11-555): a one-shot, not a standing manager. Every sweep turn it checks its own clock, and starts a session only when ALL of these hold: `tickets.operator.enabled` is not false; at least 30
 * minutes have passed since the last run STARTED (the ledger's, so a board restart does not reset it); fewer than `runsPerDay` have started this UTC day; and the item list holds at least one item the model is asked about. An empty
 * list, or one holding only items the board routes itself, starts no session and spends nothing from the cap; the board says "operator: nothing to act on" once when that becomes true, not every turn.
 *
 * THE LIST IS THE CHAIRMAN'S, WORD FOR WORD: it reads the board as `atomaut mcp` does (`BoardClient` over the instance's own API with its key; `attentionItems` over `/api/session-asks`, `/api/queue`, `/api/health`
 * and `/api/board-signals`), plus its own `filed-unqueued` (`filed.ts`, which reads the removals off the queue itself and the blockers from the tracker). `items.ts` sorts it, the model answers, `carry-out.ts` acts, and every line starts `operator: ` (`board_log(kind: "operator")`).
 *
 * THE SESSION CANNOT ACT: `askHeadless` is no tool, no MCP server, no connectors, no session kept and no permission prompt, with `--max-budget-usd` and a timeout. It answers JSON, which the board checks and carries out.
 *
 * NEVER HOLDS THE BOARD'S LOOP: the model runs under `execFile`, every read is an async call to the board's own API, and a `SweepGate` keeps a second run from starting while one is under way.
 */
import { levelLine } from "../../lib/text/level-line.ts";
import { boardClientOf } from "../../mcp/board/board-client.ts";
import type { BoardClient } from "../../mcp/board/board-client.types.ts";
import { readAsks, readBoardSignals, readHealth, readQueue } from "../../mcp/board/board-reads.ts";
import type { QueueRead } from "../../mcp/board/board-reads.types.ts";
import { attentionItems } from "../../mcp/needs-attention.ts";
import type { ExecResult } from "../../plugins/manifest/dependencies.types.ts";
import { realExecAsync } from "../../plugins/programs/real-seams.ts";
import { openPulls } from "../board-view/view-types-and-filters.ts";
import { log } from "../pool/pool-state.ts";
import { recordRun, runsAfter } from "../queue-store/operator-runs.ts";
import { askHeadless } from "../readiness/headless-claude.ts";
import type { ClaudeBounds } from "../readiness/headless-claude.types.ts";
import { removalsOf } from "../removals/removals.ts";
import type { OperatorSettings } from "../settings/index.types.ts";
import { carryOut, toolsOver } from "./carry-out.ts";
import { filedUnqueued } from "./filed.ts";
import type { Carried, ItemRef, Offered, OperatorItem, OperatorLedger, Routed, RunRecord } from "./index.types.ts";
import { isBotAuthor, LOOP_WINDOW_MS, nameOf, sortItems } from "./items.ts";
import { lastRunAt, runsOnDay } from "./ledger.ts";
import { orderFor, readRun } from "./order.ts";
import type { BotPullReader, LineMatcher, Listed, Memory, OperatorDependencies, OperatorOfDependencies, OperatorSweep, PullRecord, Start, Turn } from "./sweep.types.ts";
import { SweepGate } from "./sweep-gate.ts";

/** The least time between the starts of two runs. */
export const RUN_EVERY_MS = 30 * 60 * 1000;

/** The longest one session may run before it is cut. */
export const OPERATOR_TIMEOUT_MS = 5 * 60 * 1000;

/** The board's route that reads one pull request in full, which the operator reads a candidate's author from. */
const PULL_RECORD = "/api/pulls/record?pull=";

/** The headless `claude` the operator asks through `exec`, in `stateDirectory`, within the bounds a run names. */
export const askOperator = (exec: Parameters<typeof askHeadless>[0], stateDirectory: string) => (prompt: string, bounds: ClaudeBounds): Promise<ExecResult> => askHeadless(exec, stateDirectory, bounds)(prompt);

/**
 * The operator's sweep over a board's own `dependencies` and its `queue`, whose removals it reads: `serve` schedules it with the feedback sweeps (`startFeedbackSweeps`). The board's own API is reached with the board's key at its own port, as `atomaut mcp` reaches it.
 */
export function operatorOf(queue: OperatorDependencies["queue"], dependencies: OperatorOfDependencies): OperatorSweep {
  const { settings, source } = dependencies;
  return operatorSweep({ settings: () => settings.operator, stateDir: settings.stateDir, queue, tracker: source, board: boardClientOf(settings.port, dependencies.key), ask: askOperator(realExecAsync, settings.stateDir),
    now: dependencies.now ?? Date.now, log });
}

/** The sweep over `dependencies`: one turn checks the clock, the day's count and the list, and runs a session when all hold. Never starts over itself. */
export function operatorSweep(dependencies: OperatorDependencies): OperatorSweep {
  const gate = new SweepGate();
  const memory: Memory = { said: new Set(), leftAlone: new Map() };
  return () => gate.runAlone(undefined, () => turn(dependencies, memory));
}

/** One turn of the sweep over `dependencies` and `memory`. A board with no database yet has no runs to work, and none is started. It reads the runs of the last 24 hours, which hold all it asks: the 30 minutes, this UTC day's runs and the items' actings. THROWS when the ledger or the board's reads cannot be had: the sweep's caller says it. */
async function turn(dependencies: OperatorDependencies, memory: Memory): Promise<void> {
  const config = dependencies.settings();
  if (!config.enabled) return;
  const now = dependencies.now();
  const ledger = runsAfter(dependencies, now - LOOP_WINDOW_MS);
  if (ledger !== null && isDue(config, ledger, now)) await work({ deps: dependencies, memory, cfg: config, now, ledger });
}

/** Whether a run may start at `now` under `config`: 30 minutes since the last run started, and fewer than `config.runsPerDay` started on this UTC day, in `ledger`. PURE. */
function isDue(config: OperatorSettings, ledger: OperatorLedger, now: number): boolean {
  const last = lastRunAt(ledger);
  const isRested = last === null || now - last >= RUN_EVERY_MS;
  return isRested && runsOnDay(ledger, now) < config.runsPerDay;
}

/** The list of `turn`, sorted, said once, and the session over what is offered, when anything is. */
async function work(turn: Turn): Promise<void> {
  const { deps, memory, ledger, now } = turn;
  const { items, queue, failures } = await listOf(turn);
  const sorted = await sortItems(items, { ledger, now, redPullsOf: (key) => redPullsOf(queue, key), isBotPull: botPullReader(deps.board) });
  sayOnce(turn, sorted.routed.map(routedLine), isRoutedLine);
  sayOnce(turn, failures.map(failureLine), isFailureLine);
  if (sorted.offered.length > 0) return start(turn, sorted.offered, sorted.routed);
  sayIdleOnce(deps, memory);
}

/** Says "nothing to act on" through `dependencies` once, until something is offered again, which `memory` remembers. */
function sayIdleOnce(dependencies: OperatorDependencies, memory: Memory): void {
  if (!memory.said.has("idle")) dependencies.log("operator: nothing to act on");
  memory.said.add("idle");
}

/** The session over `offered` and the `routed` items of `turn`, after the board stops being idle. */
async function start(turn: Turn, offered: readonly Offered[], routed: readonly Routed[]): Promise<void> {
  turn.memory.said.delete("idle");
  await runSession(turn.deps, { cfg: turn.cfg, now: turn.now, offered, routed });
}

/** The chairman's list over the board's own reads, with the operator's `filed-unqueued` items, and the queue it was worked out from, for `turn`'s `deps`, `memory` and `now`. The health and signals reads may fail, as `needs_attention` lets them; the others throw. */
async function listOf({ deps, memory, now }: Turn): Promise<Listed> {
  const { board } = deps;
  const [asks, queue, health, signals] = await Promise.all([readAsks(board), readQueue(board), orNull(readHealth(board)), orNull(readBoardSignals(board))]);
  const listed: OperatorItem[] = attentionItems({ asks: asks.asks, queue, health, signals: signals?.signals }, now);
  const onBoard = new Set(queue.entries.map(({ ticket }) => ticket.key));
  const removals = removalsOf(deps.queue());
  const removed = new Set(Object.keys(removals));
  const filed = await filedUnqueued({ board, tracker: deps.tracker, stateDir: deps.stateDir, onBoard, removed, now, leftAlone: memory.leftAlone, readMs: deps.readMs });
  return { items: [...listed, ...filed.items], queue, failures: filed.failures };
}

/** `read`'s answer, or null when it fails. */
async function orNull<T>(read: Promise<T>): Promise<T | null> {
  try {
    return await read;
  } catch {
    return null;
  }
}

/** The open pull requests of the run of `key` that have a red check, from the `queue` read. PURE. */
function redPullsOf(queue: QueueRead, key: string): readonly string[] {
  const entry = queue.entries.find(({ ticket }) => ticket.key === key);
  return entry === undefined ? [] : openPulls(entry).filter(({ url }) => (entry.pullHeads?.[url]?.red ?? []).length > 0).map(({ url }) => url);
}

/** A reader of whether a pull request was opened by a dependency bot, through the `board`'s own record route; one it cannot read is not one. Each address is read once a turn. */
function botPullReader(board: BoardClient): BotPullReader {
  const read = new Map<string, boolean>();
  return async (url) => {
    const known = read.get(url);
    if (known !== undefined) return known;
    const record = (await orNull(board.read(`${PULL_RECORD}${encodeURIComponent(url)}`))) as PullRecord | null;
    const bot = typeof record?.author === "string" && isBotAuthor(record.author);
    read.set(url, bot);
    return bot;
  };
}

/** The line of the route `each` made: `operator: <key|board>: routed to the chairman (<kind>)`, with the reason when it is the operator's own. PURE. */
const routedLine = (each: Routed): string => `operator: ${nameOf(each)}: routed to the chairman (${each.kind}${each.why.startsWith("the operator") ? `, ${each.why}` : ""})`;

/** Whether `said` is a line of a route, which `memory` forgets once the item has left the list. PURE. */
const isRoutedLine = (said: string): boolean => said.startsWith("operator: ") && said.includes(": routed to the chairman");

/** The line that says a read of the filed tickets failed, with the `failure` sentence. PURE. */
const failureLine = (failure: string): string => `operator: filed tickets could not be checked: ${failure}`;

/** Whether `said` is a line of a failed read of the filed tickets, which `memory` forgets once the read works again. PURE. */
const isFailureLine = (said: string): boolean => said.startsWith("operator: filed tickets could not be checked: ");

/** Says each of `lines` through the `deps` of `turn` once, as its `memory` remembers: a line of the kind `isOwn` names is said again only after it has stopped being true. */
function sayOnce({ deps, memory }: Turn, lines: readonly string[], isOwn: LineMatcher): void {
  const stale = [...memory.said].filter((said) => isOwn(said) && !lines.includes(said));
  for (const gone of stale) memory.said.delete(gone);
  const fresh = lines.filter((candidate) => !memory.said.has(candidate));
  for (const line of fresh) {
    memory.said.add(line);
    deps.log(line);
  }
}

/** The refs of `offered`, as the ledger names them. PURE. */
const refsOf = (offered: readonly Offered[]): ItemRef[] => offered.map(({ item }) => ({ kind: item.kind, key: item.key ?? item.target ?? null }));

/** One run, as `start` says: recorded as started (so a board that stops meanwhile still counts it), asked through `dependencies`, carried out under the caps, and recorded with what it did and cost. */
async function runSession(dependencies: OperatorDependencies, start: Start): Promise<void> {
  const { cfg, now, offered, routed } = start;
  const started: RunRecord = { at: now, model: cfg.model, offered: refsOf(offered), routed, actions: [], refused: [], state: "asking", costUsd: 0 };
  recordRun(dependencies, started);
  const reading = readRun(await askQuietly(dependencies, orderFor(offered, cfg.actionsPerRun), { model: cfg.model, maxBudgetUsd: cfg.maxBudgetUsd, timeoutMs: OPERATOR_TIMEOUT_MS }));
  const carried = reading.state === "ok" ? await carryOut(reading.entries, offered, { tools: toolsOver(dependencies.board), actionsPerRun: cfg.actionsPerRun }) : NOTHING_CARRIED;
  const record: RunRecord = { ...started, routed: [...routed, ...carried.left], actions: carried.actions, refused: carried.refused, state: reading.state, costUsd: reading.costUsd };
  recordRun(dependencies, record);
  for (const line of carried.lines) dependencies.log(line);
  const ended = `operator: run ended: ${record.actions.length} actions, ${record.routed.length} routed, ${record.refused.length} refused, $${record.costUsd.toFixed(4)} on ${record.model} (${record.state})`;
  dependencies.log(levelLine(ended, record.state === "ok" ? "info" : "error"));
}

/** What a run that carried nothing out did. */
const NOTHING_CARRIED: Carried = { actions: [], refused: [], left: [], lines: [] };

/** The model's answer to `prompt` within `bounds`, asked through `dependencies`, or, when the exec itself fails, a result that reads as a failed run: asking never throws. */
async function askQuietly(dependencies: OperatorDependencies, prompt: string, bounds: ClaudeBounds): Promise<ExecResult> {
  try {
    return await dependencies.ask(prompt, bounds);
  } catch (error) {
    return { status: null, stdout: "", stderr: String((error as Error)?.message ?? error) };
  }
}
