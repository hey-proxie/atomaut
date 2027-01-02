import type { Socket } from "node:net";

import type { ScratchCore } from "../../../../../scripts/herdr-core/scratch.ts";
import type { CoreHost } from "./index.types.ts";

/** What the proxy does to the next `terminal.run`: refuse it, or lose its answer, having passed it on or not. */
export type NextRun = "refuse" | "lose-answer" | "lose-request";

export type Proxy = Readonly<{ socket: string; onNextRun: (what: NextRun) => void; lost: () => number; cut: () => void }>;

/** What the proxy's connections share. */
export type Relayed = { run: NextRun | null; open: Set<Socket>; lost: number };

/** One connection through the proxy: both ends, and the call whose answer is to be lost. */
export type Through = { client: Socket; core: Socket; lostId: number | null };

export type Message = Readonly<{ id?: number; method?: string }>;

/** One board on the real core: its own state folder, and so its own label, and the program that stands in Claude's place. */
export type Board = Readonly<{
  host: CoreHost;
  /** An empty folder for the run's worktree. */
  worktree: string;
  /** The folder the program in Claude's place reads and writes. */
  folder: string;
  /** Make `claude` on the board's path the fixture program, for the run `name`. */
  standIn: (name: string) => void;
  /** Take the board's folders. */
  remove: () => void;
}>;

export type BoardFolders = Readonly<{ root: string; state: string; bin: string; worktree: string; program: string; runs: string }>;

export type RealCore = Readonly<{ core: ScratchCore; stop: () => Promise<void> }>;

export type IsSo = () => boolean | Promise<boolean>;

/** What a run of the fixture program reports it was started with. */
export type Report = Readonly<{ env: Record<string, string>; argv: string[]; cwd: string; columns: number; rows: number }>;

export type Undo = () => void;

export type Holds = () => Promise<void>;
