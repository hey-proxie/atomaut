import type { PublishWhen } from "../publish-when.ts";
import type { ViewPublish } from "../pull-status-and-notes/publish-state.types.ts";
import type { ViewEntry } from "../view-types-and-filters.ts";
import type { UpdateView } from "./update-banner.types.ts";

/** What a card's lines need of the board besides the run: the queue, what the running board adds to it, the machine's publisher state and the time. */
export type CardNoteContext = Readonly<{
  queue: Readonly<{
    entries: readonly ViewEntry[];
    pulls?: Readonly<Record<string, string>>;
    publish?: ViewPublish;
    publishWhen?: PublishWhen;
    update?: Readonly<{ note: UpdateView["note"]; version: UpdateView["instanceVersion"] }>;
  }>;
  publisher: string | undefined;
  now?: number;
}>;
