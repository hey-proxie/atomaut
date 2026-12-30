/**
 * The start and the end of a reviewer: what each step answers, and the programs it calls.
 *
 * The checkout and its dependency step have a second, synchronous form, for a prompt typed to a live reviewer (`prompt-session/reviewer-repoint/`). The two are held to the same calls and answers here, each in a world of its own
 * (a fresh recording runner, a fresh directory), since a step changes the world it runs in.
 */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { afterEach, test } from "node:test";

import { compareCodeUnits } from "../../lib/code-unit-order.ts";
import { present } from "../../lib/present.ts";
import { answeringPrograms } from "../../lib/stand-ins/stand-in-programs.test.support.ts";
import type { Asked, StandIn } from "../../lib/stand-ins/stand-in-programs.test.support.types.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { prepareReviewCheckout } from "../../prompt-session/reviewer-repoint/checkout.ts";
import { linkKeyedDependencies } from "../../prompt-session/reviewer-repoint/tree-dependencies.ts";
import { INSIDE, OUTSIDE, type ReviewTrust } from "../../review/review-trust.ts";
import { runTemporaryName } from "../../test-host/session-temporary.ts";
import type { TreeInstallAsync } from "./review-tree/review-install.types.ts";
import { APP_TOKEN_SCRIPT } from "./reviewer-environment.ts";
import type { CloseCase, DoorFailure, HerdrAnswer, RemovalCase, SpawnCase, UncommittedCase } from "./reviewer-start-async.test.types.ts";
import { spawnReviewerAsync } from "./reviewer-start-async.ts";
import type { Cleanup, FormRun, GitWorldOptions, InstallHook, KeyedInstallCase, LinkingResult, MintResult, MintRun, MintSettings, Outcome, RecordedAnswer, RecordedLine, ScopePane } from "./reviewer-start-async.types.ts";
import { prepareReviewCheckoutAsync } from "./reviewer-start-async/checkout.ts";
import { runDoorAsync } from "./reviewer-start-async/real-programs.ts";
import { removeReviewCheckoutAsync, uncommittedPathsOfAsync } from "./reviewer-start-async/removal.ts";
import { ensureReviewerTokenAsync } from "./reviewer-start-async/token.ts";
import { linkKeyedDependenciesAsync } from "./reviewer-start-async/tree-dependencies.ts";
import { didCloseReviewerAsync } from "./reviewer-workspaces.ts";

const HEAD_SHA = "abc12345abc12345";

const cleanups: Cleanup[] = [];
afterEach(() => { while (cleanups.length > 0) cleanups.pop()?.(); });

/** The herdr calls of an async start of `order` on a host with memory folders: the pane's environment and the agent's arguments. */
async function startWithMemory(order: Partial<Parameters<typeof spawnReviewerAsync>[0]>) {
  const herdr = herdrRecording(herdrFor("{}"));
  const place = { base: temporaryDirectory("reviewer-memory-"), preload: "/state/preloads/memory-folder-1.cjs" };
  const answer = await spawnReviewerAsync({ ...ORDER, ...order }, [], { run: herdr.later, cwd: temporaryDirectory("reviewer-memory-tree-"), tmpBase: temporaryDirectory("reviewer-memory-tmp-"), memoryFolders: place });
  assert.ok("label" in answer, JSON.stringify(answer));
  const create = present(herdr.calls.find((arguments_) => arguments_.includes("create")), "the herdr create call of the reviewer");
  const start = present(herdr.calls.find((arguments_) => arguments_.includes("start")), "the herdr start call of the reviewer");
  return { create, start, folder: join(place.base, runTemporaryName(ORDER.session)), place };
}

/**
 * A recording runner under `herdr`'s one-argument shape.
 * @param answer what herdr answers to the arguments of one call
 */
function herdrRecording(answer: HerdrAnswer) {
  const calls: string[][] = [];
  const step = (arguments_: string[]): string => { calls.push(arguments_); return answer(arguments_); };
  return { calls, later: async (arguments_: string[]) => step(arguments_) };
}

/**
 * What a form answered, or the error it threw, so a refusal by throwing is compared too.
 * @param run the form to run
 */
async function outcome<T>(run: FormRun<T>): Promise<Outcome<T>> {
  try { return { answer: await run() }; } catch (error) { return { threw: String((error as Error).message) }; }
}

