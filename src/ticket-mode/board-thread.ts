// @ts-check
/** The board thread is the queue's one writer: the request thread forwards each write here whole. */
import { REFUSED_EXIT } from "../install/service/refused-exit.ts";
import { attemptAsync } from "../lib/attempt.ts";
import { endingWith } from "../lib/running-work.ts";
import { withoutKeys } from "../lib/values/without-keys.ts";
import type { AnswerRequest, BoardThreadDependencies, BoardThreadHandle, Clock, FiguresReading, FigureTimes, LineSink, MayRestart, QueueCard, RequestSender, RequestThread, SnapshotOptions, SnapshotRequest, ThreadBoard, ThreadHooks } from "./board-thread.types.ts";
import { budgetCard } from "./budget-waits/card.ts";
import { healthFigures } from "./instance-health/health-figures.ts";
import type { HealthFigures } from "./instance-health/health-figures.types.ts";
import type { HealthView } from "./instance-health/health-route.types.ts";
import type { Queue } from "./queue/queue-entries-and-outcomes.ts";
import { applyCopies, copiesOf, LISTEN_FAILED, queuePartsOf } from "./thread-messages.ts";
import type { BoardSnapshot, CallMessage, ToBoard, ToRequests } from "./thread-messages.types.ts";

/** How often a snapshot is posted when nothing changed, in ms. The request thread reads a snapshot's age as how long this thread has been held, so a quiet board must not look like a held one. */
export const SNAPSHOT_MS = 1000;
/** How many times the request thread is started again within RESTART_WINDOW_MS before the instance gives up. */
export const RESTARTS = 3;
export const RESTART_WINDOW_MS = 60_000;
/** How long `stop` waits for the request thread to end before the instance ends anyway. */
export const STOP_WAIT_MS = 2000;

/**
 * Starts the request thread and serves it: snapshots, forwarded requests and restarts. Answers `queueChanged`, which `createBoard`'s `queueChanged` calls.
 * The pool's `gh`, `git` and `herdr` calls are synchronous and hold this thread alone, so the request thread answers reads from the latest snapshot. A request thread that dies is started again at most `RESTARTS` times in `RESTART_WINDOW_MS`, and one more death ends the instance with 1, so its service starts it again. One that cannot listen ends the instance at once with the refusal's status, which its service does not restart.
 * The terminal address is worked out here, so the request thread never asks the exposure. The figures are worked out at most once a second, though a snapshot follows every queue change: a pass that starts several runs changes the queue a dozen times. A value that cannot be cloned fails that message, never this thread.
 * @param dependencies the board, its health view, the request thread's start and the instance's hooks
 */
export function startBoardThread(dependencies: BoardThreadDependencies): BoardThreadHandle {
  const thread = new BoardThread(dependencies);
  thread.start();
  return { queueChanged: () => thread.postSnapshot(), stop: () => thread.stop() };
}


function hooksOf(dependencies: BoardThreadDependencies): ThreadHooks {
  const { every = setInterval, now = Date.now, listening = () => undefined, err: error = (line) => process.stderr.write(line), exit = (code) => process.exit(code) } = dependencies;
  return { repeat: every, now, listening, err: error, exit };
}

/** The state of one board thread: its request thread, the snapshots it is sent, and the instance's restarts and stop. */
class BoardThread {
  private readonly hooks: ThreadHooks;
  private readonly deps: BoardThreadDependencies;
  private readonly startedAt: number;
  private readonly mayRestart: MayRestart;
  private readonly card: QueueCard;
  private terminal: string | null;
  private heard = false;
  private current: RequestThread | null = null;
  private stopping = false;
  private figures: FiguresReading | null = null;
  private refreshing: Promise<void> | null = null;
  private tell: RequestSender = () => undefined;

  constructor(dependencies: BoardThreadDependencies) {
    this.deps = dependencies;
    this.hooks = hooksOf(dependencies);
    this.terminal = dependencies.terminal;
    this.mayRestart = restartBudget(this.hooks.now);
    this.startedAt = dependencies.startedAt ?? this.hooks.now() - process.uptime() * 1000;
    this.card = budgetCard(dependencies.budgetWaits);
  }

