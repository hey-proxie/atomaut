import assert from "node:assert/strict";
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { temporaryDirectory } from "../../src/lib/temporary-fixture.ts";
import { runReviewerConformance } from "../../src/plugins/conformance/reviewer.ts";
import { ContractError } from "../../src/plugins/conformance/suite.ts";
import { createFakeCodeHost } from "../../src/plugins/fakes/code-host.ts";
import { fakePluginDependencies } from "../../src/plugins/fakes/dependencies.ts";
import type { PluginDependencies } from "../../src/plugins/manifest.ts";
import type { ReviewerHelpers } from "../../src/plugins/manifest/reviewer.types.ts";
import type { ReviewerGate } from "../../src/plugins/manifest/reviewer-gate.types.ts";
import { reviewingHelpers } from "../../src/plugins/reviewing-helpers.ts";
import type { DiffRange, GateRefusalOption, HelpersOver, SpawnOrder } from "./conformance.types.ts";
import { create } from "./index.ts";

const REPO = "owner/repo";
const PR = `https://github.com/${REPO}/pull/7`;
const HEAD = "h1";

/**
 * `deps.reviewing` over the fakes: core's own helpers for what a plugin only calls (seat names, the herdr listing, claims), the fake gate, and the board's collaborators as fakes.
 * @param options the settings of the fake gate
 * @param options.refusal the reason the gate does not load, or null when it loads
 */
function helpersOver({ refusal }: GateRefusalOption = {}): HelpersOver {
  const listed = new Map<string, string>();
  const host = createFakeCodeHost();
  host.seedPull(REPO, 7, { head: HEAD, settled: true, trust: "inside" });
  const run = herdr(listed);
  const real = reviewingHelpers({ session: "tickets", run, runAsync: async (arguments_) => run(arguments_), codeHost: () => host, clones: {}, instance: "work", heads: new Map<string, string>() });
  const loaded = { current: false };
  return { listed, reviewing: { loadGate: async () => { loaded.current = true; }, gateRefusal: () => { if (!loaded.current) throw new Error("the gate is not loaded"); return refusal ?? null; }, gate: () => fakeGate(listed),
    board: () => real.board(), codex: { ...real.codex, read: async () => ({ kind: "missing" as const }) } } };
}

const noToken = (): null => null;
const noTokenAsync = async (): Promise<null> => null;

/** The gate as a fake: a reviewer that is spawned into `listed`, a checkout that is never made, a diff that is never worked out (A11-375), and a door that is never run. */
function fakeGate(listed: Map<string, string>): ReviewerGate {
  return {
    wake: {
      spawnReviewer: (order: SpawnOrder) => { listed.set(order.session, "idle"); return { label: order.session, workspace: "w7", profile: { kind: "codex", model: "m", effort: "e" } }; },
      prepareReviewCheckout: () => ({ path: "/nowhere/pr-7", head: HEAD }),
      removeReviewCheckout: () => null,
      uncommittedPathsOf: () => [],
      reviewCheckoutPath: (label: string) => `/nowhere/${label}`,
      closeReviewer: (label: string) => { listed.delete(label); return true; },
      reviewerEnvironment: () => ({}),
      reviewerTokenMinter: () => noToken,
      spawnReviewerAsync: async (order: SpawnOrder) => { listed.set(order.session, "idle"); return { label: order.session, workspace: "w7", profile: { kind: "codex", model: "m", effort: "e" } }; },
      prepareReviewCheckoutAsync: async () => ({ path: "/nowhere/pr-7", head: HEAD }),
      removeReviewCheckoutAsync: async () => null,
      reviewDiffAsync: async ({ base, head }: DiffRange) => ({ base, baseTip: HEAD, mergeBase: HEAD, head, files: ["src/a.ts"] }),
      uncommittedPathsOfAsync: async () => [],
      didCloseReviewerAsync: async (label: string) => { listed.delete(label); return true; },
      reviewerTokenMinterAsync: () => noTokenAsync,
      reviewerAppOf: () => ({}),
    },
    trust: { INSIDE: "inside", runDoor: () => undefined, runDoorAsync: async () => undefined },
    config: { homeProjectDeclaration: () => ({ code: [] }) },
    identity: { REPO },
    orders: { awaitingVerdictPrompt: () => "the verdict prompt", reviewHeadsOf: () => [], reviewerRoleFile: () => ".agent-org/roles/reviewer.md" },
    doorPath: { reviewerDoorPath: () => "/nowhere/door" },
    host: { HOST_CONFIG_ENV: "ATOMAUT_HOST", hostConfigPath: () => "/nowhere/host.json" },
  } as unknown as ReviewerGate;
}

