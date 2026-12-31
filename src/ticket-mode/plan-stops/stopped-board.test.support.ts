/** Test support (HEY-499): a board over a real pool, holding one run as a test sets it, with a fake herdr and tracker, and git answering as the test's worktrees hold. */
import { mkdirSync } from "node:fs";
import { join } from "node:path";

import { present } from "../../lib/present.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { actionTools } from "../../mcp/action-tools.ts";
import { BoardRefusalError } from "../../mcp/board/board-client.ts";
import type { BoardClient } from "../../mcp/board/board-client.types.ts";
import { paneInputTools } from "../../mcp/panes/pane-input-tool.ts";
import { paneTools } from "../../mcp/panes/pane-tool.ts";
import { readTools } from "../../mcp/read-tools.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import { createFakeTracker, fakeTicket } from "../../plugins/fakes/tracker.ts";
import type { PaneInput } from "../pane-screen/pool-pane-input.types.ts";
import { programStandIns } from "../pool/fixtures/program-stand-ins.test.support.ts";
import type { DismissHow } from "../pool/index.types.ts";
import { fakeHerdr } from "../pool/pool-fixture.ts";
import { createSettledPool } from "../pool-settle/pool-settled-fixture.ts";
import { enqueue, type Entry, type Queue } from "../queue/queue-entries-and-outcomes.ts";
import { pauseQueue } from "../queue/queue-transitions.ts";
import { emptyQueue } from "../queue-store/queue.ts";
import { loadReviewerGate } from "../reviewer-port/reviewer-port.ts";
import { createBoard } from "../server.ts";
import { parseTicketSettings } from "../settings/settings-parse.ts";
import { ticketFolder } from "../ticket-source/ticket-paths.ts";
import type { BoardParts, ErrorBody, LazyPool, StoppedBoardOptions, Worktree } from "./stopped-board.test.support.types.ts";

export const KEY = "HEY-1";
export const PLAN = { model: "opus", effort: "max" };
await loadReviewerGate();
const noop = (): void => {};
/** The repositories the board over these settings reviews: the code host holds them, so it can be asked who names a ticket. */
const REVIEWED = ["a11ign/a11ign", "a11ign/agent-org", "a11ign/lab"];

/** A paused board over a real pool whose one run is `over` on a queued entry for {@link KEY}, with a worktree made under the run's folder for each of `repositories`, which git answers for as `worktree` says. */
export function stoppedBoard({ over, worktree, repositories = [] }: StoppedBoardOptions) {
  const parts = boardParts();
  const { made, settings, herdr, lazy, codeHost } = parts;
  lazy.pool = poolOf(parts, worktree);
  made.store.set(queueHolding(parts, over));
  for (const repository of repositories) mkdirSync(join(ticketFolder(settings, KEY), repository, ".git"), { recursive: true });
  const tool = toolsOver(parts);
  const entry = () => made.store.get().entries.find((each) => each.ticket.key === KEY);
  const closes = () => herdr.calls.filter((arguments_) => arguments_.includes("workspace") && arguments_.includes("close"));
  return { tool, entry, closes, herdrCalls: herdr.calls, codeHost, retry: () => present(lazy.pool, "the pool of the stopped board").retry(KEY), store: made.store };
}

function boardParts(): BoardParts {
  const directory = temporaryDirectory("plan-stops-");
  const settings = parseTicketSettings({ clones: { "agent-org": "/r/agent-org" }, stateDir: join(directory, "state"), worktreeRoot: join(directory, "worktrees"),
    tickets: { port: 4747, plan: String.raw`-plan-[^/]*\.md$`, planner: { run: "plan {key} into {dir}", state: "Planned" } } });
  const source = createFakeTracker([fakeTicket(KEY)]);
  const lazy: LazyPool = {};
  const codeHost = createFakeCodeHost();
  for (const repository of REVIEWED) codeHost.seedRepository(repository);
  const made = createBoard({ settings, source, codeHost, key: "a".repeat(48), queuePath: join(directory, "queue.json"), choicePath: join(directory, "choice.json"), pool: boardPool(lazy), now: () => 7 });
  return { directory, settings, source, codeHost, herdr: fakeHerdr(new Map()), lazy, made };
}

