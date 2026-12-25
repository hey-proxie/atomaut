import type { DoctorDeps as DoctorDependencies } from "../doctor-dependencies.types.ts";

/** A plugin copy that a refresh rewrote in place under a live run: the run's key and the folder's path. */
export type RewrittenCopy = { key: string; path: string };

/** The lag a release row is read with: the hours a breaking update may wait, and the doctor's dependencies. */
export type ReleaseLag = Readonly<{ maxDeferHours: number; dependencies: DoctorDependencies }>;
