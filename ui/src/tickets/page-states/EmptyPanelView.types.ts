import type { ListView } from "../filters/use-tickets-page.types.ts";

/** The props of the empty panel: the list whose chosen scope is empty, whether the board offers New ticket, and what it opens. */
export type EmptyPanelViewProps = Readonly<{ list: ListView; writer: boolean; onNewTicket?: () => void }>;

/** The props of the empty panel's buttons: whether New ticket is offered, and what it opens. */
export type EmptyPanelActionsProps = Readonly<{ writer: boolean; onNewTicket?: () => void }>;

/** Receives what the instance says when it lists no ticket at all: null until it has answered. */
export type SetEmptyText = (text: string | null) => void;

/** Stops watching what the instance says when it lists no ticket at all. */
export type StopWatchingEmptyText = () => void;
