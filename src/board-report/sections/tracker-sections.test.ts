/**
 * #4080 (row 2 of #4056): THE EDITION READS EVERY DECLARED TRACKER, not the first one's board. A row filed in a second tracker was in no edition,
 * because `facts()` asked `issues()` of the one `REPO` and `render` printed one queue.
 *
 * POSITIVE CONTROL for the three tests that look for an absence or a name: `render` of the one-tracker facts is pinned to a recorded snapshot
 * (the last test), so the others cannot be passing because the renderer prints nothing at all.
 *
 * A11-160, STEP 8: THE TRACKERS' ISSUES ARE THE CODE HOST'S ROWS (`issuePageOf`), so the readers run on the fake code host: the other tracker's rows are held in its repository, and a tracker the code host refuses
 * is one `refusals` names. The GraphQL page and its `after` variable are the plugin's (`plugins/github/rows/board-rows/issue-listings.test.ts`).
 */
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";

import { REPO } from "../../board/board-data.ts";
import { render as renderReport } from "../../board/board-report.ts";
import type { IssueRow } from "../../board-data/issue-listing.types.ts";
import { forgetActivation, substituteCodeHost } from "../../plugins/active.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import { fakeRow } from "../../plugins/fakes/code-host-rows.ts";
import { readOtherTrackers } from "../edition-facts.ts";
import type { ReportFacts, TrackerReading } from "../edition-facts.types.ts";
import { flowReadings } from "../queue-flow-readings.ts";
import { trackerRowName } from "./tracker-sections.ts";

afterEach(() => forgetActivation());

const NOW = Date.parse("2026-10-08T12:00:00Z");
const SINCE = "2026-10-07T12:00:00.000Z";
const OTHER = "a11ign/agent-org";
const TRACKERS = [
  { key: "", repo: REPO, board: { owner: "a11ign", number: 1 } },
  { key: "agent-org", repo: OTHER, board: { owner: "a11ign", number: 2 } },
];

/**
 * The fake code host holding the other tracker's rows (`rows` are `[number, title, over]`, held in `OTHER`); a repository the code host refuses is named in `refuse`, and the cause it gives is `HTTP 502 reading <repo>`.
 * The home tracker is the world's own, which holds nothing.
 */
function trackers(rows: [number, string, Record<string, unknown>?][], refuse: string[] = []) {
  const host = createFakeCodeHost();
  host.rowsWorld.repo = REPO;
  for (const [number, title, over] of rows) host.rowsWorld.foreignRows.set(`${OTHER}#${number}`, fakeRow(host.rowsWorld, number, { title, labels: ["ready"], ...over }));
  for (const repository of refuse) host.rowsWorld.reports.board.refusals.set(repository, new Error(`HTTP 502 reading ${repository}`));
  substituteCodeHost(host);
  return host;
}
const readOthers = () => readOtherTrackers({ trackers: TRACKERS, since: SINCE });

const MINIMAL_FACTS = {
  since: SINCE, sinceLabel: `commits and closures since ${SINCE}`, ms: null, merges: [], unpushed: null, strays: [], latestGate: null, gateIsFresh: true,
  closed: [], open: [], blockers: [], ready: [], awaiting: [],
  conflict: { since: SINCE, method: "fixture", opened: 0, merged: 0, closedUnmerged: 0, lifetimeMinutes: { count: 0, medianMinutes: null, p90Minutes: null },
    reconciliation: { neededReconciliation: 0, of: 0, unresolvable: 0 }, hotspotFiles: [] },
  flow: flowReadings({ rows: [], events: new Map(), now: NOW }),
};

/** The home tracker's open row #7, as `facts()` hands it to `render`; the Blockers table is where the home rows are printed by title. */
const homeSeven = { number: 7, title: "home seven", url: "https://github.com/a11ign/a11ign/issues/7", labelNames: ["ready"], state: "OPEN",
  createdAt: SINCE, closedAt: null, milestone: null, labels: [{ name: "ready" }] };
const render = (d: ReportFacts) => renderReport(d, new Date(NOW), () => "atomaut vTEST");

/**
 * The edition printed with the other trackers' rows, and the given rows printed as ready.
 * @param otherTrackers the rows the other trackers hold, as `readOtherTrackers` gives them
 * @param ready the rows printed as ready, none by default
 */
const edition =(otherTrackers: TrackerReading[], ready: IssueRow[] = []) => render({ ...MINIMAL_FACTS, open: ready, ready, blockers: ready, otherTrackers });

test("a row that exists only in the SECOND tracker appears in the edition", () => {
  trackers([[12, "only in the org tracker"]]);
  const out = edition(readOthers());
  assert.match(out, /agent-org#12/);
  assert.match(out, /only in the org tracker/);
  assert.match(out, new RegExp(OTHER));
});

test("the same row number in both trackers stays TWO rows, `agent-org#7` and `#7`", () => {
  trackers([[7, "org seven"]]);
  const out = edition(readOthers(), [homeSeven]);
  assert.match(out, /\[agent-org#7\]\([^)]*\) org seven/);
  assert.match(out, /home seven/, "the home tracker's #7 is still reported");
  assert.match(out, /\| \[#7\]/, "as #7, not as the org tracker's row");
  assert.equal(trackerRowName("", 7), "#7");
  assert.equal(trackerRowName("agent-org", 7), "agent-org#7");
});

test("a read that fails on the second tracker NAMES that tracker, and the first tracker's rows are still reported", () => {
  trackers([[7, "org seven"]], [OTHER]);
  const out = edition(readOthers(), [homeSeven]);
  assert.match(out, /NOT READ/);
  assert.match(out, new RegExp(String.raw`${OTHER}[^\n]*502|502[^\n]*${OTHER}`), "the refusal names the repository and the cause");
  assert.match(out, /home seven/);
  assert.doesNotMatch(out, /\*\*Ready 0\*\*[^]*Ready 0/, "a refused tracker is not printed as an empty one");
});

test("a closed row in the window is listed, one outside it is not, and a meta row is not counted", () => {
  trackers([
    [20, "closed inside", { state: "CLOSED", closedAt: "2026-10-08T01:00:00Z", labels: [] }],
    [21, "closed before", { state: "CLOSED", closedAt: "2026-09-01T01:00:00Z", labels: [] }],
    [22, "a container", { labels: ["meta"] }],
  ]);
  const out = edition(readOthers());
  assert.match(out, /agent-org#20/);
  assert.doesNotMatch(out, /closed before|a container/);
});

test("with ONE declared tracker the edition equals today's: nothing is read for a second and nothing is printed", () => {
  trackers([[7, "org seven"]], [REPO, OTHER]);
  assert.deepEqual(readOtherTrackers({ trackers: TRACKERS.slice(0, 1), since: SINCE }), [], "no second read is made: both repositories refuse every read, and nothing was refused");
  assert.equal(readOtherTrackers({ trackers: TRACKERS, since: SINCE })[0].unread?.includes("502"), true, "CONTROL: asked for the second tracker, the same world refuses");
  assert.equal(edition([]), render(MINIMAL_FACTS), "an empty list prints what a fact set without the field prints");
  const out = render(MINIMAL_FACTS);
  const headings = out.split("\n").filter((line) => line.startsWith("## "));
  assert.deepEqual(headings, ["## Release", "## Blockers", "## Issues closed", "## What merged",
    "## Last conformance gate result (`rules-real-pages`)", "## Fleet hours", "## Conflict metrics", "## Queue", "## Queue flow"], "the recorded section list of the edition before #4080");
});
