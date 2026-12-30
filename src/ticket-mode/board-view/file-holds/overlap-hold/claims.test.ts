import assert from "node:assert/strict";
import { test } from "node:test";

import { inRepository, NEVER_HOLD, PULL, results, run } from "../../../never-hold/overlap.test.support.ts";
import { inRepository as inAtomaut, NOTHING, PULL as ATOMAUT_PULL, REPO, run as documentRun } from "../../../plan-claims/overlap-shared-documents.test.support.ts";
import { PLAN_PATHS } from "../../step-holds-and-person-checks.test.support.ts";
import { holderOf, pulled } from "../../view-entries-fixture.ts";
import { claimOf, footprintOf, holderClaimOf } from "./claims.ts";

test("A11-82: a run's footprint is its plan's paths and the files each open pull request changes, in that pull request's repository", () => {
  const run = holderOf("APP-1", {
    phase: "finished", paths: ["agent-org:src/a.ts"], outcome: { kind: "draft-pr", prs: [pulled("https://github.com/a11ign/agent-org/pull/9"), pulled("https://github.com/a11ign/lab/pull/3", "lab")] },
    pullStates: {}, pullFiles: { "https://github.com/a11ign/agent-org/pull/9": ["src/b.ts"], "https://github.com/a11ign/lab/pull/3": ["x.ts"] },
  });
  assert.deepEqual(footprintOf(run), ["agent-org:src/a.ts", "agent-org:src/b.ts", "lab:x.ts"]);
  const merged = { ...run, pullStates: { "https://github.com/a11ign/agent-org/pull/9": "merged" as const } };
  assert.deepEqual(footprintOf(merged), ["agent-org:src/a.ts", "lab:x.ts"], "a merged pull request's files no longer count");
});

test("A11-175: a running step holds its step's paths, from the steps merged before it, and step 1 is the step of a plan whose sections list paths", () => {
  const stepPaths = { "1": ["agent-org:src/a/"], "2": ["agent-org:src/b/"], "3": ["agent-org:src/c/"] };
  assert.deepEqual(footprintOf(holderOf("APP-1", { phase: "running", paths: PLAN_PATHS, stepPaths, steps: [{ step: 1, of: 3, prs: [] }, { step: 2, of: 3, prs: [] }] })), ["agent-org:src/c/"]);
  assert.deepEqual(footprintOf(holderOf("APP-1", { phase: "running", paths: PLAN_PATHS, stepPaths })), ["agent-org:src/a/"], "no step merged and none declared: the first");
  assert.deepEqual(footprintOf(holderOf("APP-1", { phase: "running", paths: PLAN_PATHS, stepPaths, steps: [{ step: 3, of: 3, prs: [] }] })), PLAN_PATHS, "past the last section there is no step to hold: the plan's, as before");
});

test("HEY-319: a claim wider than a never-hold folder still holds, for the source in it", () => {
  const claim = claimOf(run("A11-1", { paths: inRepository("middleware/"), neverHold: NEVER_HOLD }));
  assert.deepEqual(claim, { paths: inRepository("middleware/"), repoWide: null });
});

test("HEY-319: a plan of only results claims nothing, and not its repository, queued or running", () => {
  const plan = { paths: inRepository(results("a11-1")), neverHold: NEVER_HOLD };
  assert.deepEqual(claimOf(run("A11-1", plan)), NOTHING);
  assert.deepEqual(holderClaimOf(run("A11-1", { ...plan, phase: "running" })), NOTHING);
});

test("HEY-319: a plan that names only another ticket's folder claims nothing, not its Region and not its repository", () => {
  const plan = { paths: inRepository(results("a11-865")), regionPaths: [":src/b.ts"] };
  assert.deepEqual(claimOf(run("A11-1", plan)), NOTHING);
  assert.deepEqual(holderClaimOf(run("A11-1", { ...plan, phase: "running" })), NOTHING);
});

