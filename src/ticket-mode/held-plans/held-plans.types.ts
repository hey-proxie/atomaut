import type { Ticket } from "../../plugins/contracts/tracker-records.types.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import type { MovedFiles } from "../pool-settle/plan-attach.types.ts";
import type { Entry } from "../queue/queue-entries-and-outcomes.ts";
import type { TicketRead } from "../ticket-source/ticket-read.types.ts";

/** A held plan as the entry of the planner that is to amend it keeps it: the words the board held it on, why it did not go through at the retry, and the new lines of the ticket's Decisions. */
export type PlanHeld = Readonly<{ heldOn: string; why: string; added: readonly string[] }>;

/** What a retry did with a held plan, and why in one sentence. */
export type Retried = Readonly<{ path: "attached" | "amended"; why: string }>;

/** A held plan on disk: the folder that holds it and the words the board held it on. */
export type HeldPlan = Readonly<{ directory: string; heldOn: string }>;

/** What the check found: the plan stands, with the ticket as read fresh and the files to attach, or a planner amends it. */
export type HeldVerdict =
  | Readonly<{ path: "attached"; why: string; read: TicketRead; found: MovedFiles }>
  | Readonly<{ path: "amended"; why: string; added: readonly string[] }>;

/** What the model is asked about a held plan: the ticket as read fresh, the words the plan was held on, the new Decision lines and the plan's files. */
export type HeldQuestion = Readonly<{ title: string; description: string; heldOn: string; added: readonly string[]; plan: readonly string[] }>;

/** The model's answer: whether the plan stands, and its sentence. */
export type HeldAnswer = Readonly<{ verdict: "stands" | "amend"; why: string }>;

/** A retry of a held plan: the run and its plan, and `isStillFinished`, which says after the check whether the run is still the one retried. */
export type HeldRetry = Readonly<{ context: PoolContext; entry: Entry; held: HeldPlan; isStillFinished: () => boolean }>;

/** A held plan that passed the checks made without the model: the plan, the text its planner read, the ticket as read fresh and the new Decision lines. */
export type CheckedHeldPlan = Readonly<{ held: HeldPlan; briefed: TicketRead; fresh: Ticket; added: readonly string[] }>;

/** A held plan's verdict to attach it, or to have it amended. */
export type AttachVerdict = Extract<HeldVerdict, { path: "attached" }>;
export type AmendVerdict = Extract<HeldVerdict, { path: "amended" }>;

/** What queueing the amending planner is given: the held plan and why it did not go through. */
export type Amending = Readonly<{ held: HeldPlan; verdict: AmendVerdict }>;
