import type { EventSourceRow } from "../../../src/ticket-mode/change-hints/event-source.types.ts";
import type { PollView } from "../api/use-poll.types.ts";

/** What the health read gives the GitHub changes section: the event source of each repository, if the instance sends them. */
// eslint-disable-next-line clean-code/ts-no-null-and-undefined -- an instance from before the field sends no eventSources key (ui/src/settings/EventSources.tsx:24), while this release's health route writes null when it has no rows (src/ticket-mode/health-route.ts:128)
export type EventSourcesRead = Readonly<{ eventSources?: readonly EventSourceRow[] | null }>;

/** The props of the rows of the GitHub changes section: the read they are drawn from. */
export type EventSourceRowsProps = Readonly<{ read: PollView<EventSourcesRead> }>;

/** The props of one repository's row. */
export type EventSourceRowProps = Readonly<{ row: EventSourceRow }>;

/** The props of the one sentence that stands for the rows when there are none to show. */
export type SentenceProps = Readonly<{ children: string }>;
