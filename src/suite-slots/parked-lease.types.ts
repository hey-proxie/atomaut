import type { Sample } from "../ticket-mode/host-pressure/sample.types.ts";
import type { PressureState } from "../ticket-mode/host-pressure/state.types.ts";
import type { JobserverClient } from "../ticket-mode/jobserver/index.types.ts";
import type { Clock, TextWriter } from "./index.types.ts";
import type { WaitReport } from "./suite-slot-wait-report.types.ts";

/** One look at the host for a suite that no board answers, and what the host is judged to be by it. */
export type HostLook = Readonly<{ sample: Sample; state: PressureState | null }>;

/**
 * A suite that asks to start: the environment of its run, the slot folder it will be recorded in, its label, where it says what it does, how often it looks and reports while it waits, and what ends the wait.
 * `connect`, `look` and `sleep` are a test's.
 */
export type AdmissionRequest = Readonly<{
  env: Readonly<Record<string, string | undefined>>;
  dir: string;
  label: string;
  write: TextWriter;
  pollMs: number;
  reportMs: number;
  now?: Clock;
  signal?: AbortSignal;
  connect?: (path: string) => Promise<JobserverClient>;
  look?: () => Promise<HostLook>;
  sleep?: (ms: number) => Promise<unknown>;
}>;

/**
 * A suite that may start: how long it waited (null when it did not), `taken`, called once its slot is taken, which ends its place in the turn, and `release`, called when the suite has ended.
 */
export type Admission = Readonly<{ waited: () => number | null; taken: () => void; release: () => void }>;

/** What ends a suite that was let start. */
export type Release = () => void;

/** The op `suite` that is put to the board: the pid of the lease, when it was first asked, and the board's socket. */
export type SuiteCallOf = Readonly<{ pid: number; askedAt: number; socket: string }>;

/** A new connection to the board. */
export type BoardConnect = () => Promise<JobserverClient>;

/** Takes why a suite waits, in the board's words. */
export type ToldWhy = (reason: string) => void;

/** What the board last said of a wait, and whether it is being asked again now. */
export type Said = { reason: string | null; isLooking: boolean };

/** Says why a suite waits: `told` what the board said, and `stop` when the wait is over. */
export type SayingWhy = Readonly<{ told: ToldWhy; stop: () => void }>;

/** A request with the report of its wait. */
export type Asking = AdmissionRequest & Readonly<{ report: WaitReport }>;