/**
 * A git world over a set of paths that exist: `worktree add` and `checkout` make the tree, `worktree remove` removes it (or does not, with `keeps`), and `fail` names a call that throws.
 * @param given the world's settings
 * @param given.present whether the tree is there at the start
 * @param given.at the head the tree is at, which is the head unless it says otherwise
 * @param given.keeps whether a `worktree remove` leaves the tree in place
 * @param given.status what `git status` prints for the tree
 * @param given.fail a git call that throws, named by a fragment of its arguments
 */
function gitWorld({ present = false, at = HEAD_SHA, keeps = false, status = "", fail }: GitWorldOptions = {}) {
  let exists = present;
  const records: object[] = [];
  const world = recording((arguments_) => {
    const call = arguments_.filter((argument) => argument !== "-C").join(" ");
    if (fail !== undefined && call.includes(fail)) throw new Error(`git refused: ${fail}`);
    if (call.includes("rev-parse --verify")) return `${HEAD_SHA}\n`;
    if (call.includes("rev-parse HEAD")) return `${at}\n`;
    if (call.includes("worktree add") || call.includes("checkout --quiet")) exists = true;
    if (call.includes("worktree remove")) exists = keeps;
    if (call.includes("status --porcelain")) return status;
    return "";
  });
  return { ...world, exists: () => exists, records, record: (line: object) => { records.push(line); } };
}

/** A fake world for a program: `calls` are the argument lists it was given, in order, and `answer` is what each call gets (a string, or an error to throw). */
function recording(answer: RecordedAnswer) {
  const calls: string[][] = [];
  const step = (arguments_: string[]): string => { calls.push(arguments_); return answer(arguments_, calls); };
  return { calls, sync: (_command: string, arguments_: string[]) => step(arguments_), later: async (_command: string, arguments_: string[]) => step(arguments_) };
}

const COMMON = { pr: 12, session: "reviewer-12", root: "/reviews", repoRoot: "/repo" };

const CHECKOUT_CASES: [string, () => ReturnType<typeof gitWorld>, Record<string, unknown>][] = [
  ["a first tree", () => gitWorld(), {}],
  ["a tree that is there and is re-pointed", () => gitWorld({ present: true }), {}],
  ["a tree that is at another head", () => gitWorld({ at: "def67890def67890" }), {}],
  ["a git that refuses to fetch", () => gitWorld({ fail: "fetch" }), {}],
  ["a git that refuses the worktree", () => gitWorld({ fail: "worktree add" }), {}],
  ["an outside pull request, which is linked nothing", () => gitWorld(), { trust: OUTSIDE }],
  ["a dependency step that refuses", () => gitWorld(), { link: () => "node_modules is missing" }],
  ["a dependency step that gives a note", () => gitWorld(), { link: () => ({ note: "started without packages" }) }],
  ["a dependency step that links", () => gitWorld(), { link: () => null }],
];

for (const [name, make, extra] of CHECKOUT_CASES) {
  test(`prepareReviewCheckoutAsync answers as prepareReviewCheckout does for ${name}, with the same git calls`, async () => {
    const sync = make();
    const later = make();
    const expected = await outcome(() => prepareReviewCheckout({ ...COMMON, ...extra, git: sync.sync, exists: sync.exists }));
    const actual = await outcome(() => prepareReviewCheckoutAsync({ ...COMMON, ...extra, git: later.later, exists: later.exists }));
    assert.deepEqual(actual, expected);
    assert.deepEqual(later.calls, sync.calls);
    assert.ok(sync.calls.length > 0);
  });
}

const TREE = "/reviews/reviewer-12";
const WORKTREE_REMOVE = `-C /repo worktree remove --force ${TREE}`;
const DROP_REFS = ["-C /repo update-ref -d refs/review/pr-12", "-C /repo update-ref -d refs/review/pr-12-base"];

