/**
 * #2619 (child 3d of #69): THE PROJECT'S VOCABULARY -- the row template's field names and the
 * label/milestone/lane-prefix/shared-resource words the machinery reads (ADR 0040, decision 1, surface 2),
 * read from `.agent-org/project.json`'s `vocabulary` key by `project-vocabulary.ts`.
 *
 * Four claims, each with its control in this file:
 *   1. a11ign's declaration, read through the reader, gives EXACTLY today's values for every label,
 *      milestone, lane/session/answer prefix, template field, the `Fleet` question and every shared-resource
 *      pattern -- one assertion per constant, including each of the row's own nine labels.
 *   2. a walk of the tool's `src` finds NO quoted status word, `lane:`/`session:`/`answer:` prefix
 *      or milestone title as a real CODE literal outside the vocabulary module -- the ratchet ADR 0040
 *      measured at 43 files and this row promised to end at 0. Comments are stripped first, this repo's own
 *      convention (`lib/blank-comments.ts`'s `blankComments`): a comment MENTIONING a word is not the
 *      same defect as CODE reading it. The collisions that are not vocabulary are declared below with
 *      their reasons, and since #3232 the invariant is judged against the base the change merges into:
 *      a hit this change ADDS must be declared, and one it removes passes (`lib/test-runs/pin-ratchet.ts`).
 *   3. a SECOND project's vocabulary, run through the same reader, changes what `row-file.ts` refuses (a
 *      milestone it does not have, a label outside its set), what `row-claim/runner-rule.ts`'s lane rule
 *      reads, and, with an empty `resources` list, what `acceptance-commands.ts` would let an Acceptance
 *      run -- through the injectable seams those three files now carry for exactly this reason, mirroring
 *      `row-claim/file-overlap-rule.ts`'s own `deps` pattern. This is what "project-agnostic" means and the
 *      only thing that shows the reader is not a11ign's constants in a trench coat.
 *   4. each field is REFUSED naming it when missing or mistyped, never answered with a11ign's value.
 *
 * This file imports `labelsOutOfRelease` and `saysOutOfRelease` from `row-file.ts`, whose closure also defines `openMilestones`, a `gh api` read: every call here is pure, and nothing in this file calls or spawns `openMilestones`.
 */
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: openMilestones
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { blankComments } from "../lib/blank-comments.ts";
import { compareCodeUnits } from "../lib/code-unit-order.ts";
import { judgePin, type Declaration } from "../lib/test-runs/pin-ratchet.ts";
import { TOOL_ROOT } from "./tool-copy/copied-tool-fixture.ts";
import type { ParseOutcome } from "./project-vocabulary.types.ts";
import {
  ACCEPTANCE_FIELD, ANSWER_PREFIX, BACKLOG_LABEL, BLOCKED_LABEL, CLAIM_LABEL, CLOSES_FIELD, FLEET_FIELD,
  FLEET_QUESTION, LANES_FILE_PATH, LANE_ANY_LABEL, LANE_PREFIX, NEEDS_CHAIRMAN_LABEL, OUT_OF_RELEASE_LABEL,
  OUT_OF_RELEASE_MILESTONE, READY_LABEL, RESOURCES, ROAD_TO_VERSION_ONE_MILESTONE, SESSION_PREFIX,
  STARTED_LABEL, DECLINED_FROM_READY_LABEL, parseVocabulary,
} from "../project/project-vocabulary.ts";
import { HOME_CHECKOUT, ProjectDeclarationRefusal } from "../project/project-config.ts";
import { labelsOutOfRelease, saysOutOfRelease } from "../row-file/title-kind-and-label-refusals.ts";
import { laneReason } from "../row-claim/runner-rule.ts";
import { resourcePatternsFrom } from "../acceptance-commands/command-classes-and-declarations.ts";
import { NEEDS_CHAIRMAN } from "../messaging/sources/requests.ts";
import { trackedTopLevelDirectories } from "../specs/region-paths.ts";
import {
  IN_PROGRESS_LABEL as SUMMARY_IN_PROGRESS, NEEDS_CHAIRMAN_LABEL as SUMMARY_NEEDS_CHAIRMAN, READY_LABEL as SUMMARY_READY,
} from "../messaging/sources/summary.ts";
import { withFieldAt, withoutFieldAt } from "./fixtures/document-edits.ts";

/** #1650: these subtests assert a11ign's shared-resource vocabulary (docs/project-tree-dependency.md, row 1650). The fixture's project.json declares `vocabulary.resources: []`, so the list is empty there, and a11ign's 15 patterns are read from its own declaration. */
const SKIP_FIXTURE = trackedTopLevelDirectories().includes("packages") ? false
  : "the fixture's vocabulary.resources is [], so the 15 a11ign patterns are absent there: these subtests read a11ign's declared vocabulary, which only the a11ign checkout carries";

