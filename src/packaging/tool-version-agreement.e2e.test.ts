// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: nothing here reaches a remote -- every fact the comparison reads (the tag list, the clock, each runner's version) is injected, and the readers are handed fixtures
/**
 * #3533: THE ORG KNOWS WHICH `agent-org` EVERY RUNNER RUNS, AND WHETHER IT IS THE NEWEST. The measured failure: the host ran `v0.22.0` while a11ign's repository still resolved `0.7.8`, and a
 * detector that compares only the tool checkout printed agreement. So the cases below are the ones a checkout-only reading gets wrong, and the emptiness in (1) and (3) is read against (2), which
 * differs from (3) only in the newest tag's AGE.
 *
 * Numbers refer to the row's Acceptance list.
 * `org-health.ts` resolves the project it serves at import, so the host file is set before the tool is imported (the `../org-health` imports below), and `host-units.ts` runs in a child because it calls `git log --all`, which would add a history requirement to importing it.
 */
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync, cpSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { tmpdir } from "node:os";
import { join } from "node:path";

const SCRATCH = mkdtempSync(join(tmpdir(), "tool-version-agreement-"));
after(() => rmSync(SCRATCH, { recursive: true, force: true }));
const PROJECT = join(SCRATCH, "project");
cpSync(fileURLToPath(new URL("./fixtures/org-health/project", import.meta.url)), PROJECT, { recursive: true });
const HOST_FILE = join(SCRATCH, "host.json");
writeFileSync(HOST_FILE, JSON.stringify({ schema: 1, home: SCRATCH, binDir: join(SCRATCH, "bin"), primary: "fixture", projects: [{ id: "fixture", checkout: PROJECT }],
  gh: { workers: join(SCRATCH, "workers"), leads: join(SCRATCH, "leads"), leadsHeader: [], leadsWorkspaces: [] } }));
process.env.ATOMAUT_HOST = HOST_FILE;

const lib = await import("../lib/tool-version-agreement.ts");
const { SIGNALS } = await import("../org-health/thresholds.ts");
const { toolVersionReading } = await import("../org-health/board-truth-and-access-readings.ts");
const { agreement, agreementReport } = lib;

const MINUTE = 60_000;
const NOW = Date.parse("2026-10-04T20:00:00Z");
/**
 * Written out as 13 minutes, never as `shippedReleaseCycleMs()`: the derivation is pinned on its own below, and a test that reads the constant it checks passes whatever it is.
 * It must exceed the update path's own latency: the median gap between releases is not the cycle, or one of them would fire on every tick.
 */
const CYCLE = 13 * MINUTE;
const TAGS = ["v0.9.0", "v0.21.3", "v0.22.0"];
const NEWEST_OLD = NOW - 30 * MINUTE;

type Fact = Parameters<typeof agreement>[0]["runners"][number];
const tool = (version: string | null, extra: object = {}): Fact => ({ kind: "tool", runner: "tool checkout /host/atomaut", version, ...extra });
/**
 * While the project's `main` still declares the dependency, a worktree with nothing resolved is no signal; once it does not, a resolved copy is a signal whatever its version.
 * @param path the worktree's directory
 * @param resolved the version its copy resolves to, or null when none is linked
 * @param options the worktree's reading options
 * @param options.declared whether the project's `main` still declares the dependency
 */
const worktree = (path: string, resolved: string | null, { declared = true }: { declared?: boolean } = {}): Fact => ({ kind: "worktree", runner: path, resolved, declared });
const ci = (version: string | null): Fact => ({ kind: "ci", runner: "last completed ci.yml run on main (#1)", version });
/**
 * A newest tag whose age could not be read (`newestCutAt: null`) makes a difference unknown: never a signal on a guess, never agreement.
 * @param runners the facts read from each runner
 * @param over the tags and the newest tag's cut time, replacing the defaults
 * @param over.tags the release tags the checkout lists, or null when unreadable
 * @param over.newestCutAt when the newest tag was cut, in milliseconds, or null when unknown
 */
const read = (runners: Fact[], over: { tags?: string[] | null; newestCutAt?: number | null } = {}) =>
  agreement({ now: NOW, tags: TAGS, newestCutAt: NEWEST_OLD, runners, cycleMs: CYCLE, ...over });

test("(6) host:check and org-health print the same reading for the same facts -- both call the one module", () => {
  const result = read([tool("v0.21.3"), worktree("/home/agent/repos/wt-1127", "0.7.8"), ci(null)]);
  const reading = toolVersionReading({ agreement: { result } });
  assert.equal(reading.status, "tripped");
  assert.equal(reading.signal, SIGNALS.TOOL_VERSION);
  assert.equal(reading.discriminator, `${SIGNALS.TOOL_VERSION}@v0.22.0`);
  for (const runner of ["tool checkout /host/atomaut", "/home/agent/repos/wt-1127"]) assert.ok(reading.detail.includes(runner), `the tick names ${runner}`);

  const script = join(SCRATCH, "findings.mjs");
  writeFileSync(script, `const { toolVersionNotes } = await import(process.argv[2]);
const { toolVersionFindings } = await import(process.argv[3]);
const readings = JSON.parse(process.argv[4]);
process.stdout.write(JSON.stringify(readings.map((reading) => ({ findings: toolVersionFindings(reading), notes: toolVersionNotes(reading) }))));`);
  const asHost = (...results: (typeof result)[]) => JSON.parse(spawnSync(process.execPath, [script, pathToFileURL(fileURLToPath(new URL("../host-units/gh-wrapper-and-notes.ts", import.meta.url))).href, pathToFileURL(fileURLToPath(new URL("../host-units/host-drift-findings-and-notes.ts", import.meta.url))).href, JSON.stringify(results.map((r) => ({ now: NOW, result: r })))],
    { env: { ATOMAUT_HOST: HOST_FILE }, encoding: "utf8", timeout: 60_000 }).stdout);
  const calm = read([tool("v0.22.0"), ci(null)]);
  const [host, calmHost] = asHost(result, calm);
  assert.equal(host.findings.length, 1);
  assert.equal(host.findings[0].detail, agreementReport(result, NOW));
  assert.deepEqual(host.notes, [], "a signalled reading is a finding, not a note");

  assert.deepEqual(calmHost.findings, [], "no signal, no finding");
  assert.equal(calmHost.notes[0].detail, agreementReport(calm, NOW), "an unread or unknown runner is still PRINTED, as a note");
  assert.equal(toolVersionReading({ agreement: { result: calm } }).status, "unknown", "and the tick says it could not read it, never `clear`");
  assert.equal(toolVersionReading({ agreement: { result: read([tool("v0.22.0")]) } }).status, "clear");
  assert.equal(toolVersionReading({ agreement: null }).status, "unknown");
});
