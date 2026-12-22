/**
 * Split out of `src/board-truth-audit.test.ts` so the test file and its support stay within 500 lines (max-lines burndown).
 * Moved: ADOPTION_ROWS, BOARD, BUILD_881, COMMENT_881, DAY, DOCS_881, EPIC_881, GH_LOG, HOME_TRACKER, MINUTE, NOW, ORG_SEATS, ORG_TRACKER, SCRATCH, SPIKE_881, Tracker, VERIFY_ROW_BODY, adoptionTitle, bare, boardOf1564, boardTruthOrders, childFacts881, claimRecord, classRepeatTitle, edged, epicTracker881, facts, found, held, holdAll, mergedPull, outcomesOf881, readEpics881, requestsOf, row, standsAloneTitle, switchRowTitle, tick, tickRow, tracker, trackersHolding, twoTrackers, wire.
 */
// @ts-check

import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  CHILD_QUESTIONS, QUESTIONS, boardTruthAudit, readBoardFacts,
} from "./board-truth-audit.ts";
import { SIGNALS } from "./org-health/thresholds.ts";
import { orgHealthNow } from "./work-gate/org-health.ts";
import { substituteCodeHost } from "./plugins/active.ts";
import { createFakeCodeHost } from "./plugins/fakes/code-host.ts";
import {
  fakeRow, type FakeRow, type FakeRowPull, type FakeRowsWorld,
} from "./plugins/fakes/code-host-rows.ts";
import { watchedRows } from "./plugins/fakes/watched-rows.test.support.ts";

export type Tracker = ReturnType<typeof tracker>;

export /** A row of the world, open, with the labels given. */
const held = (world: FakeRowsWorld, number: number, labels: string[], over: Partial<FakeRow> = {}) => { world.rows.set(number, fakeRow(world, number, { labels, ...over })); };

export /** The rows a test passes the audit (`labels` as the gate's page states them: objects, or names), held by the tracker as well, so the code host can answer the `Roadmap` of each. */
const holdAll = (world: FakeRowsWorld, rows: { number: number; labels?: (string | { name: string })[] }[]) => rows.forEach((r) => held(world, r.number, (r.labels ?? []).map((label) => (typeof label === "string" ? label : label.name))));

export const mergedPull = (number: number, body: string, mergedAt: string | null = null): FakeRowPull => ({ number, body, headRefName: `agent/pr-${number}`, labels: [], isDraft: false, armed: false, merged: true, mergedAt, createdAt: "2026-10-08T00:00:00Z", comments: [] });

export const requestsOf = (t: Tracker, op: string) => t.calls.filter((c) => c.op === op).map((c) => c.request);

export const NOW = Date.parse("2026-10-08T12:00:00Z");

export const MINUTE = 60_000;

export const DAY = "2026-10-08";

export /** @param number @param {string[]} labels @param {Record<string, any>} [more] */
const row = (number: number, labels: string[], more: Record<string, any> = {}) => ({ number, title: ["alpha", "beta", "gamma", "delta", "epsilon", "zeta", "eta"].map((w) => `${w}${number}`).join(" "), body: "", state: "OPEN", labels, ...more });

export /** @param number @param {number} minutesAgo */
const claimRecord = (number: number, minutesAgo: number) => ({ body: `<!-- row-claim: claim record -->\n**Claim record** -- claimed by \`worker-${number}\`.`,
  createdAt: new Date(NOW - minutesAgo * MINUTE).toISOString() });

export /** @param over @returns {import("./board-truth-audit.ts").BoardFacts} */
const facts = (over: Partial<import("./board-truth-audit.ts").BoardFacts>): import("./board-truth-audit.ts").BoardFacts => ({ now: NOW, openRows: [], closedRows: [], mergedPrs: [], liveSessions: [], waitFacts: { items: {} }, ...over });

