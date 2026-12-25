import type { ServiceDeps as ServiceDependencies, ServiceName } from "../service.ts";
import type { Reading } from "./reading.types.ts";
import type { Sample } from "./samples.types.ts";

/** The seams of the restart check: the machine's services, the clock, and the reader of a log file's last 64 KB. */
export type RestartSeams = Readonly<{
  services: ServiceDependencies;
  now: () => number;
  /** The last 64 KB of a log file, or null when it cannot be read. */
  readTail: (path: string) => string | null;
  writeAtomic: (path: string, text: string) => void;
}>;

/** A finding: `over` says whether the starts are counted over the last hour, or (with no sample) since the job was loaded. `readLog` is the command or file a person reads. */
export type Restarting = Readonly<{ service: ServiceName; count: number; over: "hour" | "loaded"; lastExit: number; line: string | null; readLog: string }>;

/** What a caller that already read the machine hands on: the samples counted against and the readings judged. */
export type ReadSoFar = Readonly<{ samples?: readonly Sample[]; readings?: readonly Reading[] }>;
