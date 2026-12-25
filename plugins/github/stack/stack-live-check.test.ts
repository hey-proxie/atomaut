// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- GitHub is a fake that keeps branches and pull requests in memory: no network, and no repository is touched
import { test } from "node:test";
import assert from "node:assert/strict";
import { liveCheckNames, runLiveCheck } from "./stack-live-check.ts";
import type { AsyncGh } from "../index.types.ts";
import type { ApiAnswerArguments, FakeGitHubOptions, PrAnswerArguments, Pull } from "./stack-live-check.types.ts";

const notFound = () => new Error("gh: Not Found (HTTP 404)");

const REPO = "a11ign/agent-org";
const RUN = "r1";
const NAMES = liveCheckNames(RUN);

/**
 * GitHub for the check, in memory: branches by name, and pull requests. The options make a step refuse, the way GitHub can.
 * A refused step rejects, as the async `gh` the command hands in does.
 * @param options which step refuses, and how
 * @param options.mergeRefused the text of the error a merge is refused with
 * @param options.deleteOnMerge whether a merge deletes the pull request's branch
 * @param options.deleteFails whether a branch deletion is refused
 */
function fakeGitHub(options: FakeGitHubOptions = {}) {
  const refs = new Map<string, string>([["main", "m0"]]);
  const pulls: Pull[] = [];
  const calls: string[][] = [];
  let sha = 0;
  const pullAt = (url: string) => {
    const pull = pulls.find((p) => url.endsWith(`/pull/${p.number}`));
    if (pull === undefined) throw notFound();
    return pull;
  };
  const viewOf = (pull: Pull) => JSON.stringify({ url: `https://github.com/${REPO}/pull/${pull.number}`, state: pull.state, baseRefName: pull.base, headRefName: pull.head, headRefOid: refs.get(pull.head) ?? "" });
  const shaOfRef = (name: string): string => {
    const sha0 = refs.get(name);
    if (sha0 === undefined) throw notFound();
    return `${sha0}\n`;
  };
  const commitTo = (arguments_: string[]): string => {
    // eslint-disable-next-line unicorn/prefer-at -- the last argument is read as a string here, and .at() types it as possibly undefined
    const branch = arguments_[arguments_.length - 1].slice("branch=".length);
    if (!refs.has(branch)) throw notFound();
    refs.set(branch, `s${++sha}`);
    return "{}";
  };
  const deleteRef = (arguments_: string[]): string => {
    if (options.deleteFails) throw new Error("gh: Forbidden (HTTP 403)");
    const branch = arguments_[3].slice(`repos/${REPO}/git/refs/heads/`.length);
    if (!refs.delete(branch)) throw notFound();
    return "";
  };
  const createPull = (arguments_: string[]): string => {
    const base = arguments_[arguments_.indexOf("--base") + 1];
    const head = arguments_[arguments_.indexOf("--head") + 1];
    if (!refs.has(head)) throw notFound();
    const pull = { number: pulls.length + 1, base, head, state: "OPEN" };
    pulls.push(pull);
    return `https://github.com/${REPO}/pull/${pull.number}\n`;
  };
  const mergePull = (arguments_: string[]): string => {
    if (options.mergeRefused !== undefined) throw new Error(options.mergeRefused);
    const pull = pullAt(arguments_[2]);
    pull.state = "MERGED";
    if (options.deleteOnMerge) refs.delete(pull.head);
    return "";
  };
  const gh: AsyncGh = async (arguments_) => {
    calls.push(arguments_);
    const api = apiAnswer(arguments_, { refs, commitTo, deleteRef, shaOfRef });
    if (api !== null) return api;
    const pr = prAnswer(arguments_, { pulls, refs, viewOf, pullAt, createPull, mergePull });
    if (pr !== null) return pr;
    throw new Error(`unexpected gh ${arguments_.join(" ")}`);
  };
  return { gh, calls, refs, pulls };
}

/**
 * The answer to an `api` call, or `null` when the call is not one the fake answers.
 * `gh api -X <method> <path> [-f key=value ...]`: the method is the third word, the path the fourth.
 *
 * @param arguments_ the words of the call
 * @param seams the fake's state and its step answers
 * @param seams.refs the branches by name
 * @param seams.commitTo the answer to a contents commit
 * @param seams.deleteRef the answer to a ref deletion
 * @param seams.shaOfRef the answer to a ref's sha lookup
 * @returns what GitHub answers, or `null`
 */
function apiAnswer(arguments_: string[], seams: ApiAnswerArguments): string | null {
  const { refs, commitTo, deleteRef, shaOfRef } = seams;
  if (arguments_[0] === "api" && arguments_[1] === `repos/${REPO}`) return "main\n";
  const lookup = /^repos\/[^/]+\/[^/]+\/(?:git\/ref\/heads|branches)\/(.+)$/.exec(arguments_[1]);
  if (lookup !== null && arguments_[0] === "api") return shaOfRef(decodeURIComponent(lookup[1]));
  if (arguments_[0] === "api" && arguments_[2] === "POST") { refs.set(arguments_[5].slice("ref=refs/heads/".length), arguments_[7].slice("sha=".length)); return "{}"; }
  if (arguments_[0] === "api" && arguments_[2] === "PUT" && arguments_[3].startsWith(`repos/${REPO}/contents/`)) return commitTo(arguments_);
  if (arguments_[0] === "api" && arguments_[2] === "DELETE") return deleteRef(arguments_);
  return null;
}

