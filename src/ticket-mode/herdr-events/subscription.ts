// @ts-check
// module: one subscription to a herdr session's events, on its socket (HEY-281)
/**
 * herdr's socket takes one JSON request a line, so a subscription is one long connection and no program is started. An event is only a hint that something changed: nothing of it is read but which kind it is, so one that is lost,
 * repeated or out of order does no harm. herdr stores no events, so a connection made after a drop says it was made again, and the caller reads everything.
 *
 * herdr wants a pane for each status subscription. A new pane is covered by a second connection with the new list, opened before the first is closed, so nothing falls between them.
 */
import { connect, type Socket } from "node:net";

/** What a subscription says: something changed, or it is back after a drop and what happened meanwhile is not known. */
export type Hear = Readonly<{ changed: () => void; reconnected: () => void }>;

/** Starts a subscription that tells `hear`, and answers what stops it. */
export type HerdrEvents = (hear: Hear) => () => void;

/** How long a dropped subscription waits before it connects again, doubled up to `maxRetryMs`, and how long a connection lasts before the wait starts over. */
export type Timing = Readonly<{ retryMs: number; maxRetryMs: number; settledMs: number }>;

const TIMING: Timing = { retryMs: 1_000, maxRetryMs: 30_000, settledMs: 60_000 };

/** How long herdr is given to answer a request, in ms. */
const ANSWER_MS = 10_000;

/** How often a list of panes is taken again when one of them went away before it was subscribed to. */
const PANE_TRIES = 3;

/** The events herdr sends without being asked about one pane. */
const SESSION_EVENTS = ["pane.created", "pane.exited", "pane.closed", "pane.agent_detected"];

/** The events after which there may be a pane no subscription covers. herdr writes these with underscores, and a status change with a dot: each is compared with underscores. */
const NEW_PANE_EVENTS = new Set(["pane_created", "pane_agent_detected"]);

/** One line of herdr's answer or event stream, as far as it is read. */
type Line = Readonly<{ event?: string; data?: { agent_status?: string }; result?: { panes?: { pane_id: string }[] }; error?: { code?: string; message?: string } }>;

/** herdr's refusal of a request. */
class Refused extends Error {
  readonly code: string | undefined;

  constructor(error: NonNullable<Line["error"]>) {
    super(error.message ?? error.code ?? "herdr refused the request");
    this.code = error.code;
  }
}

/** Gives each whole line herdr writes on `socket` to `read`, parsed. A line that is not JSON is dropped: it says nothing. */
function onLines(socket: Socket, read: (line: Line) => void): void {
  let held = "";
  socket.setEncoding("utf8");
  socket.on("data", (chunk) => {
    const parts = (held + String(chunk)).split("\n");
    held = parts.pop() ?? "";
    for (const part of parts) {
      const line = parsed(part);
      if (line !== null) read(line);
    }
  });
}

/** `text` as a line of herdr's, or null when it is not JSON. PURE. */
function parsed(text: string): Line | null {
  try {
    return JSON.parse(text) as Line;
  } catch {
    return null;
  }
}

/** How one subscription to the herdr at `path` is made and told of. */
export type SubscriptionSettings = Readonly<{ path: string; log: (line: string) => void; timing?: Timing; now?: () => number }>;

/** One subscription, kept up until it is stopped. */
class Subscription {
  private live: Socket | null = null;
  private covered: ReadonlySet<string> = new Set();
  private readonly sockets = new Set<Socket>();
  private readonly timing: Timing;
  private readonly now: () => number;
  private retryMs: number;
  private since = 0;
  private dropped = false;
  private stopped = false;
  private renewing = false;
  private stale = false;
  private timer: NodeJS.Timeout | undefined;
  private readonly settings: SubscriptionSettings;
  private readonly hear: Hear;

  constructor(settings: SubscriptionSettings, hear: Hear) {
    this.settings = settings;
    this.hear = hear;
    this.timing = settings.timing ?? TIMING;
    this.now = settings.now ?? Date.now;
    this.retryMs = this.timing.retryMs;
  }

  stop(): void {
    this.stopped = true;
    clearTimeout(this.timer);
    this.closeAll();
  }

  /** Brings the subscription up to every pane herdr has now. One asked for while one is under way runs after it. */
  async renew(): Promise<void> {
    if (this.renewing) {
      this.stale = true;
      return;
    }
    this.renewing = true;
    try {
      do {
        this.stale = false;
        await this.cover();
      } while (this.stale && !this.stopped);
    } catch (err) {
      this.drop(err as Error);
    } finally {
      this.renewing = false;
    }
  }

