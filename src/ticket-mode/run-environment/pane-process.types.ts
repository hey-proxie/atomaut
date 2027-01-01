import type { HerdrAsync } from "../pool/pool-herdr.types.ts";

/** One question about the process of a pane: who is asked, in which session, about which pane, and how `/proc` is read. */
export type PaneAsk = Readonly<{
  herdrCall: HerdrAsync;
  herdrSession: string;
  pane: string;
  /** The text of the file at a path; it throws or rejects when it cannot be read. */
  read: (path: string) => string | Promise<string>;
}>;

/** A pane's process as it was last named: its pid, and the start that tells it from a later process with that pid. */
export type KeptProcess = Readonly<{ pid: number; started: number }>;

/** Which process of a pane is wanted: how herdr's answer names it, and what `/proc/<pid>/stat` must still show of a kept one. */
export type PaneRole = Readonly<{
  name: "claude" | "shell";
  pidIn: (processInfo: string) => number | null;
  isStillThere: (stat: PaneStat) => boolean;
}>;

/** The seams for the `/proc` of a pane's process: its `environ` by pid, and the text of a file at a path. The machine's own otherwise. */
export type PaneProcReads = Readonly<{ environ?: (pid: number) => string; file?: PaneAsk["read"] }>;

/** What `/proc/<pid>/stat` says of a pane's process. */
export type PaneStat = Readonly<{ comm: string; started: number; isForeground: boolean }>;
