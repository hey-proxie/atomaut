// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh
/**
 * Nothing here spawns `gh` or reaches the network: every reader is injected, and the real reads are of the tool's own `host/` directory, a fixture project and a two-commit repository built in a temp directory. A checkout that changes under the test, or whose history depth someone else chose, is never read.
 */

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, mkdirSync, existsSync, copyFileSync } from "node:fs";
import { join } from "node:path";
import { TOOL_ROOT } from "../host-units-project.ts";
import { plainHost3443, installedAsTool, renderedUnit } from "./host-units-fixture.ts";
import { testEach } from "../../lib/test-each.ts";
import { shippedUnits, SHIPPED_DIR, TOOL_ENTRIES, toolForm } from "../../host-units/shipped-unit-texts-and-declarations.ts";
import { unclassifiedEntries, hostVariableAsRun } from "../../host-units.ts";
import { LONG_RUNNING_TEMPLATES } from "../../host/host-config.ts";
import { readUnitsDeclaration, renderTemplate, templateValues } from "../../host/host-config.ts";
import { temporaryDirectory } from "../../lib/tmp-fixture.ts";

testEach("HEY-249: a trace unit is the kernel's first choice and weighs less than the board", [
  { name: "trace-ingest.service.in" }, { name: "trace-publish.service.in" }, { name: "trace-weekly.service.in" },
], ({ name }) => {
  const unit = renderTemplate(readFileSync(join(SHIPPED_DIR, name), "utf8"), templateValues(plainHost3443(), readUnitsDeclaration()), name.replace(/\.service\.in$/, ""));
  assert.match(unit, /^OOMScoreAdjust=500$/m);
  assert.match(unit, /^CPUWeight=25$/m);
});

testEach("#3627: installed as the tool, the weekly report's service runs the script from the tool and is told where the project's declaration is", [
  { name: "runs from the tool", check: (installed: string) => assert.match(installed, /^WorkingDirectory=\/tool$/m) },
  { name: "the project's declaration", check: (installed: string) => assert.match(installed, /^Environment=ATOMAUT_PROJECT=\/project\/\.agent-org\/project\.json$/m) },
  { name: "the script", check: (installed: string) => assert.match(installed, /^ExecStart=\/usr\/bin\/bash plugins\/github\/host\/trace-weekly-post\.sh$/m) },
], (c) => c.check(installedAsTool("trace-weekly.service.in")));

testEach("#912: installed as the tool, the daily manager-spend service runs the script from the tool and is told where the project's declaration is", [
  { name: "runs from the tool", check: (installed: string) => assert.match(installed, /^WorkingDirectory=\/tool$/m) },
  { name: "the project's declaration", check: (installed: string) => assert.match(installed, /^Environment=ATOMAUT_PROJECT=\/project\/\.agent-org\/project\.json$/m) },
  { name: "the script", check: (installed: string) => assert.match(installed, /^ExecStart=\/usr\/bin\/bash plugins\/github\/host\/manager-spend-post\.sh$/m) },
], (c) => c.check(installedAsTool("manager-spend-post.service.in")));

testEach("#3515: installed as the tool, the trace pages' service runs publish.ts from the tool and is told where the host's declaration is", [
  { name: "runs from the tool", check: (installed: string) => assert.match(installed, /^WorkingDirectory=\/tool$/m) },
  { name: "the host's declaration", check: (installed: string) => assert.match(installed, /^Environment=ATOMAUT_HOST=\/project\/\.agent-org\/host\.json$/m) },
  { name: "the script", check: (installed: string) => assert.match(installed, /^ExecStart=%h\/\.local\/bin\/node src\/trace\/publish\.ts$/m) },
  { name: "the workers account", check: (installed: string) => assert.match(installed, /^Environment=GH_CONFIG_DIR=\/w\/gh$/m, "it spends the workers account, never the person's") },
], (testCase) => {
  assert.match(renderedUnit("trace-publish.service.in"), /^ExecStart=%h\/\.local\/bin\/node packages\/agent-org\/src\/trace\/publish\.ts$/m, "POSITIVE CONTROL: the shipped form is the one the tool form rewrites");
  testCase.check(installedAsTool("trace-publish.service.in"));
});

