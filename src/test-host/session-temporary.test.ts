/**
 * Every session the board starts gets a private TMPDIR, so its runs do not fill the host's /tmp.
 */
import assert from "node:assert/strict";
import { existsSync, readdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { atomicReviewerPort } from "../../plugins/atomic-reviewer/port.ts";
import { answeredReviewDiff } from "../../plugins/atomic-reviewer/review-diff.test.support.ts";
import { openPaneAsync } from "../herdr-agents/open-pane.ts";
import { moduleSource } from "../lib/source-reading/source-text-reads.ts";
import { temporaryDirectory } from "../lib/temporary-fixture.ts";
import type { ReviewClaimEntry } from "../plugins/contracts/code-host/review.types.ts";
import { createFakeCodeHost } from "../plugins/fakes/code-host.ts";
import { createFakePublisher } from "../plugins/fakes/publisher.ts";
import { reviewingHelpers } from "../plugins/handed-to-plugins/reviewing-helpers.ts";
import { REPO } from "../project/project-identity.ts";
import { INSIDE, OUTSIDE } from "../review/review-trust.ts";
import { herdrName } from "../ticket-mode/pool/pool.ts";
import { poolFixture } from "../ticket-mode/pool/pool-fixture.ts";
import { queueWriter } from "../ticket-mode/queue-store/queue.ts";
import { spawnReviewerAsync } from "../ticket-mode/reviewer-gate/reviewer-start-async.ts";
import { loadReviewerGate } from "../ticket-mode/reviewer-port/reviewer-port.ts";
import { BASE_ENV } from "./private-temporary.ts";
import { makeMemoryFolder, privateTemporaryEnvironment, runTemporaryDirectory } from "./session-temporary.ts";
import type { ReviewerOpensCase, SpawnRecord } from "./session-temporary.types.ts";

/** What every pane is given so that what runs in it stays in its scope (HEY-294). */
const BUS_OFF = { DBUS_SESSION_BUS_ADDRESS: "disabled:" };

/** The `--env` pairs of each `workspace create` in `calls`, in order. */
const createdWith = (calls: readonly string[][]): Record<string, string>[] => calls.filter((commandArguments) => commandArguments.includes("workspace") && commandArguments.includes("create"))
  .map((commandArguments) => Object.fromEntries(commandArguments.flatMap((argument, at) => (commandArguments[at - 1] === "--env" ? [[argument.slice(0, argument.indexOf("=")), argument.slice(argument.indexOf("=") + 1)]] : []))));

async function assertReviewerOpensInOwnDirectory({ session, trust, base }: ReviewerOpensCase) {
  const herdr = recordingHerdr();
  const started = await spawnReviewerAsync({ session, cause: "draft-awaiting-verdict", causeKey: `${session}/draft-awaiting-verdict/pr-1/abc12345`, trust }, [], { run: herdr.run, cwd: temporaryDirectory("session-tmp-tree-"), tmpBase: base });
  assert.ok("workspace" in started, JSON.stringify(started));
  assert.equal(createdWith(herdr.calls)[0].TMPDIR, runTemporaryDirectory(base, session), `${session} is opened with its own directory`);
  assert.equal(createdWith(herdr.calls)[0][BASE_ENV], runTemporaryDirectory(base, session), "and its test runs make theirs in it: the sandbox lets it write nowhere else under the home");
  assert.equal(createdWith(herdr.calls)[0].A11Y_REVIEWER_SESSION ?? session, session, "beside the variables it always had");
}

/** A herdr that records its calls and opens `w1:p1` for a `workspace create`. */
function recordingHerdr() {
  const calls: string[][] = [];
  const run = async (commandArguments: string[]): Promise<string> => {
    calls.push(commandArguments);
    return commandArguments.includes("create") ? JSON.stringify({ result: { root_pane: { pane_id: "w1:p1" }, workspace: { workspace_id: "w1" } } }) : "{}";
  };
  return { calls, run };
}

test("A11-303: privateTmpEnv makes the session's directory under the base and names it, and says why it could not", () => {
  const base = temporaryDirectory("session-tmp-");
  assert.deepEqual(privateTemporaryEnvironment(undefined, "reviewer-7"), { env: {} }, "a board that gives sessions no base gives none");
  const own = { TMPDIR: join(base, "run-t-reviewer-7"), NODE_COMPILE_CACHE: join(base, "run-t-reviewer-7", "node-compile-cache") };
  assert.deepEqual(privateTemporaryEnvironment(base, "reviewer-7"), { env: own });
  assert.ok(existsSync(join(base, "run-t-reviewer-7")));
  assert.deepEqual(privateTemporaryEnvironment(base, "reviewer-7"), { env: own }, "a session started again under its label has its directory");
  writeFileSync(join(base, "a-file"), "");
  const refused = privateTemporaryEnvironment(join(base, "a-file"), "reviewer-7");
  assert.deepEqual(refused.env, {});
  assert.match(refused.refusal ?? "", /ENOTDIR/);
});

test("A11-303: openPane opens the pane with TMPDIR naming a directory it made for the label, and a TMPDIR the caller named is left as it is", async () => {
  const base = temporaryDirectory("session-tmp-");
  const herdr = recordingHerdr();
  assert.ok("pane" in await openPaneAsync(herdr.run, "reviewer-7", { env: { A: "1" }, cwd: "/work/tree", tmpBase: base }));
  assert.deepEqual(createdWith(herdr.calls), [{ ...BUS_OFF, A: "1", TMPDIR: join(base, "run-t-reviewer-7"), NODE_COMPILE_CACHE: join(base, "run-t-reviewer-7", "node-compile-cache") }], "HEY-320: and a compile cache of its own inside it");
  assert.deepEqual(readdirSync(base), ["run-t-reviewer-7"]);

  const named = recordingHerdr();
  await openPaneAsync(named.run, "NBF-1", { env: { TMPDIR: "/the/runs/own" }, cwd: undefined, tmpBase: base });
  assert.deepEqual(createdWith(named.calls), [{ ...BUS_OFF, TMPDIR: "/the/runs/own" }], "a ticket's run carries the one runEnvOf built, made before this");
  assert.deepEqual(readdirSync(base), ["run-t-reviewer-7"], "and no second directory is made for it");

  const bare = recordingHerdr();
  await openPaneAsync(bare.run, "reviewer-7", { env: { A: "1" }, cwd: undefined });
  assert.deepEqual(createdWith(bare.calls), [{ ...BUS_OFF, A: "1" }], "no base: no TMPDIR, as every caller that does not give one");
});

test("A11-303: a pane whose directory cannot be made is still opened, without a TMPDIR", async () => {
  const base = temporaryDirectory("session-tmp-");
  writeFileSync(join(base, "a-file"), "");
  const herdr = recordingHerdr();
  assert.ok("pane" in await openPaneAsync(herdr.run, "reviewer-7", { env: { A: "1" }, cwd: undefined, tmpBase: join(base, "a-file") }));
  assert.deepEqual(createdWith(herdr.calls), [{ ...BUS_OFF, A: "1" }]);
});

test("A11-303: a reviewer the gate starts has a TMPDIR under the board's base, in its own directory, inside or outside the org", async () => {
  await loadReviewerGate();
  const base = temporaryDirectory("session-tmp-");
  for (const [session, trust] of [["reviewer-2398", INSIDE], ["reviewer-2399", OUTSIDE]] as const) await assertReviewerOpensInOwnDirectory({ session, trust, base });
  const bare = recordingHerdr();
  await spawnReviewerAsync({ session: "reviewer-2400", cause: "draft-awaiting-verdict", causeKey: "reviewer-2400/draft-awaiting-verdict/pr-1/abc12345", trust: INSIDE }, [], { run: bare.run, cwd: temporaryDirectory("session-tmp-tree-") });
  assert.equal("TMPDIR" in createdWith(bare.calls)[0], false, "a caller that gives no base starts it as it was");
});

const OWNER = REPO.split("/", 1)[0];

const listWorkspaces = (commandArguments: string[]) => (commandArguments.includes("workspace") && commandArguments.includes("list") ? JSON.stringify({ result: { workspaces: [] } }) : "{}");

/**
 * The atomic reviewer's port over a board that names `tmpBase`, recording the options its spawn is called with.
 * @param temporaryBase the base the reviewer's temporary directory is made under, when there is one
 */
function reviewerPort(temporaryBase: string | undefined) {
  const spawned: SpawnRecord[] = [];
  const codeHost = createFakeCodeHost("worker-bot");
  codeHost.seedPull(`${OWNER}/plugin`, 7, { head: "h1", state: "open", trust: "inside", settled: true, reviews: [] });
  const entries: ReviewClaimEntry[] = [];
  const host = { ...codeHost, readReviewClaims: async () => ({ entries }), writeReviewClaim: async ({ description }: Pick<ReviewClaimEntry, "description">) => { entries.push({ id: entries.length + 1, description, created: Date.now() }); return null; } };
  const helpers = reviewingHelpers({ session: "tickets", run: listWorkspaces, runAsync: async (commandArguments) => listWorkspaces(commandArguments), codeHost: () => host, clones: { plugin: "/repos/plugin" }, instance: "work", heads: new Map(), ...(temporaryBase !== undefined && { tmpBase: temporaryBase }) });
  const port = atomicReviewerPort(helpers, { mint: async () => null, exists: () => false, checkout: async () => ({ path: "/work/pr-7", head: "h1" }), reviewDiff: answeredReviewDiff().reviewDiff, removeCheckout: async () => null,
    spawn: async (order, _agents, options) => { spawned.push({ ...(options.tmpBase !== undefined && { tmpBase: options.tmpBase }), ...(options.env !== undefined && { env: options.env }) }); return { label: order.session, workspace: "w1", profile: { kind: "codex", model: "m", effort: "e" } }; } });
  return { port, spawned };
}

test("A11-303: the reviewer the board's atomic plugin starts is given the board's base, and a board that names none gives it none", async () => {
  await loadReviewerGate();
  const given = reviewerPort("/base");
  assert.ok("label" in await given.port.start({ pr: `https://github.com/${OWNER}/plugin/pull/7`, head: "h1" }));
  assert.equal(given.spawned[0].tmpBase, "/base");
  assert.equal("TMPDIR" in (given.spawned[0].env ?? {}), false, "the base is a spawn option and not an environment: the door runs with the reviewer's environment too, when the directory may be gone");
  const none = reviewerPort(undefined);
  await none.port.start({ pr: `https://github.com/${OWNER}/plugin/pull/7`, head: "h1" });
  assert.equal(none.spawned[0].tmpBase, undefined);
});

test("A11-303: a new-ticket run (the writer) is opened with a TMPDIR of its own under the pool's base", async () => {
  const base = temporaryDirectory("session-tmp-");
  const made = poolFixture({ keys: [], tickets: { writer: { run: "Run the a11ign:create-ticket skill for this request: {request}, in {dir}." } }, privateTmpBase: base });
  made.store.set(queueWriter(made.store.get(), { id: "w1", request: "Show the requests a person made", mode: "quick", placement: "manual", form: { repo: "nbl-ui-netbox" } }, 0));
  await made.pool.tick();
  const label = herdrName("writer-w1");
  assert.deepEqual(createdWith(made.herdr.calls).map((environment) => environment.TMPDIR), [runTemporaryDirectory(base, label)]);
  assert.ok(existsSync(runTemporaryDirectory(base, label)));
});

test("A11-303: a publish run is opened with a TMPDIR of its own under the pool's base", async () => {
  const base = temporaryDirectory("session-tmp-");
  const made = poolFixture({ keys: [], tickets: { publish: { run: "Run the post-pr-to-slack skill on these pull requests, all in one go: {prs}. Then write {dir}/published.json", connectors: ["^mcp__chat__send"] } }, privateTmpBase: base });
  made.store.set({ ...made.store.get(), publish: { id: "p1", keys: [], prs: [], phase: "queued", queuedAt: 0 } });
  const pool = made.restart({ publisher: createFakePublisher({ connectors: ["^mcp__chat__send"] }) });
  await pool.tick();
  const label = herdrName("publish-p1");
  assert.deepEqual(createdWith(made.herdr.calls).map((environment) => environment.TMPDIR), [runTemporaryDirectory(base, label)]);
  assert.ok(existsSync(runTemporaryDirectory(base, label)));
});

test("A11-303: the board's instance and the on-demand review command give their sessions the private base, and the instance names /tmp for the legacy sweep", () => {
  assert.match(moduleSource("ticket-mode/server.ts"), /reviewingBeforeActivation\(\{[^}]*tmpBase: privateBase\(\), memoryFolders \}\)/, "the instance's reviewers are started under the private base");
  assert.match(moduleSource("ticket-mode/server.ts"), /privateTmpBase: privateBase\(\), legacyTmp: \{ root: LEGACY_TMP_ROOT \}/, "and its pool makes its runs' directories there and sweeps /tmp");
  assert.match(moduleSource("ticket-mode/review-command.ts"), /reviewingBeforeActivation\(\{[^}]*tmpBase: privateBase\(\), memoryFolders \}\)/, "a reviewer started by `ticket:review` is started under it too");
});

