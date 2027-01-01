/** The fixture world of `run.test.support.ts`. */
import type { LiveRecord, RunHost } from "./run.types.ts";

export type RunWorld = Readonly<{
  root: string;
  stateDir: string;
  /** Where the run makes its work folders. */
  temporary: string;
  target: Readonly<{ repository: string; preWork: string; answer: string; testsDiff: string }>;
  atomaut: Readonly<{ repository: string; old: string; plain: string; better: string }>;
  plan: string;
  host: RunHost;
}>;

/** What a test waits to hold. */
export type Condition = () => boolean;

/** A started run as its cleanup is checked: its record of what it made. */
export type Started = Pick<LiveRecord, "groups"> & Readonly<{ record: string }>;

export type Port = Readonly<{ port: number }>;

export type LoggedBuild = Readonly<{ output: string }>;

/** One case to write. */
export type CaseFixture = Readonly<{ key: string; split?: "development" | "holdout"; isWithoutPreWork?: boolean; isCalibrated?: boolean; check?: string; trialMinutes?: number }>;

export type CaseWorld = Pick<RunWorld, "stateDir" | "target">;

export type HostPlaces = Readonly<{ stateDirectory: string; temporary: string; source: string; toolRoot: string }>;
