import type * as hostConfigModule from "../../host/host-config.ts";
import type { Review } from "../../plugins/contracts/code-host/review.types.ts";
import type * as projectConfigModule from "../../project/project-config.ts";
import type * as projectIdentityModule from "../../project/project-identity.ts";
import type * as reviewTrustModule from "../../review/review-trust.ts";
import type * as reviewerDoorPathModule from "../../reviewer/reviewer-door-path.ts";
import type * as reviewerGateSyncModule from "../../reviewer/reviewer-gate-sync.ts";
import type { ReviewWord } from "../board-view/pull-review-state.types.ts";
import type * as reviewerEnvironmentModule from "../reviewer-gate/reviewer-environment.ts";
import type * as reviewerStartAsyncModule from "../reviewer-gate/reviewer-start-async.ts";
import type * as asyncCheckoutModule from "../reviewer-gate/reviewer-start-async/checkout.ts";
import type * as asyncDiffModule from "../reviewer-gate/reviewer-start-async/diff.ts";
import type * as asyncProgramsModule from "../reviewer-gate/reviewer-start-async/real-programs.ts";
import type * as asyncRemovalModule from "../reviewer-gate/reviewer-start-async/removal.ts";
import type * as asyncTokenModule from "../reviewer-gate/reviewer-start-async/token.ts";
import type * as asyncDependenciesModule from "../reviewer-gate/reviewer-start-async/tree-dependencies.ts";
import type * as reviewerWorkspacesModule from "../reviewer-gate/reviewer-workspaces.ts";
import type * as verdictOrdersModule from "../reviewer-gate/verdict-orders.ts";


/**
 * The gate's modules, as core uses them in full: its reviewer, its trust rules, its verdict prompt, and the org's declaration. The reviewer plugin is handed them as `ReviewerGate`
 * (`plugins/manifest.ts`), the part of each it calls, with a signature of its own; `reviewing-helpers.ts` is where the two are held to each other.
 */
export type ReviewerGate = {
  wake: typeof reviewerGateSyncModule & typeof reviewerStartAsyncModule & typeof asyncCheckoutModule & typeof asyncDiffModule & typeof asyncProgramsModule & typeof asyncRemovalModule & typeof asyncTokenModule & typeof asyncDependenciesModule & typeof reviewerEnvironmentModule & typeof reviewerWorkspacesModule;
  trust: typeof reviewTrustModule & Pick<typeof asyncProgramsModule, "runDoorAsync">; config: typeof projectConfigModule;
  identity: typeof projectIdentityModule; orders: typeof verdictOrdersModule; doorPath: typeof reviewerDoorPathModule; host: typeof hostConfigModule;
};

/** The host's checkouts by repository name (`host.json`'s `clones`), which carry no owner: a name is one of this org's repositories. */
export type Clones = Readonly<Record<string, string>>;

/** `git remote get-url origin` in the clone at `path`: its exit status, null when it did not start or was cut off, and what it printed. It never rejects. */
export type OriginRun = (path: string) => Promise<Readonly<{ status: number | null; stdout: string }>>;

/** The `origin` URL of the clone at a path, or undefined when it has none or is not a clone. */
export type OriginReader = (path: string) => string | undefined;

/** Whether the gate's modules loaded: the modules, or the refusal that keeps them from loading; null until the load has run. */
export type GateState = { ok: true; modules: ReviewerGate } | { ok: false; refusal: unknown } | null;

/** The answer `git remote get-url origin` gives: its exit status, null when it did not start or was cut off, and what it printed. */
export type OriginAnswer = Readonly<{ status: number | null; stdout: string }>;

/** A clock, in epoch ms. */
export type Clock = () => number;

/** The clock and the reader a sweep reads one clone's origin with. */
export type OriginReads = Readonly<{ now: Clock; run: OriginRun }>;

/** A clone's kept origin: when it was read (epoch ms) and the URL it had then, undefined for none. */
export type KeptOrigin = { at: number; url: string | undefined };

/** A word of the reviewer's review and the head it is on. */
export type HeadWord = Readonly<{ head: string; word: ReviewWord }>;

/** A word of the reviewer's review, with the head it is on and when the review was posted. */
export type ReviewWordEntry = Readonly<{ head: string; word: ReviewWord; at: number }>;

/** Whether a review is one to take. */
export type ReviewKeep = (review: Review) => boolean;

/** A clone of the host's, as it is listed under its repository. */
export type ClonedRepository = { key: string; repository: string };

/** What a reviewer's start was answered with: its seat, whether it took a claim over, and why it has none. */
export type LaunchedReviewer = Readonly<{ label: string; tookOver?: string; unclaimed?: string }>;

/** The input of a review helper: the account, and the state the review is in. */
export type ReviewInput = { login: string; state: string };

/** A commit status as GitHub keeps it on a head: its id, its context, when it was written, and its description. */
export type CommitStatus = { id: number; context: string; created_at: string; description: string };

/** A pull request a test holds on the fake code host: its head, reviews, author, checks, state and commit statuses. */
export type PullFixture = { head: string; reviews?: unknown[]; outside?: boolean; checks?: unknown[]; state?: string; statuses?: CommitStatus[] };

/** A review as the code host lists it: its author, state, commit and when it was submitted. */
export type ReviewedEntry = { author: { login: string }; state: string; commit: { oid: string }; submittedAt: string };

/** A check's conclusion, or null while it runs. */
export type CheckResult = { conclusion: string | null };

/** A review as a test states it: its state, commit, time (epoch ms) and author, the reviewer when none is named. */
export type ReviewStub = { state: string; commit: string; at: number; author?: string };

/** A check run as a test states it: its name, conclusion, run id and the minute it started. */
export type CheckRunStub = { name: string; conclusion: string | null; runId: number; minute: number };

/** What `loadReviewerGate` found, held here: null until it has run. */
export type GateHolder = { gate: GateState };

/** The account of this host's reviewer, as the host's App declaration or a test takes it. */
export type ReviewerAccount = { login: string };

/** The account the workers' App writes as on this host: null on a host whose workers are user accounts. */
export type WorkersAccount = { login: string | null };
