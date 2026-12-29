import type { CodeHost } from "../../plugins/contracts/code-host.types.ts";
import type { PullRecord } from "../../plugins/contracts/code-host-pull-record.types.ts";
import type { Offering } from "../../plugins/has-features.types.ts";
import type { PersonHoldRead } from "../merge-holds/person-read.types.ts";
import type { Queue } from "../queue/queue-entries-and-outcomes.ts";
import type { Answer, Body, PullRef, PullRouteDependencies } from "./index.types.ts";

/** What the routes read and write beside {@link PullRouteDependencies}: the board's state directory and queue (absent on a board that serves none, which holds nothing), and the pool's read of a person's hold. */
export type PullHoldDependencies = PullRouteDependencies & Readonly<{ stateDir?: string; queue?: () => Queue; personHold?: (url: string) => Promise<PersonHoldRead> }>;

/** A code host that can make a pull request a draft and hold it. */
export type DraftingHost = Offering<CodeHost, "readPullRecord" | "holdFromQueue" | "setDraft">;

/** {@link PullHoldDependencies} with everything a hold or a release needs. */
export type HoldingDependencies = PullHoldDependencies & Readonly<{ stateDir: string; queue: () => Queue; codeHost: DraftingHost }>;

/** A request as the routes read it. */
export type PullHoldRequest = Readonly<{ method: string; path: string; body: Body }>;

/** One of the two routes: what it is doing, why its body is refused, and how it is carried out. */
export type HoldRoute = Readonly<{ doing: string; reasonRefusal: (why: unknown) => string | null; carryOut: (target: HoldTarget) => Promise<Answer> }>;

/** A hold or release once its request is checked and its pull request read: the ticket it belongs to, and the record. */
export type HoldTarget = Readonly<{ dependencies: HoldingDependencies; body: Body; pull: PullRef; key: string; record: PullRecord }>;

/** Where the decision stands, or why it was not recorded. */
export type Recorded = Readonly<{ heading: string }> | Readonly<{ notRecorded: string }>;

/** What a hold answers. */
export type HeldOnPurpose = Readonly<{ url: string; key: string; reason: string; replaced: boolean; why: Recorded }>;

/** What a release answers: where its decision stands, what goes on holding the pull request (null when nothing does), and what became of the comment, the ask of the arm bot and the review. */
export type Released = Readonly<{ url: string; key: string; heading: string; stillHeld: string | null; comment: string; arm: string; review: string }>;

/** How a hold on purpose ended: what goes on holding the pull request, or why it did not end. */
export type EndedHold = Readonly<{ stillHeld: string | null }> | Readonly<{ failure: string }>;

/** The change of draft state a route asks the code host for. */
export type DraftChange = () => Promise<boolean>;

/** A release that has gone through: where its decision stands, and what goes on holding the pull request. */
export type Ended = Readonly<{ heading: string; stillHeld: string | null }>;

/** A refusal with its status. */
export type StatusRefusal = Readonly<{ status: number; error: string }>;

/** The address of a pull request a run lists or opened. */
export type ListedPull = Readonly<{ url: string }>;
