/** HEY-474: which host test files a change reaches, over this checkout's import graph. */
import assert from "node:assert/strict";
import { globSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { chooseFiles, hostOnlyReached } from "../../../scripts/host-tests/choose.ts";
import { GROUPS } from "../../../scripts/host-tests/groups.ts";
import type { GroupName } from "../../../scripts/host-tests/groups.types.ts";
import { buildImporterMap, loadSources } from "../../../scripts/rstest/import-graph.ts";

const ROOT = fileURLToPath(new URL("../../..", import.meta.url));
const sources = loadSources(ROOT, globSync("{src,plugins,scripts}/**/*.{ts,mjs}", { cwd: ROOT }));
const importers = buildImporterMap(ROOT, sources);
const names = Object.keys(GROUPS) as GroupName[];
const chosen = (...changed: string[]): string[] => names.flatMap((group) => chooseFiles(group, { changed, sources, importers }));
const every = names.flatMap((group) => GROUPS[group]);

test("a change to supervise-main.ts selects the ticket process's host test", () => {
  assert.ok(chosen("src/ticket-mode/ticket-process/supervise-main.ts").includes("src/ticket-mode/ticket-process/process.host.test.ts"));
});

test("a changed host test selects itself", () => {
  assert.deepEqual(chosen("src/monitoring/tunnel.host.test.ts"), ["src/monitoring/tunnel.host.test.ts"]);
});

test("a change under host/monitoring/ selects the three monitoring groups and no other", () => {
  assert.deepEqual(chosen("host/monitoring/compose.yaml"), [...GROUPS.alerts, ...GROUPS.shipping, ...GROUPS.stores]);
});

test("a change to how the host tests run selects every one", () => {
  assert.deepEqual(chosen("scripts/host-tests/prepare-runner.sh"), every);
  assert.deepEqual(chosen(".github/workflows/host-tests.yml"), every);
});

test("a change to the docs alone selects none", () => {
  assert.deepEqual(chosen("docs/guide/development.md"), []);
});

test("a file CI cannot run is named, with why, only when a change reaches it", () => {
  const hostOnly = { "src/monitoring/tunnel.host.test.ts": "the runner has no sshd" };
  const reachedBy = (changed: string): string[] => hostOnlyReached({ changed: [changed], sources, importers }, hostOnly);
  assert.deepEqual(reachedBy("src/monitoring/tunnel.ts"), ["src/monitoring/tunnel.host.test.ts: no host group runs it, the runner has no sshd"]);
  assert.deepEqual(reachedBy("docs/guide/development.md"), []);
});