const REMOVE_CASES: RemovalCase[] = [
  { name: "a tree that is there", world: { present: true }, answer: null, calls: [WORKTREE_REMOVE, ...DROP_REFS], ledger: [{ event: "removing" }, { event: "removed" }] },
  { name: "a tree that is already gone", world: {}, answer: null, calls: DROP_REFS, ledger: [] },
  { name: "a tree that is still there after the remove", world: { present: true, keeps: true }, answer: `${TREE} is still there after \`git worktree remove\``, calls: [WORKTREE_REMOVE], ledger: [{ event: "removing" }, { event: "removed" }] },
  { name: "a git that refuses the remove", world: { present: true, fail: "worktree remove" }, answer: `could not remove ${TREE} (git refused: worktree remove)`, calls: [WORKTREE_REMOVE], ledger: [{ event: "removing" }, { event: "failed", detail: "git refused: worktree remove" }] },
  { name: "a git that refuses to drop the ref", world: { fail: "update-ref" }, answer: `could not remove ${TREE} (git refused: update-ref)`, calls: DROP_REFS.slice(0, 1), ledger: [] },
];

for (const { name, world, answer, calls, ledger } of REMOVE_CASES) {
  test(`removeReviewCheckoutAsync gives its answer, its git calls and its ledger lines for ${name}`, async () => {
    const made = gitWorld(world);
    assert.equal(await removeReviewCheckoutAsync({ ...COMMON, key: "", git: made.later, exists: made.exists, record: made.record as never }), answer);
    assert.deepEqual(made.calls.map((arguments_) => arguments_.join(" ")), calls);
    assert.deepEqual(made.records, ledger.map((line) => ({ path: TREE, caller: "removeReviewCheckout", reason: "the reviewer instance reviewer-12 ended (#2401)", ...line })));
  });
}

test("A11-375: removing a review checkout drops the pull request's head ref and then its base ref, so a retired seat leaves no ref behind", async () => {
  const world = gitWorld({ present: true });
  assert.equal(await removeReviewCheckoutAsync({ ...COMMON, key: "plugin", git: world.later, exists: world.exists, record: world.record as never }), null);
  assert.deepEqual(world.calls.filter((arguments_) => arguments_.includes("update-ref")), [["-C", "/repo", "update-ref", "-d", "refs/review/plugin/pr-12"], ["-C", "/repo", "update-ref", "-d", "refs/review/plugin/pr-12-base"]]);
});

test("removeReviewCheckoutAsync writes `removing` before the remove and `failed` after a remove that git refused", async () => {
  const world = gitWorld({ present: true, fail: "worktree remove" });
  const lines: string[] = [];
  const git = async (command: string, arguments_: string[]) => { lines.push(`git ${arguments_.join(" ")}`); return world.later(command, arguments_); };
  const answer = await removeReviewCheckoutAsync({ ...COMMON, git, exists: world.exists, record: ((line: RecordedLine) => { lines.push(line.event); }) as never });
  assert.match(String(answer), /could not remove \/reviews\/reviewer-12/);
  assert.deepEqual(lines.map((line) => line.split(" ", 1)[0] === "git" ? "git" : line), ["removing", "git", "failed"]);
});

const UNCOMMITTED_CASES: UncommittedCase[] = [
  { name: "a clean tree", world: { status: "" }, expected: { answer: [] } },
  { name: "a tree with changes", world: { status: " M a.ts\n?? b.ts\n" }, expected: { answer: ["a.ts", "b.ts"] } },
  { name: "a git that cannot read the tree", world: { fail: "status" }, expected: { threw: "git refused: status" } },
];

for (const { name, world, expected } of UNCOMMITTED_CASES) {
  test(`uncommittedPathsOfAsync gives the changed paths, or git's error, for ${name}`, async () => {
    const made = gitWorld(world);
    assert.deepEqual(await outcome(() => uncommittedPathsOfAsync(TREE, made.later)), expected);
    assert.deepEqual(made.calls, [["-C", TREE, "status", "--porcelain"]]);
  });
}

const ORDER = { session: "reviewer-12", cause: "draft-awaiting-verdict", causeKey: "reviewer-12/draft-awaiting-verdict/pr-12/abc12345", trust: INSIDE };

const WORKSPACE = JSON.stringify({ result: { workspace: { workspace_id: "w9" }, root_pane: { pane_id: "w9:p1" } } });

/**
 * A herdr that opens a pane, and starts or refuses the agent.
 * @param starts what the start answers, or the error it throws
 */
const herdrFor = (starts: string | Error) => (arguments_: string[]): string => {
  if (arguments_.includes("create")) return WORKSPACE;
  if (arguments_.includes("start")) { if (Error.isError(starts)) throw starts; return starts; }
  return "{}";
};

