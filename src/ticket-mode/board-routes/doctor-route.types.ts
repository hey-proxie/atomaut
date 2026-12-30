// @ts-check
/** The types of `GET /api/doctor`: what the doctor answers, and the run that answers it. */
import type { hostDoctorLines } from "../after-merge/observe/host-doctor.ts";
import type { DoctorLine } from "../after-merge/observe/watch-model.types.ts";

/** What the doctor answers: its lines, or why it has none. */
export type DoctorRead = Awaited<ReturnType<typeof hostDoctorLines>>;

/** What `GET /api/doctor` answers when the doctor ran. */
export type DoctorAnswer = Readonly<{ lines: readonly DoctorLine[] }>;

/** Runs the host's doctor and gives its read. */
export type DoctorRun = () => Promise<DoctorRead>;

/** What is done when a doctor run ends. */
export type Ending = () => void;