/**
 * The answer to a `pr` call, or `null` when the call is not one the fake answers.
 *
 * @param arguments_ the words of the call
 * @param seams the fake's state and its step answers
 * @param seams.pulls the pull requests in the order they were made
 * @param seams.refs the branches by name
 * @param seams.viewOf the answer to a pull request's view
 * @param seams.pullAt the pull request a URL names
 * @param seams.createPull the answer to a pull request's creation
 * @param seams.mergePull the answer to a pull request's merge
 * @returns what GitHub answers, or `null`
 */
function prAnswer(arguments_: string[], seams: PrAnswerArguments): string | null {
  const { pulls, refs, viewOf, pullAt, createPull, mergePull } = seams;
  if (arguments_[0] !== "pr") return null;
  const [, verb] = arguments_;
  if (verb === "create") return createPull(arguments_);
  if (verb === "merge") return mergePull(arguments_);
  if (verb === "view") return viewOf(pullAt(arguments_[2]));
  if (verb === "list") { const head = arguments_[arguments_.indexOf("--head") + 1]; return JSON.stringify(pulls.filter((p) => p.head === head).map(({ state, head: name }) => ({ state, headRefOid: refs.get(name) ?? "" }))); }
  if (verb === "edit") { pullAt(arguments_[2]).base = arguments_[arguments_.indexOf("--base") + 1]; return ""; }
  if (verb === "close") { pullAt(arguments_[2]).state = "CLOSED"; return ""; }
  return null;
}

test("A11-106: the live check proves the chain on GitHub: B is retargeted to the scratch branch with its head unmoved, and everything it made is removed", async () => {
  const fake = fakeGitHub();
  const said: string[] = [];
  assert.equal(await runLiveCheck({ repo: REPO, runId: RUN, gh: fake.gh, log: (line) => { said.push(line); } }), true);
  const stacked = fake.pulls.find((p) => p.head === NAMES.stacked);
  assert.equal(stacked?.base, NAMES.scratch, "B's base read back as the scratch branch");
  assert.deepEqual(fake.refs.keys().toArray(), ["main"], "every scratch branch is deleted, and the default branch is untouched");
  assert.ok(said.some((line) => line.startsWith("PASS: the stacked pull request's base is the scratch branch")));
  assert.ok(said.some((line) => line.startsWith("cleaned up 3 branches and 2 pull requests")));
  assert.ok(said.some((line) => /: base .* -> .*; head \w+ -> \w+$/.test(line)), "the base and head before and after are said");
});

test("A11-106: the live check never merges into the default branch: the only merge is of A into the scratch branch", async () => {
  const fake = fakeGitHub();
  await runLiveCheck({ repo: REPO, runId: RUN, gh: fake.gh, log: () => {} });
  const merges = fake.calls.filter((arguments_) => arguments_[0] === "pr" && arguments_[1] === "merge");
  assert.equal(merges.length, 1);
  assert.equal(fake.pulls[0].base, NAMES.scratch, "A's base is the scratch branch, so its merge lands there");
});

test("A11-106: a merge GitHub refuses fails the check, says why, and still removes every branch and pull request it made", async () => {
  const fake = fakeGitHub({ mergeRefused: "gh: Resource not accessible by integration (HTTP 403)" });
  const said: string[] = [];
  assert.equal(await runLiveCheck({ repo: REPO, runId: RUN, gh: fake.gh, log: (line) => { said.push(line); } }), false);
  assert.ok(said.includes("FAIL: gh: Resource not accessible by integration (HTTP 403)"));
  assert.deepEqual(fake.refs.keys().toArray(), ["main"], "nothing is left behind");
  assert.ok(fake.pulls.every((p) => p.state !== "OPEN"), "no pull request is left open");
});

test("A11-106: a repository that deletes merged branches fails the check with the reason, since the stale base cannot occur there", async () => {
  const fake = fakeGitHub({ deleteOnMerge: true });
  const said: string[] = [];
  assert.equal(await runLiveCheck({ repo: REPO, runId: RUN, gh: fake.gh, log: (line) => { said.push(line); } }), false);
  assert.ok(said.some((line) => line.includes("the repository deletes merged branches, so the stale base does not occur here")));
  assert.deepEqual(fake.refs.keys().toArray(), ["main"]);
});

test("A11-106: a branch that cannot be removed fails the check, and is named, so nothing is left unseen", async () => {
  const fake = fakeGitHub({ deleteFails: true });
  const said: string[] = [];
  assert.equal(await runLiveCheck({ repo: REPO, runId: RUN, gh: fake.gh, log: (line) => { said.push(line); } }), false, "the chain held, but the cleanup did not");
  assert.ok(said.some((line) => line.startsWith(`cleanup: could not delete ${NAMES.scratch}: gh: Forbidden (HTTP 403)`)));
  assert.ok(said.includes("FAIL: cleanup was incomplete; see the lines above"));
});

test("A11-106: the names of a run's branches are under one prefix, so a stopped run is found by it", () => {
  assert.deepEqual(liveCheckNames("r9"), { scratch: "agent-org-live-check/r9/scratch", base: "agent-org-live-check/r9/base", stacked: "agent-org-live-check/r9/stacked" });
});
