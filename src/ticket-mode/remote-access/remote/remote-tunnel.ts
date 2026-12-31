// @ts-check
/** One remote's tunnel over time: opened when first reached, retried when it drops, restarted when a request finds it dead. */
import type { SshConnection } from "../connections.types.ts";
import type { Action,Link, OpenedTunnel, Shared, Tunnel } from "../remote.types.ts";
import { UnreachableError } from "../remote-info-parsing.ts";
import type { RemoteInfo } from "../remote-info-parsing.types.ts";
import { redact } from "./reason-redaction.ts";
import type { DownState,State } from "./remote-tunnel.types.ts";
import { open } from "./tunnel-opening.ts";

const FIRST_RETRY_MS = 500;
const LAST_RETRY_MS = 5000;
/** A request that finds the tunnel down starts a retry due within this long, and waits for it this long at most. */
const REACH_WAIT_MS = 3000;
/**
 * How many restarts a tunnel gets before a request is answered through it again: the first reuses the kept info, the second reads it again (the
 * remote's port may have changed). After that a request that fails is answered without one, so a stopped instance is not restarted on every poll.
 */
const MOST_RESTARTS = 2;

/**
 * The tunnel to `connection`: opened the first time it is reached, opened again when it drops or a request finds it dead, until `close`.
 * ssh's keepalive takes up to 45 seconds to end a tunnel whose link is gone, and every request in that time would fail, so a request that finds its tunnel dead restarts it at once.
 * Each open after the first reuses the info the last good tunnel read, so it is one ssh handshake, not a node start on the remote; the info is read again after `forget` (the remote refused the key), when an open with the kept info fails, and on a second restart with no answer between.
 * A third restart gets none until a request is answered through the tunnel again, and a request that finds the tunnel down waits up to 3 seconds for a retry due within that time, rather than be answered the old reason during a reconnect that takes under one.
 * Connecting before the old tunnel is halted keeps its exit from marking the remote down.
 * @param connection the ssh connection the tunnel is to
 * @param shared what every remote's tunnel shares
 */
export function createRemote(connection: SshConnection, shared: Shared): RemoteTunnel {
  return new RemoteTunnel(connection, shared);
}

/** One remote's tunnel, with the state the methods below move between: see `createRemote` for what each step is for. */
class RemoteTunnel {
  private state: State = { kind: "idle" };
  private failures = 0;
  private kept: RemoteInfo | undefined = undefined;
  private unanswered = 0;
  private readonly connection: SshConnection;
  private readonly shared: Shared;

  constructor(connection: SshConnection, shared: Shared) {
    this.connection = connection;
    this.shared = shared;
  }

  restart(socket: string): Promise<Link> {
    const was = this.state;
    if (was.kind === "connecting") return was.pending;
    if (was.kind === "up" && was.link.socket !== socket) return Promise.resolve(was.link);
    if (this.unanswered >= MOST_RESTARTS) return this.reach();
    this.countRestart();
    this.shared.log(`ticket:ui: a request to ${this.connection.name} over SSH failed on its tunnel: opening it again`);
    const reopened = this.connectTunnel();
    halt(was);
    return reopened;
  }

  reach(): Promise<Link> {
    const { state } = this;
    if (state.kind === "up") return Promise.resolve(state.link);
    if (state.kind === "connecting") return state.pending;
    if (state.kind === "down") return this.reachDown(state);
    return this.connectTunnel();
  }

  answered(socket: string): void {
    if (this.state.kind === "up" && this.state.link.socket === socket) this.unanswered = 0;
  }

  forget(): void {
    this.kept = undefined;
    this.halt();
    if (this.state.kind !== "connecting") this.state = { kind: "idle" };
  }

  halt(): void {
    halt(this.state);
  }

