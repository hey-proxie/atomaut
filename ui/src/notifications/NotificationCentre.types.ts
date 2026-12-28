import type { Ref, RefObject } from "react";

import type { RunsAction } from "../new-ticket/use-writer-runs.types.ts";
import type { ShellValue } from "../shell/ShellProvider.types.ts";
import type { FiledTicket, Notification, NotificationFilter, Queueing } from "./notifications-model.types.ts";

/** Opens or closes the panel. */
export type OpenSetter = (isOpen: boolean) => void;

/** Chooses the filter of the panel. */
export type FilterSetter = (filter: NotificationFilter) => void;

/** Takes a notification by its id, to clear it. */
export type ClearById = (id: string) => void;

/** Sets the refusal the panel shows, or clears it. */
export type RefusalSetter = (refusal: string | null) => void;

/** The props of one notification row and of its head: the notification, the time, whether it is busy, and what clears it. */
export type ItemProps = Readonly<{ item: Notification; now: number; busy: boolean; onClear: ClearById }>;

/** The props of the panel: its element, the notifications, and what it shows and does. */
export type PanelProps = Readonly<{
  ref: Ref<HTMLDivElement>; items: readonly Notification[]; busy: boolean; acting: ReadonlySet<string>; refusal: string | null; onClear: ClearById; onClearAll: RunsAction; onHideRefusal: RunsAction;
  onClose: RunsAction;
}>;

/** The props of the centre's view: the bell, the panel, and the state that opens it. */
export type CentreViewProps = Readonly<{ isOpen: boolean; setOpen: OpenSetter; bell: RefObject<HTMLButtonElement | null>; panel: RefObject<HTMLDivElement | null>; items: readonly Notification[]; paused: boolean; writers: ShellValue["writers"] }>;

/** The arguments of closing the panel and giving the focus back to the bell. */
export type CloseAndFocusArguments = Readonly<{ setOpen: OpenSetter; bell: RefObject<HTMLButtonElement | null> }>;

/** The arguments of the Escape handler of the panel. */
export type EscapeCloseArguments = Readonly<{ isOpen: boolean; setOpen: OpenSetter; bell: RefObject<HTMLButtonElement | null>; panel: RefObject<HTMLDivElement | null> }>;

/** The arguments of one Escape press: the event, and what the panel needs to close. */
export type CloseOnEscapeArguments = Readonly<{ event: KeyboardEvent; setOpen: OpenSetter; bell: RefObject<HTMLButtonElement | null>; panel: RefObject<HTMLDivElement | null> }>;

/** The props of the panel's head: its notifications, whether it is busy, and Clear all and Close. */
export type PanelHeadProps = Readonly<{ items: readonly Notification[]; busy: boolean; acting: ReadonlySet<string>; onClearAll: RunsAction; onClose: RunsAction }>;

/** The props of the panel's filters. */
export type PanelFiltersProps = Readonly<{ items: readonly Notification[]; filter: NotificationFilter; setFilter: FilterSetter }>;

/** The props of the filter tabs, which take the same things as the panel's filters. */
export type FilterTabsProps = PanelFiltersProps;

/** The props of the panel's refusal: the sentence, and what hides it. */
export type PanelRefusalProps = Readonly<{ refusal: string | null; onHideRefusal: RunsAction }>;

/** The props of the panel's list. */
export type PanelListProps = Readonly<{ items: readonly Notification[]; filter: NotificationFilter; now: number; busy: boolean; acting: ReadonlySet<string>; onClear: ClearById }>;

/** The props of the notice for an empty list: its title and its note. */
export type EmptyNoticeProps = Readonly<{ title: string; note: string }>;

/** The props of a notification's status: how it ended, and whether it is new. */
export type NotificationStatusProps = Readonly<{ item: Notification }>;

/** The props of the tickets a notification filed. */
export type FiledTicketsProps = Readonly<{ item: Notification }>;

/** The props of the note on a request's queueing. */
export type QueueingNoteProps = Readonly<{ queueing: Queueing; busy: boolean }>;

/** The queueing that has not happened yet: its keys and the choice to queue them with. */
export type UnqueuedQueueing = Extract<Queueing, { queued: false }>;

/** The arguments of sending the keys a queue does not hold to the queue. */
export type SendQueueArguments = Readonly<{ client: ShellValue["client"]; queue: ShellValue["queue"]; queueing: UnqueuedQueueing; setSending: (isSending: boolean) => void; setRefusal: RefusalSetter }>;

/** The props of a ticket a request filed. */
export type FiledRowProps = Readonly<{ ticket: FiledTicket; queued: boolean }>;