test("a11ign's vocabulary holds each of the nine labels the row names", () => {
  const pairs: [unknown, string][] = [
    [READY_LABEL, "ready"],
    [BACKLOG_LABEL, "backlog"],
    [CLAIM_LABEL, "in-progress"],
    [STARTED_LABEL, "started"],
    [NEEDS_CHAIRMAN_LABEL, "needs:chairman"],
    [LANE_PREFIX, "lane:"],
    [SESSION_PREFIX, "session:"],
    [ANSWER_PREFIX, "answer:"],
    [OUT_OF_RELEASE_LABEL, "out-of-release"],
  ];
  for (const [actual, expected] of pairs) assert.equal(actual, expected);
});

test("a11ign's vocabulary holds today's remaining label, milestone, lane-file and template-field values", () => {
  const pairs: [unknown, string][] = [
    [DECLINED_FROM_READY_LABEL, "was-ready"],
    [BLOCKED_LABEL, "blocked"],
    [LANE_ANY_LABEL, "lane:any"],
    [ROAD_TO_VERSION_ONE_MILESTONE, "Road to version one"],
    [OUT_OF_RELEASE_MILESTONE, "Out of release"],
    [LANES_FILE_PATH, "docs/lane-ownership.json"],
    [ACCEPTANCE_FIELD, "Acceptance"],
    [CLOSES_FIELD, "Closes"],
    [FLEET_FIELD, "Fleet"],
    [FLEET_QUESTION, "Does the acceptance need the fleet or the lab"],
  ];
  for (const [actual, expected] of pairs) assert.equal(actual, expected);
});

test("a11ign's vocabulary holds all 15 shared-resource patterns, each with its reason and its `named` flag", { skip: SKIP_FIXTURE }, () => {
  assert.equal(RESOURCES.length, 15);
  assert.equal(RESOURCES.filter((r) => r.named).length, 5,
    "systemctl, systemd, the Proxmox key, the corpus remote and \"on the lab\" are NAMED, not invoked");
  assert.ok(RESOURCES.some((r) => r.pattern.test("fleet:status")), "the invocation ban still matches fleet:");
  assert.ok(RESOURCES.some((r) => r.pattern.test("systemctl restart x")), "the named ban still matches systemctl");
});

test("POSITIVE CONTROL: a11ign's declaration file on disk carries the vocabulary key, not a constant read into the test", () => {
  const text = readFileSync(join(HOME_CHECKOUT, ".agent-org/project.json"), "utf8");
  assert.ok(text.includes("\"vocabulary\""));
  assert.ok(text.includes("\"needs:chairman\""));
});

