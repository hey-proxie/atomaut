/** Shared fixtures of the board-truth audit tests: the rows, facts, clock and trackers the test files build on. */

import { boardTruthAudit } from "../board/board-truth-audit.ts";
import { substituteCodeHost } from "../plugins/active.ts";
import { createFakeCodeHost } from "../plugins/fakes/code-host.ts";
import { fakeRow, type FakeRow, type FakeRowPull, type FakeRowsWorld } from "../plugins/fakes/code-host-rows.ts";
import { watchedRows } from "../plugins/fakes/watched-rows.test.support.ts";

export type Tracker = ReturnType<typeof tracker>;

/**
 * A row of the world, open, with the labels given.
 *
 * @param options the row to hold: its tracker world, number, labels and the fields that override its defaults
 * @param options.world the fake code host's rows
 * @param options.number the row's number
 * @param options.labels the label names the row carries
 * @param options.over fields that override the row's defaults
 */
export const held = (options: { world: FakeRowsWorld; number: number; labels: string[]; over?: Partial<FakeRow> }) => {
  const { world, number, labels, over = {} } = options;
  world.rows.set(number, fakeRow(world, number, { labels, ...over }));
};

/**
 * The rows a test passes the audit (`labels` as the gate's page states them: objects, or names), held by the tracker as well, so the code host can answer the `Roadmap` of each.
 *
 * @param world the fake code host's rows
 * @param rows the rows the audit is to pass, each with its labels
 */
export const holdAll = (world: FakeRowsWorld, rows: { number: number; labels?: (string | { name: string })[] }[]) => rows.forEach((r) => held({ world, number: r.number, labels: (r.labels ?? []).map((label) => (typeof label === "string" ? label : label.name)) }));

export const mergedPull = (number: number, body: string, mergedAt: string | null = null): FakeRowPull => ({ number, body, headRefName: `agent/pr-${number}`, labels: [], isDraft: false, armed: false, merged: true, mergedAt, createdAt: "2026-10-08T00:00:00Z", comments: [] });

export const requestsOf = (t: Tracker, op: string) => t.calls.filter((c) => c.op === op).map((c) => c.request);

export const NOW = Date.parse("2026-10-08T12:00:00Z");

export const MINUTE = 60_000;

export const DAY = "2026-10-08";

/**
 * @param number the row's number, which its title words carry
 * @param labels the label names
 * @param more fields that override the defaults
 */
export const row = (number: number, labels: string[], more: Record<string, any> = {}) => ({ number, title: ["alpha", "beta", "gamma", "delta", "epsilon", "zeta", "eta"].map((w) => `${w}${number}`).join(" "), body: "", state: "OPEN", labels, ...more });

/**
 * @param number the row the claim is on
 * @param minutesAgo how long ago the claim was made
 */
export const claimRecord = (number: number, minutesAgo: number) => ({ body: `<!-- row-claim: claim record -->\n**Claim record** -- claimed by \`worker-${number}\`.`,
  createdAt: new Date(NOW - minutesAgo * MINUTE).toISOString() });

/**
 * @param over the facts to set over an empty board
 * @returns the board facts the audit reads
 */
export const facts = (over: Partial<import("../board/board-truth-audit.ts").BoardFacts>): import("../board/board-truth-audit.ts").BoardFacts => ({ now: NOW, openRows: [], closedRows: [], mergedPrs: [], liveSessions: [], waitFacts: { items: {} }, ...over });

/**
 * @param over the facts to set over an empty board
 * @param question the question to report on
 * @returns the rows found for one question
 */
export const found = (over: Partial<import("../board/board-truth-audit.ts").BoardFacts>, question: string): number[] => boardTruthAudit(facts(over)).findings.filter((f) => f.question === question).map((f) => f.number);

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

/**
 * A row read WITH its `blockedBy` edges, as the tick reads them.
 *
 * @param number the row's number
 * @param labels the label names
 * @param more fields that override the defaults
 */
export const edged = (number: number, labels: string[], more: Record<string, any> = {}) => row(number, labels, { blockedBy: { nodes: [] }, ...more });

export const HOME_TRACKER = { key: "", repo: "a/home" };

/** A complete herdr listing (standing panes present), so the live sessions are READ and a test of another question is not muddied by that one being unread. */
export const ORG_SEATS = [{ label: "ceo", status: "idle" }, { label: "orchestrator", status: "idle" }, { label: "worker-11", status: "working" }];

/**
 * The fake code host in place, serving the tracker `repo`, with the clock at `NOW`. `watched.calls` is every operation of its rows that was called, with the request.
 *
 * @param repo the tracker's repository
 */
export function tracker(repo = "a/b") {
  const host = createFakeCodeHost();
  host.rowsWorld.repo = repo;
  host.rowsWorld.now = () => NOW;
  const watched = watchedRows(host);
  substituteCodeHost(watched.host);
  return { world: host.rowsWorld, host: watched.host, calls: watched.calls };
}
