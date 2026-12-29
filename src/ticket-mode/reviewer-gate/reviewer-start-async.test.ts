/**
 * Each form runs in a world of its own (a fresh recording runner, a fresh directory), since a step changes the world it runs in.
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
import { INSIDE, OUTSIDE } from "../../review/review-trust.ts";
import { ensureReviewerToken, linkKeyedDependencies, prepareReviewCheckout, removeReviewCheckout, spawnReviewer, uncommittedPathsOf } from "../../reviewer/reviewer-gate-sync.ts";
import { runTemporaryName } from "../../test-host/session-temporary.ts";
import type { TreeInstallAsync } from "./review-install.types.ts";
import { APP_TOKEN_SCRIPT } from "./reviewer-environment.ts";
import type { WorkspaceAgent } from "./reviewer-invocation.types.ts";
import type { DoorFailure } from "./reviewer-start-async.test.types.ts";
import { spawnReviewerAsync } from "./reviewer-start-async.ts";
import type { Cleanup, FormRun, GitWorldOptions, InstallHook, KeyedInstallCase, LinkingResult, MintResult, MintRun, MintSettings, Outcome, RecordedAnswer, RecordedLine, ScopePane, SpawnCaseOptions } from "./reviewer-start-async.types.ts";
import { prepareReviewCheckoutAsync } from "./reviewer-start-async/checkout.ts";
import { runDoorAsync } from "./reviewer-start-async/real-programs.ts";
import { removeReviewCheckoutAsync, uncommittedPathsOfAsync } from "./reviewer-start-async/removal.ts";
import { ensureReviewerTokenAsync } from "./reviewer-start-async/token.ts";
import { linkKeyedDependenciesAsync } from "./reviewer-start-async/tree-dependencies.ts";
import { closeReviewer, didCloseReviewerAsync } from "./reviewer-workspaces.ts";
import type { HerdrRun } from "./reviewer-workspaces.types.ts";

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
 * The same recording runner under `herdr`'s one-argument shape.
 * @param answer what herdr answers to the arguments of one call
 */
