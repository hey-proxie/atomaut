/**
 * HEY-706: a renamed repository goes on being reviewed. On 1 January 2027 `announcement-emulator` became `foresay`, and `clones` still listed the clone under its old name, so no reviewer started for an hour and a half.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { HOST_CONFIG_ENV, hostConfigPath } from "../../../src/host/host-config.ts";
import { homeProjectDeclaration } from "../../../src/project/project-config.ts";
import { REPO } from "../../../src/project/project-identity.ts";
import { INSIDE } from "../../../src/review/review-trust.ts";
import { loadReviewerGate } from "../../../src/ticket-mode/reviewer-port/reviewer-port.ts";
import type { SpawnedOptions } from "./cloned-repository.types.ts";
import { atomicReviewerPort, claiming, ghFor, herdr, refusalOf } from "./port-fixture.ts";

const OWNER = REPO.split("/", 1)[0];
const NEW = `${OWNER}/foresay`;
const URL = `https://github.com/${NEW}/pull/557`;
const OLD_CLONE = { "announcement-emulator": "/repos/announcement-emulator" };
const renamed = (path: string): string | undefined => (path === "/repos/announcement-emulator" ? `https://github.com/${NEW}.git` : undefined);

test("HEY-706: the reviewer of the renamed repository starts in the clone listed under the old key, and posts to the new name", async () => {
  await loadReviewerGate();
  const { made, checkouts, spawned } = port(OLD_CLONE);
  assert.deepEqual(await made.start({ pr: URL, head: "h1" }), { label: "reviewer-announcement-emulator-557" }, "the seat keeps the local name");
  assert.deepEqual(checkouts, [{ pr: 557, session: "reviewer-announcement-emulator-557", trust: INSIDE, repoRoot: "/repos/announcement-emulator" }]);
  assert.deepEqual(spawned[0].env, { GH_REPO: NEW, [HOST_CONFIG_ENV]: hostConfigPath(), ATOMAUT_INSTANCE: "work" });
});

test("HEY-706: its reviewer is listed by the new address, and retired from that clone", async () => {
  await loadReviewerGate();
  const { made, removed } = port(OLD_CLONE, renamed, new Map([["reviewer-announcement-emulator-557", "idle"]]));
  assert.deepEqual(await made.listedPulls(), [URL]);
  await made.retire(URL);
  assert.deepEqual(removed, [{ pr: 557, session: "reviewer-announcement-emulator-557", key: "announcement-emulator", repoRoot: "/repos/announcement-emulator" }]);
});

test("HEY-706: with both keys for the one clone, one reviewer starts, under the key that is the repository's name", async () => {
  await loadReviewerGate();
  const { made } = port({ ...OLD_CLONE, foresay: "/repos/announcement-emulator" });
  assert.deepEqual(await made.start({ pr: URL, head: "h1" }), { label: "reviewer-foresay-557" });
});

test("HEY-706: a clone of a repository with another owner than the primary's is reviewed too, by its origin", async () => {
  await loadReviewerGate();
  const { made } = port(OLD_CLONE, () => "git@github.com:elsewhere/foresay.git");
  assert.deepEqual(await made.start({ pr: "https://github.com/elsewhere/foresay/pull/557", head: "h1" }), { label: "reviewer-announcement-emulator-557" });
});

test("HEY-706: a clone whose origin cannot be read is the repository its key names, as before", async () => {
  await loadReviewerGate();
  const { made } = port(OLD_CLONE, () => undefined);
  assert.match(refusalOf(await made.start({ pr: URL, head: "h1" })), /is not a repository the project declares/);
  assert.deepEqual(await made.start({ pr: `https://github.com/${OWNER}/announcement-emulator/pull/557`, head: "h1" }), { label: "reviewer-announcement-emulator-557" });
});

test("HEY-706: a declared repository renamed under its old local name is checked out there, under its declared key", async () => {
  await loadReviewerGate();
  const declared = homeProjectDeclaration().code.find(({ key }) => key !== "");
  assert.ok(declared !== undefined, "the fixture project declares a keyed repository");
  const originOf = () => `https://github.com/${declared.repo}.git`;
  const { made, checkouts, spawned } = port({ "old-name": "/repos/old-name" }, originOf);
  assert.deepEqual(await made.start({ pr: `https://github.com/${declared.repo}/pull/7`, head: "h1" }), { label: `reviewer-${declared.key}-7` });
  assert.equal(checkouts[0].repoRoot, "/repos/old-name");
  assert.equal((spawned[0].env as Record<string, string>).GH_REPO, declared.repo);
});

test("HEY-706: a declared repository cloned under its key is started as before, and so is the primary listed under another key", async () => {
  await loadReviewerGate();
  const declared = homeProjectDeclaration().code.find(({ key }) => key !== "");
  assert.ok(declared !== undefined);
  await assertStartedAsDeclared(declared.repo, { [declared.key]: "/repos/declared" }, `reviewer-${declared.key}-7`);
  await assertStartedAsDeclared(REPO, { "old-name": "/repos/declared" }, "reviewer-7");
});

/** The reviewer of `repository`, cloned under `clones`, is the seat `label`, started as a declared repository's: in the gate's own clone, with only the instance added. */
async function assertStartedAsDeclared(repository: string, clones: Record<string, string>, label: string): Promise<void> {
  const { made, checkouts, spawned } = port(clones, () => `https://github.com/${repository}.git`);
  assert.deepEqual(await made.start({ pr: `https://github.com/${repository}/pull/7`, head: "h1" }), { label });
  assert.equal(checkouts[0].repoRoot, undefined, `${repository}: the gate takes the declaration's clone`);
  assert.deepEqual(spawned[0].env, { ATOMAUT_INSTANCE: "work" });
}

function port(clones: Record<string, string>, originOf = renamed, listed = new Map<string, string>()) {
  const checkouts: Record<string, unknown>[] = [];
  const removed: object[] = [];
  const spawned: SpawnedOptions[] = [];
  const made = atomicReviewerPort({ session: "tickets", instance: "work", run: herdr(listed).run, ...claiming(ghFor({ head: "h1" })), clones, originOf, exists: () => false,
    removeCheckout: async (arguments_) => { removed.push(arguments_); return null; },
    checkout: async (arguments_) => { checkouts.push(arguments_); return { path: "/work/pr-557", head: "h1" }; },
    spawn: async (order, _agents, options) => { spawned.push({ options, env: options.env, cwd: options.cwd }); return { label: order.session, workspace: "w7", profile: { kind: "codex", model: "m", effort: "e" } }; } });
  return { made, checkouts, removed, spawned };
}