export /** @param over @param {string} question @returns {number[]} the rows found for one question */
const found = (over: Partial<import("./board-truth-audit.ts").BoardFacts>, question: string): number[] => boardTruthAudit(facts(over)).findings.filter((f) => f.question === question).map((f) => f.number);

export const BOARD = {
  openRows: [
    row(2899, ["epic", "out-of-release", "lane:any"], { subIssuesSummary: { total: 13, completed: 13 } }),
    row(3425, ["ready", "out-of-release", "lane:any", "no-code-left"]),
    row(10, ["ready"], { body: "the work" }),
    row(11, ["in-progress", "session:worker-11"], { comments: [claimRecord(11, 600)] }),
    row(12, ["parked"], { body: "Waiting-for: closed #50" }),
    row(13, []),
    row(15, ["parked"], { body: "lifts when the thing is done", blockedBy: { nodes: [] } }),
    row(14, ["backlog"], { title: "Chairman messaging for agent-org, Telegram first: the design and the sequence" }),
  ],
  closedRows: [row(50, ["ready"], { state: "CLOSED", stateReason: "COMPLETED" }),
    row(9, [], { state: "CLOSED", stateReason: "COMPLETED", title: "Chairman messaging for agent-org, Telegram first: the design and the sequence" })],
  mergedPrs: [{ number: 900, body: "Acceptance: x\nCloses #10" }],
  waitFacts: { items: { "#50": { state: "closed", labels: [], resolvedAt: NOW, changedAt: NOW } } },
};

export /** The adoption rows of a11ign/a11ign#4127 as filed: one title, six repositories. @param {string} repo */
const adoptionTitle = (repo: string) => `Adopt the shared changeset-required check in a11ign/${repo}: a pull request changing its releasable paths with no changeset and no no-release: line fails its gate (adoption of #4127, class fix for #4084)`;

export const ADOPTION_ROWS = [[4129, "agent-org"], [4130, "screenreader-worker"], [4132, "screenreader-fleet"], [4133, "documents"], [4134, "lab"], [4135, "control"]];

export /** The titles the work gate files from one template (`class-repeat.ts`): a11ign#4833 and a11ign#4623 as they stood on 2026-10-10. @param {string} id */
const classRepeatTitle = (id: string) => `Failure class ${id} repeated: make its guard stop it everywhere`;

export /** The switch rows of a11ign#5216-#5219 as filed on 2026-10-12: one template, one class, a different code row's flag each. @param {number} flag */
const switchRowTitle = (flag: number) => `Switch on the flag of agent-org#${flag} (class a11ign#928)`;

export /** The sibling rows of the `agent-org stands alone` epic as filed on 2026-10-16: one template, one function each. @param {string} fn */
const standsAloneTitle = (fn: string) => `agent-org stands alone (${fn}): the a11ign half is deleted after a clean canary`;

export /** The pair as it stood on 2026-10-10: the build a11ign#4488 and the verify row the pipeline filed for it (`verify-row.ts`), #4901: the verify row's body. */
const VERIFY_ROW_BODY = `## Done-when\n\n1. The reading holds.\n\nNot-before: 2026-10-11T00:00:00Z\nVerifies: #4488\n\n<!-- verify-row: build #4488 -->\n`;

export // A RECORDING `gh`, first on PATH and failing every call, so a call the tick makes through ANY seam (`defaultRun` is `execFileSync("gh", ...)`) is counted and the last test asserts none.
const SCRATCH = mkdtempSync(join(tmpdir(), "board-truth-tick-"));

export const GH_LOG = join(SCRATCH, "gh-calls.log");

export /** @param openRowsRead @param {Record<string, any>} [io] the whole tick, every read a seam: nothing here reaches GitHub, herdr or the fleet */
function tick(openRowsRead: any[] | null, io: Record<string, any> = {}) {
  const decideArgs = { prs: [], required: [], readyRows: [], prFiles: new Map(), rowBranches: [], openRows: openRowsRead ?? [], primaryDrift: null, claimRefusals: [] };
  const waits = { facts: { items: {} }, stale: [], bare: [], manual: [], umbrella: [] };
  return orgHealthNow(({ prsRead: [], readyRead: [], openRowsRead, decideArgs, decided: [] } as any), ({ now: NOW, lastMergedAt: () => NOW,
    readCaptures: () => undefined, readLabJobs: () => [], log: () => {}, teamAccess: () => undefined, readWaits: () => waits,
    readHolderAgents: () => null, ...io } as any));
}