function herdrRecording(answer: HerdrRun) {
  const calls: string[][] = [];
  const step = (arguments_: string[]): string => { calls.push(arguments_); return answer(arguments_); };
  return { calls, sync: step, later: async (arguments_: string[]) => step(arguments_) };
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

const REMOVE_CASES: [string, () => ReturnType<typeof gitWorld>][] = [
  ["a tree that is there", () => gitWorld({ present: true })],
  ["a tree that is already gone", () => gitWorld()],
  ["a tree that is still there after the remove", () => gitWorld({ present: true, keeps: true })],
  ["a git that refuses the remove", () => gitWorld({ present: true, fail: "worktree remove" })],
  ["a git that refuses to drop the ref", () => gitWorld({ fail: "update-ref" })],
];

for (const [name, make] of REMOVE_CASES) {
  test(`removeReviewCheckoutAsync answers as removeReviewCheckout does for ${name}, with the same git calls and ledger lines`, async () => {
    const sync = make();
    const later = make();
    const expected = await outcome(() => removeReviewCheckout({ ...COMMON, key: "", git: sync.sync, exists: sync.exists, record: sync.record as never }));
    const actual = await outcome(() => removeReviewCheckoutAsync({ ...COMMON, key: "", git: later.later, exists: later.exists, record: later.record as never }));
    assert.deepEqual(actual, expected);
    assert.deepEqual(later.calls, sync.calls);
    assert.deepEqual(later.records, sync.records);
  });
}

test("A11-375: removing a review checkout drops the pull request's head ref and then its base ref, in both forms, so a retired seat leaves no ref behind", async () => {
  const sync = gitWorld({ present: true });
  const later = gitWorld({ present: true });
  assert.equal(removeReviewCheckout({ ...COMMON, key: "plugin", git: sync.sync, exists: sync.exists, record: sync.record as never }), null);
  assert.equal(await removeReviewCheckoutAsync({ ...COMMON, key: "plugin", git: later.later, exists: later.exists, record: later.record as never }), null);
  for (const calls of [sync.calls, later.calls]) {
    assert.deepEqual(calls.filter((arguments_) => arguments_.includes("update-ref")), [["-C", "/repo", "update-ref", "-d", "refs/review/plugin/pr-12"], ["-C", "/repo", "update-ref", "-d", "refs/review/plugin/pr-12-base"]]);
  }
});

test("removeReviewCheckoutAsync writes `removing` before the remove and `failed` after a remove that git refused", async () => {
  const world = gitWorld({ present: true, fail: "worktree remove" });
  const lines: string[] = [];
  const git = async (command: string, arguments_: string[]) => { lines.push(`git ${arguments_.join(" ")}`); return world.later(command, arguments_); };
  const answer = await removeReviewCheckoutAsync({ ...COMMON, git, exists: world.exists, record: ((line: RecordedLine) => { lines.push(line.event); }) as never });
  assert.match(String(answer), /could not remove \/reviews\/reviewer-12/);
  assert.deepEqual(lines.map((line) => line.split(" ", 1)[0] === "git" ? "git" : line), ["removing", "git", "failed"]);
});

for (const [name, make] of [["a clean tree", () => gitWorld({ status: "" })], ["a tree with changes", () => gitWorld({ status: " M a.ts\n?? b.ts\n" })], ["a git that cannot read the tree", () => gitWorld({ fail: "status" })]] as const) {
  test(`uncommittedPathsOfAsync answers as uncommittedPathsOf does for ${name}`, async () => {
    const sync = make();
    const later = make();
    const expected = await outcome(() => uncommittedPathsOf("/reviews/reviewer-12", sync.sync));
    const actual = await outcome(() => uncommittedPathsOfAsync("/reviews/reviewer-12", later.later));
    assert.deepEqual(actual, expected);
    assert.deepEqual(later.calls, sync.calls);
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

const SPAWN_CASES: [string, Record<string, unknown>, HerdrRun, SpawnCaseOptions][] = [
  ["an inside reviewer", {}, herdrFor("{}"), { token: null }],
  ["an order that does not say whether its pull request is inside", {}, herdrFor("{}"), { token: null, order: { trust: undefined } }],
  ["an outside reviewer", {}, herdrFor("{}"), { token: null, order: { trust: OUTSIDE } }],
  ["a token that could not be minted", {}, herdrFor("{}"), { token: "the app key is unreadable" }],
  ["herdr refusing to open a pane", {}, () => { throw new Error("no room"); }, { token: null }],
  ["herdr refusing to start the agent, which closes the workspace", {}, herdrFor(new Error("agent_not_ready: blocked during startup")), { token: null }],
  ["herdr refusing to start the agent and the close", {}, (arguments_) => { if (arguments_.includes("close")) throw new Error("busy"); return herdrFor(new Error("no"))(arguments_); }, { token: null }],
  ["a reviewer that is already listed", { agents: [{ label: "reviewer-12", status: "working" }] }, herdrFor("{}"), { token: null }],
];

for (const [name, extra, answer, { token, order = {} }] of SPAWN_CASES) {
  test(`spawnReviewerAsync answers as spawnReviewer does for ${name}, with the same herdr calls in the same order`, async () => {
    const sync = herdrRecording(answer);
    const later = herdrRecording(answer);
    const agents = (extra.agents ?? []) as WorkspaceAgent[];
    const tree = temporaryDirectory("spawn-async-tree-");
    const expected = await outcome(() => spawnReviewer({ ...ORDER, ...order }, agents, { run: sync.sync, cwd: tree, token: () => token }));
    const actual = await outcome(() => spawnReviewerAsync({ ...ORDER, ...order }, agents, { run: later.later, cwd: tree, token: async () => token }));
    assert.deepEqual(actual, expected);
    assert.deepEqual(later.calls, sync.calls);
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

async function mintResultOf(form: "sync" | "async", { mint, cacheIsFile }: MintSettings): Promise<MintResult> {
  const tree = temporaryDirectory("mint-tree-");
  if (cacheIsFile) makeTokenCacheAFile(tree);
  const options = { script: MINT_SCRIPT };
  const answer = await answeringPrograms(mintAnswering(mint), () => (form === "sync" ? ensureReviewerToken(tree, APP, options) : ensureReviewerTokenAsync(tree, APP, options)));
  const directory = join(tree, "node_modules", ".cache", "app-tokens");
  const read = (file: string) => { try { return readFileSync(join(directory, file), "utf8"); } catch { return null; } };
  return { answer: answer === null ? null : answer.replaceAll(tree, "<tree>"), token: read("reviewer.token") };
}

function makeTokenCacheAFile(tree: string): void {
  mkdirSync(join(tree, "node_modules", ".cache"), { recursive: true });
  writeFileSync(join(tree, "node_modules", ".cache", "app-tokens"), "not a directory");
}

/** The names of the variables the mint of `form` is given, which mints a token. */
async function mintEnvironmentOf(form: "sync" | "async"): Promise<string[]> {
  const tree = temporaryDirectory("mint-env-tree-");
  const names: string[] = [];
  const records: MintRun = (environment) => {
    names.push(...Object.keys(environment).toSorted(compareCodeUnits));
    return writesToken(environment);
  };
  const options = { script: MINT_SCRIPT };
  assert.equal(await answeringPrograms(mintAnswering(records), () => (form === "sync" ? ensureReviewerToken(tree, APP, options) : ensureReviewerTokenAsync(tree, APP, options))), null);
  return names;
}

const MINT_CASES: [string, MintRun, boolean][] = [
  ["a mint that writes the token", writesToken, false],
  ["a mint that exits non-zero with a reason", () => ({ status: 1, stderr: "the key is expired\n" }), false],
  ["a mint that exits non-zero with no reason", () => ({ status: 2 }), false],
  ["a mint that writes no token", () => ({}), false],
  ["a token cache that is a file", writesToken, true],
];

for (const [name, mint, cacheIsFile] of MINT_CASES) {
  test(`ensureReviewerTokenAsync answers as ensureReviewerToken does for ${name}`, async () => {
    const results = await Array.fromAsync(["sync", "async"] as const, (form) => mintResultOf(form, { mint, cacheIsFile }));
    assert.deepEqual(results[1], results[0]);
  });
}

test("the mint is given a PATH and the app's identity and nothing else of this process's environment, in both forms", async () => {
  process.env.A11Y_SECRET_OF_THE_BOARD = "do not pass";
  cleanups.push(() => { delete process.env.A11Y_SECRET_OF_THE_BOARD; });
  const seen = await Array.fromAsync(["sync", "async"] as const, mintEnvironmentOf);
  assert.deepEqual(seen[1], seen[0]);
  assert.ok(!seen[1].includes("A11Y_SECRET_OF_THE_BOARD"), "the board's own environment does not reach the mint");
  assert.ok(seen[1].includes("A11Y_APP_KEY_PATH"));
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

const CLOSE_CASES: [string, HerdrRun][] = [
  ["one workspace", () => LISTING("reviewer-12")],
  ["no workspace under the label", () => LISTING("worker-1")],
  ["two workspaces under the label", () => LISTING("reviewer-12", "reviewer-12")],
  ["a workspace that will not close", (arguments_) => { if (arguments_.includes("close")) throw new Error("busy"); return LISTING("reviewer-12", "reviewer-12"); }],
  ["herdr not answering", () => { throw new Error("no herdr"); }],
];

for (const [name, answer] of CLOSE_CASES) {
  test(`closeReviewerAsync answers as closeReviewer does for ${name}, with the same calls and warnings`, async () => {
    const sync = herdrRecording(answer);
    const later = herdrRecording(answer);
    const warnedSync: string[] = [];
    const warnedLater: string[] = [];
    const expected = closeReviewer("reviewer-12", { run: sync.sync, warn: (line) => { warnedSync.push(line); } });
    const actual = await didCloseReviewerAsync("reviewer-12", { run: later.later, warn: (line) => { warnedLater.push(line); } });
    assert.equal(actual, expected);
    assert.deepEqual(later.calls, sync.calls);
    assert.deepEqual(warnedLater, warnedSync);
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
