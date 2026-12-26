// @ts-check
/**
 * One interface, so a second tracker is one new plugin and no change to the board or the pool. It sits beside the ticket port, not inside it: the port's reads are synchronous, while ticket mode's are asynchronous over HTTP.
 */
export type { TicketLabel, Ticket, Assignee, PullState, Keywords, Blocker, StateMove, AutomaticCompletionUndo, People, ScopePage, TicketText, TrackerWriting, TrackerProject, Priority, TicketComment, TicketComments, NewTicket, FiledTicket, LinkKind, SearchOptions, ActiveCount, ClosedTicket } from "../../plugins/contracts/tracker.ts";
export type { TicketSource } from "../../plugins/contracts/tracker.types.ts";
export { DEFAULT_KEYWORDS, PRIORITIES, LINK_KINDS } from "../../plugins/contracts/tracker.ts";