/** What the board asks of its pool: the run actions go to the real pool `lazy` holds, and nothing ticks, so a queued run stays queued. */
function boardPool(lazy: LazyPool) {
  return { tick: async () => {}, stopWriterRun: noop, reconcile: async () => {}, ensureSession: async () => {}, refreshTracker: async () => {}, watchFeedback: noop, releaseReviewers: noop,
    retargetStacked: noop, rebaseStacked: async () => {}, applyEdit: async () => {}, discardEdit: noop, reviewNewHeads: noop,
    remove: (key: string) => present(lazy.pool, "the pool of the stopped board").remove(key), stop: (key: string) => present(lazy.pool, "the pool of the stopped board").stop(key), readPane: (key: string, lines: number) => present(lazy.pool, "the pool of the stopped board").readPane(key, lines),
    typeIntoPane: (key: string, input: PaneInput) => present(lazy.pool, "the pool of the stopped board").typeIntoPane(key, input),
    retry: (key: string) => present(lazy.pool, "the pool of the stopped board").retry(key), respond: (key: string) => present(lazy.pool, "the pool of the stopped board").respond(key), close: (key: string) => present(lazy.pool, "the pool of the stopped board").close(key), dismiss: (key: string, how?: DismissHow) => present(lazy.pool, "the pool of the stopped board").dismiss(key, how) };
}

function poolOf({ directory, settings, source, codeHost, herdr, made }: BoardParts, worktree?: Worktree) {
  return createSettledPool(made.store, { settings, source, codeHost, ...programStandIns(), git: gitOf(worktree), hook: { node: "/node", bin: "/b" }, herdr: herdr.run, now: () => 7, wait: async () => {}, transcriptsRoot: directory });
}

/** A git that answers for a worktree as `worktree` says it is; every other call answers nothing. */
function gitOf(worktree: Worktree = {}) {
  return async (_cwd: string, arguments_: readonly string[]): Promise<string> => {
    worktree.onRead?.();
    if (worktree.broken !== undefined) throw new Error(`${worktree.broken}\nsecond line`);
    if (arguments_[0] === "rev-list") return `${worktree.commits ?? 0}\n`;
    if (arguments_[0] === "status") return (worktree.status ?? []).map((line) => `${line}\0`).join("");
    return "";
  };
}

/** A paused queue whose one run is a queued entry, for the ticket {@link KEY} that `source` holds, with `over` on it. */
function queueHolding({ source }: BoardParts, over: StoppedBoardOptions["over"]): Queue {
  const queued = enqueue(emptyQueue(1), [present(source.ticketOf(KEY), "the ticket the source holds for the key")], { choice: { model: "sonnet", effort: "high" }, now: 0 });
  return pauseQueue({ ...queued, entries: [{ ...queued.entries[0], ...over } as Entry] });
}

/** A call of an MCP tool, by name, over the own API of the board `made`. */
function toolsOver({ made }: BoardParts) {
  const call = async (method: string, path: string, body: Record<string, unknown> = {}) => {
    const { pathname, searchParams } = new URL(path, "http://board");
    const [status, value] = await made.api(method, pathname, { body, query: searchParams });
    if (status >= 400) throw new BoardRefusalError(status, String((value as ErrorBody).error));
    return value;
  };
  const board: BoardClient = { read: (path) => call("GET", path), send: (path, body) => call("POST", path, body) };
  const reads = { board, now: () => 7 };
  const tools = [...actionTools({ board }), ...readTools(reads), ...paneTools(reads), ...paneInputTools({ board })];
  return (name: string, arguments_: Record<string, unknown>) => present(tools.find((each) => each.name === name), "the tool with the given name").call(arguments_);
}