/** The options every reviewer's pane is opened with: those of this process, which the pane inherits, then the review's heap. */
const PANE_NODE_OPTIONS = [process.env.NODE_OPTIONS, "--max-old-space-size=5120"].filter(Boolean).join(" ");

/** The herdr call that opens the pane of a reviewer in `tree`. By its `trust`, an inside reviewer's names its account and its token, and an outside one's names neither. */
const createCall = (tree: string, trust: ReviewTrust = INSIDE): string[] => ["--session", "org", "workspace", "create", "--label", "reviewer-12", "--no-focus", "--cwd", tree, "--env", "DBUS_SESSION_BUS_ADDRESS=disabled:", "--env", `NODE_OPTIONS=${PANE_NODE_OPTIONS}`,
  ...(trust === OUTSIDE ? [] : ["--env", "GH_CONFIG_DIR=/home/agent/reviewer/gh", "--env", "ATOMAUT_GH_ROLE=reviewer"]), "--env", "A11Y_REVIEWER_SESSION=reviewer-12",
  ...(trust === OUTSIDE ? [] : ["--env", `npm_config_cache=${tree}/node_modules/.cache/npm`, "--env", `A11Y_APP_TOKEN_DIR=${tree}/node_modules/.cache/app-tokens`])];

/** The herdr call that starts the reviewer's agent in the pane, in `sandbox`. */
const startCall = (sandbox: string): string[] => ["--session", "org", "agent", "start", "reviewer-12", "--kind", "codex", "--pane", "w9:p1", "--", "-m", "gpt-5.6-luna", "-c", 'model_reasoning_effort="medium"', "-c", 'approval_policy="never"', "-c", `sandbox_mode="${sandbox}"`];

const CLOSE_CALL = ["--session", "org", "workspace", "close", "w9"];
const STARTED = { label: "reviewer-12", workspace: "w9", kind: "codex", model: "gpt-5.6-luna", effort: "medium" };

const SPAWN_CASES: SpawnCase[] = [
  { name: "an inside reviewer", herdr: herdrFor("{}"), answer: STARTED, calls: (tree) => [createCall(tree), startCall("workspace-write")] },
  { name: "an order that does not say whether its pull request is inside", herdr: herdrFor("{}"), order: { trust: undefined }, answer: 'no reviewer spawn for "reviewer-12": the order does not say whether its pull request is inside the org', calls: () => [] },
  { name: "an outside reviewer", herdr: herdrFor("{}"), order: { trust: OUTSIDE }, answer: STARTED, calls: (tree) => [createCall(tree, OUTSIDE), startCall("read-only")] },
  { name: "a token that could not be minted", herdr: herdrFor("{}"), token: "the app key is unreadable", answer: 'no reviewer spawn for "reviewer-12": the app key is unreadable', calls: () => [] },
  { name: "herdr refusing to open a pane", herdr: () => { throw new Error("no room"); }, answer: 'herdr could not open a pane for "reviewer-12" (no room)', calls: (tree) => [createCall(tree)] },
  { name: "herdr refusing to start the agent, which closes the workspace", herdr: herdrFor(new Error("agent_not_ready: blocked during startup")),
    answer: 'herdr refused to start "reviewer-12" (agent_not_ready: blocked during startup) -- the workspace it opened (w9) was closed', calls: (tree) => [createCall(tree), startCall("workspace-write"), CLOSE_CALL] },
  { name: "herdr refusing to start the agent and the close", herdr: (arguments_) => { if (arguments_.includes("close")) throw new Error("busy"); return herdrFor(new Error("no"))(arguments_); },
    answer: 'herdr refused to start "reviewer-12" (no) -- AND the workspace it opened (w9) could NOT be closed (busy): close it by hand, or that role reads `unknown` to every tick and is never woken again', calls: (tree) => [createCall(tree), startCall("workspace-write"), CLOSE_CALL] },
  { name: "a reviewer that is already listed", herdr: herdrFor("{}"), agents: [{ label: "reviewer-12", status: "working" }], answer: 'no reviewer spawn: a workspace labelled "reviewer-12" already exists', calls: () => [] },
];

