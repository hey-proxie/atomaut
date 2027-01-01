import type { poolFixture } from "../pool/pool-fixture.ts";
import type { createSettledPool } from "../pool-settle/pool-settled-fixture.ts";

/** The stand-in `fleet` script of a test, and the files that steer it. */
export type Stub = {
  script: string;
  /** Every call but those for the notices, which are listed apart. */
  calls: () => string[];
  noticesCalls: () => string[];
  notices: (notices: readonly object[], unread?: string) => void;
  asks: (asks: readonly object[]) => void;
  unread: (why: string) => void;
  set: (name: Broken) => void;
  clear: (name: Broken) => void;
  freeBoxes: () => void;
  leases: () => string;
};

/** What a stand-in may be broken by. */
export type Broken = "older" | "hang" | "break-stop" | "break-told" | "break-notices" | "no-notices" | "hang-notices";

/** The board a test sets up. */
export type BoardOptions = {
  waits: Readonly<Record<string, number | readonly string[]>>;
  asks?: readonly object[];
  parked?: boolean;
  refused?: boolean;
  broken?: Broken;
  client?: string;
  settle?: boolean;
  /** Whether the notices call starts the stand-in program, as the other calls do. */
  realNotices?: boolean;
  /** Whether the client knows `trial` but not `trial notices`, from its first call. */
  withoutNotices?: boolean;
};

/** A board with its stand-in client, and the clock a test moves by half a minute a pass. */
export type Board = {
  stub: Stub;
  acceptPrompts: () => void;
  calls: () => string[];
  prompts: (key: string) => string[];
  told: (key: string) => string[];
  pass: () => Promise<void>;
  passes: (count: number) => Promise<void>;
  advance: (ms: number) => void;
  tick: () => Promise<void>;
  waitFor: (key: string, boxes: number | readonly string[]) => void;
};

/** Whether herdr refuses prompts. */
export type Refusing = { refusing: boolean };

/** What a test board is built over. */
export type Rig = {
  stub: Stub;
  clock: { at: number };
  herdr: Refusing;
  made: ReturnType<typeof poolFixture>;
  pool: ReturnType<typeof createSettledPool>;
};

/** Whether the stand-in's boxes are free. */
export type StandInFleet = { isFree: boolean };

/** The path of a file of the stand-in's folder. */
export type FileAt = (name: string) => string;

/** herdr's synchronous call. */
export type HerdrRun = (arguments_: string[]) => string;
