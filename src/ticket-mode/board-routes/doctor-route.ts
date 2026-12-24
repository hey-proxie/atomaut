// @ts-check
import { realExecAsync } from "../../plugins/real-seams.ts";
import { hostDoctorLines } from "../after-merge/host-doctor.ts";
import type { DoctorLine } from "../after-merge/observe.ts";

/** What the doctor answers: its lines, or why it has none. */
export type DoctorRead = Awaited<ReturnType<typeof hostDoctorLines>>;

/** What `GET /api/doctor` answers when the doctor ran. */
export type DoctorAnswer = Readonly<{ lines: readonly DoctorLine[] }>;

/** `run`, shared by the calls that come while it is under way: one doctor at a time, whoever asks. */
export function sharedDoctor(run: () => Promise<DoctorRead>): () => Promise<DoctorRead> {
  let running: Promise<DoctorRead> | null = null;
  return () => {
    running ??= run().finally(() => { running = null; });
    return running;
  };
}

/**
 * The host's doctor, in a child, shared by the calls that overlap it.
 * The doctor's checks spawn synchronously and take minutes, so they run in a child of their own, which the board waits for without holding its loop.
 */
export const defaultDoctor = sharedDoctor(() => hostDoctorLines(realExecAsync));

/**
 * `GET /api/doctor`: the doctor's lines, or a 503 with why the child gave none. Undefined for any other request.
 * The ticket hook refuses this path to every run (`BOARD_SETTINGS_ROUTE_REFUSAL`), so a run reads the host through its brief, never through the person's key.
 * @param doctor runs the host's doctor and gives its read
 * @param method the request's HTTP method, of which only GET is answered
 * @param path the request's path, of which only `/api/doctor` is answered
 */
export async function doctorRoute(doctor: () => Promise<DoctorRead>, method: string, path: string): Promise<[number, unknown] | undefined> {
  if (method !== "GET" || path !== "/api/doctor") return undefined;
  const read = await doctor();
  return "lines" in read ? [200, { lines: read.lines } satisfies DoctorAnswer] : [503, { error: `the doctor did not run: ${read.failure}` }];
}