test("agent-org#498: the trace store's ingest unit declares its account and compile cache, its timer fires every five minutes, and the tool form runs freshness.ts from the tool", () => {
  const read = (name: string) => readFileSync(join(SHIPPED_DIR, name), "utf8");
  const service = read("trace-ingest.service.in");
  const timer = read("trace-ingest.timer.in");
  const ACCOUNT = /^Environment=GH_CONFIG_DIR=@@workersDir@@\/gh$/m;
  const CACHE = /^Environment=NODE_COMPILE_CACHE=%h\/\.cache\/node-compile-cache$/m;
  const FIVE_MINUTES = /^OnUnitActiveSec=5min$/m;
  assert.match(service, ACCOUNT, "the org's own account, never the person's: the one comment it can post spends it");
  assert.match(service, CACHE);
  assert.match(service, /^Type=oneshot$/m);
  assert.doesNotMatch(service, /^\[Install\]/m, "only the timer may start it");
  assert.match(timer, FIVE_MINUTES);
  assert.match(timer, /^Requires=@@prefix@@trace-ingest\.service$/m, "the timer names the service it runs");
  assert.match(timer, /^WantedBy=timers\.target$/m);
  assert.doesNotMatch(service.replace("GH_CONFIG_DIR=@@workersDir@@/gh", "GH_CONFIG_DIR=@@home@@/.config/gh"), ACCOUNT);
  assert.doesNotMatch(service.replace(/^Environment=NODE_COMPILE_CACHE=.*$/m, ""), CACHE);
  assert.doesNotMatch(timer.replace("OnUnitActiveSec=5min", "OnUnitActiveSec=10min"), FIVE_MINUTES);

  const rendered = service.replaceAll("@@checkout@@", "/p").replaceAll("@@binDir@@", "/b").replaceAll("@@home@@", "/h").replaceAll("@@workersDir@@", "/w");
  assert.match(rendered, /^ExecStart=%h\/\.local\/bin\/node packages\/agent-org\/src\/trace\/freshness\.ts$/m, "POSITIVE CONTROL: the shipped form is the one the tool form rewrites");
  const installed = toolForm("trace-ingest.service.in", rendered, { tool: "/tool", checkout: "/project", beforeTicks: [] });
  assert.match(installed, /^WorkingDirectory=\/tool$/m);
  assert.match(installed, /^Environment=ATOMAUT_HOST=\/project\/\.agent-org\/host\.json$/m, "told where the host's declaration is: the incident is posted on the declared tracker");
  assert.match(installed, /^ExecStart=%h\/\.local\/bin\/node src\/trace\/freshness\.ts$/m);
  assert.match(installed, /^Environment=GH_CONFIG_DIR=\/w\/gh$/m);
});

test("a11ign#4879: the daily confidence reading's pair ships, its service names ATOMAUT_HOST and the lines every service needs, and its timer is daily and persistent", () => {
  const read = (name: string) => readFileSync(join(SHIPPED_DIR, name), "utf8");
  const service = read("confidence-post.service.in");
  const timer = read("confidence-post.timer.in");
  const render = (text: string) => text.replaceAll("@@checkout@@", "/p").replaceAll("@@binDir@@", "/b").replaceAll("@@home@@", "/h").replaceAll("@@workersDir@@", "/w");

  assert.ok(TOOL_ENTRIES.includes("confidence-post.service.in") && TOOL_ENTRIES.includes("confidence-post.timer.in"));
  const listed = shippedUnits(SHIPPED_DIR, { projectUnitsDir: null, prefix: "a11ign-", declaredKeys: new Set() });
  assert.ok(listed.includes("a11ign-confidence-post.service") && listed.includes("a11ign-confidence-post.timer"), `the pair is shipped (${listed.join(", ")})`);
  assert.deepEqual(unclassifiedEntries({ shippedDir: SHIPPED_DIR, projectUnitsDir: null }), [], "and nothing in the host directory is classified nowhere");

  const rendered = render(service);
  assert.equal(hostVariableAsRun([rendered]), "/p/.agent-org/host.json", "POSITIVE CONTROL: the service names the host's declaration");
  const withoutIt = rendered.replace(/^Environment=ATOMAUT_HOST=.*\n/m, "");
  assert.notEqual(withoutIt, rendered, "the line was there to remove");
  assert.equal(hostVariableAsRun([withoutIt]), null, "NEGATIVE CONTROL: the same service with that line removed starts with no declaration");

  const LINES: Record<string, RegExp> = {
    "the compile cache under the home": /^Environment=NODE_COMPILE_CACHE=%h\/\.cache\/node-compile-cache$/m,
    "HOME, stated": /^Environment=HOME=@@home@@$/m,
    "the org's own account": /^Environment=GH_CONFIG_DIR=@@workersDir@@\/gh$/m,
    "PATH, with the routing wrapper's directory first": /^Environment=PATH=@@binDir@@:/m,
  };
  for (const [what, line] of Object.entries(LINES)) {
    assert.match(service, line, `the service declares ${what}`);
    assert.doesNotMatch(service.replace(new RegExp(line.source, "m"), ""), line, `NEGATIVE CONTROL: ${what} is a line, and removing it is seen`);
  }
  assert.match(service, /^Type=oneshot$/m);
  assert.doesNotMatch(service, /^\[Install\]/m, "only the timer may start it: an Install section would post at every boot");
  assert.match(service, /^ExecStart=%h\/\.local\/bin\/node packages\/agent-org\/src\/decision-confidence-post\.ts$/m);
  assert.ok(existsSync(join(TOOL_ROOT, "src/decision-confidence-post.ts")), "and the program it runs exists");

  const DAILY = /^OnCalendar=\*-\*-\* \d\d:\d\d:00 Europe\/London$/m;
  const PERSISTENT = /^Persistent=true$/m;
  assert.match(timer, DAILY);
  assert.match(timer, PERSISTENT);
  assert.match(timer, /^WantedBy=timers\.target$/m);
  assert.doesNotMatch(timer.replace(/^OnCalendar=.*$/m, "OnCalendar=Mon *-*-* 07:50:00 Europe/London"), DAILY, "NEGATIVE CONTROL: a weekly expression is not a daily one");
  assert.doesNotMatch(timer.replace(PERSISTENT, "Persistent=false"), PERSISTENT, "NEGATIVE CONTROL: a timer that forgot the missed morning is seen");
});

