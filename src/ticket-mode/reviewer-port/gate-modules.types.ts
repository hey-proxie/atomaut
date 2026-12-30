import type * as hostConfigModule from "../../host/host-config.ts";
import type * as projectConfigModule from "../../project/project-config.ts";
import type * as projectIdentityModule from "../../project/project-identity.ts";
import type * as reviewTrustModule from "../../review/review-trust.ts";
import type * as reviewerDoorPathModule from "../../reviewer/reviewer-door-path.ts";
import type * as reviewerGateSyncModule from "../../reviewer/reviewer-gate-sync.ts";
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

/** Whether the gate's modules loaded: the modules, or the refusal that keeps them from loading; null until the load has run. */
export type GateState = { ok: true; modules: ReviewerGate } | { ok: false; refusal: unknown } | null;

/** What `loadReviewerGate` found, held here: null until it has run. */
export type GateHolder = { gate: GateState };
