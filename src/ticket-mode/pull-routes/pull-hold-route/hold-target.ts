/** The open pull request a hold or a release names and the ticket it belongs to, read before anything is written; else why the board cannot act. */

import { hasFeatures } from "../../../plugins/has-features.ts";
import { pullsOf } from "../../board-view/view-types-and-filters.ts";
import { readOpenedRecord } from "../../pull-reading/opened-record.ts";
import type { Queue } from "../../queue/queue-entries-and-outcomes.ts";
import type { Answer, Body, PullRef } from "../index.types.ts";
import type { HoldingDependencies,HoldTarget, PullHoldDependencies } from "../pull-hold-route.types.ts";
import { resolved } from "../pull-route/pull-reference.ts";
import { descriptionOf } from "../pull-route/ticket-description.ts";
import type { ListedPull } from "./hold-target.types.ts";
import { NOTHING_DONE,refuse } from "./refusals.ts";
import { directoryOf } from "./run-directory.ts";

const FEATURES = ["readPullRecord", "holdFromQueue", "setDraft"] as const;

/** The open pull request `body` names and the ticket it belongs to, read through `dependencies` before anything is written; else the refusal. */
export async function targetOf(dependencies: PullHoldDependencies, body: Body): Promise<HoldTarget | Answer> {
  const { codeHost, stateDir, queue } = dependencies;
  const unable = unableRefusal(dependencies);
  if (unable !== null) return unable;
  if (stateDir === undefined || queue === undefined || !hasFeatures(codeHost, ...FEATURES)) return refuse(501, `this board cannot hold a pull request: ${NOTHING_DONE}`);
  const named = await resolved(dependencies, body.pull);
  return "error" in named ? refuse(400, named.error) : readTarget({ ...dependencies, codeHost, stateDir, queue }, body, named.pull);
}

/** Why the board of `dependencies` cannot hold a pull request at all, or null when it can. */
function unableRefusal(dependencies: PullHoldDependencies): Answer | null {
  const { codeHost, source, stateDir, queue } = dependencies;
  const missing = FEATURES.filter((name) => codeHost[name] === undefined);
  if (missing.length > 0) return refuse(400, `this instance's code host cannot ${missing.join(", ")} (code host contracts 4.4, 1.21 and 5.17): ${NOTHING_DONE}`);
  if (source.updateTicketText === undefined) return refuse(400, `this instance's tracker cannot edit a ticket's text, so the decision cannot be recorded: ${NOTHING_DONE}`);
  return stateDir === undefined || queue === undefined ? refuse(501, `this board keeps no state directory or queue, so it cannot hold a pull request: ${NOTHING_DONE}`) : null;
}

/** {@link targetOf} of `pull` that `body` names, once the board of `dependencies` can act: its ticket and its record. */
async function readTarget(dependencies: HoldingDependencies, body: Body, pull: PullRef): Promise<HoldTarget | Answer> {
  const key = ownerOf(dependencies.queue(), dependencies.stateDir, pull.url);
  if (key === null) return refuse(409, `refused: ${pull.short} belongs to no ticket on the board, and only a ticket's pull request is held on purpose: disarm takes any other out of the merge queue: ${NOTHING_DONE}`);
  const ticket = await descriptionOf(dependencies.source, key, NOTHING_DONE);
  if (Array.isArray(ticket)) return ticket;
  dependencies.codeHost.refreshPull?.(pull.url);
  const record = await dependencies.codeHost.readPullRecord(pull.url);
  if (record === null) return refuse(503, `could not read ${pull.short} from the code host: ${NOTHING_DONE}`);
  return record.state === "open" ? { dependencies, body, pull, key, record } : refuse(409, `refused: ${pull.short} is ${record.state}: ${NOTHING_DONE}`);
}

/** The key of the ticket of `queue` whose run has the pull request at `url`, by what the run lists or recorded as opened under `stateDirectory`, or null. */
function ownerOf(queue: Queue, stateDirectory: string, url: string): string | null {
  const isListed = (pulls: readonly ListedPull[]): boolean => pulls.some((pull) => pull.url === url);
  const entry = queue.entries.find((each) => isListed(pullsOf(each)) || isListed(readOpenedRecord(directoryOf(stateDirectory, each.ticket.key)).pulls));
  return entry?.ticket.key ?? null;
}
