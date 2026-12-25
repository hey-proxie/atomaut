import type { ServiceName, Unit } from "../service.ts";

/** How many starts each named service has had. */
export type Runs = Partial<Record<ServiceName, number>>;

/** The service manager's answers for the loaded services: their units, starts, state, log and platform. */
export type Loaded = Readonly<{ units: Record<string, Unit>; counts: Runs; state: string; log: string; platform: "darwin" | "linux" }>;
