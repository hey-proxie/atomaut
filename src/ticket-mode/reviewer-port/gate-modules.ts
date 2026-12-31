// @ts-check
/** The gate's modules, loaded only when asked for, kept or refused, and read from here once loaded. */

import type { ReviewJudge } from "../../plugins/manifest/code-host-policy.types.ts";
import type { SearchHookFor } from "../reviewer-gate/refused-calls/search-hook.types.ts";
import type { GateHolder, GateState, ReviewerGate } from "./gate-modules.types.ts";

/** What `loadReviewerGate` found: the modules, or the refusal that keeps them from loading on this host. Null until it has run. */
export const held: GateHolder = { gate: null };

/** The gate's modules as a settled load: the modules, or the refusal the load threw, kept rather than thrown. */
export async function settleGate(): Promise<GateState> {
  try {
    return { ok: true, modules: await importReviewerGate() };
  } catch (error: unknown) {
    return { ok: false, refusal: error };
  }
}

/** The gate's modules, or a throw of why this host cannot have them. */
async function importReviewerGate(): Promise<ReviewerGate> {
  const [[startAsync, environment, workspaces, searchHook], asyncSteps, [trust, config, identity, orders, doorPath], declarations] = await Promise.all([importSteps(), importAsyncSteps(), importReadings(), import("../reviewer-gate/refuse-unreadable-roles.ts")]);
  declarations.refuseUnreadableRoles();
  const spawnReviewerAsync = hookedSpawn(startAsync, searchHook.hostSearchHook());
  const [programs, checkout, dependencies, diff, removal, token] = asyncSteps;
  return { wake: { ...startAsync, ...programs, ...checkout, ...dependencies, ...diff, ...removal, ...token, spawnReviewerAsync, ...environment, ...workspaces }, trust: { ...trust, runDoorAsync: programs.runDoorAsync }, config, identity, orders, doorPath, host: await import("../../host/host-config.ts") };
}

/** The modules of a reviewer's start and end, which `ReviewerGate.wake` is made of. */
function importSteps() {
  return Promise.all([
    import("../reviewer-gate/reviewer-start-async.ts"),
    import("../reviewer-gate/reviewer-environment.ts"),
    import("../reviewer-gate/reviewer-workspaces.ts"),
    import("../reviewer-gate/refused-calls/search-hook-start.ts"),
  ]);
}

/** The parts of the async start that `reviewer-start-async.ts` calls, which `ReviewerGate.wake` holds too. */
function importAsyncSteps() {
  return Promise.all([
    import("../reviewer-gate/reviewer-start-async/real-programs.ts"),
    import("../reviewer-gate/reviewer-start-async/checkout.ts"),
    import("../reviewer-gate/reviewer-start-async/tree-dependencies.ts"),
    import("../reviewer-gate/reviewer-start-async/diff.ts"),
    import("../reviewer-gate/reviewer-start-async/removal.ts"),
    import("../reviewer-gate/reviewer-start-async/token.ts"),
  ]);
}

/** The `spawnReviewerAsync` of the async start, with each reviewer given the hook `searchHook` makes for it (HEY-482). */
function hookedSpawn({ spawnReviewerAsync }: Pick<ReviewerGate["wake"], "spawnReviewerAsync">, searchHook: SearchHookFor): ReviewerGate["wake"]["spawnReviewerAsync"] {
  return (order, agents, options) => spawnReviewerAsync(order, agents, { ...options, searchHook });
}

/** The modules the gate reads a project and a pull request through. */
function importReadings() {
  return Promise.all([
    import("../../review/review-trust.ts"),
    import("../../project/project-config.ts"),
    import("../../project/project-identity.ts"),
    import("../reviewer-gate/verdict-orders.ts"),
    import("../../reviewer/reviewer-door-path.ts"),
  ]);
}

/**
 * How the gate judges a pull request the code host plugin reads for the reviewer (A11-160): the fields it reads by, whether its author is the org's own, and whether its checks have
 * settled green, the required ones only (A11-175). THROWS the gate's refusal when the gate does not load (`reviewerRefusal`), so a read that needs it refuses before it asks GitHub anything.
 */
export function gateReviewJudge(): ReviewJudge {
  const { trust, orders } = reviewerGate();
  const declared = trust.declaredIdentities();
  return { fields: orders.REVIEW_PULL_FIELDS, trustOf: (pr) => trust.reviewTrustOf(pr, declared), settledOf: (pr, required) => orders.isSettledGreenOf(pr, required), unrequiredRedOf: (pr, required) => orders.unrequiredRedOf(pr, required) };
}

/** Whether the gate's modules can be read: `loadReviewerGate` has run and they loaded. A board with no reviewer never runs it. */
export const isReviewerGateLoaded = (): boolean => held.gate?.ok === true;

/** The gate's modules, once `loadReviewerGate` has read them (the reviewer plugin is handed them through `deps.reviewing`). Throws the refusal when they do not load on this host. */
export function reviewerGate(): ReviewerGate {
  if (held.gate === null) throw new Error("the gate is not loaded: loadReviewerGate runs first");
  if (!held.gate.ok) throw held.gate.refusal;
  return held.gate.modules;
}
