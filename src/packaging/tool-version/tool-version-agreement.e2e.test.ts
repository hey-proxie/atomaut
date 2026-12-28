/**
 * `host-units.ts` resolves the project it serves at import, so it runs in a child that is given a host file of its own. The comparison itself is tested in `tool-version-agreement.test.ts`.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

import type { NotFound } from "../../lib/test-runs/runner-comparison.types.ts";
import type { WorktreeReadOptions } from "./tool-version-agreement.types.ts";

const SCRATCH = mkdtempSync(join(tmpdir(), "tool-version-agreement-"));
after(() => rmSync(SCRATCH, { recursive: true, force: true }));
const PROJECT = join(SCRATCH, "project");
cpSync(fileURLToPath(new URL("../fixtures/org-health/project", import.meta.url)), PROJECT, { recursive: true });
const HOST_FILE = join(SCRATCH, "host.json");
writeFileSync(HOST_FILE, JSON.stringify({ schema: 1, home: SCRATCH, binDir: join(SCRATCH, "bin"), primary: "fixture", projects: [{ id: "fixture", checkout: PROJECT }],
  gh: { workers: join(SCRATCH, "workers"), leads: join(SCRATCH, "leads"), leadsHeader: [], leadsWorkspaces: [] } }));
process.env.ATOMAUT_HOST = HOST_FILE;

const library = await import("../../lib/versions/tool-version-agreement-program.ts");
const { NOT_FOUND } = await import("../../lib/test-runs/runner-comparison.ts");
const { agreement, agreementReport } = library;

const MINUTE = 60_000;
const NOW = Date.parse("2026-10-04T20:00:00Z");
/** A cycle of this file's own, so no test here depends on how `releaseCycleMs` derives the real one. */
const CYCLE = 13 * MINUTE;
const TAGS = ["v0.9.0", "v0.21.3", "v0.22.0"];
const NEWEST_OLD = NOW - 30 * MINUTE;

type Fact = Parameters<typeof agreement>[0]["runners"][number];
const tool = (version: string | NotFound): Fact => ({ kind: "tool", runner: "tool checkout /host/atomaut", version });
/**
 * While the project's `main` still declares the dependency, a worktree with nothing resolved is no signal; once it does not, a resolved copy is a signal whatever its version.
 * @param path the worktree's directory
 * @param resolved the version its copy resolves to, or `NOT_FOUND` when none is linked
 * @param options the worktree's reading options
 * @param options.declared whether the project's `main` still declares the dependency
 */
const worktree = (path: string, resolved: string | NotFound, { declared = true }: WorktreeReadOptions = {}): Fact => ({ kind: "worktree", runner: path, resolved, declared });
const ci = (): Fact => ({ kind: "ci", runner: "last completed ci.yml run on main (#1)", version: NOT_FOUND });
/**
 * A newest tag whose age could not be read (`newestCutAt: null`) makes a difference unknown: never a signal on a guess, never agreement.
 * @param runners the facts read from each runner
 */
const read = (runners: Fact[]) =>
  agreement({ now: NOW, tags: TAGS, newestCutAt: NEWEST_OLD, runners, cycleMs: CYCLE });

test("(6) host:check prints a signalled reading as a finding and an unread one as a note", () => {
  const result = read([tool("v0.21.3"), worktree("/home/agent/repos/wt-1127", "0.7.8"), ci()]);
  const script = join(SCRATCH, "findings.mjs");
  writeFileSync(script, `const { toolVersionNotes } = await import(process.argv[2]);
const { toolVersionFindings } = await import(process.argv[3]);
const readings = JSON.parse(process.argv[4]);
process.stdout.write(JSON.stringify(readings.map((reading) => ({ findings: toolVersionFindings(reading), notes: toolVersionNotes(reading) }))));`);
  const [notesModule, findingsModule] = ["../../host-units/gh-wrapper-and-notes.ts", "../../host-units/host-drift-findings-and-notes/tool-version-findings.ts"].map((path) => pathToFileURL(fileURLToPath(new URL(path, import.meta.url))).href);
  const asHost = (...results: (typeof result)[]) => {
    const input = JSON.stringify(results.map((r) => ({ now: NOW, result: r })));
    return JSON.parse(spawnSync(process.execPath, [script, notesModule, findingsModule, input],
    { env: { ATOMAUT_HOST: HOST_FILE }, encoding: "utf8", timeout: 60_000 }).stdout);
  };
  const calm = read([tool("v0.22.0"), ci()]);
  const [host, calmHost] = asHost(result, calm);
  assert.equal(host.findings.length, 1);
  assert.equal(host.findings[0].detail, agreementReport(result, NOW));
  assert.deepEqual(host.notes, [], "a signalled reading is a finding, not a note");
  assert.deepEqual(calmHost.findings, [], "no signal, no finding");
  assert.equal(calmHost.notes[0].detail, agreementReport(calm, NOW), "an unread or unknown runner is still PRINTED, as a note");
});
