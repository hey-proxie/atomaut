// @ts-check
import { realExecAsync } from "../../plugins/programs/real-seams.ts";
import { hostDoctorLines } from "../after-merge/observe/host-doctor.ts";
import type { DoctorAnswer, DoctorRead, DoctorRun, Ending } from "./doctor-route.types.ts";

/** `run`, shared by the calls that come while it is under way: one doctor at a time, whoever asks. */
export function sharedDoctor(run: DoctorRun): DoctorRun {
  let running: Promise<DoctorRead> | null = null;
  return () => {
    running ??= endingAfter(run, () => { running = null; });
    return running;
  };
}

/**
 * The read of `run`, with `end` called once it has ended, whether it gave a read or failed.
 * @param run the doctor
 * @param end what is done when it ends
 */
async function endingAfter(run: DoctorRun, end: Ending): Promise<DoctorRead> {
  try {
    return await run();
  } finally {
    end();
  }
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
export async function doctorRoute(doctor: DoctorRun, method: string, path: string): Promise<[number, unknown] | undefined> {
  if (method !== "GET" || path !== "/api/doctor") return undefined;
  const read = await doctor();
  return "lines" in read ? [200, { lines: read.lines } satisfies DoctorAnswer] : [503, { error: `the doctor did not run: ${read.failure}` }];
}
