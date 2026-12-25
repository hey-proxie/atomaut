// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the reviewer port and the pull request's state are injected; nothing starts and nothing reaches GitHub or herdr.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createFakeCodeHost } from "../../src/plugins/fakes/code-host.ts";
import type { CodeHost, ReviewClaimEntry, ReviewState } from "../../src/plugins/contracts/code-host.types.ts";
import type { ReviewerPort } from "../../src/plugins/contracts/reviewer.types.ts";
import { reviewingHelpers } from "../../src/plugins/reviewing-helpers.ts";
import { reviewOnDemand } from "../../src/ticket-mode/review-command.ts";
import { loadReviewerGate } from "../../src/ticket-mode/reviewer-port/reviewer-port.ts";
import { atomicReviewerPort as portOver, type Seams } from "./port.ts";
import { answeredReviewDiff } from "./review-diff.test.support.ts";

const PLUGIN = "https://github.com/a11ign/plugin/pull/7";
const HEAD = "3aeaba9bd".padEnd(40, "0");

/**
 * The pull request as `readState` reads it at `head`, with `reviews` on it.
 * @param head the head commit the pull request is at
 * @param reviews the reviews on the pull request
 */
const stateAt = (head: string, reviews: ReviewState["reviews"] = []) => ({ head, reviews, settled: true, trust: "INSIDE", view: {} }) as unknown as ReviewState;

type PortOptions = Seams & Readonly<{ session: string; run: (args: string[]) => string; codeHost: CodeHost; heads?: Map<string, string>; clones?: Record<string, string>; instance: string }>;

test("ticket:review starts the reviewer for a repository the host clones and the project does not declare, with no entry in project.json", async () => {
  await loadReviewerGate();
  const port = atomicReviewerPort({ session: "tickets", instance: "work", run: () => JSON.stringify({ result: { agents: [], workspaces: [] } }), mint: async () => null, codeHost: pluginPull(),
    clones: { plugin: "/repos/plugin" }, checkout: async () => ({ path: "/work/pr-7", head: HEAD }), spawn: async (order) => ({ label: order.session, workspace: "w7", profile: { kind: "codex", model: "m", effort: "e" } }) });
  const reviewed = await reviewOnDemand({ url: "https://github.com/a11ign/plugin/pull/7", port, readState: () => stateAt(HEAD), started: new Set(), record: () => {} });
  assert.equal(reviewed.code, 0, reviewed.out);
  assert.match(reviewed.out, /started reviewer-plugin-7 for .*a11ign\/plugin\/pull\/7 at 3aeaba9b/);
});

/**
 * `ticket:review` for the plugin's pull request, with a claim by `instance` written `minutesOld` minutes ago on its head: what it answers, and what it started.
 * @param instance the instance that holds the claim
 * @param minutesOld how many minutes ago the claim was written
 */
async function reviewWithClaimBy(instance: string, minutesOld: number) {
  await loadReviewerGate();
  const spawned: string[] = [];
  const since = new Date(Date.now() - minutesOld * 60_000).toISOString();
  const reviewed = await reviewOnDemand({ url: PLUGIN, port: portHolding([{ id: 1, created: Date.parse(since), description: `claimed by ${instance} at ${since}, lease 60 min` }], spawned), readState: () => stateAt(HEAD), started: new Set(), record: () => {} });
  return { r: reviewed, spawned, since };
}

/**
 * A port over a code host that holds `claims` on the head (the entries under the claim's context) and answers the pull request as `HEAD` with green checks, the way the tickets' reviewer reads it. A claim
 * written through it lands on the same head's entries.
 * @param claims the claims the head holds
 * @param spawned the session names of the reviewers started, appended as they start
 */
function portHolding(claims: ReviewClaimEntry[], spawned: string[]) {
  const codeHost = pluginPull();
  codeHost.checksAndClaims.claims.set(`a11ign/plugin@${HEAD}`, claims);
  return atomicReviewerPort({ session: "tickets", instance: "work", run: () => JSON.stringify({ result: { agents: [], workspaces: [] } }), mint: async () => null, codeHost,
    clones: { plugin: "/repos/plugin" }, checkout: async () => ({ path: "/work/pr-7", head: HEAD }), spawn: async (order) => { spawned.push(order.session); return { label: order.session, workspace: "w7", profile: { kind: "codex", model: "m", effort: "e" } }; } });
}