for (const { name, herdr, agents = [], order = {}, token = null, answer, calls } of SPAWN_CASES) {
  test(`spawnReviewerAsync gives its answer and its herdr calls, in order, for ${name}`, async () => {
    const recorded = herdrRecording(herdr);
    const tree = temporaryDirectory("spawn-async-tree-");
    const spawned = await spawnReviewerAsync({ ...ORDER, ...order }, agents, { run: recorded.later, cwd: tree, token: async () => token });
    assert.deepEqual("refusal" in spawned ? spawned.refusal : { label: spawned.label, workspace: spawned.workspace, kind: spawned.profile.kind, model: spawned.profile.model, effort: spawned.profile.effort }, answer);
    assert.deepEqual(recorded.calls, calls(tree));
  });
}

/** The path the tests give as the mint script; nothing is there, since the start of it is answered in process. */
const MINT_SCRIPT = "/mint/app-token.ts";

/**
 * A mint answered in process: node, started on {@link MINT_SCRIPT} for the reviewer, does what `mint` does with the environment it was given.
 * @param mint what the script does with its environment, and how it ends
 */
const mintAnswering = (mint: MintRun): StandIn => (asked) => (isMintStart(asked) ? mint(asked.env) : undefined);

const isMintStart = ({ file, args: commandArguments }: Asked): boolean => commandArguments.join(" ") === `${MINT_SCRIPT} reviewer` && file === basename(process.execPath);

/** The mint that succeeds: the token is written into the directory its `environment` names (`A11Y_APP_TOKEN_DIR`). */
const writesToken: MintRun = (environment) => {
  writeFileSync(join(present(environment.A11Y_APP_TOKEN_DIR, "the token directory the mint environment names"), "reviewer.token"), "9999999999 ghs_token\n");
  return {};
};

const APP = { appId: "123", keyPath: "/keys/app.pem", installationId: "456" };

async function mintResultOf({ mint, cacheIsFile }: MintSettings): Promise<MintResult> {
  const tree = temporaryDirectory("mint-tree-");
  if (cacheIsFile) makeTokenCacheAFile(tree);
  const answer = await answeringPrograms(mintAnswering(mint), () => ensureReviewerTokenAsync(tree, APP, { script: MINT_SCRIPT }));
  const directory = join(tree, "node_modules", ".cache", "app-tokens");
  const read = (file: string) => { try { return readFileSync(join(directory, file), "utf8"); } catch { return null; } };
  return { answer: answer === null ? null : answer.replaceAll(tree, "<tree>"), token: read("reviewer.token") };
}

function makeTokenCacheAFile(tree: string): void {
  mkdirSync(join(tree, "node_modules", ".cache"), { recursive: true });
  writeFileSync(join(tree, "node_modules", ".cache", "app-tokens"), "not a directory");
}

/** The names of the variables the mint is given, which mints a token. */
async function mintEnvironment(): Promise<string[]> {
  const names: string[] = [];
  const records: MintRun = (environment) => {
    names.push(...Object.keys(environment).toSorted(compareCodeUnits));
    return writesToken(environment);
  };
  assert.equal(await answeringPrograms(mintAnswering(records), () => ensureReviewerTokenAsync(temporaryDirectory("mint-env-tree-"), APP, { script: MINT_SCRIPT })), null);
  return names;
}

const NOT_MINTED = "the reviewer's app token could not be minted";
const NOT_REFRESHED = "the reviewer's token cache at <tree>/node_modules/.cache/app-tokens could not be refreshed";

const MINT_CASES: [string, MintSettings, RegExp | null, string | null][] = [
  ["a mint that writes the token", { mint: writesToken, cacheIsFile: false }, null, "9999999999 ghs_token\n"],
  ["a mint that exits non-zero with a reason", { mint: () => ({ status: 1, stderr: "the key is expired\n" }), cacheIsFile: false }, new RegExp(`^${NOT_MINTED}: the key is expired$`), null],
  ["a mint that exits non-zero with no reason", { mint: () => ({ status: 2 }), cacheIsFile: false }, new RegExp(`^${NOT_MINTED}: no reason was given$`), null],
  ["a mint that writes no token", { mint: () => ({}), cacheIsFile: false }, new RegExp(`^${NOT_REFRESHED}: ENOENT: no such file or directory, rename`), null],
  ["a token cache that is a file", { mint: writesToken, cacheIsFile: true }, new RegExp(`^${NOT_REFRESHED}: EEXIST: file already exists, mkdir`), null],
];

for (const [name, settings, reason, token] of MINT_CASES) {
  test(`ensureReviewerTokenAsync gives its answer, and leaves the token or none, for ${name}`, async () => {
    const result = await mintResultOf(settings);
    if (reason === null) assert.equal(result.answer, null);
    else assert.match(String(result.answer), reason);
    assert.equal(result.token, token);
  });
}