const VOCAB_HIT_PATTERN =
  /["'`](ready|backlog|in-progress|started|was-ready|needs:chairman|out-of-release|blocked)["'`]|["'`](lane|session|answer):|Road to version one|Out of release/g;

test("POSITIVE CONTROL: the walk finds a planted literal in a fixture file", () => {
  const directory = mkdtempSync(join(tmpdir(), "project-vocabulary-walk-"));
  try {
    writeFileSync(join(directory, "planted.mjs"), "export const LABEL = \"needs:chairman\";\n");
    assert.deepEqual(walkForVocabularyHits(directory, new Set()), { [join(directory, "planted.mjs")]: ["\"needs:chairman\""] });
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("POSITIVE CONTROL: a comment MENTIONING a vocabulary word is not a CODE hit", () => {
  const directory = mkdtempSync(join(tmpdir(), "project-vocabulary-walk-comment-"));
  try {
    writeFileSync(join(directory, "commented.mjs"), "// the \"ready\" label, mentioned, never read\nexport const X = 1;\n");
    assert.deepEqual(walkForVocabularyHits(directory, new Set()), {});
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

/**
 * One entry per DISTINCT literal per file, named `<file relative to src> <literal>`: a repeat of a declared literal in the same file is the same finding.
 *
 * @param file the file's path, relative to src
 * @param literal the literal the walk found in it
 */
const hitName = (file: string, literal: string): string => `${file} ${literal}`;

const nonVocabulary = (file: string, literals: string[], reason: string): Declaration[] =>
  literals.map((literal) => ({ name: hitName(file, literal), reason }));

/**
 * Real collisions with the scan pattern that are NOT this project's vocabulary -- named here with their reasons, never silently absorbed. They
 * are a RATCHET since #3232 (the same shape `project-config.test.ts`'s `DECLARED_CARRIERS` takes): a hit a change ADDS must be declared on
 * its own entry, so two changes that each add one are each judged against their own base, and a hit that goes away needs nothing edited.
 * `claims/claim-labels.ts` keeps the four claim labels: it may import nothing, so moving them would break that or state each fact twice.
 * `pr-hold-state.ts` spells its own `blocked`, since it must not import `worker-state.ts`, which reads the file system.
 */
const DECLARED_NON_VOCABULARY_HITS: Declaration[] = [
  ...nonVocabulary("ticket-mode/worker-files/brief-fixture.ts", ['"started"'], "a tracker state's type in the briefs' tests, not a label"),
  ...nonVocabulary("engineer-route/engineer-route-fixture.ts", ['"ready"'], "the rows the engineer-route tests feed the reader, moved out of a test file"),
  ...nonVocabulary("packaging/board-snapshot/board-snapshot-fixture.ts", ['"ready"'], "the rows the board-snapshot tests feed the reader, moved out of a test file"),
  ...nonVocabulary("packaging/row-claim-own-pr-health-rule/own-pr-health-fixture.ts", ['"in-progress"', '`session:'], "the claimed rows the own-pull-request rule's tests feed it, moved out of a test file"),
  ...nonVocabulary("messaging/replies/reply-cli-fixture.ts", ['"lane:', '"ready"'], "the rows and labels the messaging tests feed the reader, moved out of a test file"),
  ...nonVocabulary("engineer-route/engineer-route-fixture.ts", ['"ready"'], "the rows the engineer-route tests feed the reader, moved out of a test file"),
  ...nonVocabulary("messaging/replies/reply-fixture.ts", ['"in-progress"', '"lane:', '"ready"'], "the rows and labels the messaging tests feed the reader, moved out of a test file"),
  ...nonVocabulary("messaging/sources/requests-fixture.ts", ['"needs:chairman"'], "the rows and labels the messaging tests feed the reader, moved out of a test file"),
  ...nonVocabulary("messaging/sources/requests.ts", ['"needs:chairman"'], "a leaf module's own copy of a vocabulary label, pinned equal to it below"),
  ...nonVocabulary("messaging/sources/summary.ts", ['"ready"', '"in-progress"', '"needs:chairman"'], "a leaf module's own copy of vocabulary labels, pinned equal to them below"),
  ...nonVocabulary("mcp/check-in/check-in-text.ts", ['"started"'], "the kind of a run's `started` event in its log, which `check_in` words, not a board label"),
  ...["record.ts", "record.types.ts", "samples.ts"].flatMap((file) => nonVocabulary(`ticket-mode/retro-figures/${file}`, ['"started"'], "the kind of a run's `started` event in its log, which `retro` reads (HEY-440), not a board label")),
  ...nonVocabulary("monitoring/replay-fixture.ts", ['"started"'], "the event Vector gives systemd's started-or-finished line (HEY-289), not a label"),
  ...nonVocabulary("monitoring/own-journal/rules.ts", ['"started"'], "the same event, counted from a host's own journal (HEY-321), not a label"),
  ...nonVocabulary("ticket-mode/board-figures/figures.ts", ['"blocked"', '"ready"'], "two values of the `reason` label of the board's queue figures (HEY-338), not labels"),
  ...nonVocabulary("claims/claim-labels.ts", ['"ready"', '"was-ready"', '"in-progress"', '"started"'], "the import-free leaf the claim-lifecycle labels are defined in (#804)"),
  ...nonVocabulary("claims/session-claim.ts", ['`session:'], "the command's own name at the start of what it prints"),
  ...nonVocabulary("commands.ts", ['"session:'], "the command table's name for `session:claim`, a command and not a session label"),
  ...nonVocabulary("ticket-mode/ticket-picking/pick-taken.ts", ['"started"'], "Linear's state type for work begun, read from the tracker, not a board label"),
  ...nonVocabulary("ticket-mode/idle-fill/detect.ts", ['"backlog"'], "Linear's state type for a ticket not yet begun, read from the tracker (A11-559), not the backlog label"),
  ...nonVocabulary("ticket-mode/unblocked/detect.ts", ['"backlog"'], "Linear's state type for a ticket not yet begun, read from the tracker (HEY-171), not the backlog label"),
  ...nonVocabulary("plugins/conformance/tracker.ts", ['"backlog"'], "Linear's state type for a ticket not yet begun, which the contract suite expects of labelled() (A11-559), not the backlog label"),
  ...nonVocabulary("ticket-mode/queue/queue-round-pulls.ts", ['"started"'], "the kind of a run's `started` event in its log, read to find the round that never started (HEY-196), not a board label"),
  ...nonVocabulary("ticket-mode/start-order/kept-slot.ts", ['"started"'], "the kind of a run's `started` event in its log, read to see that it has not started since it was planned (HEY-276), not a board label"),
  ...nonVocabulary("ticket-mode/board-routes/run-changes-route.ts", ['"started"'], "the same run event, one of the kinds the route answers as news, not a board label"),
  ...nonVocabulary("ticket-mode/ticket-process/pass.ts", ['"started"'], "the step of a `ticket-process` event in the run log, that a ticket's process was started (HEY-261), not a board label"),
  ...nonVocabulary("ticket-mode/idle-fill/sweep.ts", ['"started"'], "the kind of a run's `started` event in its log, read to see how its last run ended (A11-559), not a board label"),
  ...nonVocabulary("ticket-mode/board-view/idle-blocker.ts", ['"started"'], "Linear's state type for work begun, read from the tracker, not a board label"),
  ...nonVocabulary("ticket-mode/board-view/overlap-stack.ts", ['"started"'], "Linear's state type for work begun, as a run it stacks on stands in for a blocker the tracker lists (A11-374), not a board label"),
  ...nonVocabulary("ticket-mode/board-view/waits-on.ts", ['"started"'], "Linear's state type for work begun, on the blocker the overlap stack stands in for (A11-374), not a board label"),
  ...nonVocabulary("plugins/contracts/tracker.types.ts", ['"started"'], "the state type the contract's setup creates a state with (HEY-8), the tracker's own word, not a board label"),
  ...nonVocabulary("ticket-mode/server/new-ticket-requests.ts", ['"backlog"'], "the after value of a new-ticket request that keeps its tickets unqueued (A11-420), not the backlog label"),
  ...nonVocabulary("ticket-mode/queue/run-log.ts", ['"started"'], "the kind of a run's `started` event in its log, not a board label"),
  ...nonVocabulary("ticket-mode/queue/run-log.types.ts", ['"started"'], "the kind of a run's `started` event in its log, not a board label"),
  ...nonVocabulary("ticket-mode/idle-queue/idle-time.ts", ['"started"'], "the kind of a run's `started` event in its log, not a board label"),
  ...nonVocabulary("ticket-mode/queue/queue-transitions.ts", ['"started"'], "logs a run's `started` event, not a board label"),
  ...nonVocabulary("ticket-mode/board-view/run-timeline.ts", ['"started"'], "rebuilds a run's `started` event, not a board label"),
  ...nonVocabulary("ticket-mode/run-history/run-timeline.types.ts", ['"started"'], "rebuilds a run's `started` event, not a board label"),
  ...nonVocabulary("packaging/row-file/row-file-fixture.ts", ['"backlog"', '"lane:', '"ready"', 'Road to version one'], "the labels and milestone of the rows the row-file tests file, moved out of a test file"),
  ...nonVocabulary("ticket-mode/server/board-fixture.ts", ['"started"'], "a test ticket's state type for work begun, not a board label"),
  ...nonVocabulary("packaging/work-gate/gate-builders-fixture.ts", ['"backlog"', '"in-progress"', '"lane:', '"ready"', '`session:'], "the labels of the rows the work gate's tests feed it, moved out of a test file"),
  ...nonVocabulary("work-gate/claim-stalled/claim-stalled-fixture.ts", ['"in-progress"', '"session:', '"started"', '"was-ready"', '`answer:', '`ready`'], "the labels of the rows the stalled-claim tests feed the gate, moved out of a test file"),
  ...nonVocabulary("ticket-mode/queue-view/queue-view-fixture.ts", ['"started"'], "a test queue's ticket state type for work begun and its `started` log event, not a board label"),
  ...nonVocabulary("packaging/prune-tmp/janitor-fixture.ts", ['"answer:', '"backlog"', '"blocked"', '"lane:', '"needs:chairman"', '"out-of-release"', '"session:', 'Out of release'], "the labels of the rows a packaging test plants, moved out of a test file"),
  ...nonVocabulary("prune-worktrees/prune-worktrees-fixture.ts", ['"answer:', '"backlog"', '"blocked"', '"lane:', '"needs:chairman"', '"out-of-release"', '"session:', 'Out of release'], "the labels of the fixture project's own declaration, moved out of a test file"),
  ...nonVocabulary("row-claim/two-tracker-fake.ts", ['"ready"'], "the labels the row-claim tests seed on the fake host's rows, moved out of a test file"),
  ...nonVocabulary("plugins/fakes/tracker.ts", ['"started"'], "the fake tracker's state type for work begun, as Linear names it, not a board label"),
  ...nonVocabulary("plugins/fakes/tracker.ts", ['"backlog"'], "the fake tracker's state type for a ticket not yet planned, as Linear names it, not a board label"),
  ...nonVocabulary("decision-run/classes/ready-queue-empty.ts", ['"backlog"', '"ready"'], "TicketState values of the ticket port, not labels"),
  ...nonVocabulary("claims/claim-labels.ts", ['"backlog"', '"blocked"'], "the import-free leaf's own copy of two vocabulary labels in STATE_LABELS, pinned equal to them (#3942)"),
  ...nonVocabulary("agents/worker-stop-hook.ts", ['"blocked"'], "the declared state of a worker's blocked declaration (`DeclaredState`), not a label the hook writes"),
  ...nonVocabulary("claim-stall/stall-causes-and-claim-readings/claim-reading.ts", ['"blocked"'], "its own `why` enum: a `blockedBy` graph-edge outcome, never the `blocked` label"),
  ...nonVocabulary("claim-stall/stall-causes-and-claim-readings/claim-types.types.ts", ['"blocked"'], "its own `why` enum: a `blockedBy` graph-edge outcome, never the `blocked` label"),
  ...nonVocabulary("claims/claim-stall.types.ts", ['"blocked"'], "its own `why` enum: a `blockedBy` graph-edge outcome, never the `blocked` label"),
  ...nonVocabulary("ticket-mode/board-view/pull-status-and-notes/status-and-holds.ts", ['"blocked"'], "a ticket-mode run's own status, not the `blocked` label"),
  ...nonVocabulary("wake/fyi-queue/start-readiness.ts", ['"blocked"'], "an agent's `herdr` status, and `claim-stall.ts`'s `why: \"blocked\"` consumed (`releaseHeadline`)"),
  ...nonVocabulary("wake/exit-and-limits.ts", ['"blocked"'], "an agent's `herdr` status, and `claim-stall.ts`'s `why: \"blocked\"` consumed (`releaseHeadline`)"),
  ...nonVocabulary("ticket-mode/pool-watch/working-screens.ts", ['"blocked"'], "an agent's `herdr` status, which the listing is corrected to (HEY-427), never the `blocked` label"),
  ...nonVocabulary("sessions/interrupt-session.ts", ['"blocked"'], "an agent's `herdr` status, and the command's outcome of the same name, never the `blocked` label"),
  ...nonVocabulary("interrupt-session.types.ts", ['"blocked"'], "an agent's `herdr` status, and the command's outcome of the same name, never the `blocked` label"),
  ...nonVocabulary("wake/fyi-delivery-and-limits.ts", ['"blocked"'], "an agent's `herdr` status, and `claim-stall.ts`'s `why: \"blocked\"` consumed (`releaseHeadline`)"),
  ...nonVocabulary("wake/ci-class-and-spares/release-row-comments.ts", ['"blocked"'], "an agent's `herdr` status, and `claim-stall.ts`'s `why: \"blocked\"` consumed (`releaseHeadline`)"),
  ...nonVocabulary("ticket-mode/seat-prompt/delivered-text.ts", ['"answer:'], "prose that starts a string segment with the English word (`REFUSED_CLAIM_IS_AN_ANSWER`)"),
  ...nonVocabulary("pulls/pr-hold-state.ts", ['"blocked"'], "a worker's declared state (`blocked <row> <reason>`), not the `blocked` label"),
  ...nonVocabulary("pulls/pr-hold-state.ts", ["`answer:"], "prose in an order's text naming the `answer:<session>` field, quoted and never matched"),
  ...nonVocabulary("work-gate/orders.ts", ["`blocked`", '"blocked"'], "the `herdr` status mentioned in a report string, and the field of the waiting breakdown it reads"),
  ...nonVocabulary("work-gate/orders.ts", ['"ready"'], "GitHub's own `gh pr ready` CLI verb, not the row `ready` label"),
  ...nonVocabulary("ticket-port/port.ts", ['"backlog"', '"ready"', '"in-progress"', '"out-of-release"', "`lane:"], "the port's own state and flag names (ADR 0046 decision 1), not this project's labels"),
  ...nonVocabulary("ticket-port/port.types.ts", ['"backlog"', '"ready"', '"in-progress"', '"out-of-release"', "`lane:"], "the port's own state and flag names (ADR 0046 decision 1), not this project's labels"),
  ...nonVocabulary("decision-run/classes/unclaimed-blocker-cleared.ts", ['"backlog"', '"ready"', "`ready`"], "the port's own state names (ADR 0046 decision 1) in a class's StateChange, and the word the run's excerpt uses for it"),
  ...nonVocabulary("plugins/fakes/rows/code-host-rows-port.ts", ['"backlog"', '"ready"', '"in-progress"', '"out-of-release"', '"answer:', "`answer:", '"lane:', "`lane:"], "the port's own state and flag names (ADR 0046 decision 1), as the labels of the fake's rows"),
  ...nonVocabulary("decision-run/classes/row-off-board.ts", ['"backlog"', '"ready"', '"lane:', "`backlog`", "`ready`"], "the port's own state and flag names as the class's answers and actions, and the prose that names them to a run"),
  ...nonVocabulary("worker-state/command.ts", ['"blocked"'], "the declared-state name and the `herdr` pane status, never the `blocked` label"),
  ...nonVocabulary("worker-state/declaration-reading.ts", ['"blocked"'], "the declared-state name and the `herdr` pane status, never the `blocked` label"),
  ...nonVocabulary("worker-state/declaration-shapes.ts", ['"blocked"'], "the declared-state name and the `herdr` pane status, never the `blocked` label"),
  ...nonVocabulary("worker-state/declare-parse.ts", ['"blocked"', "`blocked`"], "the declared-state name and the `herdr` pane status, never the `blocked` label"),
  ...nonVocabulary("worker-state/tell-blocked.ts", ['"blocked"'], "the declared-state name and the `herdr` pane status, never the `blocked` label"),
  ...nonVocabulary("work-gate/pr-orders/pr-gate-readings/verdict-orders.ts", ['"ready"'], "the action kind for `gh pr ready`, GitHub's own verb"),
  ...nonVocabulary("ticket-mode/board-view/view-types-and-filters.ts", ['"blocked"'], "the ticket board's own RunStatus member, never the `blocked` label"),
  ...nonVocabulary("ticket-mode/pool-resume/pool-decline.ts", ['"blocked"'], "an agent's `herdr` status, never the `blocked` label"),
  ...nonVocabulary("run-eval/local-review.ts", ['"started"'], "the worker eval's token-log marker for a pre-PR review that began, never the `started` label"),
];

