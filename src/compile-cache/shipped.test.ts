/** HEY-320: what the release ships for the janitor: its hourly unit pair, and the dashboard panel that reads its logfmt line. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { shippedUnitText } from "../host-units/shipped-unit-texts-and-declarations.ts";
import { unitsSpendingGh } from "../host-units/host-drift-findings-and-notes.ts";
import { parseHostConfig, parseUnitsDeclaration } from "../host-config.ts";
import { MONITORING_DIR } from "../monitoring/journal.ts";
import { reportLines } from "./report.ts";
import { Tally } from "./tally.ts";

const HOST = parseHostConfig(JSON.stringify({
  schema: 1, home: "/srv/ci", binDir: "/srv/ci/bin", primary: "acme",
  projects: [{ id: "acme", checkout: "/srv/ci/repos/widgets" }],
  gh: { workers: "/srv/ci/workers", leads: "/srv/ci/leads", leadsHeader: ["acme leads"], leadsWorkspaces: [{ id: "x1", role: "lead" }] },
}));
const DEPS = { host: HOST, units: parseUnitsDeclaration(JSON.stringify({ units: { prefix: "acme-", boardReportWorkflow: "daily.yml", own: [] } })), projectUnitsDir: null };

const unit = (name: string): string => shippedUnitText(name, DEPS) ?? "";

test("the service runs the janitor's pass, niced and idle, with a backstop past its own 40 minutes, and reaches no gh", () => {
  const service = unit("acme-compile-cache-prune.service");
  assert.match(service, /^ExecStart=.*compile-cache\/command\.ts --timer$/m);
  assert.match(service, /^Nice=19$/m);
  assert.match(service, /^IOSchedulingClass=idle$/m);
  assert.match(service, /^TimeoutStartSec=45min$/m);
  assert.equal(unitsSpendingGh(DEPS).some((spending) => spending.unit === "acme-compile-cache-prune.service"), false);
});

test("the timer starts it hourly at minute 35, and an install starts no run", () => {
  const timer = unit("acme-compile-cache-prune.timer");
  assert.match(timer, /^OnCalendar=\*-\*-\* \*:35:00$/m);
  assert.doesNotMatch(timer, /^Requires=/m);
});

test("the dashboard panel picks the janitor's logfmt line and takes its entries left from it", () => {
  const dashboard = JSON.parse(readFileSync(join(MONITORING_DIR, "grafana/dashboards/hosts-and-failures.json"), "utf8")) as { panels: { title: string; targets: { expr: string }[] }[] };
  const expr = dashboard.panels.find((panel) => panel.title === "Compile cache entries left")?.targets[0]?.expr ?? "";
  const picked = /_msg:~"([^"]+)"/.exec(expr)?.[1] ?? "no filter";
  const [before, after] = (/extract "([^"]*)<left>([^"]*)"/.exec(expr)?.slice(1) ?? ["no pattern", ""]) as [string, string];
  const tally = new Tally();
  tally.add("left", { entries: 212_000, bytes: 5 });
  tally.add("removed", { entries: 7, bytes: 5 });
  const line = reportLines(tally, { mode: "pass", root: "/x" }).at(-1) ?? "";
  assert.match(line, new RegExp(picked));
  assert.equal(line.split(before)[1]?.split(after)[0], "212000");
});