test("HEY-319: what a commit or a pull request really changes in another ticket's folder still counts", () => {
  const file = inRepository(`${results("a11-865")}a.json`);
  const committed = run("A11-1", { phase: "running", paths: inRepository(results("a11-865")), committedFiles: file });
  assert.deepEqual(holderClaimOf(committed).paths, file);
  const pulled = run("A11-1", { phase: "finished", pullStates: { [PULL]: "open" }, pullFiles: { [PULL]: [`${results("a11-865")}a.json`] }, outcome: { kind: "ready-pr", prs: [{ repo: "a11ign", url: PULL }] } });
  assert.deepEqual(holderClaimOf(pulled).paths, file);
});

test("HEY-319: a pull request's files under a never-hold folder hold nothing", () => {
  const holder = run("A11-1", { phase: "finished", neverHold: NEVER_HOLD, pullStates: { [PULL]: "open" }, pullFiles: { [PULL]: ["middleware/results/a.json", "src/a.ts"] },
    outcome: { kind: "ready-pr", prs: [{ repo: "a11ign", url: PULL }] } });
  assert.deepEqual(holderClaimOf(holder).paths, inRepository("src/a.ts"));
});

test("HEY-319: an entry that names a repository leaves another repository's paths counted", () => {
  const neverHold = ["other:middleware/results/**"];
  const resultsPath = results("a11-1");
  const claim = claimOf(run("A11-1", { paths: inRepository(resultsPath), neverHold }));
  assert.deepEqual(claim.paths, inRepository(resultsPath));
  assert.deepEqual(claimOf(run("A11-1", { paths: [`other:${resultsPath}`], neverHold })), NOTHING);
});

test("HEY-319: an entry that is one file leaves out that file alone", () => {
  const bothPaths = inRepository("src/a.ts", "src/a.tsx");
  const claim = claimOf(run("A11-1", { paths: bothPaths, neverHold: ["src/a.ts"] }));
  assert.deepEqual(claim.paths, inRepository("src/a.tsx"));
});

test("HEY-319: only another ticket of the planned ticket's own team makes a folder another's", () => {
  const paths = inRepository("x/A11-865-rerun/", "x/a11-8651/a11-865/", "x/a11-865/a11-1/", "x/utf-8/", "x/sha-256/", "x/a11-865.ts");
  const held = claimOf(run("A11-865", { paths })).paths;
  assert.deepEqual(held, inRepository("x/A11-865-rerun/", "x/a11-8651/a11-865/", "x/a11-865/a11-1/", "x/utf-8/", "x/sha-256/", "x/a11-865.ts"));
  assert.deepEqual(claimOf(run("A11-86", { paths })).paths, inRepository("x/utf-8/", "x/sha-256/", "x/a11-865.ts"));
});

test("HEY-297: a pull request or a Region of only docs claims nothing either, where no plan names a file", () => {
  const pulls = { outcome: { kind: "ready-pr", prs: [{ repo: REPO, url: ATOMAUT_PULL }] }, pullStates: { [ATOMAUT_PULL]: "open" }, pullFiles: { [ATOMAUT_PULL]: ["docs/a.md"] } };
  assert.deepEqual(claimOf(documentRun({ ...pulls, regionPaths: [":src/b.ts"] })), NOTHING);
  assert.deepEqual(holderClaimOf(documentRun({ phase: "running", ...pulls })), NOTHING);
  assert.deepEqual(claimOf(documentRun({ regionPaths: [":docs/a.md"] })), NOTHING);
  assert.deepEqual(holderClaimOf(documentRun({ phase: "running", regionPaths: [":docs/a.md"] })), NOTHING);
});

test("HEY-297: a run at work with no plan that has committed only a test or a help page holds no repository, and keeps the source its Region names", () => {
  const committed = inAtomaut("src/a.test.ts", "docs/a.md");
  assert.deepEqual(holderClaimOf(documentRun({ phase: "running", committedFiles: committed })), NOTHING);
  assert.deepEqual(holderClaimOf(documentRun({ phase: "running", committedFiles: committed, regionPaths: [":src/b.ts"] })), { paths: inAtomaut("src/b.ts"), repoWide: null });
});