export const boardTruthOrders = (orders: any[]) => orders.filter((o) => o.subject === SIGNALS.BOARD_TRUTH);

export const wire = (over: any = {}) => ({ repo: "a/b", agents: () => [{ label: "ceo", status: "idle" }, { label: "orchestrator", status: "idle" }, { label: "worker-11", status: "working" }], post: () => "posted", log: () => {}, ...over });

export /** The tick's row as `readOpenRows` returns it: labels are objects, and there is no `state` and no `comments`. */
const tickRow = (number: number, labels: string[], more: Record<string, any> = {}) => ({ number, title: `row ${number}`, body: "", labels: labels.map((name) => ({ name })), ...more });

export // ---- the seventh question: a `parked` row with no condition the gate can read (a11ign/a11ign#4049, chairman rule 1, 2026-10-08) ----
/** @param number @param {string[]} labels @param {Record<string, any>} [more] a row read WITH its `blockedBy` edges, as the tick reads them */
const edged = (number: number, labels: string[], more: Record<string, any> = {}) => row(number, labels, { blockedBy: { nodes: [] }, ...more });

export const bare = (over: any) => found({ openRows: [edged(3449, ["parked"], over)] }, QUESTIONS.PARKED_BARE);

export const HOME_TRACKER = { key: "", repo: "a/home" };

export const ORG_TRACKER = { key: "agent-org", repo: "a/org", codeRepo: "a/org-code" };

export /** A complete herdr listing (standing panes present), so the live sessions are READ and a test of another question is not muddied by that one being unread. */
const ORG_SEATS = [{ label: "ceo", status: "idle" }, { label: "orchestrator", status: "idle" }, { label: "worker-11", status: "working" }];

export const twoTrackers = (rowsOf: Record<string, any[]>, refuse = ([] as string[])) => {
  trackersHolding(rowsOf, refuse);
  return readBoardFacts("a/home", { agents: () => ORG_SEATS, now: NOW, trackers: [HOME_TRACKER, ORG_TRACKER], openRows: rowsOf["a/home"] ?? [], waitFacts: { items: {} } });
};

export /** The fake code host with each tracker's open rows (`rowsOf` maps a repository to them: the home tracker's are the world's, another's are held in its repository), and a repository in `refuse` refusing every read. */
function trackersHolding(rowsOf: Record<string, any[]>, refuse: string[] = []): Tracker {
  const seeded = tracker("a/home");
  for (const [repo, rows] of Object.entries(rowsOf)) {
    rows.forEach((listed) => {
      const made = fakeRow(seeded.world, listed.number, { title: listed.title, body: listed.body, labels: listed.labels, state: listed.state, createdAt: "2026-10-01T00:00:00Z" });
      if (repo === "a/home") seeded.world.rows.set(listed.number, made); else seeded.world.foreignRows.set(`${repo}#${listed.number}`, made);
    });
  }
  for (const repo of refuse) seeded.world.reports.board.refusals.set(repo, new Error(`HTTP 502 from ${repo}`));
  return seeded;
}

export /** The fake code host in place, serving the tracker `repo`, with the clock at `NOW`; `watched.calls` is every operation of its rows that was called, with the request. */
function tracker(repo = "a/b") {
  const host = createFakeCodeHost();
  host.rowsWorld.repo = repo;
  host.rowsWorld.now = () => NOW;
  const watched = watchedRows(host);
  substituteCodeHost(watched.host);
  return { world: host.rowsWorld, host: watched.host, calls: watched.calls };
}

