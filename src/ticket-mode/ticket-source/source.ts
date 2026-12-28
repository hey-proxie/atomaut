// @ts-check
/**
 * One interface, so a second tracker is one new plugin and no change to the board or the pool. It sits beside the ticket port, not inside it: the port's reads are synchronous, while ticket mode's are asynchronous over HTTP.
 */
export type { ActiveCount, Assignee, AutomaticCompletionUndo, Blocker, ClosedTicket, FiledTicket, Keywords, LinkKind, NewTicket, People, Priority, PullState, ScopePage, SearchOptions, StateMove, Ticket, TicketComment, TicketComments, TicketLabel, TicketText, TrackerProject, TrackerWriting } from "../../plugins/contracts/tracker.ts";
export { DEFAULT_KEYWORDS, LINK_KINDS, PRIORITIES } from "../../plugins/contracts/tracker.ts";
export type { TicketSource } from "../../plugins/contracts/tracker.types.ts";
