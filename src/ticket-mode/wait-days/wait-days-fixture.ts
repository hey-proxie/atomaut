// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- queues built with the board's own transitions
/** HEY-33: the queue of A11-298's case, for the tests of the day record of queued waits. */
import { ticketOf } from "../pull-reading/kept-pulls-fixture.ts";
import { emptyQueue } from "../queue-store/queue.ts";
import { enqueue, replace } from "../queue/queue-entries-and-outcomes.ts";
import type { Queue } from "../queue/queue-entries-and-outcomes.ts";
import { recordPaths, resumeQueue } from "../queue/queue-transitions.ts";
import type { HolderOptions } from "./wait-days-fixture.types.ts";

export const REPO = "announcement-emulator";
export const MERGED_PULL = `https://github.com/a11ign/${REPO}/pull/18`;
export const OPEN_PULL = `https://github.com/a11ign/${REPO}/pull/19`;

/** The time `clock` (`15:30`) of the day of A11-298's case, or of another `day` of its month. */
export const at = (clock: string, day = 16): number => Date.parse(`2026-12-${String(day).padStart(2, "0")}T${clock}:00Z`);

/**
 * A11-232's review round queued on #18 and #19, and A11-229 queued on the file #18 changes, waiting since `since`. With `merged`, the board read #18 merged and the round still holds, by its plan's paths and its open #19.
 */
export function holderAndWaiter({ merged, since }: HolderOptions): Queue {
  const files = [`${REPO}:package.json`];
  const choice = { model: "sonnet", effort: "high" };
  const started = enqueue(emptyQueue(3), [ticketOf("A11-232"), ticketOf("A11-229")], { choice, now: 1 });
  const queued = recordPaths(resumeQueue(started), new Map([["A11-232", files], ["A11-229", files]]));
  const holding = replace(queued, "A11-232", (entry) => ({
    ...entry, review: [MERGED_PULL, OPEN_PULL].map((url) => ({ repo: REPO, url })), pullStates: { [MERGED_PULL]: merged ? "merged" as const : "open" as const },
    pullFiles: { [MERGED_PULL]: ["package.json"], [OPEN_PULL]: ["README.md"] },
  }));
  return replace(holding, "A11-229", (entry) => ({ ...entry, waitSince: { on: "A11-232", since } }));
}
