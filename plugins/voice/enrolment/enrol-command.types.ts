import type { EnrolSource, Recorders } from "./enrol.types.ts";

/** Where an enrolment records from and keeps its voiceprint: the source of the recording, the state directory, and the recorders. */
export type EnrolWhere = Readonly<{ source: EnrolSource; stateDir: string; recorders: Recorders }>;
