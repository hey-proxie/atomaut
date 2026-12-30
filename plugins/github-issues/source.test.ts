import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { present } from "../../src/lib/present.ts";
import { fakePluginDependencies } from "../../src/plugins/fakes/dependencies.ts";
import { hasFeatures } from "../../src/plugins/has-features.ts";
import type { ServiceCall } from "../../src/plugins/manifest/dependencies.types.ts";
import { FAKE_REPO, fakeGitHub, fakeIssue } from "./fake-github.ts";
import type { FakeIssue } from "./fake-github.types.ts";
import { create, doctorChecks } from "./index.ts";
import { numberOf, priorityOf, stateOf, ticketLabelsOf } from "./mapping.ts";
import type { CallAttempt, MissingTicketFailure, SourceWithFake } from "./source.types.ts";
import type { Milestone } from "./source/scope.types.ts";

const TOKEN_FILE = "/k/token";
const PLAN = "/plans/A-0001-plan-x.md";

test("the mapping: a state label, a closing reason, a priority label and a label group each read as Linear's", () => {
  assert.equal(stateOf({ state: "open", state_reason: null }, []).name, "Backlog", "an open issue with no state label is in Backlog");
  assert.equal(stateOf({ state: "open", state_reason: null }, ["state: Todo", "State: in progress"]).name, "In Progress", "the later of two state labels, in any case");
  assert.equal(stateOf({ state: "open", state_reason: null }, ["state: Done", "state: Nowhere"]).name, "Backlog", "a state label naming a closed or unknown state is ignored");
  assert.deepEqual(["completed", "not_planned", "duplicate", null].map((reason) => stateOf({ state: "closed", state_reason: reason }, []).name), ["Done", "Canceled", "Duplicate", "Done"]);
  assert.deepEqual([priorityOf([]), priorityOf(["priority: low", "priority: High"]), priorityOf(["priority: someday"])], [0, 2, 0]);
  assert.deepEqual(ticketLabelsOf(["Bucket: Bug", "docs", "state: Todo", "priority: low"]), [{ name: "Bug", group: "Bucket" }, { name: "docs", group: null }]);
  assert.deepEqual([numberOf("GH", "gh-12"), numberOf("GH", "XY-12"), numberOf("GH", "GH-")], [12, null, null]);
});

test("read gives an issue's state, priority, labels, milestone, parent and open sub-issues; a pull request's number is no ticket", async () => {
  const { source } = sourceOver([
    fakeIssue(1, { labels: ["state: Todo", "priority: urgent", "Bucket: Bug"], milestone: 3 }), fakeIssue(2, { parent: 1 }), fakeIssue(3, { parent: 1, state: "closed", state_reason: "completed" }),
    fakeIssue(4, { pullRequest: true }),
  ], [{ number: 3, title: "Ticket mode", description: "github.com/acme/app" }]);
  const ticket = await source.read("GH-1");
  assert.deepEqual(ticket && { status: ticket.status, statusType: ticket.statusType, priority: ticket.priority, labels: ticket.labels, project: ticket.project, projectSummary: ticket.projectSummary, children: ticket.children, branch: ticket.branch },
    { status: "Todo", statusType: "unstarted", priority: 1, labels: [{ name: "Bug", group: "Bucket" }], project: "Ticket mode", projectSummary: "github.com/acme/app", children: ["GH-2"], branch: "gh-1" });
  const second = await source.read("GH-2");
  assert.equal(second?.parent, "GH-1");
  assert.equal(await source.read("GH-4"), null, "a pull request shares the issue numbers, and is not a ticket");
  const assigned = await source.assigned();
  assert.deepEqual(assigned.map(({ key }) => key), ["GH-1", "GH-2"], "the token holder's open issues, without the closed one or the pull request");
});

test("HEY-312: texts gives each issue's priority from its labels, as read does", async () => {
  const { source } = sourceOver([fakeIssue(1, { labels: ["priority: urgent"] }), fakeIssue(2)]);
  const texts = await source.texts(["GH-1", "GH-2"]);
  assert.deepEqual([...texts].map(([key, { priority }]) => [key, priority]), [["GH-1", 1], ["GH-2", 0]]);
});

test("a state move writes the state label, a move back takes it off, and a name outside the workflow keeps the state with a note", async () => {
  const { source, github } = sourceOver([fakeIssue(1)]);
  const started = await source.moveToWorkingState("GH-1", "In Progress");
  assert.deepEqual(started, { moved: { from: "Backlog", to: "In Progress" }, note: null });
  assert.deepEqual(github.held.get(1)?.labels, ["state: In Progress"]);
  assert.deepEqual(await source.moveToWorkingState("GH-1", "In Progress"), { moved: null, note: null }, "a started ticket is left where it is");
  assert.equal(await source.restoreState("GH-1", started.moved), null);
  assert.deepEqual(github.held.get(1)?.labels, [], "back in Backlog, which has no label");
  const moved = await source.moveToWorkingState("GH-1", "Doing");
  assert.match(moved.note ?? "", /no state named "Doing"/);
});

