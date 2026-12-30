/**
 * agent-org#1574: THE OUTSIDE HOME OF THE BOARD REPORT, SHIPPED OFF, AND ITS SECOND ACTOR DOES NOTHING.
 *
 * Three halves, each with the control that shows it can fail:
 *   - the FLAG (`outside.board` in the project's `decisions.json`): off for an absent file, an absent key, a false, a malformed file; on only for `true`.
 *   - the SECOND ACTOR, through the real commands with a fake `gh`: on a scheduled run with the flag on and the day's work done, each command writes nothing; with the work NOT done, or on a
 *     dispatch, or with the flag off, the same command goes on to write. The `postAbsence` marker is the summary check's own guard.
 *   - the WORKFLOW'S SHAPE (`.github/workflows/board-outside.yml`): the mint only after the flag is read on, no fallback to `GITHUB_TOKEN`, the tool at a release tag and never a branch.
 *
 * Nothing here reaches GitHub: the reads run on the fake code host, and the command cases, their `gh` answered in process, are in `board-outside-commands.test.ts`.
 */
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, test } from "node:test";
import { fileURLToPath } from "node:url";

import { parse as parseYaml } from "yaml";

import { REPO } from "../../board/board-data.ts";
import { editionTitle, editionUrlIfPublished, OUTSIDE_BOARD_FLAG, outsideBoardOn, scheduledRunFindsWorkDone } from "../../board/board-discussion.ts";
import { postAbsence } from "../../board/board-summary-check/absence-comment.ts";
import { editionPosted } from "../../board-report/edition-posting.ts";
import { compareCodeUnits } from "../../lib/code-unit-order.ts";
import { present } from "../../lib/present.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { forgetActivation, substituteCodeHost } from "../../plugins/active.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import { fakeRow } from "../../plugins/fakes/code-host-rows.ts";
import { watchedRows } from "../../plugins/fakes/watched-rows.test.support.ts";
import type { FlagReading, PublishedEdition, Step, TrackerComment, Workflow } from "./board-outside.types.ts";

afterEach(() => forgetActivation());

/**
 * The fake code host serving the project's tracker, holding row #20 (the board report's issue) with the comments given, and the calls made to its rows.
 * @param comments the comments the issue holds, each with its body and creation time
 */
function tracker(comments: TrackerComment[] = []) {
  const host = createFakeCodeHost();
  host.rowsWorld.repo = REPO;
  host.rowsWorld.rows.set(20, fakeRow(host.rowsWorld, 20, { title: "The board report", labels: ["meta"], comments: comments.map((comment, id) => ({ id: id + 1, ...comment })) }));
  const watched = watchedRows(host);
  substituteCodeHost(watched.host);
  return { world: host.rowsWorld, calls: watched.calls, bodies: () => present(host.rowsWorld.rows.get(20), "the row number 20 of the rows world").comments.map((comment) => comment.body) };
}

const ROOT = fileURLToPath(new URL("../../../", import.meta.url));
const DAY = "2026-10-16";
const scratch = () => temporaryDirectory("board-outside-");

function flagWith(contents: string | null): FlagReading {
  const directory = scratch();
  const path = join(directory, "decisions.json");
  if (contents !== null) writeFileSync(path, contents);
  const said: string[] = [];
  const on = outsideBoardOn({ path, diagnostic: (line) => { said.push(line); } });
  return { on, said };
}

test("#1574: the flag is on only for `true`, and off for every other state of the file, quietly except a file that cannot be used", () => {
  assert.equal(OUTSIDE_BOARD_FLAG, "outside.board");
  assert.equal(flagWith('{ "outside.board": true }').on, true, "the positive control: the flag set reads on");
  assert.equal(flagWith(null).on, false, "no file");
  assert.equal(flagWith("{}").on, false, "no key");
  assert.equal(flagWith('{ "outside.board": false }').on, false, "false");
  assert.equal(flagWith('{ "model-routing": true }').on, false, "another key on is not this one");
  const malformed = flagWith("{ not json");
  assert.equal(malformed.on, false, "a malformed file turns every key off");
  assert.equal(malformed.said.length, 1, "and says which file, once");
  assert.equal(flagWith('{ "outside.board": "true" }').on, false, "a string is not a boolean, and the reader refuses the file");
});

