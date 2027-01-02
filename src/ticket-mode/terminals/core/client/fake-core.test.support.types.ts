/** What the fake core is told to do with one call: answer, refuse, say nothing, hang up, or write what it likes. */
export type FakeAnswer = Readonly<{ result: unknown } | { kind: string } | { silent: true } | { hangUp: true } | { chunks: (id: number) => readonly (string | Uint8Array)[] }>;

export type FakeCall = Readonly<{ id: number; method: string; params: Readonly<Record<string, unknown>> }>;

export type Answering = (call: FakeCall) => FakeAnswer;

export type FakeCore = Readonly<{
  socket: string;
  folder: string;
  /** Every call that reached it, but for the greeting. */
  calls: FakeCall[];
  /** Each greeting that reached it. */
  greetings: FakeCall[];
  connections: () => number;
  stop: () => Promise<void>;
}>;

/** What a connection of the fake core is served with. */
export type Served = Readonly<{ answer: Answering; greeting: FakeAnswer; calls: FakeCall[]; greetings: FakeCall[] }>;

/** Ends what a test started. */
export type Ending = () => unknown;
