import type { PublishWhen } from "../publish-when.ts";
import type { ViewPublish } from "../pull-status-and-notes/publish-state.types.ts";

/** What the board reads of the queue to decide Publish: the publish run if there is one, and when this machine publishes (absent from an older instance, which publishes at Ready to merge). */
export type Publishing = Readonly<{ publish?: ViewPublish; publishWhen?: PublishWhen }>;