test("#1574: only a SCHEDULED run with the flag on is a second actor", () => {
  assert.equal(scheduledRunFindsWorkDone({ on: true, env: { GITHUB_EVENT_NAME: "schedule" } }), true, "the positive control");
  assert.equal(scheduledRunFindsWorkDone({ on: true, env: { GITHUB_EVENT_NAME: "workflow_dispatch" } }), false, "a dispatch is a person asking, as the republish path is");
  assert.equal(scheduledRunFindsWorkDone({ on: true, env: {} }), false, "a run outside Actions has no event");
  assert.equal(scheduledRunFindsWorkDone({ on: false, env: { GITHUB_EVENT_NAME: "schedule" } }), false, "flag off: every actor behaves as it did");
});

test("#1574: the report is posted when a comment of today's title is on the issue, and a failed read is not 'posted'", () => {
  const now = new Date("2026-10-16T07:10:00Z");
  const title = `# ${editionTitle(DAY)}`;
  const seededTracker = tracker([{ body: `# ${editionTitle("2026-10-15")}\nyesterday's edition`, createdAt: "2026-10-15T07:10:00Z" }, { body: "a comment of someone's", createdAt: "2026-10-16T06:00:00Z" }]);
  assert.equal(editionPosted({ day: DAY, issue: "20", now }), false, "no comment of today's title on the issue");
  present(seededTracker.world.rows.get(20), "the row number 20 of the seeded tracker").comments.push({ id: 90, body: `${title}\nthe edition`, createdAt: "2026-10-12T07:10:00Z" });
  assert.equal(editionPosted({ day: DAY, issue: "20", now }), false, "a comment of today's title from before the window is not today's");
  present(seededTracker.world.rows.get(20), "the row number 20 of the seeded tracker").comments.push({ id: 91, body: `${title}\nthe edition`, createdAt: "2026-10-16T07:05:00Z" });
  assert.equal(editionPosted({ day: DAY, issue: "20", now }), true, "one inside it");
  const asked = seededTracker.calls.filter((call) => call.op === "editionCommentCountOf").map((call) => call.request);
  assert.ok(asked.every((request) => request.since === "2026-10-14T07:10:00.000Z"), "only the last 48 hours are read: one comment per day for months is not paged through");
  assert.ok(asked.every((request) => request.title === title && request.issue === "20"), "the title is the one `render` writes");
  seededTracker.world.failures.set("editionCommentCountOf", new Error("HTTP 502"));
  assert.equal(editionPosted({ day: DAY, issue: "20", now }), false, "a skip on a failed read would post nothing and call it done");
});

/** The fake code host holding the project's Discussions: a board-editions category and `editions` in it. */
function discussions(editions: PublishedEdition[]) {
  const host = createFakeCodeHost();
  host.rowsWorld.repo = REPO;
  host.rowsWorld.reports.board.discussions.set(REPO, { repositoryId: "R", categories: [{ id: "C", slug: "board-editions" }], editions: editions.map((edition, index) => ({ id: `D${index}`, body: "", ...edition })) });
  substituteCodeHost(host);
  return host;
}

test("#1574: the edition is published when a Discussion of today's title exists; absent, and a failed read, are null", () => {
  const url = "https://github.com/x/y/discussions/9";
  discussions([{ title: editionTitle(DAY), url }]);
  assert.equal(editionUrlIfPublished({ day: DAY }), url);
  discussions([{ title: editionTitle("2026-10-15"), url }]);
  assert.equal(editionUrlIfPublished({ day: DAY }), null, "yesterday's is not today's");
  discussions([{ title: editionTitle(DAY), url }]).rowsWorld.failures.set("discussionCategoriesOf", new Error("HTTP 502"));
  assert.equal(editionUrlIfPublished({ day: DAY }), null);
});

test("#1574: the summary check posts once however many actors run it, in either order", () => {
  const freshTracker = tracker();
  assert.equal(postAbsence({ day: DAY, issue: "20", reminder: true }), true, "the first actor writes");
  assert.equal(postAbsence({ day: DAY, issue: "20", reminder: false }), false, "the second, in the other mode, finds the marker");
  assert.equal(postAbsence({ day: "2026-10-17", issue: "20", reminder: true }), true, "positive control: another day is not 'done'");
  assert.equal(freshTracker.bodies().length, 2);
  assert.match(freshTracker.bodies()[0], /no summary for 2026-10-16/);
  assert.match(freshTracker.bodies()[0], /Posted automatically at 07:15 London/);
  assert.match(freshTracker.bodies()[1], /no summary for 2026-10-17/);
});

