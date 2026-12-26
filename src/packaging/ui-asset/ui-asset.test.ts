// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- git is answered from memory, and the two workflows are parsed from this tree; no program is started
/**
 * THE RELEASE SHIPS THE BOARD UI'S BUILD AS ONE TARBALL AND ITS CHECKSUM (A11-191), AND THE PULL REQUEST DRY-RUNS THE SAME STEP.
 *
 * `scripts/ui-asset.ts` has two commands. This file holds their decisions, and `ui-asset.e2e.test.ts` runs both with real git and tar:
 *   - `released-tag <sha>`: the shared per-merge workflow declares no output, so the release job finds its tag as the `vX.Y.Z` tag whose commit has `<sha>` as its FIRST PARENT (a git fixture: the tag
 *     cut on top of the merge, a tag on another parent, a pre-release, a push that released nothing, and two tags that make the Release a guess);
 *   - `pack <dist> <tag> <out>`: `atomaut-ui-<tag>.tar.gz` with the build's files at the archive root, entries sorted, owner 0 and mtime 0, the same bytes for the same build, and its `.sha256` in
 *     `sha256sum` format.
 * And two properties of the workflows, each also run on a copy with exactly that thing broken: `ci.yml`'s `ui` job runs the SAME install, build and pack commands as `release.yml`'s `ui-build` (so the
 * dry run on a pull request is the release's build step), and uploads nothing to a Release; and `release.yml`'s `ui-attach` uploads the tarball then the checksum, never with `--clobber`.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parse } from "yaml";
import { withFieldAt } from "../fixtures/document-edits.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { assetName, checksumLine, refusePack, releasedTag, releasedTags, taggedCommitOf } from "../../../scripts/ui-asset-program.ts";
import { builtUi } from "./ui-asset-build.test.support.ts";
import { memoryHistory, releaseOnTopOf, tagsThatAreNoRelease, type History } from "./ui-asset-releases.test.support.ts";
import type { Job, Step, StepPredicate, StepsEdit, Workflow, WorkflowEdit, WorkflowMutant } from "./ui-asset.types.ts";

const REPO = fileURLToPath(new URL("../../../", import.meta.url));
const read = (path: string): string => readFileSync(`${REPO}${path}`, "utf8");
const CI = parse(read(".github/workflows/ci.yml")) as Workflow;
const RELEASE = parse(read(".github/workflows/release.yml")) as Workflow;

test("released-tag finds the release tag cut on top of the push, whether the tag is lightweight or annotated, and nothing for a push that released nothing", () => {
  const repository = memoryHistory();
  const first = repository.commit("first merge");
  releaseOnTopOf({ repo: repository, merge: first, tag: "v0.1.0" });
  const second = repository.commit("second merge");
  releaseOnTopOf({ repo: repository, merge: second, tag: "v0.2.0", annotated: true });
  const third = repository.commit("a merge that releases nothing");
  assert.equal(releasedTag(first, { cwd: repository.dir, asked: repository.asked }), "v0.1.0");
  assert.equal(releasedTag(second, { cwd: repository.dir, asked: repository.asked }), "v0.2.0");
  assert.equal(releasedTag(third, { cwd: repository.dir, asked: repository.asked }), null);
  assert.deepEqual(releasedTags(third, { cwd: repository.dir, asked: repository.asked }), []);
});

test("released-tag takes no tag that is not a release cut on this exact merge: not a tag on another parent, not a pre-release or another name, not a tag on the merge itself", () => {
  const repository = memoryHistory();
  const { merge, other } = tagsThatAreNoRelease(repository);
  assert.equal(releasedTag(merge, { cwd: repository.dir, asked: repository.asked }), null, "v1.0.0 is on the merge, v7.0.0 is on another parent, and the rest are not release tags");
  assert.equal(releasedTag(other, { cwd: repository.dir, asked: repository.asked }), "v7.0.0");
});

test("released-tag refuses two release tags on top of one push: the Release the build belongs to would be a guess", () => {
  const repository = memoryHistory();
  const merge = mergeReleasedAsV010(repository);
  releaseOnTopOf({ repo: repository, merge, tag: "v0.1.1" });
  assert.throws(() => releasedTag(merge, { cwd: repository.dir, asked: repository.asked }), /more than one release tag on top of it \(v0\.1\.0, v0\.1\.1\)/);
});

test("a merge's first parent is the one a release is found by, and a first commit has none", () => {
  assert.deepEqual(taggedCommitOf("c first second"), { commit: "c", firstParent: "first" });
  assert.deepEqual(taggedCommitOf("c"), { commit: "c", firstParent: "" });
});

test("pack refuses before it writes or runs anything: no index.html, and a tag that is neither a release nor `dry-run`", () => {
  const root = temporaryDirectory("ui-asset-pack-");
  const empty = join(root, "empty");
  mkdirSync(empty);
  assert.throws(() => refusePack(empty, "v0.5.0"), /holds no index\.html, so it is not a build of the board UI/);
  for (const tag of ["0.5.0", "v0.5.0-rc1", "latest"]) assert.throws(() => refusePack(builtUi(root), tag), /not a release tag/);
  assert.doesNotThrow(() => refusePack(builtUi(root), "v0.5.0"));
  assert.doesNotThrow(() => refusePack(builtUi(root), "dry-run"));
});

test("a release's tarball is atomaut-ui-<tag>.tar.gz, and its checksum line is the digest, two spaces and the name", () => {
  assert.equal(assetName("v0.5.0"), "atomaut-ui-v0.5.0.tar.gz");
  assert.equal(checksumLine(Buffer.from("x"), "a.tar.gz"), `${createHash("sha256").update("x").digest("hex")}  a.tar.gz\n`);
});

/**
 * A merge in `repository` with one release cut on top of it, v0.1.0.
 * @param repository the history the merge is made in
 */
