import type { PoolContext } from "../pool/pool-context.types.ts";

/** The board as the source reads it. */
export type Board = Pick<PoolContext, "settings" | "now">;

/** What the look runs through, where it is not the live one. */
export type StoreRestartSeams = Readonly<{
  /** The installed store's compose file: a host without it has no store. */
  composeFile: string;
  /** What `docker` printed. */
  docker: (commandArguments: readonly string[]) => Promise<string>;
  /** What `journalctl` printed: empty when no line matched. THROWS when the lines cannot be read. */
  journal: (commandArguments: readonly string[]) => Promise<string>;
  say: (line: string) => void;
}>;

/** One container of the store, as `docker inspect` says it now. */
export type StoreContainer = Readonly<{ id: string; name: string; restarts: number; oomKilled: boolean; limitBytes: number }>;

/** One `oom-kill:` line of the kernel: when (ms), the whole message. */
export type KernelLine = Readonly<{ at: number; message: string }>;

/** What the kernel's lines gave: the lines, or why they could not be read. */
export type KernelRead = Readonly<{ lines: readonly KernelLine[] }> | Readonly<{ unread: string }>;

/** A kill of a task of one container: when, and whether it was its own limit (else the host was out of memory). */
export type Kill = Readonly<{ at: number; ownLimit: boolean }>;

/** What one look found new of one container. */
export type Rise = Readonly<{ name: string; at: number; restarts: number; kills: readonly Kill[]; limitBytes: number; unread?: string; unseenSince?: number }>;

/** What is remembered of a container: its restart count, the last kill counted, and whether Docker's `OOMKilled` was seen true. */
export type Kept = Readonly<{ restarts: number; killedUpTo: number; oomSeen: boolean }>;

/** The file: when the board last looked, what it knew of each container by id, and the rises of the last 24 hours. */
export type StoreRecord = Readonly<{ lookedAt: number; containers: Readonly<Record<string, Kept>>; rises: readonly Rise[] }>;

/** What a look is made from. */
export type Look = Readonly<{ record: StoreRecord | null; containers: readonly StoreContainer[]; kernel: KernelRead; at: number }>;

/** A look at a store the board has a record of. */
export type KnownLook = Look & Readonly<{ record: StoreRecord }>;

/** What a look keeps of one container, with its rise when it has one. */
export type Seen = Readonly<{ id: string; kept: Kept; rise: readonly Rise[] }>;

/** A failed program, as `execFile` hands it on. */
export type ProgramFailure = Error & Readonly<{ code?: unknown }>;

/** A container's rises, with how often it restarted and was killed in them. */
export type Tally = Readonly<{ rises: readonly Rise[]; restarts: number; kills: readonly Kill[] }>;

/** A container as a test's `docker` says it. */
export type FixtureContainer = { id: string; name: string; restarts: number; oomKilled: boolean; limit: number };

/** What a look found of one container since the one before. */
export type Found = Readonly<{ look: KnownLook; rose: number; kills: readonly Kill[] }>;
