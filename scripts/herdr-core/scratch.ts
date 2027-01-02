/**
 * An isolated `hc` core: its own home, runtime, state and config folders in one short temporary folder.
 *
 * `XDG_RUNTIME_DIR` comes first, and not only `HC_SOCKET`: a core started with the user's default runtime folder (or with none set)
 * is started as systemd user services and turns lingering on (upstream `platform/systemd.rs`, v0.1.23), which changes the host.
 * With any other runtime folder it is a plain process.
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { fetchPinnedHc, OWN_STEPS } from "./fetch.ts";
import { HcConnection } from "./hc-connection.ts";
import type { FetchSteps, Listing, ServerStatus } from "./index.types.ts";
import { end, startedUnder } from "./processes.ts";
import { until } from "./until.ts";

const SESSION = "c";
const STOP_LIMIT = 10_000;
const LONGEST_SOCKET_SAFE_BASE = 45;
const NOTHING_LISTENS = "http://127.0.0.1:9";

/** Fetch the pinned `hc` into a new folder and describe the core that folder holds; nothing runs until `start`. `steps` are how it is downloaded and unpacked. */
export async function scratchCore(steps: FetchSteps = OWN_STEPS): Promise<ScratchCore> {
  const root = mkdtempSync(path.join(socketSafeBase(), "hc-"));
  try {
    return await preparedIn(root, steps);
  } catch (error) {
    rmSync(root, { recursive: true, force: true });
    throw error;
  }
}

async function preparedIn(root: string, steps: FetchSteps): Promise<ScratchCore> {
  const environment = scratchEnvironment(root, process.getuid?.() ?? 0);
  for (const folder of ["h", "r", "s", "f", "bin"]) mkdirSync(path.join(root, folder), { mode: 0o700 });
  const binary = await fetchPinnedHc(path.join(root, "bin"), steps);
  return new ScratchCore(root, environment, binary);
}

/** The temporary folder, unless a socket under it would pass the system's 107 bytes (the holders' sockets add about 50). */
export function socketSafeBase(): string {
  return tmpdir().length > LONGEST_SOCKET_SAFE_BASE ? "/tmp" : tmpdir();
}

/**
 * The whole environment of the core of folder `root` for the user `userId`: nothing of the caller's reaches it, and no release can
 * be fetched, since nothing listens at its releases address.
 */
export function scratchEnvironment(root: string, userId: number): Record<string, string> {
  const folders = { HOME: "h", XDG_RUNTIME_DIR: "r", XDG_STATE_HOME: "s", XDG_CONFIG_HOME: "f" };
  const own = Object.fromEntries(Object.entries(folders).map(([name, folder]) => [name, path.join(root, folder)]));
  assertIsolatedRuntime(own.XDG_RUNTIME_DIR, userId);
  return { ...own, HC_SESSION: SESSION, SHELL: "/bin/sh", PATH: "/usr/bin:/bin", HERDR_RELEASES_URL: NOTHING_LISTENS };
}

/** Throws when `runtime` would make `hc` start systemd services for the user `userId`. */
export function assertIsolatedRuntime(runtime: string | undefined, userId: number): void {
  const usersOwn = `/run/user/${userId}`;
  const resolved = path.resolve(runtime || usersOwn);
  if (resolved !== usersOwn && !resolved.startsWith(`${usersOwn}/`)) return;
  throw new Error(`XDG_RUNTIME_DIR ${runtime ?? "(unset)"} is the user's own: hc would start systemd services there`);
}

export class ScratchCore {
  readonly socket: string;
  /** The one folder everything of this core is in. */
  readonly root: string;
  readonly environment: Record<string, string>;
  private readonly binary: string;
  private isDestroyed = false;
  /** Every pid \`server.status\` or a terminal record has named. */
  private readonly named = new Set<number>();

  constructor(root: string, environment: Record<string, string>, binary: string) {
    this.root = root;
    this.environment = environment;
    this.binary = binary;
    this.socket = path.join(root, "r", "herdr-core", `${SESSION}.sock`);
  }

  /** Run `hc server start`, the only `hc` command ever run; never once the core is destroyed. */
  async start(): Promise<void> {
    if (this.isDestroyed) throw new Error("this core is destroyed: nothing starts in it again");
    execFileSync(this.binary, ["server", "start"], { env: this.environment, cwd: this.root, stdio: "ignore", timeout: 30_000 });
    await this.status();
  }

  /** SIGKILL the core alone: its holders and their programs are left. */
  async killCore(): Promise<void> {
    const { pid } = await this.status();
    await end(pid);
  }

  /** SIGKILL every holder of this core. */
  async killHolders(): Promise<void> {
    const { holders } = await this.status();
    if (holders.length === 0) throw new Error("the core names no holder");
    await Promise.all(holders.map((holder) => end(holder.pid)));
  }

  /**
   * Stop the core, end what is left of the pids `server.status`, its terminal records and `programs` named, and remove the folder.
   * Gives the pids that would not end.
   */
  async destroy(programs: readonly number[]): Promise<number[]> {
    this.isDestroyed = true;
    await this.stop();
    const ours = startedUnder([...this.named, ...programs], this.root);
    await Promise.allSettled(ours.map((pid) => end(pid)));
    const left = startedUnder(ours, this.root);
    rmSync(this.root, { recursive: true, force: true });
    return left;
  }

  private async status(): Promise<ServerStatus> {
    const connection = await this.connect();
    const status = await connection.call<ServerStatus>("server.status");
    connection.close();
    for (const pid of [status.pid, ...status.holders.map((holder) => holder.pid)]) this.named.add(pid);
    return status;
  }

  connect(): Promise<HcConnection> {
    return HcConnection.open(this.socket);
  }

  private async stop(): Promise<void> {
    try {
      await this.askToStop();
    } catch {
      process.stdout.write("no core answered server.stop: what it left is ended by pid\n");
    }
  }

  /** Note who runs, then stop: a core in the middle of a restart is given a few seconds to answer. */
  private async askToStop(): Promise<void> {
    await until("the core to answer", () => this.isAnswering(), STOP_LIMIT);
    const connection = await this.connect();
    const { terminals } = await connection.call<Listing>("terminal.list", { all: true });
    for (const { pid } of terminals) if (pid) this.named.add(pid);
    await connection.call("server.stop");
    connection.close();
  }

  private async isAnswering(): Promise<boolean> {
    try {
      await this.status();
      return true;
    } catch {
      return false;
    }
  }
}