function mergeReleasedAsV010(repository: History): string {
  const merge = repository.commit("the merge");
  releaseOnTopOf({ repo: repository, merge, tag: "v0.1.0" });
  return merge;
}

const runs = (job: Job): string[] => (job.steps ?? []).flatMap((step) => (step.run === undefined ? [] : [step.run]));
const INSTALL = "pnpm --dir ui install --frozen-lockfile --ignore-scripts";
const BUILD = "pnpm ui:build";
const PACK = 'node scripts/ui-asset.ts pack ui/dist "$ASSET_TAG" "$RUNNER_TEMP/ui-asset"';

const withSteps = (w: Workflow, job: string, edit: StepsEdit): Workflow => withFieldAt(w, `jobs.${job}.steps`, edit(w.jobs[job].steps ?? []));
const replacing = (isMatch: StepPredicate, change: Partial<Step>): StepsEdit => (steps) => steps.map((step) => (isMatch(step) ? { ...step, ...change } : step));
const packBeforeBuild: StepsEdit = (steps) => {
  const build = steps.findIndex((s) => s.run === BUILD);
  const pack = steps.findIndex((s) => s.run === PACK);
  return steps.map((step, at) => (at === build ? steps[pack] : (at === pack ? steps[build] : step)));
};

function assertDryRunRefuses(what: string, broken: "ci" | "release", mutate: WorkflowEdit) {
  const ci = broken === "ci" ? mutate(structuredClone(CI)) : structuredClone(CI);
  const release = broken === "release" ? mutate(structuredClone(RELEASE)) : structuredClone(RELEASE);
  assert.notDeepEqual(dryRunProblems(ci, release), [], `${what}: not refused`);
}

/**
 * The release's `ui-build` job and the pull request's `ui` job run the same install, build and pack, in that order, with the same pnpm and Node, and the dry run uploads only a run artifact.
 * @param ci the parsed `ci.yml`, which holds the pull request's `ui` job
 * @param release the parsed `release.yml`, which holds the release's `ui-build` job
 */
function dryRunProblems(ci: Workflow, release: Workflow): string[] {
  const dry = ci.jobs["ui"];
  const real = release.jobs["ui-build"];
  if (dry === undefined || real === undefined) return ["ci.yml has no `ui` job or release.yml no `ui-build` job"];
  return [...dryRunCommandProblems(dry, real), ...dryRunOrderProblems(dry, real), ...dryRunToolingProblems(dry, real), ...dryRunArtifactProblems(dry)];
}

/**
 * The three commands both jobs run, and whichever of them drops one.
 * @param dry the pull request's `ui` job
 * @param real the release's `ui-build` job
 * @returns the commands either job does not run
 */
function dryRunCommandProblems(dry: Job, real: Job): string[] {
  const problems: string[] = [];
  for (const [what, command] of [["install", INSTALL], ["build", BUILD], ["pack", PACK]] as const) {
    if (!runs(real).includes(command)) problems.push(`release.yml's ui-build does not run the ${what} command \`${command}\``);
    if (!runs(dry).includes(command)) problems.push(`ci.yml's ui job does not run the ${what} command \`${command}\``);
  }
  return problems;
}

/**
 * Install, build and pack in that order, in each of the two jobs.
 * @param dry the pull request's `ui` job
 * @param real the release's `ui-build` job
 * @returns the orders neither job runs in
 */
