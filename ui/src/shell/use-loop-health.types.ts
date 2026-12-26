import type { BoardLoadView } from "../../../src/ticket-mode/board-load/board-load.types.ts";
import type { HealthFigures } from "../../../src/ticket-mode/instance-health/health-figures.ts";
import type { LoopReading } from "../../../src/ticket-mode/instance-health/loop-delay.types.ts";
import type { WatchdogView } from "../../../src/ticket-mode/instance-health/watchdog-record.types.ts";
import type { Fetch } from "../api/request.types.ts";
import type { ViewConnection } from "../api/types.ts";
import type { LoopHealth } from "./loop-line.types.ts";

/** What the instance's `/api/health` and the page service's root one answer, as far as the line reads them. */
// eslint-disable-next-line clean-code/ts-no-null-and-undefined -- an instance from before these fields sends no figures, watchdog or load key (ui/src/shell/loop-line.ts:28 tells the two apart), while this release's health route writes null when it has none (src/ticket-mode/health-route.ts:128)
export type HealthAnswer = Readonly<{ loop?: Readonly<{ requests?: LoopReading; board?: LoopReading; page?: LoopReading }>; figures?: HealthFigures | null; watchdog?: WatchdogView | null; load?: BoardLoadView | null }>;

/** Receives the loop readings the line draws. */
export type SetLoopHealth = (health: LoopHealth) => void;

/** Stops the loop line's reads and its timer. */
export type StopLoopPolling = () => void;

/** The parts one pending read needs: the connection, the fetch, the abort of the read, and where the answer goes. */
export type ReadParts = Readonly<{ connection: ViewConnection | null; fetch: Fetch; reading: AbortController; setHealth: SetLoopHealth }>;

/** Reads the loop health once, unless a read is still waiting on an instance. */
export type PendingRead = () => Promise<void>;

/** The instance's answer to a read, given by a test as a function of the call. */
export type InstanceRead = () => Promise<Response>;

/** A fetch that records each path it is asked for. */
export type RecordingFetch = Fetch & { paths: string[] };
