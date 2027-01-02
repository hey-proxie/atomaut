/** What the board asks of its runs' terminals (HEY-697). One implementation speaks to herdr (`herdr-terminals.ts`). An operation is here only because the board calls it today. */
import type { ListedAgent } from "../../agents/herdr-agents.ts";
import type { PromptOptions } from "../pool/pool-herdr.types.ts";
import type { OpenedPane } from "../pool-start/agent-pane-start.types.ts";
import type { Occupant } from "../pool-start/pool-sessions.types.ts";
import type { PaneAsk } from "../run-environment/pane-process.types.ts";

export type { ListedAgent } from "../../agents/herdr-agents.ts";
export type { PromptOptions } from "../pool/pool-herdr.types.ts";
export type { OpenedPane } from "../pool-start/agent-pane-start.types.ts";
export type { Occupant } from "../pool-start/pool-sessions.types.ts";

/** How a file of `/proc` is read. */
export type StatRead = PaneAsk["read"];

/** Who lists: `watch` is a pass of the board's watch, whose refusals go to the journal; `say` takes the line about agents whose pane is gone, stderr otherwise. */
export type ListOptions = Readonly<{ watch?: boolean; say?: (line: string) => void }>;

/** What of a terminal is read: the screen, the last `lines` of the screen, or `lines` of recent history. A history read may send input to the program, so the two are never mixed. */
export type ScreenPart = Readonly<{ part: "screen" }> | Readonly<{ part: "screenTail" | "history"; lines: number }>;

/** A run to start: its name, folder and the environment of its shell, Claude's arguments, what the log calls it, and what is done with the pane before Claude starts. */
export type StartOrder = Readonly<{
  name: string;
  folder: string;
  env: Record<string, string>;
  agentArguments: readonly string[];
  what: string;
  beforeAgent: (pane: string) => Promise<void>;
}>;

export type Terminals = Readonly<{
  /** Resolves once the server answers, starting it when it does not. */
  ready: () => Promise<void>;
  /** Every terminal and its agent's status, or null when it could not be asked, which is never "none". */
  list: (options?: ListOptions) => Promise<readonly ListedAgent[] | null>;
  /** Claude session ids by workspace; empty when it could not be asked. */
  sessions: () => Promise<ReadonlyMap<string, string>>;
  /** Who holds a name or a session, asked before a start; null when it could not be asked. */
  occupants: () => Promise<readonly Occupant[] | null>;
  /** Every open pane of the board's session. */
  panes: () => Promise<readonly string[]>;
  /** The pane a run's agent is in. Asks nothing. */
  paneOf: (workspace: string) => string;
  start: (order: StartOrder) => Promise<OpenedPane>;
  read: (pane: string, what: ScreenPart) => Promise<string>;
  prompt: (pane: string, text: string, options?: PromptOptions) => Promise<void>;
  press: (pane: string, keys: readonly string[]) => Promise<void>;
  shellPid: (pane: string, read: StatRead) => Promise<number | null>;
  claudePid: (pane: string, read: StatRead) => Promise<number | null>;
  /** Ends one run's terminal. Nothing here stops the server. */
  close: (workspace: string) => Promise<void>;
}>;

/** The terminals a reader of a pane's Claude process asks, taken at each read. */
export type PidTerminals = () => Pick<Terminals, "claudePid">;