testEach("a11ign#4879: installed as the tool, the daily confidence reading runs its program from the tool and names the host's declaration once", [
  { name: "runs from the tool", check: (installed: string) => assert.match(installed, /^WorkingDirectory=\/tool$/m) },
  { name: "the program", check: (installed: string) => assert.match(installed, /^ExecStart=%h\/\.local\/bin\/node src\/decision-confidence-post\.ts$/m) },
  { name: "named once", check: (installed: string) => assert.equal(installed.match(/^Environment=ATOMAUT_HOST=/gm)?.length, 1, "named once") },
  { name: "the host the template was rendered for", check: (installed: string) => assert.equal(hostVariableAsRun([installed]), "/p/.agent-org/host.json", "and it is the declaration of the host the template was rendered for") },
], (testCase) => {
  assert.match(renderedUnit("confidence-post.service.in"), /^ExecStart=%h\/\.local\/bin\/node packages\/agent-org\/src\/decision-confidence-post\.ts$/m, "POSITIVE CONTROL: the shipped form is the one the tool form rewrites");
  testCase.check(installedAsTool("confidence-post.service.in"));
});

test("#4071: the OTel receiver's unit is listed where this guard looks -- classified as the tool's, long-running with no timer, installed as the tool runs it", () => {
  assert.ok(TOOL_ENTRIES.includes("otel-receiver.service.in"));
  assert.ok(LONG_RUNNING_TEMPLATES.includes("otel-receiver.service.in"), "`enable --now` on the SERVICE is what starts it: no timer does");
  assert.ok(!TOOL_ENTRIES.includes("otel-receiver.timer.in"));
  const listed = shippedUnits(SHIPPED_DIR, { projectUnitsDir: null, prefix: "a11ign-", declaredKeys: new Set() });
  assert.ok(listed.includes("a11ign-otel-receiver.service"), "and `host:check` / `host:install` see it");
  assert.deepEqual(unclassifiedEntries({ shippedDir: SHIPPED_DIR, projectUnitsDir: null }), [], "and nothing in the host directory is classified nowhere");

  const stray = temporaryDirectory("otel-shipped-");
  for (const name of TOOL_ENTRIES) if (existsSync(join(SHIPPED_DIR, name))) copyFileSync(join(SHIPPED_DIR, name), join(stray, name));
  mkdirSync(join(stray, "monitoring"));
  assert.deepEqual(unclassifiedEntries({ shippedDir: stray, projectUnitsDir: null }), []);
  copyFileSync(join(SHIPPED_DIR, "otel-receiver.service.in"), join(stray, "stray-otel.service.in"));
  assert.deepEqual(unclassifiedEntries({ shippedDir: stray, projectUnitsDir: null }).map((finding) => finding.unit), ["stray-otel.service.in"]);
});

testEach("#4071: installed as the tool, the OTel receiver's unit runs its program from the tool and takes no configurable address", [
  { name: "runs from the tool", check: (installed: string) => assert.match(installed, /^WorkingDirectory=\/tool$/m) },
  { name: "the program", check: (installed: string) => assert.match(installed, /^ExecStart=%h\/\.local\/bin\/node src\/trace\/otel-receiver\.ts$/m) },
  { name: "no address", check: (installed: string) => assert.doesNotMatch(installed, /--host|0\.0\.0\.0/, "no address is configurable from the unit") },
], (testCase) => {
  assert.match(renderedUnit("otel-receiver.service.in"), /^ExecStart=%h\/\.local\/bin\/node packages\/agent-org\/src\/trace\/otel-receiver\.ts$/m, "POSITIVE CONTROL: the shipped form is the one the tool form rewrites");
  testCase.check(installedAsTool("otel-receiver.service.in"));
});
