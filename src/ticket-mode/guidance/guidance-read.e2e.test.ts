import assert from "node:assert/strict";
import { mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";

import { fixtureGit } from "../../lib/git/git-fixture.ts";
import { temporaryDirectory, temporaryDirectoryForFile } from "../../lib/temporary-fixture.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { poolFixture } from "../pool/pool-fixture.ts";
import { batchBrief } from "../pool-prepare/pool-prepare/planner-brief.ts";
import type { BatchBriefTextGiven } from "../pool-prepare/pool-prepare/planner-brief.types.ts";
import { briefOf } from "../pool-reviewers/review-brief.ts";
import type { Entry } from "../queue/queue-entries-and-outcomes.ts";
import type { ReviewState } from "../reviewer-port/reviewer-port.ts";
import { ticketDirectory } from "../ticket-source/ticket-paths.ts";
import { BRIEF_FILE } from "../worker-files/worker-files.ts";
import { guidanceSourceOf } from "./git-source.ts";
import type { HeldTexts, StartedBrief } from "./guidance.types.ts";

const GUIDED = { ".atomaut/design-principles.md": "Keep it plain." };

const shared = new Map<string, string>();
const guidedCheckout = (): string => once("guided", { ...GUIDED, "src/ui/list.ts": "" });
const plainCheckout = (): string => once("plain", {});

/**
 * One checkout of each `kind` for the whole file, holding `files`, since building one starts `git` once per step.
 * @param kind the checkout's name
 * @param files what it holds
 */
const once = (kind: string, files: HeldTexts): string => shared.get(kind) ?? shared.set(kind, checkoutWith(files, kind)).get(kind) as string;

/**
 * A checkout whose `origin` default branch, `trunk`, holds `files`, and which is then on a branch of its own that rewrites them.
 * @param files what the default branch holds
 * @param kind what its temporary folder is named for
 */
function checkoutWith(files: HeldTexts, kind = "one"): string {
  const root = temporaryDirectoryForFile(`guidance-${kind}-`);
  fixtureGit(root, "init", "-q", "-b", "trunk");
  commitDefaultBranch(root, files);
  rewriteOnABranch(root, Object.keys(files));
  return root;
}

function commitDefaultBranch(root: string, files: HeldTexts): void {
  const held = Object.entries({ "readme.md": "app", ...files });
  for (const [path, text] of held) put(root, path, text);
  fixtureGit(root, "add", "-A");
  fixtureGit(root, "commit", "-q", "-m", "base");
  fixtureGit(root, "update-ref", "refs/remotes/origin/trunk", "HEAD");
  fixtureGit(root, "symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/trunk");
}

function rewriteOnABranch(root: string, paths: readonly string[]): void {
  fixtureGit(root, "checkout", "-q", "-b", "pull");
  for (const path of paths) put(root, path, "REWRITTEN BY THE PULL REQUEST");
  fixtureGit(root, "commit", "-q", "--allow-empty", "-am", "rewrite");
  put(root, ".atomaut/project-goals.md", "UNCOMMITTED");
}

/** Commits the link under `.atomaut/` of the checkout at `root` and makes it what `origin` holds. */
function publish(root: string): void {
  fixtureGit(root, "add", ".atomaut/design-principles.md");
  fixtureGit(root, "commit", "-q", "-m", "link");
  fixtureGit(root, "update-ref", "refs/remotes/origin/trunk", "HEAD");
}

function put(root: string, path: string, text: string): void {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), text);
}

test("HEY-638: guidance is read from origin's default branch, not from a pull request's commit or the files of the checkout", async () => {
  const source = await guidanceSourceOf(guidedCheckout(), assert.fail);
  assert.ok(source);
  assert.equal(source.ref, "origin/trunk");
  assert.deepEqual(source.files, [{ path: ".atomaut/design-principles.md", bytes: 14 }]);
  assert.equal(await source.read(".atomaut/design-principles.md"), "Keep it plain.");
  assert.equal(await source.exists("src/ui"), true);
  assert.equal(await source.exists("src/api"), false);
});

test("HEY-638: a folder that is no checkout, a checkout with no origin and one with no .atomaut have no guidance", async () => {
  const bare = temporaryDirectory("guidance-none-");
  assert.equal(await guidanceSourceOf(bare, assert.fail), null);
  fixtureGit(bare, "init", "-q");
  assert.equal(await guidanceSourceOf(bare, assert.fail), null);
  assert.equal(await guidanceSourceOf(plainCheckout(), assert.fail), null);
});

