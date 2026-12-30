// @ts-check
/** A command `budget run` says was stopped at its cap (HEY-467): its cap is learnt as a peak, since the looks may have seen far less of one that grew fast, and its run's log says it was stopped. */
import { keysOfLease, nextAllowed } from "../booking/booking.ts";
import { sizedJobs } from "../booking/ledger.ts";
import { gigabytes } from "../budget.ts";
import type { DeskSeams } from "../desk.types.ts";
import type { Lease, StoppedAnswer } from "../index.types.ts";

/** Learn and say through `seams` that the command of `lease` was stopped at `capBytes`, and answer what its next run will be allowed. */
export function noteStop(seams: DeskSeams, lease: Lease, capBytes: number): StoppedAnswer {
  const at = seams.now();
  seams.learn(keysOfLease(lease), { memoryBytes: capBytes, cores: 0, at, jobs: sizedJobs(lease) });
  if (lease.unit !== null) seams.stopped(lease.unit, { kind: "command-stopped", command: lease.name, pid: lease.pid, resource: "memory", heldMs: at - lease.at, figure: gigabytes(capBytes) });
  return { ok: true, ...nextAllowed(seams.peaks(), lease, seams.look().sample) };
}
