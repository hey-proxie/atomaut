/** Part of a queue entry (`../queue-entry.types.ts`): the ticket, the model it runs on, and what its plan is, was planned against and says of its project. Types only. */
import type { Ticket } from "../../../../plugins/contracts/tracker-records.types.ts";
import type { BlockerPullDeclared } from "../../../board-view/pull-requests/pull-declared.types.ts";
import type { PlanHeld } from "../../../held-plans/held-plans.types.ts";
import type { TicketRead } from "../../../ticket-source/ticket-read.types.ts";
import type { Learned, PlannedAgainst, TicketChange } from "../../ticket-reads/queue-ticket-text.types.ts";

export type RunChoice = Readonly<{ model: string; effort: string }>;

/** The fields of a queue entry for the ticket, the model it runs on, and what its plan is, was planned against and says of its project. */
export type EntryPlan = Readonly<{
  ticket: Ticket;
  /** The repositories the worker has made worktrees in, as the pool last saw; empty until it chooses. */
  repos: readonly string[];
  model: string;
  effort: string;
  /**
   * The model and effort the ticket is planned with before it is worked, while it still needs its plan. Its next run is a planning run, and the
   * entry is queued again, without this, once the plan is attached.
   */
  plan?: RunChoice;
  /** Its plan was written by a planning run, which decided for the person: the pull request says what it decided. */
  planned?: boolean;
  /**
   * The model and effort its plan was written with, kept when the plan was attached, so a plan that goes stale is written again on the choice the ticket was first planned with (A11-167). A run
   * without it, queued before this was kept, uses the planner's default.
   */
  plannedWith?: RunChoice;
  /**
   * The text of its ticket the run was last briefed with (A11-167): set as a brief is written, and moved to the new text when a change is sent to the live worker. A change in a ticket's
   * description is told from it. Carried through a review round, whose brief says what changed since the last one. A planner's round (round cap, stand-off) is not the worker and leaves it as it is (`plannerRead`).
   */
  briefedAgainst?: TicketRead;
  /** The text of each Decisions entry the board wrote into its ticket for the record alone, such as an arm (HEY-406): no change told from `briefedAgainst` or a plan's stamp counts them (`board-records.ts`). Carried and dropped with those texts. */
  boardRecords?: readonly string[];
  /**
   * The text of its ticket the agent of a planner's round (round cap, stand-off) read (HEY-253): set as that round's brief is written, and moved by a person's answer to it. The plan the round amends is checked and stamped against it
   * (`planReadOf`), and `briefedAgainst` stays the worker's. Carried into a talk session with that round, and into no other round.
   */
  plannerRead?: TicketRead;
  /**
   * What its attached plan says of the text it was planned against, as read from the plan's stamp while the run is queued (A11-167): the board marks the plan stale when the ticket's description no
   * longer has this hash. Unset for a plan with no stamp, which is never read as stale, and until the plan has been read.
   */
  plannedAgainst?: PlannedAgainst;
  /** What a next step or a round keeps of the stamp of the run before it (HEY-444), for the moved paths alone: no plan is read as stale by it. */
  planRead?: Pick<PlannedAgainst, "updatedAt" | "ticketRead" | "told">;
  /** Set on a queued or planning run whose plan is stale (A11-167): the description it was planned against and the one the ticket has now. The run plans again before it is worked. */
  ticketChange?: TicketChange;
  /** The changes to its ticket's description sent to the live worker as a message, in order (A11-167). */
  ticketChanges?: readonly TicketChange[];
  /** What the planner of this queued run was given from its blockers' merged pull requests, by pull request address (A11-167). */
  learned?: Readonly<Record<string, Learned>>;
  /** What each merged pull request of this queued run's blockers declared of its blocker's ticket, by pull request address, once the sweep read its body (A11-206). A merged one not here is not read yet, and holds the run. */
  blockersDeclared?: Readonly<Record<string, BlockerPullDeclared>>;
  /** The merged pull requests of this queued work run's blockers whose findings could not be learned at the last sweep (HEY-409). One here is not read yet, and holds the run. */
  findingsUnread?: readonly string[];
  /** Set on a planning run that replaces a stale plan: the files of that plan, as the board copied them before it detached the plan (A11-167). Dropped once the new plan is attached. */
  previousPlan?: readonly string[];
  /** Set on a planning run queued again because the board refused the plan its last run wrote, which that run was parked on (A11-487): the board's words, which its brief carries. Dropped once a plan is attached. */
  planRefused?: string;
  /** Set on a planning run queued to amend a held plan (HEY-589): what it was held on, why it did not go through and the new Decision lines, which its brief carries. Kept until the ticket is planned. */
  planHeld?: PlanHeld;
  /** The board release that last checked again the refused plan this planning run was parked on (A11-487), kept on the fresh planning run that check queues, so a card is checked once per release. */
  resettledOn?: string;
  /** The addresses of the merged pull requests whose findings the last planning brief of this run gave its planner, so its plan can be held to naming each (A11-167). */
  findingsGiven?: readonly string[];
  /**
   * The batch it is planned in: the tickets one press of Queue planned first, {@link PLAN_BATCH_MAX} at most, which one planning run plans
   * together. While a batch's run is live or parked, every ticket in it holds the run's workspace and pane. Dropped once its plan is attached,
   * on a retry, and when it starts without the rest of its batch.
   */
  batch?: string;
  /** The repository its batch's planner said its work lands in. Unset when it named none, and for a ticket planned alone. */
  plannedRepo?: string;
  /**
   * The repository its project names (`project-repository.ts`): the default for {@link plannedRepo}. Read by the pool while the run is queued, from the project's summary
   * as the tracker holds it, so a summary fixed after the run was queued still reaches it. Unset until read, and when the project names none, which {@link hasNoProjectRepo} says.
   */
  projectRepo?: string;
  /** Set when the run's project was read and names no repository, so it is not read again where the tracker cannot say. Never beside {@link projectRepo}; on disk and over HTTP it is `projectRepo: null` (`queue-store/written-form.ts`). */
  hasNoProjectRepo?: true;
  /**
   * The tickets of its batch its planner said it waits on to merge, rather than stacking on their open pull requests: `wait: "merged"` in the
   * order. Unset when there are none. A retry drops it with {@link plannedRepo}.
   */
  waitMerged?: readonly string[];
}>;
