import type { ViewPublish } from "../../../../src/ticket-mode/board-view/pull-status-and-notes/publish-state.types.ts";
import type { Publishing as BoardPublishing } from "../../../../src/ticket-mode/board-view/run-view/publishing-off.types.ts";
import type { QueueView } from "../../api/types.ts";

/** The header button of a run: Publish when a person can publish it, Publish disabled while the publish run under way is posting it, and none for any other run. */
export type PublishState = "publish" | "publishing";

/** What the Publish rules read of the queue: the runs, beside the publish run and when this machine publishes (`Publishing`, board-view's). */
export type Publishing = BoardPublishing & Readonly<{ entries: QueueView["entries"] }>;

/** A test's personal instance, as the queue it holds. */
export type PersonalQueue = { queue: QueueView };

/** The part of a queue that holds the publish run, if one is under way or has finished. */
export type QueuePublish = Readonly<{ publish?: ViewPublish }>;