const WORKFLOW_PATH = ".github/workflows/board-outside.yml";
const workflowText = readFileSync(`${ROOT}${WORKFLOW_PATH}`, "utf8");
const workflow = parseYaml(workflowText) as Workflow;
const steps = workflow.jobs.act.steps;
const step = (fragment: string): Step => {
  const found = steps.filter((s) => (s.name ?? "").includes(fragment));
  assert.equal(found.length, 1, `exactly one step is named like "${fragment}"`);
  return found[0];
};
const withoutComments = (text: string) => text.split("\n").filter((line) => !/^\s*#/.test(line)).join("\n");

test("#1574: the workflow mints only after the flag is read on, never falls back to GITHUB_TOKEN, and writes only with the minted token", () => {
  const index = (s: Step) => steps.indexOf(s);
  const flag = step("Is outside.board on");
  const mint = step("Mint the project token");
  assert.equal(mint.uses?.split("@", 1)[0], "octo-sts/action");
  assert.equal(mint.with?.identity, "outside-board");
  assert.match(String(mint.with?.scope), /PROJECT_REPOSITORY/, "scoped to the project, which is a11ign/a11ign");
  assert.match(workflowText, /PROJECT_REPOSITORY: a11ign\/a11ign/);
  assert.equal(mint.if, "steps.flag.outputs.on == 'true'", "a switched-off run mints nothing");
  assert.ok(index(flag) < index(mint), "the flag is read before the mint");
  const writers = steps.filter((s) => s.env?.GH_TOKEN !== undefined);
  assert.ok(writers.length >= 4, "the republish check, the edition and the two summary checks");
  const assertWritesWithMintedToken = (writer: Step) => {
    assert.equal(writer.env?.GH_TOKEN, "${{ steps.octo-sts.outputs.token }}", `${writer.name}: the minted token`);
    assert.ok(index(mint) < index(writer), `${writer.name}: after the mint`);
    assert.match(String(writer.if), /steps\.flag\.outputs\.on == 'true'/, `${writer.name}: only with the flag on`);
  };
  for (const writer of writers) assertWritesWithMintedToken(writer);
  assert.doesNotMatch(withoutComments(workflowText), /github\.token|secrets\.GITHUB_TOKEN/, "no fallback to the token that cannot write the project");
  assert.deepEqual(workflow.jobs.act.permissions, { contents: "read", "id-token": "write" });
});

test("#1574: the tool is the newest STABLE release tag, refuses when there is none, and the project is checked out whole", () => {
  const tag = step("The tool at the newest stable release tag");
  assert.match(String(tag.run), /tag --list 'v\[0-9\]\*\.\[0-9\]\*\.\[0-9\]\*' --sort=-v:refname/);
  assert.match(String(tag.run), /exit 1/, "no tag is a refusal, not a branch");
  assert.doesNotMatch(String(tag.run), /origin\/main|checkout --detach main/, "never the branch");
  const project = present(steps.find((s) => s.with?.path === "project"), "the project checkout step of the workflow");
  assert.equal(project.with?.repository, "a11ign/a11ign");
  assert.equal(project.with?.["fetch-depth"], 0, "the merge count reads the whole history");
  const toolCheckout = present(steps.find((s) => s.with?.path === "tool"), "the tool checkout step of the workflow");
  assert.equal(toolCheckout.with?.["fetch-depth"], 0, "the tags");
  const boardRuns = steps.filter((s) => (s.run ?? "").includes("atomaut board"));
  for (const s of boardRuns) assert.equal(s["working-directory"], "project", `${s.name}: the tool serves the project it is run in`);
});

test("#1574: the schedule is the pair of crons for each of the three runs, and a dispatch republishes or does nothing", () => {
  const crons = workflow.on.schedule.map((s) => s.cron).toSorted(compareCodeUnits);
  assert.deepEqual(crons, ["17 6 * * *", "17 7 * * *", "47 6 * * *", "47 7 * * *", "8 7 * * *", "8 8 * * *"].toSorted(compareCodeUnits));
  const mode = String(step("Which run is this in London").run);
  assert.match(mode, /08:\*\) MODE=report/);
  assert.match(mode, /07:1\*\) MODE=reminder/);
  assert.match(mode, /07:4\*\) MODE=refuse/);
  assert.match(mode, /MODE=republish; else MODE=none/);
  assert.equal(step("Republish is permitted").run?.includes("board-discussion --exists"), true);
});