/**
 * A11-160: the GitHub plugin's rows hold what `src/ticket-port/` held, so the walk reads them too. The adapter maps the PORT'S state and flag names to the labels it is handed
 * (`RowsHelpers`), and the arming call's verb is GitHub's own: neither is this project's vocabulary.
 */
const DECLARED_PLUGIN_HITS: Declaration[] = [
  ...nonVocabulary("adapter.ts", ['"backlog"', '"ready"', '"in-progress"', '"lane:'], "the port's state and flag names, as the keys of the adapter's mapping table (ADR 0046 decision 5); the labels they map to are read from the vocabulary"),
  ...nonVocabulary("outside-arm-calls.ts", ['"ready"'], "GitHub's own `gh pr ready` CLI verb, not the row `ready` label"),
  ...nonVocabulary("gate/gate-row-writes.ts", ['"ready"'], "GitHub's own `gh pr ready` CLI verb, which the gate runs to flip a reviewed draft, not the row `ready` label"),
];

test("A11-160: the plugin's rows carry no vocabulary literal in code that no declaration covers, and the declared ones are really there", () => {
  const current = vocabularyEntries(join(TOOL_ROOT, "plugins", "github", "rows"));
  assert.deepEqual(current, DECLARED_PLUGIN_HITS.map(({ name }) => name).toSorted(compareCodeUnits), "the plugin's rows hold a vocabulary literal no declaration names, or a declared one is gone");
});

