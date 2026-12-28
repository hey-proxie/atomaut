/** The stand-in `fleet` script of a test, and the files that steer it. */
export type Stub = {
  script: string;
  calls: () => string[];
  asks: (asks: readonly object[]) => void;
  set: (name: Broken) => void;
  clear: (name: Broken) => void;
  free: () => void;
  leases: () => string;
};

/** What a stand-in may be broken by. */
export type Broken = "older" | "hang" | "break-stop" | "break-told";

/** The board a test sets up. */
export type BoardOptions = {
  waits: Readonly<Record<string, number | readonly string[]>>;
  asks?: readonly object[];
  parked?: boolean;
  refused?: boolean;
  broken?: Broken;
  settle?: boolean;
};

/** A board with its stand-in client, and the clock a test moves by half a minute a pass. */
export type Board = {
  stub: Stub;
  takePrompts: () => void;
  calls: () => string[];
  prompts: (key: string) => string[];
  told: (key: string) => string[];
  pass: () => Promise<void>;
  passes: (count: number) => Promise<void>;
  advance: (ms: number) => void;
  tick: () => Promise<void>;
  waitFor: (key: string, boxes: number | readonly string[]) => void;
};