test("a plan is kept as a comment once, moves a Backlog ticket to the planned state, downloads as its file, and a re-plan deletes it", async () => {
  const { source, github } = sourceOver([fakeIssue(1)]);
  assert.equal(await source.attachPlan("GH-1", [PLAN], "Planned"), null);
  await source.attachPlan("GH-1", [PLAN], "Planned");
  assert.equal(github.held.get(1)?.comments.length, 1, "the file already kept is not posted again");
  const ticket = await source.read("GH-1");
  assert.deepEqual([ticket?.status, ticket?.uploads], ["Planned", ["A-0001-plan-x.md"]]);
  const thread = await source.readComments("GH-1");
  assert.deepEqual(thread.comments, [], "a plan comment is a file, not discussion");
  await assertDownloadsPlan(source, present(ticket, "the ticket under test"));
  await source.detachPlan("GH-1", ["A-0001-plan-x.md"]);
  const detached = await source.read("GH-1");
  assert.deepEqual(detached?.uploads, []);
});

/** Downloads the plan of `ticket` from `source` into a directory of its own, checks that it is the one file attached, and removes the directory. */
async function assertDownloadsPlan(source: ReturnType<typeof sourceOver>["source"], ticket: Parameters<ReturnType<typeof sourceOver>["source"]["download"]>[0]): Promise<void> {
  const directory = mkdtempSync(join(tmpdir(), "github-issues-"));
  try {
    const [path, ...rest] = await source.download(ticket, directory);
    assert.deepEqual([readFileSync(path, "utf8"), rest], ["# The plan\n", []]);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

test("undoAutomaticCompletion reopens an issue GitHub closed from a commit, in its labelled state, and leaves a person's closing alone", async () => {
  const byCommit = { event: "closed", commit_id: "abc123", actor: { type: "User" } };
  const byPerson = { event: "closed", commit_id: null, actor: { type: "User" } };
  const { source, github } = sourceOver([
    fakeIssue(1, { state: "closed", state_reason: "completed", labels: ["state: In Review"], events: [byCommit] }), fakeIssue(2, { state: "closed", state_reason: "completed", events: [byPerson] }), fakeIssue(3),
  ]);
  assert.deepEqual(await source.undoAutomaticCompletion("GH-1", "partial: reopened"), { reopened: { from: "Done", to: "In Review" }, by: "integration", note: null });
  assert.deepEqual([github.held.get(1)?.state, github.held.get(1)?.comments.map(({ body }) => body)], ["open", ["partial: reopened"]]);
  assert.deepEqual(await source.undoAutomaticCompletion("GH-2", "x"), { reopened: null, by: "person", note: null });
  assert.equal(github.held.get(2)?.state, "closed");
  const undone = await source.undoAutomaticCompletion("GH-3", "x");
  assert.equal(undone.by, "none");
});

test("complete closes an open ticket with its comment and leaves a canceled one alone", async () => {
  const { source, github } = sourceOver([fakeIssue(1), fakeIssue(2, { state: "closed", state_reason: "not_planned" })]);
  await source.complete("GH-1", "merged: done");
  assert.deepEqual([github.held.get(1)?.state, github.held.get(1)?.state_reason, github.held.get(1)?.comments.map(({ body }) => body)], ["closed", "completed", ["merged: done"]]);
  await source.complete("GH-2", "merged: done");
  assert.deepEqual([github.held.get(2)?.state_reason, github.held.get(2)?.comments], ["not_planned", []]);
});

test("pull requests are read from the issue's cross-references, and a blocker carries its branch and pull requests", async () => {
  const pull = { html_url: "https://github.com/acme/app/pull/9", title: "feat: the fix", state: "closed", merged_at: "2026-11-13T10:00:00Z" };
  const { source } = sourceOver([fakeIssue(1, { blockedBy: [2] }), fakeIssue(2, { labels: ["state: In Review"], crossReferences: [pull] })]);
  const states = await source.pullStates(["GH-2"]);
  assert.deepEqual(states.get("GH-2"), { [pull.html_url]: "merged" });
  const blockers = await source.blockers(["GH-1", "GH-404"]);
  assert.deepEqual(blockers.get("GH-1"),
    [{ key: "GH-2", state: "started", status: "In Review", branch: "gh-2", pulls: { [pull.html_url]: "merged" }, titles: { [pull.html_url]: "feat: the fix" } }]);
});

test("a blocker in another repository is named by its address, and its pull requests are read from its own repository's timeline", async () => {
  const own = { html_url: "https://github.com/acme/other/pull/4", title: "fix: the other side", state: "open", merged_at: null };
  const { source, github } = sourceOver([fakeIssue(1, { blockedBy: [50] }), fakeIssue(50, { repo: "acme/other", labels: ["state: In Progress"], crossReferences: [own] })]);
  const blockedBy = await source.blockers(["GH-1"]);
  assert.deepEqual(blockedBy.get("GH-1"),
    [{ key: "https://github.com/acme/other/issues/50", state: "started", status: "In Progress", pulls: { [own.html_url]: "open" }, titles: { [own.html_url]: "fix: the other side" } }]);
  assert.ok(github.requests.some(({ path }) => path.startsWith("/repos/acme/other/issues/50/timeline")), "the timeline is asked of the blocker's own repository");
  assert.ok(github.requests.every(({ path }) => !path.startsWith(`/repos/${FAKE_REPO}/issues/50`)), "nothing about the blocker is asked of the configured repository");
});

test("the settings are refused by name: a repository that is not owner/name, a prefix that is not a word, and an unreadable token", () => {
  const dependencies = fakePluginDependencies();
  assert.throws(() => create({ repo: "tracker" }, dependencies), /tickets\.providers\.tracker\.repo must name the repository/);
  assert.throws(() => create({ repo: FAKE_REPO, prefix: "G H" }, dependencies), /tickets\.providers\.tracker\.prefix must be letters/);
  assert.throws(() => create({ repo: FAKE_REPO, token: { path: "/k/none" } }, dependencies), /the GitHub token file \/k\/none cannot be read/);
});

test("every call goes through the board's outside client (A11-436), which owns timing and retries, and a POST is made once so a comment is never posted twice", async () => {
  const github = fakeGitHub([fakeIssue(1)]);
  const calls: CallAttempt[] = [];
  const outside: ServiceCall = (attempt, options) => {
    calls.push({ once: options?.once === true });
    return attempt(new AbortController().signal);
  };
  const readFile = (path: string): string => (path === TOKEN_FILE ? "ghp_x\n" : (() => { throw new Error(`ENOENT: ${path}`); })());
  const source = create({ repo: FAKE_REPO, token: { path: TOKEN_FILE } }, fakePluginDependencies({ fetch: github.fetch, readFile, outside }));
  assert.ok(hasFeatures(source, "comment"));
  await source.comment("GH-1", "a note");
  assert.equal(calls.length, github.requests.length, "no request bypasses the client");
  assert.deepEqual(calls.map(({ once }) => once), github.requests.map(({ method }) => method === "POST"), "a POST is made once, every other call may be tried again");
});

function sourceOver(issues: FakeIssue[], milestones: Milestone[] = []): SourceWithFake {
  const github = fakeGitHub(issues, milestones);
  const files: Record<string, string> = { [TOKEN_FILE]: "ghp_x\n", [PLAN]: "# The plan\n" };
  const readFile = (path: string): string => {
    if (Object.hasOwn(files, path)) return files[path];
    throw new Error(`ENOENT: ${path}`);
  };
  const source = create({ repo: FAKE_REPO, token: { path: TOKEN_FILE } }, fakePluginDependencies({ fetch: github.fetch, readFile }));
  assert.ok(hasFeatures(source, "attachPlan", "blockers", "comment", "complete", "detachPlan", "moveToWorkingState", "pullStates", "readComments", "restoreState", "search", "texts", "undoAutomaticCompletion"));
  return { source, github };
}

test("HEY-8: GitHub Issues has no setup operations, so doctor warns that the tracker cannot be checked and offers nothing", async () => {
  const rows = await doctorChecks({ repo: FAKE_REPO, token: { path: "/no/token" } }, fakePluginDependencies({ readFile: () => "ghp_x" }));
  assert.deepEqual(rows.at(-1), { name: "tracker states", ok: true, warning: true, detail: "this tracker cannot be checked: it has no setup operations", fix: "check by hand that the states and labels its settings name are there" });
  assert.equal(create({ repo: FAKE_REPO, token: { path: "/no/token" } }, fakePluginDependencies({ readFile: () => "ghp_x" })).setup, undefined);
});

const isMissingTicketFailure = (error: unknown): boolean => (error as MissingTicketFailure).ticketMissing === true;

test("HEY-272: a comment or a completion on an issue the repository does not have carries the missing-ticket marker", async () => {
  const { source } = sourceOver([]);
  await assert.rejects(source.comment("GH-9", "a note"), isMissingTicketFailure);
  await assert.rejects(source.complete("GH-9", "a note"), isMissingTicketFailure);
});

test("HEY-272: a search finds a closed issue when closed ones are asked for, and not otherwise", async () => {
  const { source } = sourceOver([fakeIssue(1, { state: "closed", state_reason: "completed", title: "A closed one" })]);
  const closedHits = await source.search("closed one", { closed: true });
  assert.equal(closedHits.length, 1);
  const openHits = await source.search("closed one");
  assert.equal(openHits.length, 0);
});

test("HEY-420: a search to compare by likeness answers every open issue, since GitHub's own holds only those with every word", async () => {
  const { source } = sourceOver([
    fakeIssue(1, { title: "board restart drops the held note" }), fakeIssue(2, { title: "the settings page is stale" }),
    fakeIssue(3, { title: "a closed one", state: "closed", state_reason: "completed" }),
  ]);
  const words = "held note drops at board restart";
  assert.deepEqual(await source.search(words), []);
  const compared = await source.search(words, { alike: true });
  assert.deepEqual(compared.map(({ key }) => key), ["GH-1", "GH-2"]);
});
