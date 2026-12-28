// @ts-check
/**
 * module: the tracker contract, version 1.18 -- ticket mode's `TicketSource`, and what a new-ticket run needs of the tracker (A11-158, A11-159)
 *
 * A TYPE FILE, WITH TWO CONSTANTS: it imports only `tracker-records.ts`, which imports nothing, so a plugin that implements it reaches no file of core. `TicketSource` is what the Linear plugin's `linearSource`
 * implements (`plugins/linear/linear.ts`), and NOT `TicketPort` of `src/ticket-port/port.ts`, which is the row-mode gate's tracker of GitHub issues.
 * `src/ticket-mode/ticket-source/source.ts` re-exports every name here, so no caller changed when the contract moved.
 *
 * 1.1 (A11-159) ADDS `TrackerWriting`, which a tracker plugin declares in its manifest (`agentOrg.tooling.writer`): the tools a new-ticket run files with, what the hook refuses of
 * them, how a created ticket's key is read from a tool's answer, the priority numbers and the tools the writer reads duplicates with. It is manifest data and not code, because the
 * PreToolUse hook is a process started for every tool call and must not import a plugin to answer one (the hook reads it from the registry).
 *
 * 1.18 changes the TYPES of a `Ticket`'s `assignee` and `projectSummary`: none is now said by leaving the field out, and no longer as `null`. A 1.17 tracker still passes and keeps working: core reads its `null` as the field left out
 * (`src/plugins/tracker-answers.ts`).
 *
 * 1.17 (HEY-420) ADDS the optional `alike` of `search`'s options: the caller compares the open tickets with the words by likeness, so a tracker whose search matches every word, as GitHub's does, answers every open ticket. It is optional, so a 1.16
 * tracker still passes: a differently worded ticket is then found only where its search answers it.
 *
 * 1.8 ADDS the optional `readComments`: every comment on a ticket, with its author and time, so a planner and a worker plan from the ticket's discussion and not its description alone. A comment can
 * correct or supersede the description, and a worker briefed without them re-raised a theory a later comment had ruled out. It is optional, so a 1.7 tracker still passes: the brief then says the board
 * could not give the comments, and points at the ticket.
 * 1.10 (A11-476) ADDS the optional `createTicket`, `setState` and `link`, and an optional `closed` to `search`: a person's session files a ticket, moves one to any state of its team, relates two (blocks,
 * related, duplicate) and finds a closed ticket, all through `atomaut mcp` and the board's routes, never a tracker client of its own. Each is optional, so a 1.9 tracker still passes: the board's route
 * refuses that write with a sentence naming the tracker, and its search reads open tickets only, as it did.
 * 1.9 (A11-378) ADDS the optional `projects`, `projectPage` and `search`: the Pick view is narrowed to one project a person picks, and reads only that project's open tickets, a page at a time,
 * instead of the whole workspace's for Anyone; and a person finds any open ticket of the workspace by key or by words, whoever holds it and whatever its project. All three are optional, so a
 * 1.8 tracker still passes: its Pick view lists as it did, with no project picker and no search beyond the list.
 *
 * 1.7 (A11-216) ADDS a documented property of the error `attachPlan` throws: its `status`, the HTTP status the tracker answered with. The board tries a plan attach again, with a wait, when it failed on the network (`fetch`'s own
 * `TypeError("fetch failed")`, a timeout, a reset) or the tracker answered 5xx, and hands a person any other failure at once. Nothing in a type changes and the property is optional, so a 1.6 tracker still passes: its 5xx reads
 * as a refusal, as it did.
 *
 * 1.6 (A11-207) ADDS the optional `titles` of a `Blocker`: the title of each pull request it links, by address, so the brief of a ticket that waits on it can list every pull request with its state, title and address. It is optional, so a
 * 1.5 tracker still passes: the brief then takes the title the board read from the merged pull request, and otherwise says the tracker gave none.
 *
 * 1.5 (A11-178) ADDS the optional `undoAutomaticCompletion` and the optional `closingWords` of `Keywords`. A tracker's own integration can complete a ticket the moment a pull request merges, partial or not, because it reads a closing
 * word anywhere in the body: `undoAutomaticCompletion` puts such a ticket back, and leaves a person's completion alone, so the board can queue the next plan step of a partial pull request. `closingWords` is every word the tracker
 * completes a ticket by in a body, so the `closes` report refuses a partial body that carries one next to its ticket's key. Both are optional, so a 1.4 tracker still passes: a source without the first leaves a completed partial run for a
 * person, whom the board flags, and one without the second is read by `[closing]` alone.
 *
 * 1.4 (A11-173) ADDS the optional `comment`: the board posts a comment on a ticket without moving it, for the After-merge checks of a ticket the tracker completed itself, where `complete` leaves the ticket and its comment alone. It is optional, so
 * a 1.3 tracker still passes: a source without it gets the checks recorded on the board, and the board's log says the comment was not posted.
 *
 * 1.3 (A11-167) ADDS the optional `updatedAt` of a `Ticket`, and the optional `texts` and `detachPlan`: the board checks the description of every queued and running ticket in one request, and detaches a plan whose
 * description has changed before the ticket is planned again (ADR 0005). All three are optional, so a 1.2 tracker still passes: a source without `texts` never marks a plan stale, and one without
 * `detachPlan` cannot re-plan.
 *
 * 1.2 (A11-168) ADDS the optional `claim` and `claims`: an instance records in the tracker that it started a ticket, and reads whose claim a ticket carries, so "another instance holds this ticket"
 * is told apart from "this instance ran it" (ADR A11-168-0001). Both are optional, so a 1.1 tracker still passes: a source without them has no claim to read, and no ticket is taken on its word.
 */

export type { LinkKind, Priority } from "./tracker-records.ts";
export { DEFAULT_KEYWORDS, LINK_KINDS, PRIORITIES } from "./tracker-records.ts";
export type { ActiveCount, Assignee, AutomaticCompletionUndo, Blocker, ClosedTicket, FiledTicket, Keywords, NewTicket, People, PullState, ResolvedRunTicket, RunFiling, RunTicket, ScopePage, SearchOptions, StateMove, Ticket, TicketArchived, TicketComment, TicketComments, TicketLabel, TicketMissing, TicketText, TrackerProject, TrackerWriting } from "./tracker-records.types.ts";
