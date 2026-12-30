import type { OwnResource } from "../board-load/share.types.ts";
import type { LimitsLook } from "../cpu-limits/limits.types.ts";
import type { CommandStoppedBody } from "../host-pressure/pressure-watch/pool-stopped.types.ts";
import type { KeySource } from "../host-pressure/run-keys.types.ts";
import type { HostSample, Sample, SampleSeams } from "../host-pressure/sample.types.ts";
import type { PressureState } from "../host-pressure/state.types.ts";
import type { CapLook } from "../review-cap/review-cap.types.ts";
import type { Desk } from "./desk.ts";

/** What the jobserver is made of: where its socket and peaks live, the board's queue and repositories, where it logs, and its reads of the machine (the real ones when absent). */
export type JobserverOptions = Readonly<{
  stateDir: string;
  keys: () => KeySource;
  log: (line: string) => void;
  seams?: SampleSeams;
  unitOf?: (pid: number) => string | null;
  serviceOf?: (pid: number) => string | null;
  isAlive?: (pid: number) => boolean;
  /** What the board is the main cause of, asked at each look (HEY-274). Never rejects. Absent, nothing is set aside as the board's own. */
  own?: () => Promise<readonly OwnResource[]>;
  /** How long after its socket starts to listen no lease is given, so the live commands are back first (HEY-339): {@link SETTLE_MS} when absent. */
  settleMs?: number;
  /** Told at each look what the scopes' CPU limits are worked out from, once the jobserver has settled and the host can be read (HEY-477). Never rejects. Absent, no limit is written. */
  limits?: (look: LimitsLook) => Promise<void>;
  /** Told at each look, and as a lease is given, changes or ends, what the reviews' memory caps are worked out from (HEY-610). Never rejects. Absent, no cap is written. */
  caps?: (look: CapLook) => Promise<void>;
  /** Told of each look, after it is judged. */
  onSample?: (sample: Sample, state: PressureState | null) => Promise<void>;
  /** Told of a command of the run `unit` that was stopped at its cap (HEY-467). */
  onStopped?: (unit: string, body: CommandStoppedBody) => void;
}>;

/** Learns of a look of the host: its sample of the host, once judged. */
export type Learner = (sample: HostSample) => void;

/** What the view adds to a lease that is `small`: how long it has been held, and how many jobs it could hold. */
export type SmallView = Readonly<{ heldMinutes?: number; couldHold?: number }>;

/** Reads the file at `path`, as text. */
export type ReadFile = (path: string) => string;

/** The host a test moves: its memory pressure, its scopes' memory, whether it can be read, and the clock. */
export type Host = { some: number; scopes: Record<string, number>; broken?: boolean; clock: number; cores?: number };

/** Whether a process lives, as a test says. */
export type Alive = () => boolean;

/** What the learnt peaks take of the jobserver's options: where they are kept, and where what goes wrong is said. */
export type PeakOptions = Pick<JobserverOptions, "stateDir" | "log">;

/** What the view is made from: the desk, the host as last looked at, and how many runs are live, asked once the desk has been. */
export type ViewLook = { desk: Desk; sample: Sample; runs: () => number };
