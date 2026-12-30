import type { RunAnswer } from "./answers.types.ts";
import type { FleetDownReading } from "./incidents/fleet-down.types.ts";
import type { FleetDriftReading } from "./incidents/fleet-drift.types.ts";
import type { GateUnitReading } from "./incidents/gate-crash.types.ts";
import type { DEFAULT_INCIDENT_CONFIG } from "./incidents/thresholds.ts";
import type { FixRowReader } from "./stall.types.ts";

/** What a reader gives: its reading, or a promise of it. */
export type Reading<T> = () => T | Promise<T>;

/** One reader for each incident kind, and the two optional reads a message's words come from. */
export type IncidentReaders = {
  readTrunkRuns?: Reading<RunAnswer[]>;
  readGateUnit?: Reading<GateUnitReading>;
  readFleetState?: Reading<FleetDownReading>;
  readCiRuns?: Reading<RunAnswer[]>;
  readFleetDrift?: Reading<FleetDriftReading>;
  readFixRow?: FixRowReader;
  readEpisodeStart?: (key: string) => Promise<number | null> | number | null;
};

/** What `observeIncidents` takes: the clock, the thresholds it overrides, the log and the readers. */
export type IncidentOptions = {
  now: () => number; config?: Partial<typeof DEFAULT_INCIDENT_CONFIG>; log?: (line: string) => void;
  readers: IncidentReaders;
};

/** What each kind's observer reads, with every default filled in. */
export type IncidentContext = Readonly<{ readers: IncidentReaders; now: () => number; log: (line: string) => void; config: typeof DEFAULT_INCIDENT_CONFIG }>;