test("the mint is given a PATH and the app's identity and nothing else of this process's environment", async () => {
  process.env.A11Y_SECRET_OF_THE_BOARD = "do not pass";
  cleanups.push(() => { delete process.env.A11Y_SECRET_OF_THE_BOARD; });
  assert.deepEqual(await mintEnvironment(), ["A11Y_APP_ID", "A11Y_APP_INSTALLATION_ID", "A11Y_APP_KEY_PATH", "A11Y_APP_TOKEN_DIR", "PATH"]);
});

test("ensureReviewerTokenAsync mints nothing for a reviewer with no app, and nothing for a token that is good", async () => {
  const tree = temporaryDirectory("mint-none-");
  assert.equal(await ensureReviewerTokenAsync(tree, null), null);
  const directory = join(tree, "node_modules", ".cache", "app-tokens");
  mkdirSync(directory, { recursive: true });
  writeFileSync(join(directory, "reviewer.token"), "9999999999 ghs_kept\n");
  assert.equal(await ensureReviewerTokenAsync(tree, APP, { script: join(tree, "never-run.mjs") }), null);
  assert.equal(readFileSync(join(directory, "reviewer.token"), "utf8"), "9999999999 ghs_kept\n");
});

async function linkingResultOf(form: "sync" | "async", { declared, held, manifest, installs }: KeyedInstallCase): Promise<LinkingResult> {
  const world = keyedWorld(declared, held, manifest);
  const calls: string[][] = [];
  const install = ({ cwd, args }: Parameters<TreeInstallAsync>[0]) => {
    calls.push([cwd.replace(world.root, "<root>"), ...args]);
    installs(cwd);
  };
  const where = { path: world.tree, repoRoot: world.clone, fs: await import("node:fs") };
  const answer = form === "sync" ? linkKeyedDependencies({ ...where, install }) : await linkKeyedDependenciesAsync({ ...where, install: async (run) => install(run) });
  return { answer: JSON.parse(JSON.stringify(answer ?? null).replaceAll(world.root, "<root>")), installs: calls };
}

/**
 * A tree and a clone on disk: the tree declares `declared`, the clone holds `held`.
 * @param declared the packages the tree's manifest declares
 * @param held the packages the clone holds
 * @param manifest the tree's package.json text, when it is not written from `declared`
 */
function keyedWorld(declared: string[], held: string[], manifest?: string) {
  const root = temporaryDirectory("keyed-");
  const tree = join(root, "tree");
  const clone = join(root, "clone");
  mkdirSync(tree, { recursive: true });
  mkdirSync(join(clone, "node_modules"), { recursive: true });
  const devDependencies = Object.fromEntries(declared.map((name) => [name, "1.0.0"]));
  writeFileSync(join(tree, "package.json"), manifest ?? JSON.stringify({ devDependencies }));
  for (const name of held) mkdirSync(join(clone, "node_modules", name), { recursive: true });
  return { root, tree, clone };
}

const INSTALL_CASES: [string, string[], string[], string | undefined, InstallHook][] = [
  ["a clone that holds every declared package", ["left-pad"], ["left-pad"], undefined, () => { throw new Error("not asked"); }],
  ["a manifest that cannot be read", [], [], "{ not json", () => { throw new Error("not asked"); }],
  ["an install that supplies the package", ["left-pad"], [], undefined, (cwd) => mkdirSync(join(cwd, "node_modules", "left-pad"), { recursive: true })],
  ["an install that finishes without the package", ["left-pad"], [], undefined, () => undefined],
  ["an install that fails", ["left-pad"], [], undefined, () => { throw Object.assign(new Error("Command failed: pnpm"), { stderr: "ERR_PNPM_OFFLINE\n", stdout: "" }); }],
  ["an install that fails only for a package no registry holds", ["@a11ign/control"], [], undefined, () => { throw Object.assign(new Error("Command failed: pnpm"), { stdout: "ERR_PNPM_FETCH_404  GET https://registry.npmjs.org/@a11ign%2Fcontrol: Not Found - 404", stderr: "" }); }],
];

