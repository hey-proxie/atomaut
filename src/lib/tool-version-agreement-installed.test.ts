// no-token: nothing here reaches a remote -- the tool path names no git repository (the tag read answers null), and the tag list, the clock and the cycle are injected.
/**
 * HEY-173: ON A HOST THAT RUNS THE INSTALLED `current`, THE AGREEMENT READS `current`'S VERSION FOLDER, NOT HOST.JSON'S TOOL CHECKOUT.
 * Every unit runs `<tool>/current` (HEY-110) and `agent-org update` moves it; nothing moves the checkout, so reading it reported a runner that runs nothing.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpDir } from "./tmp-fixture.ts";
import { agreement, installedReleaseCycleMs, readFacts, readInstalledTool, readToolCheckout, releaseCycleMs, TAG_LAG_MINUTES } from "./tool-version-agreement.ts";
import { UPDATE_INTERVAL_SECONDS } from "../install/service.ts";
import { toolVersionFindings } from "../host-units/host-drift-findings-and-notes.ts";

const MINUTE = 60_000;
const NOW = Date.parse("2026-12-18T12:00:00Z");
const TAGS = ["v0.299.0", "v0.300.0"];
const OLD_ENOUGH = NOW - 40 * MINUTE;
const CYCLE = 29 * MINUTE;
type Fact = ReturnType<typeof readFacts>["runners"][number];

/** An install under a temp folder: `versions/<name>/src/bin.ts` and a `current` link to the first of `names`. Returns the link and the checkout path that is never created. */
function install(name: string): { link: string; checkout: string } {
  const root = tmpDir("tool-version-installed-");
  const folder = join(root, "tool", "versions", name);
  mkdirSync(join(folder, "src"), { recursive: true });
  writeFileSync(join(folder, "src", "bin.ts"), "");
  const link = join(root, "tool", "current");
  symlinkSync(folder, link);
  return { link, checkout: join(root, "never-read-checkout") };
}

const facts = (installed: string | null, checkout: string) =>
  readFacts({ tool: checkout, projects: [] }, { now: NOW, cycle: () => CYCLE, installed });
const read = (runners: Fact[], newestCutAt = OLD_ENOUGH) => agreement({ now: NOW, tags: TAGS, newestCutAt, runners, cycleMs: CYCLE });

test("a host that runs current is read at current's folder, not the checkout", () => {
  const { link, checkout } = install("v0.300.0");
  const { runners } = facts(link, checkout);
  const tools = runners.filter((fact) => fact.kind === "tool");
  assert.equal(tools.length, 1);
  assert.match(tools[0].runner, /^installed tool /);
  assert.equal(tools[0].version, "v0.300.0");
  assert.ok(runners.every((fact) => !fact.runner.includes(checkout)), "no fact names the checkout");
});

test("a stale checkout beside a current install is no signal", () => {
  const { link, checkout } = install("v0.300.0");
  const stale: Fact = { kind: "tool", runner: `tool checkout ${checkout}`, version: "v0.299.0" };
  assert.equal(read([stale]).signals.length, 1, "the stale checkout alone would be a signal");
  assert.deepEqual(read(facts(link, checkout).runners).signals, []);
});

test("current behind the newest release is the signal", () => {
  const { link, checkout } = install("v0.299.0");
  const result = read(facts(link, checkout).runners);
  assert.equal(result.signals.length, 1);
  assert.equal(result.readings.find((reading) => reading.kind === "tool")?.verdict, "behind");
  assert.match(result.signals[0].runner, /v0\.299\.0/);
});

test("current behind the newest release is no signal while that release is inside the installed cycle", () => {
  const { link, checkout } = install("v0.299.0");
  assert.deepEqual(read(facts(link, checkout).runners, NOW - 20 * MINUTE).signals, []);
});

test("the main channel's current is unknown, never behind", () => {
  const { link, checkout } = install("main-1a2b3c4");
  const result = read(facts(link, checkout).runners);
  assert.deepEqual(result.signals, []);
  assert.equal(result.readings.find((reading) => reading.kind === "tool")?.verdict, "unknown");
});

test("an unresolvable current is unread and names why", () => {
  const { link } = install("v0.300.0");
  const fact = readInstalledTool(link, { real: () => { throw new Error("ELOOP: too many symbolic links"); } });
  assert.match(fact.unreadable ?? "", /ELOOP/);
  const reading = read([fact]).readings.find((r) => r.kind === "tool");
  assert.equal(reading?.verdict, "unread");
  assert.match(reading?.detail ?? "", /ELOOP/);
  assert.match(readInstalledTool(join(link, "..", "versions", "..", ".."), { real: (path) => path }).unreadable ?? "", /not a folder under versions/);
});

test("a host with no current still reads its tool checkout", () => {
  const { checkout } = install("v0.300.0");
  const { runners } = facts(null, checkout);
  assert.equal(runners[0].runner, readToolCheckout({ tool: checkout }).runner);
  assert.match(runners[0].runner, /^tool checkout /);
});

test("the installed cycle is the tag lag and two update intervals", () => {
  assert.equal(UPDATE_INTERVAL_SECONDS, 600);
  assert.equal(installedReleaseCycleMs(), (TAG_LAG_MINUTES + (2 * UPDATE_INTERVAL_SECONDS) / 60) * MINUTE);
  assert.equal(installedReleaseCycleMs(), 29 * MINUTE);
  assert.ok(installedReleaseCycleMs() > releaseCycleMs("[Timer]\nOnUnitActiveSec=2min\n"), "longer than the work-tick path's cycle");
});

test("readFacts uses the installed cycle on a current host and the work-tick's cycle on a checkout host", () => {
  const { link, checkout } = install("v0.300.0");
  assert.equal(readFacts({ tool: checkout, projects: [] }, { installed: link }).cycleMs, 29 * MINUTE);
  assert.equal(readFacts({ tool: checkout, projects: [] }, { installed: null }).cycleMs, 13 * MINUTE);
});

test("toolVersionFindings is empty for current at the newest release beside a stale checkout", () => {
  const { link, checkout } = install("v0.300.0");
  assert.deepEqual(toolVersionFindings({ now: NOW, result: read(facts(link, checkout).runners) }), []);
});