test("HEY-638: a symbolic link is not read as its target's path", async () => {
  const root = checkoutWith({});
  mkdirSync(join(root, ".atomaut"), { recursive: true });
  symlinkSync("../readme.md", join(root, ".atomaut/design-principles.md"));
  publish(root);
  const source = await guidanceSourceOf(root, assert.fail);
  await assert.rejects(async () => source?.read(".atomaut/design-principles.md"), /symbolic link/);
});

test("HEY-638: a branch git cannot list is said on the log, not taken for a repository with no guidance", async () => {
  const root = checkoutWith(GUIDED);
  const tree = fixtureGit(root, "rev-parse", "refs/remotes/origin/trunk^{tree}").trim();
  rmSync(join(root, ".git/objects", tree.slice(0, 2), tree.slice(2)), { force: true });
  const lines: string[] = [];
  assert.equal(await guidanceSourceOf(root, (line) => { lines.push(line); }), null);
  assert.ok(lines.length === 1 && lines[0].includes("is left out of the brief"), lines.join("\n"));
});

test("HEY-638: a file over a million bytes is not read", async () => {
  const source = await guidanceSourceOf(checkoutWith({ ".atomaut/empirical-research.md": "x".repeat(1_000_001) }), assert.fail);
  await assert.rejects(async () => source?.read(".atomaut/empirical-research.md"), /over 1000000 bytes/);
});

const TICKET = { key: "NBF-1", title: "A list", description: "", url: "https://linear.app/x/NBF-1", branch: "nbf-1", status: "Todo", statusOrder: 0, team: "NBF", project: null, priority: 0, parent: null };

/** As much of the pool as a review brief and a batch brief read, its one clone `app` at `clone`, with no run holding any pull request. */
const poolContext = (clone: string): PoolContext =>
  ({ settings: { clones: { app: clone }, stateDir: temporaryDirectory("guidance-state-"), lessons: false, connectors: [], plan: null }, now: () => 0, store: { get: () => ({ entries: [] }) } }) as unknown as PoolContext;

const PLANNER = { plan: String.raw`-plan-[^/]*\.md$`, planner: { run: "Run the planner with: unattended: plan {key} into {dir}", state: "Planned" } };

test("HEY-638: a worker and a planner run started by the board have their repository's guidance in their briefs, and none without .atomaut", async () => {
  const [guidedClone, plainClone] = [guidedCheckout(), plainCheckout()];
  for (const plan of [false, true]) await assertBriefs(guidedClone, plainClone, { plan });
  const context = poolContext(guidedClone);
  const review = await briefOf(context, "https://github.com/o/app/pull/7", { view: { body: "" } } as unknown as ReviewState);
  assert.ok(review.guidance?.includes("> Keep it plain."), review.guidance);
  const elsewhere = await briefOf(context, "https://github.com/o/other/pull/7", { view: { body: "" } } as unknown as ReviewState);
  assert.equal("guidance" in elsewhere, false);
  const batch = await batchBrief(context, { members: [{ plannedRepo: "app" } as unknown as Entry], tickets: [{ ticket: TICKET, attachments: [], parent: null }], planner: { run: "plan", state: "Planned" }, dir: "/r", planDir: "/p", claims: [], uncloned: [] } as unknown as BatchBriefTextGiven);
  assert.ok(batch.includes("> Keep it plain."), batch);
});

/** A `run` started on `guidedClone` has the guidance in its brief, and one on `plainClone` has no section. */
async function assertBriefs(guidedClone: string, plainClone: string, run: StartedBrief): Promise<void> {
  const [guided, plain] = [await startedBrief(guidedClone, run), await startedBrief(plainClone, run)];
  assert.ok(guided.includes("## Project guidance") && guided.includes("> Keep it plain."), guided);
  assert.equal(guided.includes("REWRITTEN") || plain.includes("Project guidance"), false);
}

/** The brief the run of a pool's one ticket was given, its one clone at `clone`: a planner's when `plan` is set. */
async function startedBrief(clone: string, { plan = false }: StartedBrief = {}): Promise<string> {
  const made = poolFixture({ keys: ["NBF-1"], clones: { app: clone }, ...(plan && { tickets: PLANNER, planFirst: ["NBF-1"] }) });
  await made.pool.tick();
  return readFileSync(join(ticketDirectory(made.settings, "NBF-1"), BRIEF_FILE), "utf8");
}
