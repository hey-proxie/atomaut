/**
 * The transitions of the publish run: the runs ticked for Publish are queued together, the run's phases and the messages it posted are recorded, and a
 * failure leaves the runs as they were.
 */
import { DEFAULT_PUBLISH_WHEN, type PublishWhen } from "../../board-view/publish-when.ts";
import { isPublishable } from "../../board-view/pull-status-and-notes/publish-offers.ts";
import { isPublishing } from "../../board-view/pull-status-and-notes/publish-state.ts";
import { openPulls } from "../../board-view/view-types-and-filters.ts";
import { type Entry, find, type PublishRun, type Queue } from "../queue-entries-and-outcomes.ts";
import { logEvent } from "../run-log.ts";
import type { PublishChange, PublishGiven } from "./publish-runs.types.ts";
import { lastTerminalOf } from "./run-endings.ts";

/** Why a run cannot be published, by the machine's `when`. */
const NOT_PUBLISHABLE: Readonly<Record<PublishWhen, string>> = {
  "ready-to-merge": "is not Ready to merge",
  "awaiting-review": "is not Ready to merge, nor awaiting only its review with its pull requests read and their checks green",
};

/**
 * A person ticked runs and pressed Publish: one publish run is queued for all of them, with their open pull requests. Refused, naming why, while another publish run is under way, and for a run that is not on
 * the queue or that the board would not offer for Publish (`publishable`, by the machine's `when`: Ready to merge by default).
 * @param queue the board's queue
 * @param keys the tickets of the runs ticked
 * @param given the time Publish is pressed, and the state a run must be in to be published
 * @param given.now the time Publish is pressed
 * @param given.when the state a run must be in to be published
 */
export function queuePublish(queue: Queue, keys: readonly string[], given: PublishGiven): Queue {
  const { now, when = DEFAULT_PUBLISH_WHEN } = given;
  if (isPublishing(queue.publish)) throw new Error("a publish run is under way: wait for it to finish");
  const ticked = [...new Set(keys)];
  if (ticked.length === 0) throw new Error("tick at least one run to publish");
  const entries = ticked.map((key) => publishableRun(queue, key, when));
  return { ...queue, publish: { id: `p${now.toString(36)}`, keys: ticked, prs: entries.flatMap(openPulls), phase: "queued", queuedAt: now } };
}

function publishableRun(queue: Queue, key: string, when: PublishWhen): Entry {
  const entry = find(queue, key);
  if (entry === undefined || !isPublishable(entry, queue.publish, when)) {
    throw new Error(`${key} ${NOT_PUBLISHABLE[when]}, so it cannot be published`);
  }
  return entry;
}

/**
 * Change the publish run, if there is one.
 * @param queue the board's queue
 * @param change the change made to the publish run
 */
const replacePublish = (queue: Queue, change: PublishChange): Queue =>
  (queue.publish === undefined ? queue : { ...queue, publish: change(queue.publish) });

export const markPublishStarting = (queue: Queue, now: number): Queue => replacePublish(queue, (p) => ({ ...p, phase: "starting", startedAt: now }));

export const markPublishRunning = (queue: Queue, workspace: string, pane: string): Queue =>
  replacePublish(queue, (p) => ({ ...p, phase: "running", workspace, pane }));

/**
 * What herdr says the publish run's agent is doing: `working` marks it seen, so a later `idle` is a finished turn.
 * @param queue the board's queue
 * @param status the status herdr reports for the agent
 */
export const observePublish = (queue: Queue, status: string): Queue =>
  replacePublish(queue, (p) => ({ ...p, seenWorking: p.seenWorking === true || status === "working" }));

/**
 * The publish run ended with its messages posted: each run it published is Published, linking the first message, a run that went back on the
 * queue for another round while it posted included.
 * @param queue the board's queue
 * @param links the links of the messages posted, the first one first
 * @param now the time the publish run ended
 */
export function publishDone(queue: Queue, links: readonly string[], now: number): Queue {
  const { publish } = queue;
  if (publish === undefined) return queue;
  const published = { link: links[0] ?? null, at: now };
  const ended: PublishRun = { ...withoutWorkspace(publish), ...lastTerminalOf(publish), phase: "finished", finishedAt: now };
  const done = { ...queue, publish: ended, entries: queue.entries.map((entry) => (publish.keys.includes(entry.ticket.key) ? { ...entry, published } : entry)) };
  let logged: Queue = done;
  for (const key of publish.keys) logged = logEvent(logged, key, { at: now, body: { kind: "published", link: published.link } });
  return logged;
}

/**
 * The publish run failed: its runs stay as they were, and the board says why.
 * @param queue the board's queue
 * @param failure why the publish run failed
 * @param now the time it failed
 */
export const publishFailed = (queue: Queue, failure: string, now: number): Queue =>
  replacePublish(queue, (p) => ({ ...withoutWorkspace(p), ...lastTerminalOf(p), phase: "finished", finishedAt: now, failure }));

/**
 * A publish run that has ended holds no workspace: it is closed.
 * @param given the publish run to close
 * @param given.workspace the workspace the run held, which is closed
 * @param given.pane the pane the run held, which is closed
 */
const withoutWorkspace = ({ workspace: _closed, pane: _gone, ...publish }: PublishRun): PublishRun => publish;