test("the messaging sources' label literals equal the vocabulary's", () => {
  assert.equal(NEEDS_CHAIRMAN, NEEDS_CHAIRMAN_LABEL);
  assert.equal(SUMMARY_NEEDS_CHAIRMAN, NEEDS_CHAIRMAN_LABEL);
  assert.equal(SUMMARY_READY, READY_LABEL);
  assert.equal(SUMMARY_IN_PROGRESS, CLAIM_LABEL);
});

/**
 * Files the walk skips whole, each with its reason. `project-vocabulary.ts` is where the literals are declared. `prefix-pins.ts` (`.mjs` until a11ign#4393 renamed it, which the lab carries from v0.1.28) is the project's
 * lab helper, which the gate copies in beside the tests (`rsync` from `packages/lab/src/packaging/`, ci.yml) so that `packaging/` tests that import it
 * can run; it pins the `lane:` prefix for the project's own lab tests, is no part of the tool, and is not in this repository.
 */
const WALK_SKIPS = new Set(["project-vocabulary.ts", "prefix-pins.ts"]);

/** Every distinct (file, literal) the walk of `sourceDirectory` finds, named relative to it. */
/** The folders the layout refactor made from loose files of src: a file in one was a top-level file, so its entries keep the name it had. */
const MOVED_FOLDERS = new Set(["board", "pulls", "suite-slots", "test-host", "worktree", "ci", "gh", "project", "accounts", "agents", "outside", "trunk", "routes", "decisions", "failures", "holds", "sessions", "specs", "events", "host", "ticks", "readings", "checkout", "queue", "ownership", "prune-worktrees", "flags"]);
const asItWas = (relativePath: string): string => {
  const [first, ...rest] = relativePath.split("/");
  return MOVED_FOLDERS.has(first) && rest.length > 0 ? rest.join("/") : relativePath;
};
function vocabularyEntries(sourceDirectory: string): string[] {
  const found = walkForVocabularyHits(sourceDirectory, WALK_SKIPS);
  return Object.entries(found).flatMap(([path, hits]) => [...new Set(hits)].map((hit) => hitName(asItWas(relative(sourceDirectory, path)), hit))).toSorted(compareCodeUnits);
}