for (const [name, declared, held, manifest, installs] of INSTALL_CASES) {
  test(`linkKeyedDependenciesAsync answers as linkKeyedDependencies does for ${name}, with the same install call`, async () => {
    const results = await Array.fromAsync(["sync", "async"] as const, (form) => linkingResultOf(form, { declared, held, manifest, installs }));
    assert.deepEqual(results[1], results[0]);
  });
}

const LISTING = (...labels: string[]) => JSON.stringify({ result: { workspaces: labels.map((label, i) => ({ label, workspace_id: `w${i}` })) } });

const LIST_CALL = "--session org workspace list";
const NONE_LISTED = 'reviewer teardown: "reviewer-12" is finished but no workspace is listed under its label -- left running.';
const notClosed = (id: string) => `reviewer teardown: "reviewer-12" (${id}) could not be closed (busy) -- retried next tick.`;
const closeCall = (id: string) => `--session org workspace close ${id}`;

const CLOSE_CASES: CloseCase[] = [
  { name: "one workspace", herdr: () => LISTING("reviewer-12"), closed: true, calls: [LIST_CALL, closeCall("w0")], warned: [] },
  { name: "no workspace under the label", herdr: () => LISTING("worker-1"), closed: false, calls: [LIST_CALL], warned: [NONE_LISTED] },
  { name: "two workspaces under the label", herdr: () => LISTING("reviewer-12", "reviewer-12"), closed: true, calls: [LIST_CALL, closeCall("w0"), closeCall("w1")], warned: ['reviewer teardown: "reviewer-12" held 2 workspaces (w0, w1); 2 closed.'] },
  { name: "a workspace that will not close", herdr: (arguments_) => { if (arguments_.includes("close")) throw new Error("busy"); return LISTING("reviewer-12", "reviewer-12"); }, closed: false,
    calls: [LIST_CALL, closeCall("w0"), closeCall("w1")], warned: [notClosed("w0"), notClosed("w1"), 'reviewer teardown: "reviewer-12" held 2 workspaces (w0, w1); 0 closed.'] },
  { name: "herdr not answering", herdr: () => { throw new Error("no herdr"); }, closed: false, calls: [LIST_CALL], warned: [NONE_LISTED] },
];

for (const { name, herdr, closed, calls, warned } of CLOSE_CASES) {
  test(`didCloseReviewerAsync gives its answer, its calls and its warnings for ${name}`, async () => {
    const recorded = herdrRecording(herdr);
    const lines: string[] = [];
    assert.equal(await didCloseReviewerAsync("reviewer-12", { run: recorded.later, warn: (line) => { lines.push(line); } }), closed);
    assert.deepEqual(recorded.calls.map((arguments_) => arguments_.join(" ")), calls);
    assert.deepEqual(lines, warned);
  });
}

/** A door file, never started, and the stand-in that answers its start as a door exiting `code` with `message` on stderr, recording what each start was asked. */
function door(code: number, message: string) {
  const directory = temporaryDirectory("door-");
  const file = join(directory, "pr-review-verdict");
  writeFileSync(file, "");
  const asked: Asked[] = [];
  const answering: StandIn = (start) => {
    if (start.file !== basename(file)) return undefined;
    asked.push(start);
    return { status: code, stderr: `${message}\n` };
  };
  return { file, asked, answering };
}

test("runDoorAsync resolves for a door that posts, and runs it with a PATH, a HOME and the reviewer's environment only", async () => {
  const { file, asked, answering } = door(0, "posted");
  process.env.A11Y_SECRET_OF_THE_BOARD = "do not pass";
  cleanups.push(() => { delete process.env.A11Y_SECRET_OF_THE_BOARD; });
  await answeringPrograms(answering, () => runDoorAsync(file, ["12", "convinced", "/v.md"], { A11Y_REVIEWER_SESSION: "reviewer-12" }));
  assert.deepEqual(asked.map((start) => start.args), [["12", "convinced", "/v.md"]]);
  const environment = asked[0].env;
  assert.equal(environment.A11Y_REVIEWER_SESSION, "reviewer-12");
  assert.deepEqual(Object.keys(environment).toSorted(compareCodeUnits), ["A11Y_REVIEWER_SESSION", "HOME", "PATH"]);
});

