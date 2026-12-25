/** The props of the Tickets page's header. */
export type TicketsHeaderProps = Readonly<{
  /** The count's words ("37 assigned to you"), or null while the tickets load, which draws the board's skeleton. */
  count: string | null;
  /** Whether Expand all reads "Collapse all", and whether it does anything: it has nothing to open or close while the list is not drawn. */
  allOpen: boolean;
  foldable: boolean;
  onFold: () => void;
  /** Whether this instance writes tickets, which New ticket needs; an instance that does not has no button. */
  writer: boolean;
  /** Opens the New ticket dialog. Without it the button is drawn disabled: the instance's config is not read yet, or the connection is paused. */
  onNewTicket?: () => void;
  /** The name of the SSH connection that cannot be reached, which pauses New ticket until it answers; null while it can. */
  pausedFor?: string | null;
  /** Whether the tickets drawn are the last known ones: the board's "Last known" pill beside the count. */
  lastKnown?: boolean;
}>;

/** The props of the header's title: the count, and whether the tickets drawn are the last known ones. */
export type HeaderTitleProps = Readonly<{ count: string | null; lastKnown: boolean }>;

/** The props of the New ticket button: what it opens, and the connection it is paused for. */
export type NewTicketButtonProps = Readonly<{ onNewTicket?: () => void; pausedFor: string | null }>;
