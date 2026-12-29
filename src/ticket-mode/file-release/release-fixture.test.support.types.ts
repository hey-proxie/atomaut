/** What the release tests' fixtures pass around (HEY-595). Types only. */
import type { Wait } from "../wait-on/index.types.ts";

/** The paths a branch changes and those main has held, each with its blob. */
export type Blobs = Readonly<{ changed?: Readonly<Record<string, string>>; held?: Readonly<Record<string, string>> }>;

/** A mark as a test reads it back. */
export type ReadMark = Readonly<{ paths: readonly Readonly<{ path: string }>[]; except: readonly string[] }>;

/** The stamp of a working note. */
export type Stamp = Readonly<{ at: number; idleSince: number }>;

/** One of the ticket's two cases, rebuilt: what the holder waits on, the state of its second pull request and what its tree holds. */
export type Case = Blobs & Readonly<{ name: string; waits: readonly Wait[]; state: "open" | "merged" }>;