test("runDoorAsync rejects with the door's exit status and stderr, which the port reads the reason from", async () => {
  const { file, answering } = door(5, "pr-review-verdict: NOT POSTED. the head moved");
  await answeringPrograms(answering, () => assert.rejects(runDoorAsync(file, ["12", "convinced", "/v.md"], {}), (error: DoorFailure) => error.status === 5 && /the head moved/.test(String(error.stderr))));
  assert.ok(existsSync(file));
});

/** A start whose `file` is `door` fails as that of a program that is not there; any other program is left unanswered. */
const cannotStart: StandIn = ({ file }) => (file === "door" ? { error: "ENOENT" } : undefined);

test("runDoorAsync rejects with the reason as the message and no stderr for a door that cannot start, which the verdict poster reads as it reads the synchronous error", async () => {
  await answeringPrograms(cannotStart, () => assert.rejects(runDoorAsync("/no/such/door", [], {}), (error: DoorFailure) => error.status === null && error.stderr === undefined && /ENOENT/.test(String(error.stderr ?? error.message))));
});

test("the mint script the reviewer's token steps run by default is the GitHub plugin's, at a path that exists", () => {
  assert.match(APP_TOKEN_SCRIPT, /\/plugins\/github\/app-token\.ts$/);
  assert.equal(existsSync(APP_TOKEN_SCRIPT), true);
});

test("HEY-487: an inside reviewer's pane gets its memory folder and the preload, and its Codex sandbox is let write the folder", async () => {
  const { create, start, folder, place } = await startWithMemory({});
  assert.ok(create.includes(`ATOMAUT_MEMORY_FOLDER=${folder}`), create.join(" "));
  assert.ok(create.some((argument) => argument.startsWith("NODE_OPTIONS=") && argument.includes(`--require=${place.preload}`)), create.join(" "));
  assert.equal(start[start.indexOf("--add-dir") + 1], folder, start.join(" "));
  assert.ok(existsSync(folder));
});

test("HEY-487: an outside reviewer gets no memory folder, since its sandbox writes nothing", async () => {
  const { create, start, folder } = await startWithMemory({ trust: OUTSIDE });
  assert.ok(create.every((argument) => !argument.startsWith("ATOMAUT_MEMORY_FOLDER=")), create.join(" "));
  assert.ok(!start.includes("--add-dir"), start.join(" "));
  assert.equal(existsSync(folder), false);
});

test("HEY-487: a reviewer whose memory folder could not be made is started without naming it to Codex", async () => {
  const herdr = herdrRecording(herdrFor("{}"));
  const notADirectory = join(temporaryDirectory("reviewer-memory-refused-"), "file");
  writeFileSync(notADirectory, "");
  await spawnReviewerAsync(ORDER, [], { run: herdr.later, cwd: temporaryDirectory("reviewer-memory-tree-"), tmpBase: temporaryDirectory("reviewer-memory-tmp-"), memoryFolders: { base: notADirectory, preload: "/p.cjs" } });
  assert.ok(!present(herdr.calls.find((arguments_) => arguments_.includes("start")), "the herdr start call of the reviewer").includes("--add-dir"));
});

/** The herdr calls of an async start whose pane `scopePane` is given to, with each scoping written into them as `scope <label> <pane>`. */
async function startScoped(scopePane?: ScopePane) {
  const herdr = herdrRecording(herdrFor("{}"));
  const scoping = scopePane && (async (label: string, pane: string) => { herdr.calls.push(["scope", label, pane]); await scopePane(label, pane); });
  const answer = await spawnReviewerAsync(ORDER, [], { run: herdr.later, cwd: temporaryDirectory("reviewer-scope-tree-"), ...(scoping && { scopePane: scoping }) });
  assert.ok("label" in answer, JSON.stringify(answer));
  return herdr.calls.map((arguments_) => (arguments_[0] === "scope" ? arguments_.join(" ") : ["create", "start"].find((word) => arguments_.includes(word)) ?? arguments_.join(" ")));
}

test("HEY-553: a reviewer's pane is scoped under its seat's label after the pane is opened and before its agent starts", async () => {
  assert.deepEqual(await startScoped(async () => {}), ["create", "scope reviewer-12 w9:p1", "start"]);
});

test("HEY-553: a start given no scopePane makes the calls it made before, and one whose scoping fails still starts the agent", async () => {
  assert.deepEqual(await startScoped(), ["create", "start"]);
  assert.deepEqual(await startScoped(async () => { throw new Error("no bus"); }), ["create", "scope reviewer-12 w9:p1", "start"]);
});