/** A herdr that lists each label in `listed` as an agent, and opens and closes workspaces: the sandbox the suite starts a reviewer in. */
function herdr(listed: Map<string, string>) {
  return (arguments_: string[]): string => {
    if (arguments_.includes("agent") && arguments_.includes("list")) return JSON.stringify({ result: { agents: [...listed].map(([label]) => ({ name: null, workspace_id: `w${label.replaceAll(/\D/g, "")}`, agent_session: { value: `session-${label}` } })) } });
    if (arguments_.includes("list")) return JSON.stringify({ result: { workspaces: [...listed].map(([label, status]) => ({ label, workspace_id: `w${label.replaceAll(/\D/g, "")}`, agent_status: status })) } });
    return JSON.stringify({ type: "ok" });
  };
}

const dependenciesOver = (reviewing: ReviewerHelpers): PluginDependencies => fakePluginDependencies({ reviewing });

test("the atomic reviewer passes the reviewer contract suite, as create builds it over a fake gate, herdr and code host, and every check ran", async () => {
  const { reviewing, listed } = helpersOver();
  const { passed, skipped } = await runReviewerConformance(create({}, dependenciesOver(reviewing)), { ref: { pr: PR, head: HEAD } });
  assert.deepEqual(skipped, []);
  assert.equal(passed.length, 13, "the nine checks of contract 1.x, the one that holds every call that spawns a program to a promise (contract 2.0), the one for progress and nudge (contract 2.4), the one for blockedOf (contract 2.5) and the one for seatLabelOf (contract 2.7)");
  for (const check of ["the calls that spawn a program answer a promise", "load resolves and refusal says why it cannot start, or null", "start answers a label, or a refusal naming why", "retire answers retired, or a refusal, and lists the pull request no more"]) assert.ok(passed.includes(check), check);
  assert.equal(listed.size, 0, "the suite retired what it started");
});

test("as create builds it, a start records in the plugin's state folder when the seat's checkout was made ready (HEY-535)", async () => {
  const { reviewing } = helpersOver();
  const dependencies = { ...dependenciesOver(reviewing), stateDir: temporaryDirectory("reviewer-ready-") };
  const reviewer = create({}, dependencies);
  await reviewer.load();
  assert.ok("label" in await reviewer.start({ pr: PR, head: HEAD }));
  assert.equal(readdirSync(join(dependencies.stateDir, "review-checkouts")).length, 1);
});

test("a reviewer whose gate does not load says why in refusal() and refuses start, and every other call answers as an empty session would: nothing throws the gate's own exception", async () => {
  const { reviewing } = helpersOver({ refusal: "/.agent-org/project.json: the declaration cannot be read" });
  const reviewer = create({}, dependenciesOver(reviewing));
  const { passed } = await runReviewerConformance(reviewer, { ref: { pr: PR, head: HEAD } });
  assert.ok(passed.includes("start answers a label, or a refusal naming why"));
  await reviewer.load();
  assert.equal(reviewer.refusal(), "/.agent-org/project.json: the declaration cannot be read");
  const started = await reviewer.start({ pr: PR, head: HEAD });
  assert.ok("refusal" in started && /the reviewer's gate does not load on this host: .*declaration cannot be read/.test(started.refusal));
  assert.deepEqual([await reviewer.live({ pr: PR, head: HEAD }), await reviewer.listedPulls(), await reviewer.settled({ pr: PR, head: HEAD }), reviewer.verdictFileOf({ pr: PR, head: HEAD })], [false, [], "gone", null]);
  assert.deepEqual(await reviewer.repostVerdict({ pr: PR, head: HEAD }, "/v.md"), { refusal: `no reviewer for ${PR}: the reviewer's gate does not load on this host: /.agent-org/project.json: the declaration cannot be read`, final: true });
});

test("a reviewer that ignores its refusal and starts anyway fails the suite by name", async () => {
  const { reviewing } = helpersOver({ refusal: "no primary" });
  const reviewer = create({}, dependenciesOver(reviewing));
  const starting = { ...reviewer, start: async () => ({ label: "reviewer-7" }) };
  await assert.rejects(runReviewerConformance(starting, { ref: { pr: PR, head: HEAD } }), (error: unknown) => error instanceof ContractError && error.concern === "reviewer"
    && error.failures.map(({ check }) => check).includes("start answers a label, or a refusal naming why"));
});
