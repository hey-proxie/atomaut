import type { HC_METHODS } from "./protocol.ts";

export type HcMethod = (typeof HC_METHODS)[number];

export type RefusedAs = ErrorOptions & Readonly<{ kind: string }>;

/** An object of an answer, and whether it is what the board reads. */
export type Fields = Readonly<Record<string, unknown>>;

export type IsShaped = (fields: Fields) => boolean;

/** What `hello` answers, as far as the board reads it. */
export type HcHello = Readonly<{ generation: number; version: string; methods: readonly string[] }>;

/** A terminal's record, as far as the board reads it. */
export type HcTerminal = Readonly<{ address: string; state: string; pid?: number | undefined; keep?: boolean; labels: Readonly<Record<string, string>> }>;

/** How long a call is given, and how long a line may be. */
export type HcLimits = Readonly<{ answerMs: number; sendMs: number; lineBytes: number }>;

export type HcClientOptions = Readonly<{ socket: string; limits?: Partial<HcLimits>; uid?: number }>;

/** One message the core wrote: an answer has an `id`, a notification has none. */
export type HcMessage = Readonly<{ id?: number; result?: unknown; error?: Readonly<{ data?: Readonly<{ kind?: string }> }> }>;

export type Waiting = Readonly<{ method: HcMethod; answer: (message: HcMessage) => void; fail: (error: Error) => void; timer: NodeJS.Timeout }>;

/** An open connection: its socket, the calls that wait on it and what its core said it is. */
export type Line = Readonly<{ call: (method: HcMethod, parameters: Readonly<Record<string, unknown>>) => Promise<unknown>; isOpen: () => boolean; close: () => void }>;

export type Connected = Readonly<{ line: Line; hello: HcHello }>;

/** The client's one connection, on its way or made. */
export type Held = { connected: Promise<Connected> | null };

export type Connection = () => Promise<Connected>;

export type HcClient = Readonly<{
  /** What the core of the connection is. Connects when there is none. */
  hello: () => Promise<HcHello>;
  /** The result of one call. Rejects with `HcRefusedError` when the core refused, and `TerminalUnansweredError` when no answer came. */
  call: (method: HcMethod, parameters: Readonly<Record<string, unknown>>) => Promise<unknown>;
  close: () => void;
}>;
