// @ts-check
/**
 * A run's seams on this machine (HEY-675): its sessions, its second reader, its code host and its clones.
 */
import { loadedCodeHost } from "../../../plugins/activation/code-host-slot.ts";
import { realExecAsync } from "../../../plugins/programs/real-seams.ts";
import { confinedReader } from "../second-reader.ts";
import { claudeSessions } from "../sessions.ts";
import { fileAt, layOut } from "../snapshot.ts";
import type { Seams } from "../triage.types.ts";

/** The seams of one run: the second reader probes its sandbox once for each. */
export function hostSeams(): Seams {
  return { ...claudeSessions(realExecAsync), layOut, fileAt, secondRead: confinedReader(), readPullMerge: async (url) => (await loadedCodeHost().readPullMerge?.(url)) ?? null };
}
