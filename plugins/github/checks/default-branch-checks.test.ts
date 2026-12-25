// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- `readDefaultBranchRed` is handed a stub `run`; nothing here spawns `gh` or needs a token.
import { test } from "node:test";
import assert from "node:assert/strict";
import { corePolicy } from "../../../src/plugins/policy.ts";
import { readDefaultBranchRed as read, readDefaultBranchRedAsync } from "./default-branch-checks.ts";
import type { GhRunner } from "./default-branch-checks.types.ts";

const readDefaultBranchRed = (repository: string, run: GhRunner) => read(repository, run, corePolicy());

const at = (minute: number) => `2026-10-16T12:${String(minute).padStart(2, "0")}:00Z`;

/** A `run` that answers the read with `branch` as the repository's default branch, and records each call. */
function answering(branch: unknown) {
  const calls: string[][] = [];
  return { calls, run: (arguments_: string[]) => { calls.push(arguments_); return JSON.stringify({ data: { repository: { defaultBranchRef: branch } } }); } };
}
const head = (nodes: unknown[]) => ({ name: "main", target: { __typename: "Commit", oid: "c0ffee", statusCheckRollup: { contexts: { nodes } } } });
const run = (name: string, conclusion: string | null, minute: number) => ({ __typename: "CheckRun", name, conclusion, startedAt: at(minute), completedAt: conclusion === null ? null : at(minute) });

test("A11-179: the checks failing on the head of the default branch are named once each, newest run per name, with the branch and its head", () => {
  const { run: ask, calls } = answering(head([
    run("refusalOwners", "FAILURE", 10), run("refusalOwners", "FAILURE", 20), run("typecheck", "FAILURE", 5), run("typecheck", "SUCCESS", 15), run("lint", "CANCELLED", 30), run("suite", null, 31),
    { __typename: "StatusContext", context: "netlify", state: "ERROR", createdAt: at(35) },
  ]));
  assert.deepEqual(readDefaultBranchRed("a11ign/a11ign", ask), { branch: "main", head: "c0ffee", failing: ["refusalOwners", "netlify"], passing: ["typecheck"], pending: ["lint", "suite"] },
    "a re-run that passed replaces its failure, a cancelled or running check is not red, and a commit status is read as a check run");
  assert.deepEqual(calls[0].slice(0, 2), ["api", "graphql"]);
  assert.ok(calls[0].includes("owner=a11ign") && calls[0].includes("repo=a11ign"), "the repository is asked by its owner and name");
});

test("A11-179: a default branch whose head has no check on it has nothing failing, which is not 'could not ask'", () => {
  assert.deepEqual(readDefaultBranchRed("a11ign/a11ign", answering({ name: "trunk", target: { __typename: "Commit", oid: "abc", statusCheckRollup: null } }).run), { branch: "trunk", head: "abc", failing: [], passing: [], pending: [] });
});

const refusedRun = () => { throw new Error("gh: HTTP 502"); };

test("A11-179: a repository gh refuses, one with no default branch, an answer of another shape and a name that is no repository's are null, never 'nothing is red'", () => {
  assert.equal(readDefaultBranchRed("a11ign/a11ign", refusedRun), null);
  assert.equal(readDefaultBranchRed("a11ign/a11ign", answering(null).run), null, "an empty repository has no default branch");
  assert.equal(readDefaultBranchRed("a11ign/a11ign", answering({ name: "main", target: { __typename: "Tag" } }).run), null, "a head that is no commit");
  assert.equal(readDefaultBranchRed("a11ign/a11ign", () => "not json"), null);
  assert.equal(readDefaultBranchRed("a11ign/a11ign", () => JSON.stringify({ data: null })), null);
  const calls: string[][] = [];
  assert.equal(readDefaultBranchRed("not a repository", (arguments_) => { calls.push(arguments_); return "{}"; }), null);
  assert.deepEqual(calls, [], "and nothing is asked for it");
});

