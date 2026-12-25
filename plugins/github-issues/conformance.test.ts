// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- GitHub is a recorded `fetch` that answers the REST calls from a small in-memory repository (`fake-github.ts`); nothing reaches GitHub
import { test } from "node:test";
import assert from "node:assert/strict";
import { runTrackerConformance } from "../../src/plugins/conformance/tracker.ts";
import { fakePluginDeps as fakePluginDependencies } from "../../src/plugins/fakes/deps.ts";
import { defaultCatalog, pluginNamed } from "../../src/plugins/registry.ts";
import { FAKE_REPO, fakeGitHub, fakeIssue } from "./fake-github.ts";
import { create } from "./index.ts";

const TOKEN_FILE = "/k/github-issues.token";
const dependenciesOver = (fetch: typeof globalThis.fetch) => fakePluginDependencies({ fetch, readFile: (path) => (path === TOKEN_FILE ? "ghp_x\n" : (() => { throw new Error("ENOENT"); })()) });

test("the GitHub Issues plugin passes the tracker contract suite, every check its operations take part in", async () => {
  const github = fakeGitHub([fakeIssue(1), fakeIssue(2)]);
  const source = create({ repo: FAKE_REPO, token: { path: TOKEN_FILE } }, dependenciesOver(github.fetch));
  const plugin = pluginNamed(defaultCatalog(), "github-issues");
  assert.equal(plugin?.concern, "tracker", "the registry finds the plugin as a tracker");
  const result = await runTrackerConformance(source, { known: "GH-1", missing: "GH-404", other: "GH-2" });
  assert.deepEqual(result.skipped.map(({ check }) => check).filter((check) => !check.startsWith("writing ") && !/^(people|scoped|changedSince|labelled|createTicket|setState|link|unlink|activeTicketCount|closedTickets|archive|setup\.createState|setup\.createLabel|setup\.createEpic|setup\.findEpic) /.test(check)), [],
    "the plugin implements every optional operation but people, scoped, the writer tooling and contract 1.10's createTicket, setState and link (A11-476), contract 1.11's upkeep (A11-535) and 1.12's unlink (A11-507) and 1.13's labelled (A11-559) and 1.14's setup (HEY-8) and 1.16's changedSince (HEY-288), so the suite skips none other");
  for (const check of [
    "complete finishes a ticket once and leaves a finished one alone", "claim records the claimant, claims reads the latest one back, and a repeated claim changes nothing",
    "addBlockers records a relation once, and again without error", "readComments answers each comment's author, ISO time and body, and is refused for a key the tracker has none of",
    "detachPlan of a title the ticket has no attachment under changes nothing and is no error", "undoAutomaticCompletion answers who completed the ticket, moves back only the integration's completion, and is refused for a key the tracker has none of",
    "projects lists the open projects by id and name", "projectPage pages a project's tickets", "search of no words finds nothing",
  ]) assert.ok(result.passed.includes(check), `passed: ${check}`);
  assert.equal(github.held.get(1)?.state, "closed", "the suite's complete closed the issue in the recorded repository");
  assert.deepEqual(github.held.get(1)?.blockedBy, [2], "GH-2 blocks GH-1 once");
  assert.deepEqual(github.held.get(1)?.comments.map(({ body }) => body).filter((body) => body.startsWith("atomaut: claimed")), ["atomaut: claimed by conformance.a", "atomaut: claimed by conformance.b"], "the repeated claim wrote no comment");
  assert.ok(github.requests.every(({ path }) => !path.includes("://")), "every request went to the fake's API");
});