  private async cover(): Promise<void> {
    for (let attempt = 1; ; attempt++) {
      const panes = await this.panes();
      if (this.live !== null && panes.every((pane) => this.covered.has(pane))) return;
      try {
        return this.replace(await this.subscribe(panes), panes);
      } catch (err) {
        if (!(err instanceof Refused) || err.code !== "pane_not_found" || attempt >= PANE_TRIES) throw err;
      }
    }
  }

  private async panes(): Promise<string[]> {
    const { socket, answer } = await this.ask("pane.list", {});
    this.close(socket);
    return (answer.result?.panes ?? []).map((pane) => pane.pane_id);
  }

  private async subscribe(panes: readonly string[]): Promise<Socket> {
    const subscriptions = [...SESSION_EVENTS.map((type) => ({ type })), ...panes.map((pane) => ({ type: "pane.agent_status_changed", pane_id: pane }))];
    const { socket } = await this.ask("events.subscribe", { subscriptions });
    socket.on("close", () => {
      if (this.live === socket) this.drop(new Error("herdr closed the connection"));
    });
    return socket;
  }

  /** Sends one request on a connection of its own, and answers it with herdr's first line. The connection stays open, and each later event on it is heard. */
  private ask(method: string, params: object): Promise<{ socket: Socket; answer: Line }> {
    if (this.stopped) return Promise.reject(new Error("the subscription is stopped"));
    const socket = connect(this.settings.path);
    socket.unref();
    this.sockets.add(socket);
    return new Promise((resolve, reject) => {
      const fail = (err: Error): void => {
        this.close(socket);
        reject(err);
      };
      const ended = (): void => fail(new Error(`herdr closed the connection on ${method}`));
      socket.setTimeout(ANSWER_MS, () => fail(new Error(`herdr did not answer ${method}`)));
      // Kept after the answer: an error later is followed by `close`, and unheard it would end the process.
      socket.on("error", fail);
      socket.once("close", ended);
      let answered = false;
      onLines(socket, (line) => {
        if (line.event !== undefined) return this.heard(line);
        // A refusal on a subscription under way ends the connection, so it is dropped and made again like any other.
        if (line.error !== undefined) return answered ? void socket.destroy() : fail(new Refused(line.error));
        answered = true;
        socket.setTimeout(0);
        socket.off("close", ended);
        socket.off("error", fail).on("error", () => {});
        resolve({ socket, answer: line });
      });
      socket.write(`${JSON.stringify({ id: method, method, params })}\n`);
    });
  }

  /** A change to `working` ends no wait the board acts on quickly, so it is not passed on. */
  private heard({ event = "", data }: Line): void {
    const kind = event.replaceAll(".", "_");
    if (kind === "pane_agent_status_changed" && data?.agent_status === "working") return;
    this.hear.changed();
    if (NEW_PANE_EVENTS.has(kind)) void this.renew();
  }

  private replace(socket: Socket, panes: readonly string[]): void {
    if (this.stopped) return this.close(socket);
    const old = this.live;
    this.live = socket;
    this.covered = new Set(panes);
    clearTimeout(this.timer);
    this.timer = undefined;
    if (old !== null) return this.close(old);
    this.since = this.now();
    if (!this.dropped) return;
    this.dropped = false;
    this.settings.log("herdr's events are back");
    this.hear.reconnected();
  }

  /** The connection is gone: the timers watch alone until a new one is made, which is tried later and later. */
  private drop(err: Error): void {
    if (this.stopped || this.timer !== undefined) return;
    if (this.live !== null && this.now() - this.since >= this.timing.settledMs) this.retryMs = this.timing.retryMs;
    this.closeAll();
    if (!this.dropped) this.settings.log(`herdr's events are not reached (${err.message}): the timed passes watch the runs until they are back`);
    this.dropped = true;
    this.timer = setTimeout(() => {
      this.timer = undefined;
      void this.renew();
    }, this.retryMs);
    this.timer.unref();
    this.retryMs = Math.min(this.retryMs * 2, this.timing.maxRetryMs);
  }

  private close(socket: Socket): void {
    if (this.live === socket) this.live = null;
    this.sockets.delete(socket);
    socket.destroy();
  }

  private closeAll(): void {
    this.live = null;
    this.covered = new Set();
    for (const socket of [...this.sockets]) this.close(socket);
  }
}

/** The events of the herdr whose socket is `settings.path`. */
export const herdrEvents = (settings: SubscriptionSettings): HerdrEvents => (hear) => {
  const subscription = new Subscription(settings, hear);
  void subscription.renew();
  return () => subscription.stop();
};
