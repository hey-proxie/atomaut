import { substituteCodeHost } from "../../plugins/active.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";

export const NOW = new Date("2026-09-09T08:00:00Z");
/** A host with room, so tests about OTHER sections are not decided by section 5. */
export const HOST_OK = { compressedMb: 2000, inactiveMb: 3000, freeMb: 180, pageouts: 1000,
  load: 2, gitProcesses: 3, worktrees: 12, topConsumers: null };
export const pr = (over = {}) => ({
  number: 1, headRefName: "pm/x", headRefOid: "a".repeat(40), mergeStateStatus: "BLOCKED",
  armed: true, queue: null, draft: null, updatedAt: "2026-09-09T07:55:00Z", redChecks: [], ...over,
});

/**
 * THE FAKE CODE HOST, INSTALLED (A11-160, step 9): the table reads GitHub through the code host's named operations, so a test seeds the world (open pull requests, the merge queue, a head's check runs, the
 * budget) and installs it. The argument lists those reads send, and the way the plugin reads GitHub's answers, are `plugins/github/rows/gate/queue-rows.test.ts`'s.
 */
export function tableWorld() {
  const host = createFakeCodeHost();
  substituteCodeHost(host);
  return host.rowsWorld;
}