/** Walk `directory` for `.mjs` files (never `.test.`), absolute path -> its hits; `exclude`d filenames are skipped whole. */
function walkForVocabularyHits(directory: string, exclude: Set<string>): Record<string, string[]> {
  const found: Record<string, string[]> = {};
  const walk = (at: string): void => {
    const entries = readdirSync(at, { withFileTypes: true });
    for (const entry of entries) {
      const path = join(at, entry.name);
      if (!entry.isDirectory() && isVocabularyFile(entry.name) && !exclude.has(entry.name)) Object.assign(found, vocabularyHitsOf(path));
      else if (entry.isDirectory() && entry.name !== "node_modules") walk(path);
    }
  };
  walk(directory);
  return found;
}

function isVocabularyFile(name: string): boolean {
  return /\.(mjs|ts)$/.test(name) && !/\.test\./.test(name);
}

function vocabularyHitsOf(path: string): Record<string, string[]> {
  const hits = vocabularyHitsIn(readFileSync(path, "utf8"));
  return hits.length > 0 ? { [path]: hits } : {};
}

/**
 * Every CODE (never comment) hit of the scan pattern in one file's text.
 *
 * @param text the source of one file, as read
 */
function vocabularyHitsIn(text: string): string[] {
  return blankComments(text).matchAll(VOCAB_HIT_PATTERN).map((m) => m[0]).toArray();
}

