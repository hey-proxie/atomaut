import type { StartOrder } from "../../index.types.ts";
import type { HcClient, HcTerminal } from "../client/index.types.ts";

/** What hc's implementation is made of. */
export type CoreHost = Readonly<{
  /** The core's socket. */
  socket: string;
  /** The board's state folder: it tells this board's terminals from another's, and holds the runs' turn files. */
  stateFolder: string;
  /** The folder of one run, where its gate file is written. */
  runFolder: (name: string) => string;
  /** The board's own environment, of which a named list reaches a run. */
  environment: Readonly<Record<string, string | undefined>>;
  waits?: Partial<CoreWaits>;
  client?: HcClient;
  now?: () => number;
}>;

/** How long a start waits for the gate to be taken, a lost send for the turn that shows it arrived, and between two looks. */
export type CoreWaits = Readonly<{ gateMs: number; takenMs: number; lookMs: number }>;

export type Core = Readonly<{
  host: CoreHost;
  client: HcClient;
  /** The label that tells this board's terminals from any other. */
  board: string;
  waits: CoreWaits;
  now: () => number;
}>;

/** What a run's ids name: its terminal and the process in it. */
export type RunId = Readonly<{ address: string; pid: number }>;

/** A terminal that is a live run of this board's. */
export type RunTerminal = HcTerminal & Readonly<{ pid: number }>;

export type TurnState = "working" | "idle";

/** What a run's own hooks last said of it. A prompt's text is never here. */
export type Turn = Readonly<{ state: TurnState; session: string | null; at: number; promptedAt: number | null }>;

/** A prompt on its way to a run: its terminal, its text, the run's name and when it was sent. */
export type Sent = Readonly<{ address: string; text: string; name: string; at: number }>;

/** An error read for herdr's word. */
export type Worded = Readonly<{ stderr?: unknown }>;

/** One start on its way: the order, its gate file and the terminal opened for it. */
export type Launch = Readonly<{ core: Core; order: StartOrder; gate: string; mark: string }>;