  start(): void {
    this.tell = this.run();
    this.refreshTerminal();
    this.hooks.repeat(() => this.postSnapshot(), SNAPSHOT_MS);
  }

  stop(): Promise<void> {
    return new Promise((done) => {
      this.stopping = true;
      const timer = setTimeout(done, STOP_WAIT_MS);
      timer.unref?.();
      this.current?.on("exit", () => {
        clearTimeout(timer);
        done();
      });
      this.tell({ kind: "stop" });
    });
  }

  postSnapshot(): void {
    this.tell({ kind: "snapshot", snapshot: this.snapshot() });
  }

  private run(): RequestSender {
    const first = this.snapshot();
    const thread = this.deps.start({ ...this.deps.data, snapshot: first });
    this.current = thread;
    const post = postMessages(thread, this.hooks.err, first.queue);
    thread.on("message", (message) => this.onMessage(post, message));
    thread.on("error", (error) => this.hooks.err(`ticket:serve: the request thread failed: ${String(error?.stack ?? error)}\n`));
    thread.on("exit", (code) => this.onExit(code));
    return post;
  }

  private onMessage(post: RequestSender, message: ToBoard): void {
    if (message.kind === "listening") {
      this.noteListening(message.port);
      return;
    }
    if (message.kind === "terminal") return this.refreshTerminal();
    void answerCall(this.deps.board, message).then(post);
  }

  private noteListening(port: number): void {
    if (!this.heard) this.hooks.listening(port);
    this.heard = true;
  }

  private refreshTerminal(): void {
    if (this.refreshing !== null) return;
    this.refreshing = endingWith(this.readTerminal(), () => { this.refreshing = null; });
  }

  /** Reads the terminal's address and posts it. A failed read posts nothing. */
  private async readTerminal(): Promise<void> {
    const address = await attemptAsync(() => this.deps.board.terminalAddress());
    if (!address.ok) return;
    this.terminal = address.value;
    this.postSnapshot();
  }

  private onExit(code: number): void {
    if (this.stopping) return;
    if (code === LISTEN_FAILED) return this.hooks.exit(REFUSED_EXIT);
    if (!this.mayRestart()) return this.endInstance(code);
    this.hooks.err(`ticket:serve: the request thread exited ${code}, so it is started again\n`);
    this.tell = this.run();
  }

  private endInstance(code: number): void {
    this.hooks.err(`ERROR ticket:serve: the request thread exited ${code}, its ${RESTARTS + 1}th exit within ${RESTART_WINDOW_MS / 1000} s, so the instance stops and its service starts it again\n`);
    this.hooks.exit(1);
  }

  private snapshot() {
    const at = this.hooks.now();
    const view = this.deps.health();
    if (this.figures === null || at - this.figures.at >= SNAPSHOT_MS) this.figures = { at, value: figuresOf(this.deps.board, view, { at, startedAt: this.startedAt }) };
    const made = snapshotOf(this.deps.board, this.terminal, { health: view, at, figures: this.figures.value ?? undefined });
    return { ...made, queue: this.card(made.queue), eventSources: this.deps.eventSources?.() ?? null };
  }
}

function postMessages(thread: RequestThread, reportError: LineSink, queued: Queue): RequestSender {
  let sent = queued;
  return (message) => {
    try {
      thread.postMessage(message.kind === "snapshot" ? withoutQueueSent(message, sent) : message);
      if (message.kind === "snapshot") sent = message.snapshot.queue ?? sent;
    } catch (error) {
      reportError(`ticket:serve: the request thread could not be told a ${message.kind}: ${String((error as Error)?.message ?? error)}\n`);
      if (message.kind === "answer") thread.postMessage({ kind: "answer", id: message.id, status: 500, value: { error: "the instance failed to answer" }, known: { tickets: [], claims: [] } });
    }
  };
}