/** The code host the reviewer port reads the plugin's pull request through: open at `HEAD`, its author the org's own, and its checks settled green. */
function pluginPull() {
  const host = createFakeCodeHost();
  host.seedPull("a11ign/plugin", 7, { head: HEAD, trust: "inside", settled: true });
  return host;
}

/**
 * The port the board makes: over the real helpers of core, with the board's collaborators these options name.
 * Core's own tests do not build the plugin's real port, so the tests build it here, with the gate's modules loaded for real and herdr and the code host faked.
 * @param given the board's collaborators and the seams the port takes
 * @param given.session the session the reviewers run in
 * @param given.run runs herdr with these arguments and returns its output
 * @param given.codeHost the code host the port reads pull requests through
 * @param given.heads the head each pull request is at, by key
 * @param given.clones the paths of the repositories the host clones, by name
 * @param given.instance the instance that holds the claims
 * @param given.seams the rest of the port's seams
 */
function atomicReviewerPort({ session, run, codeHost, heads = new Map<string, string>(), clones = {}, instance, ...seams }: PortOptions): ReviewerPort {
  return portOver(reviewingHelpers({ session, run, runAsync: async (args) => run(args), codeHost: () => codeHost, clones, instance, heads }), { reviewDiff: answeredReviewDiff().reviewDiff, ...seams });
}

test("A11-149: ticket:review refuses a head another instance holds, names the holder, and starts nothing", async () => {
  const { r: reviewed, spawned } = await reviewWithClaimBy("laptop", 5);
  assert.equal(reviewed.code, 1, reviewed.out);
  assert.match(reviewed.out, /another instance \(`laptop`\) holds the review of https:\/\/github\.com\/a11ign\/plugin\/pull\/7 at 3aeaba9b since /);
  assert.deepEqual(spawned, [], "no reviewer is started");
});

test("A11-149: ticket:review takes over a claim past its lease with no verdict, and says whose and how old", async () => {
  const { r: reviewed, spawned } = await reviewWithClaimBy("laptop", 61);
  assert.equal(reviewed.code, 0, reviewed.out);
  assert.match(reviewed.out, /started reviewer-plugin-7 for .* at 3aeaba9b; took over the claim of laptop, 61 min old with no verdict; its verdict posts/);
  assert.deepEqual(spawned, ["reviewer-plugin-7"]);
});

test("A11-175: ticket:review starts a reviewer past a red unrequired check, and the reviewer is told which check was left red", async () => {
  await loadReviewerGate();
  const codeHost = createFakeCodeHost();
  codeHost.seedPull("a11ign/plugin", 7, { head: HEAD, trust: "inside", settled: true, unrequiredRed: ["checks (cross-repo)"] });
  const spawned: string[] = [];
  const sent: string[][] = [];
  const port = atomicReviewerPort({ session: "tickets", instance: "work", run: (args) => { sent.push(args); return JSON.stringify({ result: { agents: [], workspaces: [] } }); }, mint: async () => null, codeHost,
    clones: { plugin: "/repos/plugin" }, checkout: async () => ({ path: "/work/pr-7", head: HEAD }), spawn: async (order) => { spawned.push(order.session); return { label: order.session, workspace: "w7", profile: { kind: "codex", model: "m", effort: "e" } }; } });
  const read = await codeHost.readReviewState(PLUGIN);
  const reviewed = await reviewOnDemand({ url: PLUGIN, port, readState: () => read, started: new Set(), record: () => {} });
  assert.equal(reviewed.code, 0, reviewed.out);
  assert.deepEqual(spawned, ["reviewer-plugin-7"]);
  const prompt = sent.filter((args) => args.includes("prompt")).map((args) => args[args.length - 1]).at(-1) ?? "";
  assert.match(prompt, /These checks failed at this head and are not required, so they did not hold this review: `checks \(cross-repo\)`/);
});