test("#2619 ACCEPTANCE, MUTATION TARGET: a walk of the tool's src finds no vocabulary literal in "
  + "CODE outside project-vocabulary.ts that this change ADDED without a declaration above", () => {
  const current = vocabularyEntries(join(TOOL_ROOT, "src"));
  assert.ok(current.includes(hitName("claims/claim-labels.ts", '"ready"')), "the walk did not find the claim-labels leaf: it is reading the wrong tree");
  const { undeclared, judged } = judgePin({
    repo: TOOL_ROOT, paths: ["src"], scan: (root) => vocabularyEntries(join(root, "src")), current, declared: DECLARED_NON_VOCABULARY_HITS,
  });
  assert.deepEqual(undeclared, [],
    `a file carries a vocabulary literal in code that no declaration covers (judged ${judged}) -- read it from the vocabulary `
    + "module, or add it to DECLARED_NON_VOCABULARY_HITS with the reason it is not vocabulary");
});

const SECOND_VOCABULARY = {
  vocabulary: {
    labels: { backlog: "queued", needsChairman: "needs:owner", outOfRelease: "shelved", blocked: "stuck" },
    prefixes: { lane: "team:", session: "handle:", answer: "reply:" },
    milestones: { roadToVersionOne: "Launch", outOfRelease: "Shelved" },
    lanesFile: "config/teams.json",
    templateFields: { acceptance: "DoD", closes: "Fixes", fleet: "Hardware" },
    fleetQuestion: "Does this need real hardware",
    resources: [] as unknown[],
  },
};

test("a SECOND project's vocabulary resolves through the same reader to ITS values, and none of a11ign's", () => {
  const second = parseVocabulary(SECOND_VOCABULARY);
  assert.equal(second.labels.outOfRelease, "shelved");
  assert.equal(second.milestones.outOfRelease, "Shelved");
  assert.equal(second.prefixes.lane, "team:");
  assert.deepEqual(second.resources, []);
  assert.ok(!JSON.stringify(second).includes(OUT_OF_RELEASE_MILESTONE), "the second project's answer must carry nothing of a11ign's");
});

test("a fixture project's DIFFERENT milestone and label change what row-file's release check accepts: a11ign's "
  + "milestone/label mean nothing to the fixture's rule, the fixture's mean nothing to a11ign's (unchanged "
  + "default), and each accepts its own", () => {
  const second = parseVocabulary(SECOND_VOCABULARY);
  assert.equal(saysOutOfRelease(OUT_OF_RELEASE_MILESTONE, second.milestones.outOfRelease), false,
    "a11ign's milestone title is not the milestone a fixture project without it declares");
  assert.equal(saysOutOfRelease(second.milestones.outOfRelease), false,
    "the fixture's milestone title means nothing to a11ign's own (unchanged, default) rule");
  assert.equal(saysOutOfRelease(OUT_OF_RELEASE_MILESTONE), true, "a11ign's rule still accepts its own milestone");
  assert.equal(saysOutOfRelease(second.milestones.outOfRelease, second.milestones.outOfRelease), true,
    "the SAME comparison, given the fixture's own milestone on both sides, accepts it");

  assert.equal(labelsOutOfRelease(["--label", OUT_OF_RELEASE_LABEL], second.labels.outOfRelease), false,
    "a11ign's label is outside the fixture project's set");
  assert.equal(labelsOutOfRelease(["--label", second.labels.outOfRelease], second.labels.outOfRelease), true,
    "the fixture project's own label is accepted by the same check");
});

test("a fixture project's DIFFERENT lane prefix changes what the lane rule reads: a11ign's `lane:` label is "
  + "invisible to it, and its OWN prefix reserves exactly as `lane:` does for a11ign", () => {
  const second = parseVocabulary(SECOND_VOCABULARY);
  assert.equal(laneReason(["lane:ceo"], "worker-1", { liveSessions: ["ceo"], lanePrefix: second.prefixes.lane }), null,
    "a11ign's lane label means nothing to a rule reading the fixture's own prefix");
  const reason = laneReason(["team:ceo"], "worker-1", { liveSessions: ["ceo"], lanePrefix: second.prefixes.lane });
  assert.match(String(reason), /team:/);
  assert.match(String(reason), /ceo/);
  const own = String(laneReason(["lane:ceo"], "worker-1", { liveSessions: ["ceo"] }));
  assert.match(own, /lane:/);
  assert.match(own, /ceo/);
});

test("with an EMPTY resources list, an Acceptance may run a `fleet:` command a11ign's declaration refuses", { skip: SKIP_FIXTURE }, () => {
  const home = resourcePatternsFrom(RESOURCES);
  const second = resourcePatternsFrom(parseVocabulary(SECOND_VOCABULARY).resources);
  assert.ok(home.patterns.some(([pattern]) => pattern.test("fleet:status")), "a11ign's declaration refuses fleet:status");
  assert.equal(second.patterns.length, 0, "the fixture project's empty resources list bans nothing");
  assert.equal(second.namedNotInvoked.size, 0);
});

