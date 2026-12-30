/** A pool over one finished run, whose tracker records how the board completes its ticket. */

import { join } from "node:path";

import { temporaryDirectory } from "../../../../lib/temporary-fixture.ts";
import type { TicketSource } from "../../../../plugins/contracts/tracker.types.ts";
import { createFakeCodeHost } from "../../../../plugins/fakes/code-host.ts";
import { afterMergeChecksPath } from "../../../after-merge/store.ts";
import { createSettledPool } from "../../../pool-settle/pool-settled-fixture.ts";
import type { Outcome } from "../../../queue/queue-entries-and-outcomes.ts";
import { enqueue } from "../../../queue/queue-entries-and-outcomes.ts";
import { finish } from "../../../queue/queue-transitions.ts";
import { emptyQueue } from "../../../queue-store/queue.ts";
import { parseTicketSettings } from "../../../settings/settings-parse.ts";
import { programStandIns } from "../program-stand-ins.test.support.ts";
import type { CompletingOptions, CompletingTrackerGiven, PostedComment } from "./completing-run.test.support.types.ts";
import { source, ticket } from "./default-tracker.test.support.ts";
import { queueStoreOf } from "./queue-store.test.support.ts";

export const MERGED_PR = "https://github.com/netboxlabs/nbl-ui-platform-libs/pull/801";

/**
 * A pool over one finished run of NBF-1 that ended with `outcome`, whose pull request is `pull` and whose ticket the tracker reads as `state`. `complete`
 * records each call (and throws when `refuse` says so), and `reads` each state read, so a test sees what the board asked the tracker.
 * @param outcome the outcome the run ended with
 * @param given the tracker and run settings, each one a field below
 * @param given.state the state the tracker reads the ticket as, `started` by default
 * @param given.pull the state of the run's pull request, `merged` by default
 * @param given.refuse how many of the first calls to `complete` the tracker refuses
 * @param given.keywords the words the tracker reads a pull request by
 * @param given.note what `complete` returns, or null
 * @param given.without `complete` when the tracker has no such call
 * @param given.pulls the state of each pull request, keyed by its url
 * @param given.description the ticket's description
 * @param given.comments where each comment the board posts on the ticket is collected; left out, the tracker has no `comment`
 * @param given.refuseComments how many of the first comments the tracker refuses
 */
export function completing(outcome: Outcome, given: CompletingOptions = {}) {
  const { state = "started", pull = "merged", refuse = 0, keywords, note = null, without, pulls, description = "", comments, refuseComments = 0 } = given;
  const root = temporaryDirectory("ticket-pool-complete-");
  const settings = parseTicketSettings({ clones: { "nbl-ui-netbox": "/repos/nbl-ui-netbox" }, stateDir: join(root, "state") });
  const calls: [string, string][] = [];
  const reads: string[][] = [];
  const tracker = completingTracker({ state, pull, pulls, keywords, note, refuse, comments, refuseComments, without, reads, calls });
  const queued = enqueue(emptyQueue(2), [{ ...ticket("NBF-1"), description }], { choice: { model: "sonnet", effort: "high" }, now: 0 });
  const store = queueStoreOf(finish(queued, "NBF-1", { outcome, now: 5 }));
  const pool = createSettledPool(store, { settings, source: tracker, codeHost: createFakeCodeHost(), ...programStandIns(), hook: { node: "/node", bin: "/b" }, herdr: () => "{}", now: () => 9, load: () => ({ load: 0, cores: 1 }), transcriptsRoot: root, wait: async () => {} });
  return { pool, calls, reads, entry: () => store.get().entries[0], checksPath: afterMergeChecksPath(settings.stateDir) };
}

function completingTracker(given: CompletingTrackerGiven): TicketSource {
  const { state, pull, pulls, keywords, note, refuse, comments, refuseComments, without, reads, calls } = given;
  const tracker: TicketSource = { ...source, keywords, stateTypes: stateTypesOf(state, reads), pullStates: async () => new Map([["NBF-1", pulls ?? { [MERGED_PR]: pull }]]), complete: completeOf(refuse, note, calls) };
  if (without === "complete") delete tracker.complete;
  if (comments !== undefined) tracker.comment = commentOf(comments, refuseComments);
  return tracker;
}

function stateTypesOf(state: string, reads: string[][]) {
  return async (keys: string[]) => {
    reads.push([...keys]);
    return new Map(keys.map((key) => [key, state]));
  };
}

function completeOf(refuse: number, note: string | null, calls: [string, string][]) {
  let attempts = 0;
  return async (key: string, comment: string) => {
    attempts += 1;
    if (attempts <= refuse) throw new Error("Linear answered 500");
    calls.push([key, comment]);
    return note;
  };
}

function commentOf(comments: PostedComment[], refuseComments: number) {
  let refused = 0;
  return async (key: string, body: string) => {
    if (refused < refuseComments) {
      refused += 1;
      throw new Error("Linear answered 500");
    }
    comments.push({ key, body });
  };
}