test("HEY-294: a session bus the caller names is left as it is", async () => {
  const herdr = recordingHerdr();
  await openPaneAsync(herdr.run, "reviewer-7", { env: { DBUS_SESSION_BUS_ADDRESS: "unix:path=/own" }, cwd: undefined });
  assert.deepEqual(createdWith(herdr.calls), [{ DBUS_SESSION_BUS_ADDRESS: "unix:path=/own" }]);
});

test("a reviewer the board starts, which is the async start, has its test runs in its own directory too", async () => {
  const base = temporaryDirectory("session-tmp-");
  const herdr = recordingHerdr();
  await spawnReviewerAsync({ session: "reviewer-7", cause: "draft-awaiting-verdict", causeKey: "reviewer-7/draft-awaiting-verdict/pr-1/abc12345", trust: INSIDE }, [],
    { run: herdr.run, cwd: temporaryDirectory("session-tmp-tree-"), tmpBase: base });
  const [pane] = createdWith(herdr.calls);
  assert.deepEqual([pane.TMPDIR, pane[BASE_ENV]], [runTemporaryDirectory(base, "reviewer-7"), runTemporaryDirectory(base, "reviewer-7")]);
});

test("HEY-487: a pane is given its memory folder beside its TMPDIR, keeps the NODE_OPTIONS it had, and starts without one that cannot be made", async () => {
  const base = temporaryDirectory("session-tmp-");
  const memory = { base: temporaryDirectory("session-memory-"), preload: "/state/preload.cjs" };
  const herdr = recordingHerdr();
  await openPaneAsync(herdr.run, "reviewer-7", { env: { NODE_OPTIONS: "--inspect" }, tmpBase: base, memory });
  const environment = createdWith(herdr.calls)[0];
  assert.equal(environment.ATOMAUT_MEMORY_FOLDER, join(memory.base, "run-t-reviewer-7"));
  assert.equal(environment.ATOMAUT_SESSION_TMPDIR, join(base, "run-t-reviewer-7"));
  assert.equal(environment.NODE_OPTIONS, "--inspect --require=/state/preload.cjs");
  assert.ok(existsSync(environment.ATOMAUT_MEMORY_FOLDER));
  const boards = process.env.NODE_OPTIONS;
  process.env.NODE_OPTIONS = "--stack-trace-limit=20";
  await openPaneAsync(herdr.run, "reviewer-9", { env: {}, tmpBase: base, memory });
  if (boards === undefined) delete process.env.NODE_OPTIONS;
  else process.env.NODE_OPTIONS = boards;
  assert.equal(createdWith(herdr.calls)[1].NODE_OPTIONS, "--stack-trace-limit=20 --require=/state/preload.cjs");
  const blocked = join(temporaryDirectory("session-memory-"), "a-file");
  writeFileSync(blocked, "");
  const without = privateTemporaryEnvironment(base, "reviewer-8", { place: { ...memory, base: blocked }, nodeOptions: undefined });
  assert.equal(without.env.TMPDIR, join(base, "run-t-reviewer-8"));
  assert.equal("ATOMAUT_MEMORY_FOLDER" in without.env, false);
  assert.match(without.memoryRefusal ?? "", /^[^\n]*(EEXIST|ENOTDIR|not this user's)[^\n]*$/);
  const link = join(temporaryDirectory("session-memory-"), "a-link");
  symlinkSync(temporaryDirectory("session-memory-"), link);
  assert.match(makeMemoryFolder(link, "run-t-x") ?? "", /is not this user's directory/);
});
