import type { PublishWhen } from "../../../src/ticket-mode/board-view/publish-when.ts";
import type { ViewPublish } from "../../../src/ticket-mode/board-view/pull-status-and-notes/publish-state.types.ts";
import type { InstanceAnswers } from "../fixtures.types.ts";
import type { RunFields } from "../run-detail/run-detail-stand.types.ts";

/** The publish run as the queue holds it: its keys, its phase, and the workspace and pane it runs in. */
export type PublishRun = ViewPublish;

/**
 * What a stand's config and posts are: `publisher` false is a machine with no `tickets.publish`, `post` answers a press, and `publishWhen` is the queue's `tickets.providers.publish.when` (absent, as an
 * older instance sends it, is Ready to merge).
 */
export type Machine = Readonly<{ publisher?: boolean; post?: InstanceAnswers["post"]; queueFails?: InstanceAnswers["queueFails"]; publishWhen?: PublishWhen }>;

/** What a Run detail board has beside its Ready run: the run's own fields and the publish run under way, if any. */
export type DetailParts = Readonly<{ run?: RunFields; publish?: PublishRun }>;

/** The fields of a Ready to merge run of the Runs board: its ticket key, title, pull request and when it started. */
export type ReadyRunFields = Readonly<{ key: string; title: string; repo: string; number: number; startedAgo: number }> & RunFields;