export const EPIC_881 = row(900, ["epic", "out-of-release", "lane:any"], { subIssuesSummary: { total: 3, completed: 3 } });

export const SPIKE_881 = row(901, [], { title: "SPIKE: does the outcome hold", state: "CLOSED", body: "" });

export const DOCS_881 = row(902, [], { title: "Write the outcome down", state: "CLOSED", body: "## Region\n\n```\natomaut:docs/outcome.md\n```" });

export const BUILD_881 = row(903, [], { title: "Build the outcome", state: "CLOSED", body: "## Region\n\n```\natomaut:src/outcome.ts\n```" });

export const COMMENT_881 = (id: number) => `https://github.com/a/b/issues/${id}#issuecomment-${id * 10}`;

export /** The facts the question is asked on: one open epic whose children are `children`, with `rulings` as the reader answered them. */
const childFacts881 = (children: any[], rulings: Record<string, string | null> = {}, epic = EPIC_881) =>
  facts({ openRows: [epic], epicChildren: { byEpic: { [epic.number]: children }, rulings } });

export const outcomesOf881 = (over: Partial<import("./board-truth-audit.ts").BoardFacts>) => boardTruthAudit(facts(over)).findings.filter((f) => f.question === CHILD_QUESTIONS.OUTCOME_CLOSED);

export const readEpics881 = (children: any[], authors: Record<string, string> = {}, openRows: any[] = [EPIC_881]) => {
  const seeded = epicTracker881(children, authors);
  return { seeded, epicChildren: readBoardFacts("a/b", { agents: () => ORG_SEATS, now: NOW, trackers: [HOME_TRACKER], openRows, waitFacts: { items: {} } }).epicChildren };
};

export /**
 * The fake code host with EPIC_881 and its children held as rows: the epic names `children` as its sub-issues, each in the repository `scopeOf` gives it (`a/b` when it gives none), and a comment is held on the row it
 * was posted on with its author (`authors` maps a comment's id to its login). The fake's ticket port holds no sub-issues of its own, so the epic's children are added to the items it reads, and the repositories the port was
 * asked for are recorded (`scopes`): a child read through the port of ANOTHER repository is not found, as the real port's is not. `refused` are the children the port cannot return (it answers `null` for them).
 */
function epicTracker881(children: any[], authors: Record<string, string> = {}, scopeOf: Record<number, string> = {}, refused: number[] = []) {
  const seeded = tracker("a/b");
  held(seeded.world, EPIC_881.number, ["epic", "out-of-release", "lane:any"], { title: EPIC_881.title, body: EPIC_881.body });
  for (const child of children) held(seeded.world, child.number, [], { title: child.title, body: child.body, state: "CLOSED", closedAt: "2026-10-07T00:00:00Z" });
  for (const [id, login] of Object.entries(authors)) {
    const home = seeded.world.rows.get(Number(id) / 10) ?? seeded.world.rows.get(EPIC_881.number)!;
    home.comments.push({ id: Number(id), body: "the ruling", createdAt: "2026-10-07T00:00:00Z", author: login });
  }
  const scopes: string[] = [];
  const adapter = seeded.host.rows!.ticketAdapter;
  seeded.host.rows!.ticketAdapter = (request) => {
    scopes.push(request.scope);
    const base = adapter(request);
    return { ...base, readItem(ref) {
      if (refused.includes(ref.id)) return null;
      const item = base.readItem(ref);
      if (item === null || ref.id !== EPIC_881.number) return item;
      return { ...item, relations: { ...item.relations, children: children.map((c) => ({ tracker: "github" as const, scope: scopeOf[c.number] ?? "a/b", id: c.number })) } };
    } };
  };
  return { ...seeded, scopes };
}

export const boardOf1564 = () => readBoardFacts("a/b", { agents: () => ORG_SEATS, now: NOW, trackers: [HOME_TRACKER], openRows: [EPIC_881], waitFacts: { items: {} } });