/**
 * The snapshot `message` without its queue when that is the very one `sent` last: a queue that did not change keeps its reference (`queue-store/settle.ts`). A changed one carries only the fields that changed,
 * which settling leaves as they were for the rest, so a run's log and the CI records are not copied for a change to one entry (HEY-660). PURE.
 * @param message the snapshot message to send
 * @param sent the queue the request thread was last sent
 */
function withoutQueueSent(message: SnapshotRequest, sent: Queue): ToRequests {
  const { queue } = message.snapshot;
  if (queue === undefined) return message;
  const snapshot = withoutKeys(message.snapshot, "queue");
  return { ...message, snapshot: queue === sent ? snapshot : { ...snapshot, queueParts: queuePartsOf(queue, sent) } };
}

/**
 * Whether a death at `now` may still be followed by a start: RESTARTS deaths within RESTART_WINDOW_MS are, one more is not.
 * @param now the clock, in ms
 */
export function restartBudget(now: Clock = Date.now): MayRestart {
  const deaths: number[] = [];
  return () => {
    const at = now();
    deaths.push(at);
    while (deaths.length > 0 && deaths[0] <= at - RESTART_WINDOW_MS) deaths.shift();
    return deaths.length <= RESTARTS;
  };
}

/**
 * The answer to a forwarded request: the board routes on the page's copies of the tickets it names and on no others, the board's own routes answer it, and what they left for
 * those tickets goes back. The board keeps no copy between calls, so an old one never stands in for the page's or the tracker's. A route that throws is a 400 with its sentence,
 * as a request on the board's own socket was.
 * @param board the routes and the copies of the tickets the page holds
 * @param call the forwarded request
 */
export async function answerCall(board: Pick<ThreadBoard, "api" | "known">, call: CallMessage): Promise<AnswerRequest> {
  board.known.tickets.clear();
  board.known.claims.clear();
  applyCopies(board.known, call.known);
  const keys = call.known.tickets.map(([key]) => key);
  const answer = await routedAnswer(board, call);
  return { kind: "answer", id: call.id, status: answer[0], value: answer[1], known: copiesOf(board.known, keys) };
}

async function routedAnswer(board: Pick<ThreadBoard, "api">, call: CallMessage): Promise<[number, unknown]> {
  try {
    return await board.api(call.method, call.path, { body: call.body, query: new URLSearchParams(call.query) });
  } catch (error) {
    return [400, { error: String((error as Error)?.message ?? error) }];
  }
}

/**
 * The rolling health figures of `board` as they are at `at`, or null when its pool keeps none.
 * @param board the board whose pool keeps the figures
 * @param health the board thread's health view
 * @param options the time the figures are read at, and when this instance started
 * @param options.at the time the figures are read at, in ms
 * @param options.startedAt when this instance started, in ms
 */
export function figuresOf(board: Pick<ThreadBoard, "pool">, health: HealthView, options: FigureTimes): HealthFigures | null {
  const { at, startedAt } = options;
  return board.pool.figures === undefined ? null : healthFigures(health.measured, board.pool.figures(), { startedAt, now: at });
}

/**
 * The snapshot of `board` as it is now, with the terminal address last worked out and the board thread's health.
 * @param board the board the snapshot is of
 * @param terminal the terminal address last worked out, or null
 * @param options the board thread's health view, the time of the snapshot and the rolling health figures
 * @param options.health the board thread's health view
 * @param options.at the time of the snapshot, in ms
 * @param options.figures the rolling health figures, or null when there are none
 */
export function snapshotOf(board: Pick<ThreadBoard, "store" | "pool" | "update">, terminal: string | null, options: SnapshotOptions): BoardSnapshot {
  const { health, at, figures } = options;
  const { pool } = board;
  return { queue: board.store.get(), held: pool.held?.() ?? null, pullReviews: pool.pullReviews?.() ?? {}, claimWarning: pool.claimWarning?.() ?? null, hostAlerts: pool.hostAlerts?.() ?? [], reviewerState: pool.reviewerState?.() ?? null,
    terminal, update: board.update(), loop: health.loop.board, blocking: health.blocking, githubCalls: health.githubCalls, load: health.load ?? null, figures: figures ?? null, eventSources: null, at };
}
