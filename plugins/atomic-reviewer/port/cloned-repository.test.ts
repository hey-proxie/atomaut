import assert from "node:assert/strict";
import { test } from "node:test";

import { cloneKeys } from "../../../src/herdr-agents/derived-name.ts";
import { HOST_CONFIG_ENV, hostConfigPath } from "../../../src/host/host-config.ts";
import { present } from "../../../src/lib/present.ts";
import type { ReviewerPort } from "../../../src/plugins/contracts/reviewer.types.ts";
import { cloneOfRepository } from "../../../src/project/declared-clone.ts";
import { homeProjectDeclaration } from "../../../src/project/project-config.ts";
import { REPO } from "../../../src/project/project-identity.ts";
import { INSIDE } from "../../../src/review/review-trust.ts";
import { loadReviewerGate } from "../../../src/ticket-mode/reviewer-port/reviewer-port.ts";
import { clonedSeatOf, portWhereGateLoads } from "../port.ts";
import type { DoorCall, SeatKey, SpawnedOptions } from "./cloned-repository.types.ts";
import { atomicReviewerPort, claiming, ghFor, H1, herdr, refusalOf, verdictLine, verdictTree } from "./port-fixture.ts";

/** A repository this host clones and the project does not declare, under the primary's owner: the atomic reviewer takes its pull requests. */
const OWNER = REPO.split("/", 1)[0];
const PLUGIN_URL = `https://github.com/${OWNER}/plugin/pull/7`;
const PLUGIN_CLONES = { plugin: "/repos/plugin" };

/**
 * An atomic port whose only clone is `plugin`, recording each checkout and each spawn; herdr lists `listed`.
 * @param listed the herdr listing: each reviewer's label and its status
 * @param clones the clones the port knows, by name, with their paths
 */
function clonedPort(listed: Map<string, string>, clones: Record<string, string> = PLUGIN_CLONES) {
  const herd = herdr(listed);
  const checkouts: object[] = [];
  const spawned: SpawnedOptions[] = [];
  const port = atomicReviewerPort({ session: "tickets", instance: "work", run: herd.run, ...claiming(ghFor({ head: "h1" })), clones, removeCheckout: async () => null,
    checkout: async (arguments_) => { checkouts.push(arguments_); return { path: "/work/pr-7", head: "h1" }; },
    spawn: async (order, _agents, options) => { spawned.push({ options, env: options.env, cwd: options.cwd }); return { label: order.session, workspace: "w7", profile: { kind: "codex", model: "m", effort: "e" } }; } });
  return { port, herd, checkouts, spawned };
}


test("the atomic reviewer starts a reviewer for a repository the host clones and the project does not declare, in its clone, naming its repository", async () => {
  await loadReviewerGate();
  const made = clonedPort(new Map());
  assert.deepEqual(await made.port.start({ pr: PLUGIN_URL, head: "h1" }), { label: "reviewer-plugin-7" });
  assert.deepEqual(made.checkouts, [{ pr: 7, session: "reviewer-plugin-7", trust: INSIDE, repoRoot: "/repos/plugin" }], "the checkout is made in the clone");
  assert.deepEqual(made.spawned[0].env, { GH_REPO: `${OWNER}/plugin`, [HOST_CONFIG_ENV]: hostConfigPath(), ATOMAUT_INSTANCE: "work" }, "the reviewer's door posts to the clone's repository");
  const prompt = present(made.herd.calls.find((arguments_) => arguments_.includes("prompt")), "the herdr prompt call for the cloned repository");
  assert.equal(prompt[4], "reviewer-plugin-7", "the gate's prompt goes to the clone's seat");
});

test("a cloned-only reviewer is live for its head, is listed by its pull request, and is retired from its clone", async () => {
  await loadReviewerGate();
  const removed: object[] = [];
  const herd = herdr(new Map([["reviewer-plugin-7", "idle"], ["reviewer-foo-3", "idle"]]));
  const port = atomicReviewerPort({ session: "tickets", instance: "work", run: herd.run, ...claiming(ghFor({ head: "h1" })), clones: { plugin: "/repos/plugin" },
    heads: new Map([["reviewer-plugin-7", "h1"]]), exists: () => false,
    removeCheckout: async (arguments_) => { removed.push(arguments_); return null; } });
  assert.equal(await port.live({ pr: PLUGIN_URL, head: "h1" }), true, "live for the head it was started for");
  assert.deepEqual(await port.listedPulls(), [PLUGIN_URL], "the sweep finds the clone's pull request, and no reviewer of a repository neither declared nor cloned");
  assert.deepEqual(await port.retire(PLUGIN_URL), { retired: true, report: null });
  assert.deepEqual(removed, [{ pr: 7, session: "reviewer-plugin-7", key: "plugin", repoRoot: "/repos/plugin" }], "the checkout is removed from the clone under its own ref");
});

test("a verdict of a cloned-only reviewer is posted through the door with its repository in the environment", async () => {
  await loadReviewerGate();
  const { tree, file } = verdictTree("reviewer-clone-repost-", `${verdictLine(H1, "convinced")}\n\nbody\n`);
  const doorCalls: DoorCall[] = [];
  const port = atomicReviewerPort({ session: "tickets", instance: "work", run: herdr(new Map()).run, ...claiming(ghFor({ head: "h1" })), clones: { plugin: "/repos/plugin" },
    checkoutOf: () => tree, mint: async () => null, door: async (_path, arguments_, environment) => { doorCalls.push({ args: arguments_, env: environment }); } });
  assert.deepEqual(await port.repostVerdict({ pr: PLUGIN_URL, head: H1 }, file), { posted: true });
  assert.deepEqual(doorCalls.map((call) => call.args), [["7", "convinced", file]]);
  assert.equal(doorCalls[0].env.GH_REPO, `${OWNER}/plugin`, "the door posts to the clone's pull request, not the primary's pull request of the same number");
});

