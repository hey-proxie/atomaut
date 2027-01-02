/** The shapes the `hc` check shares. */
import type { Bench } from "./bench.ts";

/** The two things fetching does outside the process, so a test can stand in for them. */
export type FetchSteps = {
  download: (url: string) => Promise<Uint8Array>;
  unpack: (archive: string, folder: string) => void;
};

/** One notification of a subscription. */
export type HcEvent = { seq: number; type: string; terminal?: string; data?: Record<string, unknown> };

export type HcReply = {
  id?: number;
  result?: unknown;
  error?: { message: string; data?: { kind?: string } };
  method?: string;
  params?: HcEvent;
};

export type ServerStatus = { pid: number; uptime_ms: number; holders: { pid: number }[] };

export type ServerPids = { core: number; holders: number[] };

/** A terminal's record, as far as the cases read it. */
export type Terminal = {
  address: string;
  name?: string;
  labels: Record<string, string>;
  state: string;
  reason?: string;
  exit_code?: number;
  signal?: number;
  pid?: number;
  screen: string;
};

export type Program = { address: string; pid: number; folder: string };

export type Launch = { mode?: string; programArguments?: string[]; parameters?: Record<string, unknown> };

export type Verdict = { verdict: "ok" | "differs" | "stops us"; seen: string };

export type Case = readonly [number: number, title: string, ask: (bench: Bench) => Promise<Verdict>];

export type ReadAnswer = { text: string; how: string };

export type Delivery = { bytes: string; seconds: number };

export type Interrupt = { key: string; outcome: string };

export type Adoption = { isKept: boolean; record: Terminal };

export type Restarts = { away: string; planned: Adoption; back: string; crashed: Adoption };

export type Holding = { lost: Terminal; shell: Terminal };

export type Heard = { addresses: (string | undefined)[]; highest: number };

export type Answer = (reply: HcReply) => void;

export type Reader<Found> = () => Found | Promise<Found>;

export type Setup = () => string;

export type Typed = { bytes: string; how: string };

export type Reads = { got: number[]; onScreen: Typed; inHistory: Typed; atPlain: string };

export type Judged = { isExact: boolean; seen: string };

export type Subscribed = { seq: number };

export type HcErrorOptions = ErrorOptions & { kind: string };

export type Outcome = { stray: string[]; isStopped: boolean };

export type Labelled = { watched: Program; other: Program };
