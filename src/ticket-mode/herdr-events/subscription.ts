// @ts-check
/**
 * One subscription to a herdr session's events, on its socket (HEY-281). It is one long connection and no program is started. An event is only a hint that something changed: nothing of it is read but which kind it is, so one that is
 * lost, repeated or out of order does no harm. herdr stores no events, so a connection made after a drop says it was made again, and the caller reads everything.
 *
 * herdr wants a pane for each status subscription. A new pane is covered by a second connection with the new list, opened before the first is closed, so nothing falls between them.
 */
import { type Socket } from "node:net";
import { type Connection, type Line, Refused, request } from "./request.ts";

/** What a subscription says: something changed, or it is back after a drop and what happened meanwhile is not known. */
export type Hear = Readonly<{ changed: () => void; reconnected: () => void }>;

/** Starts a subscription that tells `hear`, and answers what stops it. */
export type HerdrEvents = (hear: Hear) => () => void;

/** How long a dropped subscription waits before it connects again, doubled up to `maxRetryMs`, and how long a connection lasts before the wait starts over. */
export type Timing = Readonly<{ retryMs: number; maxRetryMs: number; settledMs: number }>;

const TIMING: Timing = { retryMs: 1_000, maxRetryMs: 30_000, settledMs: 60_000 };

/** How often a list of panes is taken again when one of them went away before it was subscribed to. */
const PANE_TRIES = 3;

/** The events herdr sends without being asked about one pane. */
const SESSION_EVENTS = ["pane.created", "pane.exited", "pane.closed", "pane.agent_detected"];

/** The events after which there may be a pane no subscription covers. herdr writes these with underscores, and a status change with a dot: each is compared with underscores. */
const NEW_PANE_EVENTS = new Set(["pane_created", "pane_agent_detected"]);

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
    if (this.renewing) return void (this.stale = true);
    this.renewing = true;
    await this.coverAll().catch((err: Error) => this.drop(err));
    this.renewing = false;
  }

  private async coverAll(): Promise<void> {
    do {
      this.stale = false;
      await this.cover();
    } while (this.stale && !this.stopped);
  }

  private async cover(attempt = 1): Promise<void> {
    const panes = await this.panes();
    if (this.live !== null && panes.every((pane) => this.covered.has(pane))) return;
    const socket = await this.subscribe(panes).catch((err: unknown) => paneGone(err, attempt));
    if (socket === null) return this.cover(attempt + 1);
    this.replace(socket, panes);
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

  private ask(method: string, params: object): Promise<Connection> {
    if (this.stopped) return Promise.reject(new Error("the subscription is stopped"));
    const { path } = this.settings;
    return request({ path, method, params, heard: (line) => this.heard(line), opened: (socket) => this.sockets.add(socket), close: (socket) => this.close(socket) });
  }

  /** Passes on what `line`, an event, tells. A change to `working` ends no wait the board acts on quickly, so it is not passed on. */
  private heard(line: Line): void {
    const kind = (line.event ?? "").replaceAll(".", "_");
    if (kind === "pane_agent_status_changed" && line.data?.agent_status === "working") return;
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
    this.connected();
  }

  private connected(): void {
    this.since = this.now();
    if (!this.dropped) return;
    this.dropped = false;
    this.settings.log("herdr's events are back");
    this.hear.reconnected();
  }

  /** The connection is gone, for `err`: the timers watch alone until a new one is made, which is tried later and later. */
  private drop(err: Error): void {
    if (this.stopped || this.timer !== undefined) return;
    if (this.live !== null && this.now() - this.since >= this.timing.settledMs) this.retryMs = this.timing.retryMs;
    this.closeAll();
    if (!this.dropped) this.settings.log(`herdr's events are not reached (${err.message}): the timed passes watch the runs until they are back`);
    this.dropped = true;
    this.retryLater();
  }

  private retryLater(): void {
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

/** `err` from a subscription, thrown on unless a pane went away before it was subscribed to and the `attempt` is not the last: then null, and the panes are listed again. */
function paneGone(err: unknown, attempt: number): null {
  if (attempt >= PANE_TRIES || !(err instanceof Refused) || err.code !== "pane_not_found") throw err;
  return null;
}

/** The events of the herdr whose socket is at the path `settings` give. `settings` also say where a drop is logged and how long to wait. */
export const herdrEvents = (settings: SubscriptionSettings): HerdrEvents => (hear) => {
  const subscription = new Subscription(settings, hear);
  void subscription.renew();
  return () => subscription.stop();
};