/** A VALID `vocabulary` document, edited one field at a time below. */
const VALID_VOCABULARY = {
  vocabulary: {
    labels: { backlog: "backlog", needsChairman: "needs:chairman", outOfRelease: "out-of-release", blocked: "blocked" },
    prefixes: { lane: "lane:", session: "session:", answer: "answer:" },
    milestones: { roadToVersionOne: "Road to version one", outOfRelease: "Out of release" },
    lanesFile: "docs/lane-ownership.json",
    templateFields: { acceptance: "Acceptance", closes: "Closes", fleet: "Fleet" },
    fleetQuestion: "Does the acceptance need the fleet or the lab",
    resources: [{ pattern: String.raw`\bfleet:`, reason: "reaches the fleet", named: false }],
  },
};

/** The valid document without the field at `path`: the ONE change that makes it invalid. */
const withoutField = (path: string) => withoutFieldAt(VALID_VOCABULARY, path);

/** The valid document with `value` at `path`: the ONE change that makes it invalid. */
const withField = (path: string, value: unknown) => withFieldAt(VALID_VOCABULARY, path, value);

/**
 * @param parsed the declaration run through `parseVocabulary`
 * @param field the field the refusal must name, and the message must repeat it
 */
function assertRefusedFor(parsed: unknown, field: string): void {
  const refusal = refusalOf(parsed);
  assert.equal((refusal as any).field, field, refusal.message);
  assert.ok(refusal.message.includes(`\`${field}\``), `the message must name the field: ${refusal.message}`);
}

/** Run `parsed` through `parseVocabulary` and return the refusal it must produce. */
function refusalOf(parsed: unknown): ProjectDeclarationRefusal {
  const outcome = parseOutcomeOf(parsed);
  if (!outcome.threw) return assert.fail("the declaration was ACCEPTED where a refusal was required");
  assert.ok(outcome.error instanceof ProjectDeclarationRefusal, `expected a ProjectDeclarationRefusal, got ${String(outcome.error)}`);
  return outcome.error as ProjectDeclarationRefusal;
}

function parseOutcomeOf(parsed: unknown): ParseOutcome {
  try {
    parseVocabulary(parsed);
    return { threw: false };
  } catch (error) {
    return { threw: true, error };
  }
}

test("POSITIVE CONTROL: the unmutated base of every refusal below is ACCEPTED", () => {
  const vocabulary = parseVocabulary(VALID_VOCABULARY);
  assert.equal(vocabulary.labels.backlog, "backlog");
});

test("a MISSING field is refused naming that field", () => {
  for (const path of [
    "vocabulary",
    "vocabulary.labels",
    "vocabulary.labels.backlog",
    "vocabulary.labels.needsChairman",
    "vocabulary.labels.outOfRelease",
    "vocabulary.labels.blocked",
    "vocabulary.prefixes",
    "vocabulary.prefixes.lane",
    "vocabulary.prefixes.session",
    "vocabulary.prefixes.answer",
    "vocabulary.milestones",
    "vocabulary.milestones.roadToVersionOne",
    "vocabulary.milestones.outOfRelease",
    "vocabulary.lanesFile",
    "vocabulary.templateFields",
    "vocabulary.templateFields.acceptance",
    "vocabulary.templateFields.closes",
    "vocabulary.templateFields.fleet",
    "vocabulary.fleetQuestion",
  ]) {
    assertRefusedFor(withoutField(path), path);
  }
});

test("`resources` is OPTIONAL and an ABSENT list reads as empty -- a project with no fleet or lab has none of its own", () => {
  const vocabulary = parseVocabulary(withoutField("vocabulary.resources"));
  assert.deepEqual(vocabulary.resources, []);
});

test("a MISTYPED field is refused naming that field", () => {
  assertRefusedFor(withField("vocabulary.labels.backlog", 7), "vocabulary.labels.backlog");
  assertRefusedFor(withField("vocabulary.labels.backlog", ""), "vocabulary.labels.backlog");
  assertRefusedFor(withField("vocabulary.resources", "no"), "vocabulary.resources");
  assertRefusedFor(withField("vocabulary.resources", [{ reason: "x" }]), "vocabulary.resources[0].pattern");
  assertRefusedFor(withField("vocabulary.resources", [{ pattern: "(", reason: "x" }]), "vocabulary.resources[0].pattern");
  assertRefusedFor(withField("vocabulary.resources", [{ pattern: "x", reason: "y", named: "no" }]), "vocabulary.resources[0].named");
});

test("a refusal for one field is not a refusal for another (each mutation fires exactly its own rule)", () => {
  const fields = [
    withoutField("vocabulary.labels.blocked"),
    withoutField("vocabulary.prefixes.answer"),
    withoutField("vocabulary.fleetQuestion"),
  ].map((document) => (refusalOf(document) as any).field);
  assert.deepEqual(fields, ["vocabulary.labels.blocked", "vocabulary.prefixes.answer", "vocabulary.fleetQuestion"]);
  assert.equal(new Set(fields).size, fields.length);
});