test("a repository neither declared nor cloned, or cloned under another owner, is refused, and the refusal names the project's declaration and the host's clones", async () => {
  await loadReviewerGate();
  const made = clonedPort(new Map());
  for (const pr of [`https://github.com/someone-else/plugin/pull/7`, `https://github.com/${OWNER}/not-cloned/pull/7`]) assertNamesDeclarationAndClones(refusalOf(await made.port.start({ pr, head: "h1" })), pr);
  assert.deepEqual(made.checkouts, [], "nothing is checked out for a refused repository");
});

/** Asserts that the `refusal` of the pull request `pr` names the project's declaration and the host's clones. */
function assertNamesDeclarationAndClones(refusal: string, pr: string): void {
  assert.match(refusal, /project\.json/, `${pr} names the project's declaration`);
  assert.match(refusal, /host\.json/, `${pr} names the host's clones`);
}

test("A11-259: a clone whose name is not a reviewer key as it stands gets one made from it, and its checkout is made in the clone", async () => {
  await loadReviewerGate();
  const made = clonedPort(new Map(), { Foo: "/repos/Foo" });
  assert.deepEqual(await made.port.start({ pr: `https://github.com/${OWNER}/Foo/pull/7`, head: "h1" }), { label: "reviewer-foo-7" });
  assert.deepEqual(made.checkouts, [{ pr: 7, session: "reviewer-foo-7", trust: INSIDE, repoRoot: "/repos/Foo" }]);
  assert.equal((made.spawned[0].env as Record<string, string>).GH_REPO, `${OWNER}/Foo`, "the door posts to the repository by its real name");
});

test("a declared repository whose name is also a clone keeps its declared key, with no clone as its checkout and only the instance added to its environment", async () => {
  await loadReviewerGate();
  const declared = present(homeProjectDeclaration().code.find((code) => code.key !== ""), "the first declared repository that has a key");
  const made = clonedPort(new Map(), { [declared.key]: "/repos/elsewhere" });
  assert.deepEqual(await made.port.start({ pr: `https://github.com/${declared.repo}/pull/7`, head: "h1" }), { label: `reviewer-${declared.key}-7` });
  assert.equal("repoRoot" in made.checkouts[0], false, "the gate takes the declared clone, as it does now");
  assert.deepEqual(made.spawned[0].env, { ATOMAUT_INSTANCE: "work" }, "the spawn names this instance for the door's claim, and no repository, as it did not before");
});

/** An origin reader for clones none of whose origins can be read. */
const noOrigin = (): undefined => undefined;

test("clonedSeatOf takes a clone only of the primary's owner, gives it the key `cloneKeys` made, and refuses a clone named as a declared key, which is that repository's checkout", () => {
  const clones = { plugin: "/repos/plugin", ".github": "/repos/github", github: "/repos/github-clone" };
  const codes = [{ key: "", repo: `${OWNER}/${OWNER}` }, { key: "github", repo: `${OWNER}/.github` }];
  const keys = cloneKeys(clones, codes.map((code) => code.key));
  const originOf = noOrigin;
  const cloneOf = (repository: string) => cloneOfRepository(clones, repository, { code: codes, owner: OWNER, remote: originOf });
  const seat = (repository: string) => clonedSeatOf(repository, { owner: OWNER, clones, code: codes, keys, cloneOf, originOf });
  assert.deepEqual(seat(`${OWNER}/plugin`), { key: "plugin", clone: "/repos/plugin" });
  assert.equal(seat("someone-else/plugin"), null, "another owner's repository is no clone of this org's");
  assert.equal(seat(`${OWNER}/not-cloned`), null, "a repository the host does not clone is no seat");
  assert.match((seat(`${OWNER}/.github`) as SeatKey).key, /^github-h[0-9a-f]{7}$/, "the declared `github` keeps its own key, so the clone named `.github` is told apart by a hash");
  assert.ok(refusalOf(seat(`${OWNER}/github`)).includes(`declares \`github\` as the key of ${OWNER}/.github`), "the clone named as a declared key would take that key's seat");
});

/**
 * Starts and retires the reviewer of `pr`, and says the seat the port named before both is the one it started in, and is still named after.
 * @param port the port asked
 * @param pr the pull request
 */
async function namesTheSeatItStarts(port: Required<ReviewerPort>, pr: string): Promise<void> {
  const named = port.seatLabelOf(pr);
  assert.deepEqual(await port.start({ pr, head: "h1" }), { label: named });
  await port.retire(pr);
  assert.equal(port.seatLabelOf(pr), named);
}

test("HEY-407: the seat a pull request is named is the one its reviewer starts in, before and after the retire, and a pull request with none has no name", async () => {
  await loadReviewerGate();
  const declared = present(homeProjectDeclaration().code.find((code) => code.key !== ""), "the first declared repository that has a key");
  const made = clonedPort(new Map());
  await namesTheSeatItStarts(made.port, `https://github.com/${REPO}/pull/7`);
  await namesTheSeatItStarts(made.port, `https://github.com/${declared.repo}/pull/7`);
  await namesTheSeatItStarts(made.port, PLUGIN_URL);
  assert.equal(made.port.seatLabelOf(`https://github.com/${OWNER}/not-cloned/pull/7`), null);
  assert.equal(portWhereGateLoads(made.port, () => "the gate does not load").seatLabelOf(PLUGIN_URL), null);
});
