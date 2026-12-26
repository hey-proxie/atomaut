import type { answerGivenOrders, bareAnswerLabelOrders } from "../../causes/rows-answers.ts";
import type { productRegionsOf } from "../../causes/rows-offer.ts";
import type { BoardFacts } from "../../rows-off-board.types.ts";
import type { OfferHierarchy } from "../../rows-offer.types.ts";
import type { DeclaredIdentities } from "../../../review/review-trust.ts";
import type { UnarmedFacts } from "../../pr-orders/pr-gate-readings.ts";
import type { readTrunkRed } from "../../../trunk/trunk-red.ts";
import type { ownerlessAsks } from "../../pr-orders.ts";
import type { LineSink } from "../../index.types.ts";

/** Every reading one tick's orders are decided from. */
export type DecideInput = {
        prs: any[]; readyRows: any[]; promotableRows?: any[]; chairmanBlocked?: any[]; nowMs?: number; recheck?: boolean; rowReviewSkill?: boolean; prOwnerRouting?: boolean; ownerlessAsk?: boolean; outsideSessionPr?: boolean; sameHeadRefail?: boolean;
        primaryPaced?: boolean;
        prFiles?: { number: number; files: string[]; changedFiles: number; }[];
        drain?: boolean; required?: string[] | null; epics?: any[]; answerOwed?: any[];
        key?: string; repo?: string; openRows?: any[]; unarmed?: number[] | UnarmedFacts | null;
        claimedComments?: { number?: number; comments?: { body?: string; id?: string; }[]; }[];
        rowBranches?: { branch: string; head: string; row: number; }[] | null;
        branchPrs?: { branch: string; number: number; state: string; }[] | null;
        hostDrift?: { unit: string; problem: string; detail: string; }[] | null;
        primaryDrift?: import("../../../update-primary.types.ts").PrimaryDrift | null;
        closings?: Map<number, number> | null; claimFacts?: import("../../claim-stall-tick/claim-row-readings.types.ts").ClaimFactsOfTick | null; trunkRed?: ReturnType<typeof readTrunkRed>;
        baseTip?: { sha: string; date: string; } | null;
        claimStalls?: import("../../../claims/claim-stall.types.ts").StallOrder[]; offBoard?: BoardFacts[] | null;
        callCountSignals?: { row: number; session: string; calls: number; }[];
        bareAnswerLabels?: ReturnType<typeof bareAnswerLabelOrders>; answerGiven?: ReturnType<typeof answerGivenOrders>;
        labJobs?: NonNullable<ReturnType<typeof import("../../lab-job-orders.ts").recordOf>>[] | null;
        claimRefusals?: Record<string, { reason: string; ticks: number; }>;
        engineerStarts?: { at: number; kind: string; }[]; projectDeclaration?: Parameters<typeof productRegionsOf>[0]; shareLog?: (line: string) => void; shareMemory?: { stateDir: string; now?: number; };
        offerHierarchy?: OfferHierarchy;
        waitFacts?: import("../../../holds/wait-condition.types.ts").WaitFacts | null;
        identities?: DeclaredIdentities;
};

export type DecidedOrders = {
    session: string; cause: string; subject: string; discriminator: string;
    prompt: string; causeKey: string;
}[];

/** The routing reading of the owner-routing flag, as the late orders are given it. */
export type OwnerRoutingReading = { ownerRouting: boolean; };

/** What `routingReads` is given: the pull requests, the required checks, the clock, the declared identities and the flags' readings when a caller has them. */
export type RoutingReadsInput = { prs: any[]; required: string[] | null; nowMs?: number; identities?: DeclaredIdentities; prOwnerRouting?: boolean; ownerlessAsk?: boolean; outsideSessionPr?: boolean; };

/** What `routingReads` gives: the owner-routing reading, the outside-session wakes and the ownerless asks. */
export type RoutingReads = { ownerRouting: boolean; wakes: Set<string>; asks: ReturnType<typeof ownerlessAsks>; };

/** What `rowOfferOrders` is given: the offerable rows and every reading the offer is made from. */
export type RowOfferInput = { offerable: any[]; offerHierarchy?: OfferHierarchy; engineerStarts?: { at: number; kind: string; }[]; projectDeclaration?: Parameters<typeof productRegionsOf>[0]; shareLog?: LineSink; shareMemory?: { stateDir: string; now?: number; }; primaryPaced: boolean; rowBranches?: { branch: string; head: string; row: number; }[] | null; branchPrs?: { branch: string; number: number; state: string; }[] | null; claimRefusals?: Record<string, { reason: string; ticks: number; }>; };

/** What `unclaimedClearedOrdersOf` is given: the open rows, when each blocker closed, and where the primary stands against `origin/main`. */
export type UnclaimedClearedInput = { openRows: any[]; closings?: Map<number, number> | null; primaryDrift?: import("../../../update-primary.types.ts").PrimaryDrift | null; };

/** What `greenUnarmedOrdersOf` is given: the green, unheld pull requests, and the scope they are read for. */
export type GreenUnarmedInput = { unarmed: number[] | UnarmedFacts | null; key?: string; repo?: string; };

/** What `reviewBlockedAfterRouting` is given: the pull requests, the required checks, the declared identities and the owner-routing reading. */
export type ReviewBlockedRoutingInput = { prs: any[]; required: string[] | null; identities?: DeclaredIdentities; ownerRouting: boolean; };

/** What `routedOrdersOf` is given: the orders so far and the readings the withholding and routing are made from. */
export type RoutedOrdersInput = { orders: DecidedOrders; ownerRouting: boolean; prs: any[]; identities?: DeclaredIdentities; asks: ReturnType<typeof ownerlessAsks>; wakes: Set<string>; };

/** What `drainWithheldOrders` is given: the routed orders, and whether the org is draining. */
export type DrainWithheldInput = { routed: DecidedOrders; drain: boolean; };
