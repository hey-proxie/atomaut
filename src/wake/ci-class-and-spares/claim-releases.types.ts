import type { HostReads } from "../../claim-stall/stall-causes-and-claim-readings/git-reads.types.ts";
import type { Exec } from "../release-line-and-seats/claim-spawner.types.ts";
import type { KeptClaim } from "../release-line-and-seats/kept-trees-and-claim-target.types.ts";
import type { SpareInstance } from "../exit-and-limits.types.ts";
import type { SpareCycle } from "../fyi-delivery-and-limits.types.ts";
import type { sparePathsFrom } from "../session-endings.ts";
import type { LiveAgent } from "../index.types.ts";
import type { ReleasePlan } from "./release-row-comments.types.ts";
import type { ReleaseRequest } from "../../claims/claim-stall.types.ts";

export type { ReleaseRequest } from "../../claims/claim-stall.types.ts";

/** An order that may carry a claim release, and the release it asks for. */
export type ReleasableOrder = { causeKey: string; release?: ReleaseRequest };

/** The worktrees directory the release's worktrees are made in, and the primary checkout. */
export type ReleaseHostLayout = { worktreesDir: string; primary: string };

/** Everything a release needs from the host, every one a seam so the whole of it is tested without one. */
export type ReleaseDependencies = { run: (arguments_: string[]) => string, exec: Exec, io: HostReads, now: number, agents: LiveAgent[], isSpare: (label: string) => boolean, host: ReleaseHostLayout & { exists: (path: string) => boolean }, env: Record<string, string>, gh: (arguments_: string[]) => string, warn: (line: string) => void, cycle: (cycle: SpareCycle) => void, dropInstance: (role: string) => SpareInstance | undefined, keepInstance: (role: string, row: number) => SpareInstance, remember: (row: number, kept: KeptClaim | null) => void,
  trackerRepo?: (key: string) => string | null, cloneOf?: (key: string) => { clone: string } | { refusal: string }, };

/** The options of performReleases: the delivery ledger, and the host layout. */
export type PerformReleasesOptions = { ledgerPath: string; hostLayout: ReleaseHostLayout };

/** What performReleases gives back: the orders left, one line per release that did not land, and the seats whose workspace a release closed. */
export type PerformedReleases<Order> = { orders: Order[]; failed: string[]; goneSeats: Map<string, string> };

/** The options of performClaimReleases: the delivery ledger, the host, the clock, and the seats the releases closed. */
export type PerformClaimReleasesOptions = { ledgerPath: string; host: ReleaseHostLayout; now?: number; goneSeats?: Map<string, string> };

/** The facts of the tick that every release is performed with. */
export type ReleaseContext = { agents: LiveAgent[]; host: ReleaseHostLayout; now: number; paths: ReturnType<typeof sparePathsFrom>; keptPath: string };

/** The input of one release's line: the request, the tick's facts, and the seats the releases closed. */
export type PerformedLineInput = ReleaseContext & { request: ReleaseRequest; goneSeats: Map<string, string> | undefined };

/** Where a release reads, comments and declines: the repository and the primary checkout. */
export type ReleaseSite = { repo: string; primary: string };

/** A release refused before anything is changed, and the reason. */
export type ReleaseRefusal = { refusal: string };

/** What one release did: whether it landed, the line said for it, and whether it closed the holder's workspace. */
export type ReleaseOutcome = { released: boolean; why: string; gone?: boolean };

/** A step of one release: its request and the dependencies it runs with. */
export type ReleaseStep = { request: ReleaseRequest; dependencies: ReleaseDependencies };

/** A step of one release that reads or writes at the release's site. */
export type ReleaseStepAtSite = ReleaseStep & { site: ReleaseSite };

/** A release step that runs one action, whose failure is said and does not undo the release. */
export type GuardedStep = ReleaseStep & { what: string; act: () => void };

/** The input of the decline: the step, whether the tree is kept, and how the holder's workspace was closed. */
export type DeclineInput = ReleaseStepAtSite & { keep: boolean; closed: "interrupted" | "kept" | "failed" | "closed" | "absent" };

/** What the decline gives back: the output it printed, or the reason it did not land. */
export type DeclineResult = { refused: string } | { output: string };

/** The input of finishing a release: the step, its plan, and the output of the decline. */
export type FinishReleaseInput = ReleaseStepAtSite & { plan: ReleasePlan; output: string };

/** The input of settling a release after the label edit landed. */
export type SettleReleaseInput = ReleaseStepAtSite & { plan: ReleasePlan };

/** The input of remembering a kept tree: the step, and the part of the plan that says what was kept. */
export type RememberKeptTreeInput = ReleaseStep & { plan: Pick<ReleasePlan, "keep" | "work"> };

/** The input of the kept-tree record a release writes. */
export type KeptRecordInput = { request: ReleaseRequest; plan: Pick<ReleasePlan, "keep" | "work">; now: number };

/** The input of ending a holder's workspace: its session label, the workspace id, and the dependencies. */
export type CloseWorkspaceInput = { session: string; id: string; dependencies: ReleaseDependencies };

/** The input of keeping a spare's row in its registry entry. */
export type KeepInstanceInput = { role: string; row: number; now: number };

/** Whether a release keeps its worktree, and whether the holder's death was confirmed. */
export type ReleaseHold = { keep: boolean; confirmedGone: boolean };

/** Whether the release kept the holder's worktree, which is what its cycle line says. */
export type ReleaseCycleFacts = { kept: boolean };

/** The merged pull request a claim is released against, when its release is for a merge. */
export type MergedClaimPart = { merged?: { repoKey: string; head: string | undefined; claimant: { row: number; branch: string | null; session: string } } };
