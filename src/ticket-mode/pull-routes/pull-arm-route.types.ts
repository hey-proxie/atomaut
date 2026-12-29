import type { CodeHost } from "../../plugins/contracts/code-host.types.ts";
import type { StackMergeFacts } from "../../plugins/contracts/code-host/merge-queue.types.ts";
import type { PullRecord } from "../../plugins/contracts/code-host-pull-record.types.ts";
import type { FakePull } from "../../plugins/fakes/code-host.ts";
import type { Offering } from "../../plugins/has-features.types.ts";
import type { Hold,Holds } from "../merge-holds/decide.types.ts";
import type { Entry,Queue } from "../queue/queue-entries-and-outcomes.ts";
import type { Body, PullRef,PullRouteDependencies } from "./index.types.ts";

/** What the route reads and writes beside {@link PullRouteDependencies}: the board's state directory and its queue, both absent on a board that serves none, which then ends no hand hold. */
export type PullArmDependencies = PullRouteDependencies & Readonly<{ stateDir?: string; queue?: () => Queue }>;

/** A code host the arm bot can be asked through: it reads the pull request and whether it is stacked, and dispatches the bot. */
export type ArmingHost = Offering<CodeHost, "readPullRecord" | "stackMergeFactsOf" | "requestStackMerge">;

/** {@link PullArmDependencies} whose code host the arm bot can be asked through. */
export type ArmingDependencies = PullArmDependencies & Readonly<{ codeHost: ArmingHost }>;

/** A request as the route reads it: its method, its path, and its JSON body. */
export type PullArmRequest = Readonly<{ method: string; path: string; body: Body }>;

/** How the head is approved: by a review at it, or by the board reviewer's approval at another commit with an equal patch (A11-482), which names that commit. */
export type Approval = Readonly<{ at: "head" }> | Readonly<{ at: "equal-patch"; commit: string }>;

/** What a dispatched arm answers. */
export type Armed = Readonly<{ url: string; key: string; heading: string; head: string; stacked: boolean; approval: Approval["at"] }>;

/** What an arm that had nothing to do answers: the pull request is already in the merge queue, merged, or armed with auto-merge. */
export type AlreadyArmed = Readonly<{ url: string; key: string; already: "queued" | "merged" | "armed"; handHoldEnded?: true }>;

/** What an arm answers that ended a hand hold on a head not approved yet (HEY-468): why it is not armed, and what else holds it (null when nothing does). The arm bot was not asked. */
export type HandHoldEnded = Readonly<{ url: string; key: string; heading: string; head: string; handHoldEnded: true; waitsFor: string; stillHeld: string | null }>;

/** A hand hold on the pull request being armed, on a board that can end it: the record it is in, and the code host that lifts its label. */
export type HandHeld = Readonly<{ stateDir: string; queue: () => Queue; held: Holds; codeHost: Offering<CodeHost, "holdFromQueue">; now: () => number }>;

/** Everything the arm has read and checked: the ticket, the pull request, its record, its stack facts and how its head is approved. */
export type Arming = Readonly<{ key: string; pull: PullRef; record: PullRecord; facts: StackMergeFacts; approval: Approval; byHand: HandHeld | null }>;

/** The conditions of a hand hold that ends before the head is approved: the hold, why an ask holds the pull request if one does, and why the head is not approved. */
export type ConditionsWaiting = Readonly<{ byHand: HandHeld; asked: string | null; waitsFor: string }>;

/** A ticket's key and the pull request its arm is asked for. */
export type NamedPull = Readonly<{ key: string; pull: PullRef }>;

/** The `stillHeld` field of an arm that ended a hand hold, as a test reads it. */
export type StillHeldField = { stillHeld: string };

/** The `heading` field of an arm's answer, as a test reads it. */
export type HeadingAnswer = { heading: string };

/** What an arm test's board is built from: the pull request's record ("unreadable" for one that cannot be read), and the fields laid over its seed. */
export type ArmBoardOptions = Readonly<{ record?: Partial<PullRecord> | "unreadable"; pull?: Partial<FakePull> }>;

/** What an arm test's board with a hand hold is built from: the hold on the pull request, its record, and the runs of the queue. */
export type DisarmedBoardOptions = Readonly<{ hold?: Hold; record?: Partial<PullRecord>; entries?: Entry[] }>;

/** An arm call a test makes with no body. */
export type ArmCall = () => Promise<[number, unknown]>;

/** The `stacked` field of an armed answer, as a test reads it. */
export type StackedField = { stacked: boolean };

/** The `approval` field of an armed answer, as a test reads it. */
export type ApprovalField = { approval: string };