test("A11-215: the checks passing on the head of the default branch are the ones whose newest run concluded green, each once, and never one that is failing, running, cancelled or missing", () => {
  const { run: ask } = answering(head([
    run("ui", "FAILURE", 10), run("ui", "SUCCESS", 20), run("ui", "SUCCESS", 21), run("typecheck", "SUCCESS", 5), run("typecheck", "FAILURE", 15), run("lint", "CANCELLED", 30), run("suite", null, 31),
    run("docs", "SKIPPED", 12), run("labels", "NEUTRAL", 13),
    { __typename: "StatusContext", context: "netlify", state: "SUCCESS", createdAt: at(35) }, { __typename: "StatusContext", context: "deploy", state: "PENDING", createdAt: at(36) },
    { __typename: "StatusContext", context: "audit", state: "ERROR", createdAt: at(37) },
  ]));
  const red = readDefaultBranchRed("a11ign/a11ign", ask);
  assert.deepEqual(red?.passing, ["ui", "docs", "labels", "netlify"], "a re-run that passed replaces its failure; skipped and neutral pass; a commit status passes by its state");
  assert.deepEqual(red?.failing, ["typecheck", "audit"], "and a pass that a newer failure replaced is failing, not passing");
  assert.deepEqual(red?.pending, ["lint", "suite", "deploy"], "a cancelled run, one with no conclusion and a pending commit status have not passed, and are not failing either");
  const names = [...(red?.failing ?? []), ...(red?.passing ?? []), ...(red?.pending ?? [])];
  assert.deepEqual([names.length, new Set(names).size], [9, 9], "a name is failing, passing or pending, never two of them, and a name main reports no run of is none");
});

/** A `run` that answers the head's first page with `first`, and each later one with `later`, or refuses it when there is none. */
function twoPages(first: unknown[], later: unknown[] | null) {
  const calls: string[][] = [];
  const contexts = { pageInfo: { hasNextPage: true, endCursor: "c1" }, nodes: first };
  const answer = (arguments_: string[]): string => {
    calls.push(arguments_);
    if (arguments_.every((argument) => !argument.startsWith("oid="))) return JSON.stringify({ data: { repository: { defaultBranchRef: { name: "main", target: { __typename: "Commit", oid: "c0ffee", statusCheckRollup: { contexts } } } } } });
    if (later === null) throw new Error("gh: HTTP 502");
    return JSON.stringify({ data: { repository: { object: { statusCheckRollup: { contexts: { pageInfo: { hasNextPage: false }, nodes: later } } } } } });
  };
  return { calls, run: answer };
}

test("HEY-329: a check red on the first page and green in its newest run on the second is passing, read without holding the process or holding it", async () => {
  const { calls, run: ask } = twoPages([run("ui", "FAILURE", 10)], [run("ui", "SUCCESS", 20)]);
  const expected = { branch: "main", head: "c0ffee", failing: [], passing: ["ui"], pending: [] };
  assert.deepEqual(readDefaultBranchRed("a11ign/a11ign", ask), expected);
  assert.ok(calls[1].includes("oid=c0ffee") && calls[1].includes("cursor=c1"));
  assert.deepEqual(await readDefaultBranchRedAsync("a11ign/a11ign", async (arguments_) => ask(arguments_), corePolicy()), expected);
});

test("HEY-329: a default branch whose second page cannot be read is 'could not ask', and one page costs one call", async () => {
  const failing = twoPages([run("ui", "SUCCESS", 10)], null);
  assert.equal(readDefaultBranchRed("a11ign/a11ign", failing.run), null);
  assert.equal(await readDefaultBranchRedAsync("a11ign/a11ign", async (arguments_) => failing.run(arguments_), corePolicy()), null);
  const one = answering(head([run("ui", "SUCCESS", 10)]));
  readDefaultBranchRed("a11ign/a11ign", one.run);
  assert.equal(one.calls.length, 1);
});