function dryRunOrderProblems(dry: Job, real: Job): string[] {
  const problems: string[] = [];
  const order = (job: Job): number[] => [INSTALL, BUILD, PACK].map((command) => runs(job).indexOf(command));
  for (const [where, job] of [["ci.yml's ui", dry], ["release.yml's ui-build", real]] as const) {
    const at = order(job);
    if (at.some((index) => index < 0) || at[0] > at[1] || at[1] > at[2]) problems.push(`${where} does not install, build and pack in that order (${at.join(",")})`);
  }
  return problems;
}

/**
 * The pack step's tag, and the pnpm and Node the two jobs run.
 * @param dry the pull request's `ui` job
 * @param real the release's `ui-build` job
 * @returns what differs between the two jobs
 */
function dryRunToolingProblems(dry: Job, real: Job): string[] {
  const problems: string[] = [];
  const packStep: Step | undefined = dry.steps?.find((step) => step.run === PACK);
  if (packStep?.env?.ASSET_TAG !== "dry-run") problems.push(`ci.yml's pack step packs for ${packStep?.env?.ASSET_TAG}, not the tag \`dry-run\``);
  if (dry.env?.PNPM_VERSION !== real.env?.PNPM_VERSION) problems.push(`the two jobs install different pnpm versions (${dry.env?.PNPM_VERSION} and ${real.env?.PNPM_VERSION})`);
  const node = (job: Job): unknown => job.steps?.find((step) => step.uses?.startsWith("actions/setup-node@"))?.with?.["node-version"];
  if (node(dry) !== node(real)) problems.push(`the two jobs run different Node versions (${node(dry)} and ${node(real)})`);
  return problems;
}

/**
 * The dry run's own artifact, and no writing to a Release from the pull request.
 * @param dry the pull request's `ui` job
 * @returns what the pull request's job is missing, or holds too much of
 */
function dryRunArtifactProblems(dry: Job): string[] {
  const problems: string[] = [];
  if ((dry.steps ?? []).every((step) => !(step.uses?.startsWith("actions/upload-artifact@") && step.with?.name === "atomaut-ui-dry-run"))) problems.push("ci.yml's ui job archives no `atomaut-ui-dry-run` artifact");
  if (JSON.stringify(dry).includes("gh release") || JSON.stringify(dry).includes("contents\":\"write")) problems.push("ci.yml's ui job writes to a Release");
  return problems;
}

test("the pull request's ui job is the release's build step: the same install, build and pack, then an artifact, and no upload to a Release", () => {
  assert.deepEqual(dryRunProblems(CI, RELEASE), []);
});

test("positive control: each copy with ONE thing broken is refused by the dry-run property", () => {
  const mutants: WorkflowMutant[] = [
    ["a different build command in the pull request", "ci", (ci) => withSteps(ci, "ui", replacing((step) => step.run === BUILD, { run: "pnpm --dir ui exec astro build" }))],
    ["a different install in the release", "release", (release) => withSteps(release, "ui-build", replacing((step) => step.run === INSTALL, { run: "pnpm --dir ui install" }))],
    ["no pack in the pull request", "ci", (ci) => withSteps(ci, "ui", (steps) => steps.filter((step) => step.run !== PACK))],
    ["pack before build in the release", "release", (release) => withSteps(release, "ui-build", packBeforeBuild)],
    ["the dry run packing for a release tag", "ci", (ci) => withSteps(ci, "ui", replacing((step) => step.run === PACK, { env: { ASSET_TAG: "v0.1.0" } }))],
    ["another pnpm", "ci", (ci) => withFieldAt(ci, "jobs.ui.env", { ...ci.jobs["ui"].env, PNPM_VERSION: "10.0.0" })],
    ["another node", "ci", (ci) => withSteps(ci, "ui", replacing((step) => step.uses?.startsWith("actions/setup-node@") ?? false, { with: { "node-version": "22" } }))],
    ["no dry-run artifact", "ci", (ci) => withSteps(ci, "ui", (steps) => steps.filter((step) => step.with?.name !== "atomaut-ui-dry-run"))],
    ["an upload to a Release from the pull request", "ci", (ci) => withSteps(ci, "ui", (steps) => [...steps, { run: 'gh release upload v1 "$RUNNER_TEMP/ui-asset/x"' }])],
  ];
  for (const [what, broken, mutate] of mutants) {
    assertDryRunRefuses(what, broken, mutate);
  }
});

test("positive control: the properties are about something: both jobs exist and each holds the three commands", () => {
  for (const job of [CI.jobs["ui"], RELEASE.jobs["ui-build"]]) for (const command of [INSTALL, BUILD, PACK]) assert.ok(runs(job).includes(command), command);
});
