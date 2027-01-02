/** HEY-497: "How work flows" asks only for what is sent, and every dashboard marks deploys and restarts */
import assert from "node:assert/strict";
import { lutimesSync, mkdirSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { present } from "../lib/present.ts";
import { temporaryDirectory } from "../lib/temporary-fixture.ts";
import { deployOf } from "../ticket-mode/board-figures/deploy-time.ts";
import { triageFigures } from "../ticket-mode/board-figures/figures.ts";
import { answerOf, APP, at, PERIOD } from "../ticket-mode/board-figures/flow-figures.test.support.ts";
import { flowFigures } from "../ticket-mode/board-figures/flow-figures.ts";
import { dashboardFile, dashboardNames, queriedBy } from "./dashboard-queries.test.support.ts";
import type { FlowsDashboard, RowPanel } from "./how-work-flows.types.ts";
import { marksFor } from "./project-dashboards/annotations.ts";

const flows = dashboardFile("how-work-flows.json");
const HOSTS = '{host=~"$host"}';
const reading = { at: PERIOD.until, fiveHour: { usedPercent: 20, resetsAt: at(28) }, week: { usedPercent: 40, resetsAt: at(30) } };
const TRIAGE = triageFigures("h", {
  held: { findings: 2, serious: 1, seriousSince: at(20) },
  seen: { state: "on", last: { at: at(27), state: "done", hasCounts: true, isActed: true, filed: 1, closed: 1, tickets: [], failures: [] }, good: null, forOwner: [], closed: [], wouldClose: [] },
});
const FLOWS = flowFigures("h", {
  own: answerOf(), github: answerOf(), repositories: [APP], now: PERIOD.until, deploy: { version: "v1.2.3", at: at(26) },
  limits: { limits: { kind: "read", ...reading }, fallback: false, pace: { fiveHour: "lasts", week: "lasts" } },
  claude: { fiveHour: { usedPercent: 20, resetsAt: at(28), at: PERIOD.until } },
  skills: { until: PERIOD.until, rows: [{ skill: "grilling", sessions: 1, parts: { instructions: 1, carried: 1, code: 1, output: 1, helpers: 1 } }] },
});
const SENT = [...new Set([...FLOWS, ...TRIAGE].map(({ labels }) => labels.__name__))];

test("every metric its panels and annotations ask for is one that the board or Vector sends", () => {
  const sent = new Set([...SENT, "host_boot_time", "host_load1"]);
  assert.deepEqual(queriedBy(flows).filter((name) => !sent.has(name)), []);
  assert.deepEqual(SENT.filter((name) => !queriedBy(flows).includes(name)), []);
});

test("a deploy is an annotation: the deploy query's arithmetic on the sample sent gives the time current was swapped", async () => {
  const tool = temporaryDirectory("tool-");
  mkdirSync(join(tool, "versions", "v1.2.3"), { recursive: true });
  symlinkSync(join("versions", "v1.2.3"), join(tool, "current"), "dir");
  lutimesSync(join(tool, "current"), 1_798_000_000, 1_798_000_000);
  const deploy = await deployOf(join(tool, "versions", "v1.2.3"));
  const [sample] = flowFigures("h", { own: null, github: null, repositories: [], limits: null, claude: null, deploy, now: 0 });
  assert.deepEqual(sample.labels, { __name__: "atomaut_deployed_at_seconds", host: "h", version: "v1.2.3" });
  const [mark] = marksFor(HOSTS);
  assert.equal(mark.expr, `last_over_time(atomaut_deployed_at_seconds${HOSTS}[1h]) * 1000`);
  assert.equal(sample.value * 1000, 1_798_000_000_000);
  assert.deepEqual([mark.useValueForTime, mark.enable, mark.titleFormat], [true, true, "{{version}} deployed on {{host}}"]);
});

test("every dashboard of atomaut's carries the deploy and restart marks", () => {
  assert.ok(dashboardNames().length >= 3);
  for (const name of dashboardNames()) assert.deepEqual(dashboardFile(name).annotations?.list, marksFor(HOSTS), name);
  assert.deepEqual(marksFor(HOSTS).map(({ iconColor }) => iconColor), ["blue", "orange"]);
});

test("it opens on the last 7 days, with a row for each repository, and links to and from the other two", () => {
  const whole = flows as unknown as FlowsDashboard;
  assert.equal(whole.time.from, "now-7d");
  assert.deepEqual(whole.templating.list.map(({ name, includeAll }) => [name, includeAll]), [["host", true], ["repository", true]]);
  assert.equal((flows.panels.find(({ type }) => type === "row") as RowPanel | undefined)?.repeat, "repository");
  assert.deepEqual(present(flows.links, "the links of the how-work-flows dashboard").map(({ url }) => url), ["/d/what-holds-us-back", "/d/hosts-and-failures"]);
  for (const name of ["what-holds-us-back.json", "hosts-and-failures.json"]) assert.ok(present(dashboardFile(name).links, "the links of the dashboard file being checked").some(({ url }) => url === "/d/how-work-flows"), name);
});

test("HEY-675: the Triage row stands before the skills' one and asks for the last run, its notes, what is held and the oldest serious one", () => {
  const titles = ["Triage", "Triage: last run and oldest serious finding", "Notes of the last triage run", "Findings held"];
  assert.deepEqual(flows.panels.slice(-7, -3).map(({ title }) => title), titles);
  assert.deepEqual(titles.slice(1).flatMap((title) => panelOf(title).targets?.map(({ expr }) => expr) ?? []), [
    'time() - max by (host) (atomaut_triage_last_run_at_seconds{host=~"$host"})', 'time() - min by (host) (atomaut_triage_oldest_serious_at_seconds{host=~"$host"})',
    'max by (host, result) (atomaut_triage_notes{host=~"$host"})', 'max by (host) (atomaut_triage_held_findings{host=~"$host"})',
  ]);
});

const panelOf = (title: string) => present(flows.panels.find((panel) => panel.title === title), "the flows panel with the given title");

const noValue = (title: string) => present(panelOf(title).fieldConfig, "the field config of the flows panel with the given title").defaults.noValue;

test("HEY-678: the last row says what the skills cost: units a session by skill, and the parts of each skill, for the picked hosts", () => {
  const titles = ["Units a session by skill (over the last 7 days)", "Parts of each skill (over the last 7 days)"];
  assert.deepEqual(flows.panels.slice(-3).map(({ title }) => title), ["What the skills cost", ...titles]);
  assert.equal((panelOf("What the skills cost") as RowPanel).repeat, undefined);
  const tokens = 'max by (host, skill, part) (atomaut_skill_tokens_7d{host=~"$host"})';
  assert.deepEqual(titles.map((title) => panelOf(title).targets?.map(({ expr }) => expr)),
    [[`sum by (host, skill) (${tokens}) / max by (host, skill) (atomaut_skill_sessions_7d{host=~"$host"})`], [tokens]]);
  assert.deepEqual(titles.map(noValue), ["No data", "No data"]);
});

test("each empty panel says why in words", () => {
  for (const title of ["Median time in each stage (over the last 7 days)", "9 in 10 take at most (over the last 7 days)", "Runs behind each figure (over the last 7 days)"]) assert.equal(noValue(title), "This host's board sends no figures");
  assert.equal(noValue("Pull requests over the last 7 days"), "Not read in the last 2 hours: a check-in reads it");
  for (const title of ["Claude and Codex allowance used", "Resets in"]) assert.equal(noValue(title), "No reading from the last 3 hours");
});
