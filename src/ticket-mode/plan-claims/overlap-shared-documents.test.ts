// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the queue and the board's words, in memory; nothing is read or spawned
/** module: HEY-297 -- a shared help page or test file holds no run, on the HEY board's queue of 2026-12-22 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { claimOf, heldClaims, holderClaimOf } from "../board-view/overlap-hold.ts";
import { waitNote } from "../board-view/pull-status-and-notes.ts";
import type { ViewEntry } from "../board-view/view-types-and-filters.ts";
import { enqueue } from "../queue/queue-entries-and-outcomes.ts";
import { markRunning, markStarting, recordPaths, resumeQueue } from "../queue/queue-transitions.ts";
import { emptyQueue, nextStarts } from "../queue-store/queue.ts";
import type { Ticket } from "../ticket-source/source.ts";

const REPO = "atomaut";
const PULL = "https://github.com/hey-proxie/atomaut/pull/2596";
const inRepository = (...paths: string[]): string[] => paths.map((path) => `${REPO}:${path}`);
const ticket = (key: string) => ({ key, title: key, description: "", url: "", branch: key.toLowerCase(), status: "Backlog", statusOrder: 0, team: "HEY", project: null, priority: 0 }) as Ticket;

/** The files HEY-290's open pull request changed. */
const LEARN_MEMORY_PULL = ["docs/guide/services.md", "src/ticket-mode/host-pressure/admission.test.ts", "src/ticket-mode/host-pressure/admission.ts", "src/ticket-mode/host-pressure/peaks.ts", "src/ticket-mode/jobserver/service.test.ts"];
const OWN_RENAME_PLAN = inRepository("docs/adr/0025-a-moved-folder-leaves-a-link-at-its-old-path.md", "docs/guide/services.md", "src/install/doctor.test.ts", "src/install/doctor.ts", "src/install/service.ts", "src/mcp/attention/lanes.test.ts", "src/mcp/needs-attention.ts");
const WRITER_FILING_PLAN = inRepository("docs/guide/ticket-mode.md", "src/mcp/attention/lanes.ts", "src/mcp/needs-attention.ts", "src/ticket-mode/hook.ts");
const CI_LIMITS_PLAN = inRepository(".github/workflows/ci.yml", "src/install/doctor.test.ts", "plugins/github/code-host/code-host.ts");

/** A queue of `plans`' tickets (key to paths), each plan read, with room for all of them. */
const queued = (plans: Record<string, string[]>) => {
  const keys = Object.keys(plans);
  const queue = enqueue(emptyQueue(keys.length), keys.map(ticket), { choice: { model: "opus", effort: "high" }, now: 1 });
  return recordPaths(resumeQueue(queue), new Map(Object.entries(plans)));
};

/** HEY-290 finished with its pull request open. */
const learnMemory = { ticket: ticket("HEY-290"), phase: "finished", paths: [], outcome: { kind: "ready-pr", prs: [{ repo: REPO, url: PULL }] }, pullStates: { [PULL]: "open" }, pullFiles: { [PULL]: LEARN_MEMORY_PULL } };

const started = (queue: ReturnType<typeof queued>) => nextStarts(queue, { load: 0, cores: 14 }).map((entry) => entry.ticket.key);

test("HEY-297: HEY-280 starts at once beside HEY-290's open pull request, which shares only a help page with it, and so does the run that shares only a test file with HEY-280", () => {
  const queue = queued({ "HEY-280": OWN_RENAME_PLAN, "HEY-285": WRITER_FILING_PLAN, "HEY-278": CI_LIMITS_PLAN });
  const board = { ...queue, entries: [learnMemory as never, ...queue.entries] };
  assert.deepEqual(started(board), ["HEY-280", "HEY-278"], "HEY-285 writes needs-attention.ts, as HEY-280 does");
  assert.equal(waitNote(board.entries[1], board.entries), null);
});

test("HEY-297: two runs that change one source file still take turns", () => {
  const source = inRepository("src/ticket-mode/queue-store/queue.ts", "src/ticket-mode/queue-store/queue.test.ts");
  const both = queued({ "A-1": source, "A-2": source });
  assert.deepEqual(started(both), ["A-1"], "only the first starts");
  const running = markRunning(markStarting(both, "A-1", { now: 2 }), "A-1", { workspace: "w1", pane: "w1:p1" });
  assert.deepEqual(started(running), [], "the second waits while the first runs");
  assert.equal(waitNote(running.entries[1], running.entries), "Waits on A-1: both touch src/ticket-mode/queue-store/queue.ts", "and the test file they share is not named");
  const ended = { ...running, entries: running.entries.map((entry) => (entry.ticket.key === "A-1" ? { ...entry, phase: "finished" as const } : entry)) };
  assert.deepEqual(started(ended), ["A-2"]);
});

const PAGES = inRepository("docs/guide/services.md", "README.md", "src/a.test.ts", "ui/test/");
const run = (over: Record<string, unknown>) => ({ ticket: { key: "A" }, projectRepo: REPO, phase: "queued", ...over }) as unknown as ViewEntry;
const NOTHING = { paths: [], repoWide: null };

test("HEY-297: a plan of only docs and tests claims nothing, and not its repository, queued or running", () => {
  assert.deepEqual(claimOf(run({ paths: PAGES })), NOTHING);
  assert.deepEqual(holderClaimOf(run({ phase: "running", paths: PAGES })), NOTHING);
  const withChangeset = run({ paths: [...PAGES, ...inRepository(".changeset/a.md")] });
  assert.deepEqual(claimOf(withChangeset), NOTHING, "a changeset beside them changes nothing");
  const committedDocument = run({ phase: "running", paths: PAGES, committedFiles: inRepository("docs/guide/services.md") });
  assert.deepEqual(holderClaimOf(committedDocument), NOTHING);
  assert.deepEqual(heldClaims([run({ phase: "running", paths: PAGES })], []), [], "and a planner is shown no path of it");
});

test("HEY-297: a pull request or a Region of only docs claims nothing either, where no plan names a file", () => {
  const pulls = { outcome: { kind: "ready-pr", prs: [{ repo: REPO, url: PULL }] }, pullStates: { [PULL]: "open" }, pullFiles: { [PULL]: ["docs/a.md"] } };
  assert.deepEqual(claimOf(run({ ...pulls, regionPaths: [":src/b.ts"] })), NOTHING);
  assert.deepEqual(holderClaimOf(run({ phase: "running", ...pulls })), NOTHING);
  assert.deepEqual(claimOf(run({ regionPaths: [":docs/a.md"] })), NOTHING);
  assert.deepEqual(holderClaimOf(run({ phase: "running", regionPaths: [":docs/a.md"] })), NOTHING);
});

test("HEY-297: a run at work with no plan that has committed only a test or a help page holds no repository, and keeps the source its Region names", () => {
  const committed = inRepository("src/a.test.ts", "docs/a.md");
  assert.deepEqual(holderClaimOf(run({ phase: "running", committedFiles: committed })), NOTHING);
  assert.deepEqual(holderClaimOf(run({ phase: "running", committedFiles: committed, regionPaths: [":src/b.ts"] })), { paths: inRepository("src/b.ts"), repoWide: null });
});

test("HEY-297: a source folder claim holds its source files and no test file in it", () => {
  const queue = queued({ "A-1": inRepository("src/x/"), "A-2": inRepository("src/x/a.test.ts"), "A-3": inRepository("src/x/a.ts") });
  assert.deepEqual(started(queue), ["A-1", "A-2"]);
});