  private down(reason: string): void {
    this.failures += 1;
    const delay = Math.min(LAST_RETRY_MS, FIRST_RETRY_MS * 2 ** (this.failures - 1));
    if (this.failures === 1) this.shared.log(`ticket:ui: cannot reach ${this.connection.name} over SSH: ${reason}. Trying again, up to every ${LAST_RETRY_MS / 1000} seconds`);
    const retry = () => {
      if (!this.shared.closing() && this.state.kind === "down") void this.connectTunnel().catch(() => {});
    };
    this.state = { kind: "down", reason, due: this.shared.now() + delay, cancel: this.shared.schedule(retry, delay) };
  }

  private opened(link: Link, tunnel: Tunnel): Link {
    if (this.shared.closing()) throw stopAsClosing(tunnel);
    this.failures = 0;
    this.kept = { port: link.port, key: link.key, terminal: link.terminal };
    this.state = { kind: "up", link, tunnel };
    this.shared.log(`ticket:ui: ${this.connection.name} is reached over SSH`);
    this.watchDrop(link, tunnel);
    return link;
  }

  private watchDrop(link: Link, tunnel: Tunnel): void {
    void tunnel.exited.then((exit) => {
      if (this.shared.closing() || this.state.kind !== "up" || this.state.link !== link) return;
      this.down(`the tunnel dropped: ${redact(exit.stderr) || `ssh exited ${exit.code}`}`);
    });
  }

  private reachDown(waiting: DownState): Promise<Link> {
    if (waiting.due - this.shared.now() > REACH_WAIT_MS) return Promise.reject(new UnreachableError(waiting.reason));
    waiting.cancel();
    return within(this.shared.schedule, this.connectTunnel(), waiting.reason);
  }

  private connectTunnel(): Promise<Link> {
    const { runner, upMs, live, closing } = this.shared;
    const pending = this.awaitOpening(open(this.connection, { runner, upMs, live, closing, kept: this.kept }));
    this.state = { kind: "connecting", pending };
    return pending;
  }

  private async awaitOpening(opening: Promise<OpenedTunnel>): Promise<Link> {
    const { link, tunnel } = await this.openedOrFailed(opening);
    return this.opened(link, tunnel);
  }

  private async openedOrFailed(opening: Promise<OpenedTunnel>): Promise<OpenedTunnel> {
    try {
      return await opening;
    } catch (error) {
      return this.failedOpening(error);
    }
  }

  private failedOpening(error: unknown): never {
    const reason = error instanceof UnreachableError ? error.message : redact(String((error as Error)?.message ?? error));
    this.kept = undefined;
    if (!this.shared.closing()) this.down(reason);
    throw new UnreachableError(reason);
  }

  private countRestart(): void {
    this.unanswered += 1;
    if (this.unanswered > 1) this.kept = undefined;
  }
}

/** End what `state` holds: stop its tunnel when it is up, and cancel its retry when it is down. */
function halt(state: State): void {
  if (state.kind === "up") state.tunnel.stop();
  else if (state.kind === "down") state.cancel();
}

/** Stop `tunnel`, opened as the service closed, and the reason to give for it. */
function stopAsClosing(tunnel: Tunnel): UnreachableError {
  tunnel.stop();
  return new UnreachableError("the service is closing");
}

/** Cancels nothing: the retry it stands for is already run or not scheduled. */
const cancelNothing: Action = () => {};

/**
 * `pending`, or the old `reason` once `REACH_WAIT_MS` has passed without it: a request waits for a reconnect that is close, not for a slow one.
 * @param schedule runs a function after a delay, and returns what cancels it
 * @param pending the reconnect a request waits for
 * @param reason the reason to give when the wait runs out
 */
async function within(schedule: Shared["schedule"], pending: Promise<Link>, reason: string): Promise<Link> {
  let cancel = cancelNothing;
  const timeout = new Promise<never>((_, fail) => {
    cancel = schedule(() => fail(new UnreachableError(reason)), REACH_WAIT_MS);
  });
  try {
    return await Promise.race([pending, timeout]);
  } finally {
    cancel();
  }
}
