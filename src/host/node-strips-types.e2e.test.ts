// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: nothing here reaches a remote -- the `node` asked is a stand-in script in a scratch directory or the host's own, and the units are the shipped templates read from disk.
/**
 * The real reads behind `node-strips-types.test.ts`: the default way a binary is asked, and the units as `renderedUnits` lists them.
 * `ATOMAUT_HOST` is set before the tool is imported, because `host-units.ts` resolves the project it serves at import.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, cpSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { temporaryDirectory, temporaryDirectoryForFile } from "../lib/temporary-fixture.ts";

const SCRATCH = temporaryDirectoryForFile("node-strips-types-");
const PROJECT = join(SCRATCH, "project");
cpSync(fileURLToPath(new URL("../packaging/fixtures/host-project-paths/project", import.meta.url)), PROJECT, { recursive: true });
const HOST_FILE = join(SCRATCH, "host.json");
writeFileSync(HOST_FILE, JSON.stringify({ schema: 1, home: SCRATCH, binDir: join(SCRATCH, "bin"), primary: "fixture", projects: [{ id: "fixture", checkout: PROJECT }],
  gh: { workers: join(SCRATCH, "workers"), leads: join(SCRATCH, "leads"), leadsHeader: [], leadsWorkspaces: [] } }));
process.env.ATOMAUT_HOST = HOST_FILE;

const { readNodeStrips, renderedUnits, unitNodeBinaries } = await import("./node-strips-types.ts");

/** A PATH whose only `node` is a script that prints `printed`. */
function pathWithNode(printed: string): NodeJS.ProcessEnv {
  const directory = temporaryDirectory("node-strips-path-");
  const path = join(directory, "node");
  writeFileSync(path, `#!/bin/sh\necho ${printed}\n`);
  chmodSync(path, 0o755);
  return { PATH: directory };
}

test("a binary is asked for real when no `run` is given: what it prints for the property is what is read", () => {
  const [reading] = readNodeStrips({ units: [], env: pathWithNode('"$2"') }).readings;
  assert.equal(reading.feature, "process.features.typescript");
});

test("POSITIVE CONTROL for the discovery: the shipped templates are rendered, and the six that run a `.ts` name the host's own node, never /usr/bin/node (#4389)", () => {
  const units = renderedUnits();
  assert.ok(units.length > 0, "the shipped units were found");
  const named = unitNodeBinaries(units);
  const hostNode = named.find((n) => n.binary.endsWith("/.local/bin/node"));
  assert.ok(hostNode?.callers.some((c) => c.endsWith("work-tick.service")), `work-tick names %h/.local/bin/node; found ${JSON.stringify(named)}`);
  assert.ok(named.every((n) => n.binary !== "/usr/bin/node"), `no shipped unit names the distro node, which cannot strip types: ${JSON.stringify(named)}`);
});

test("readNodeStrips with no units given reads the real ones, or says why it could not, and never throws", () => {
  const fact = readNodeStrips({ env: pathWithNode("strip") });
  assert.ok(fact.readings.length >= 2, "the PATH node and at least one unit's node");
  assert.equal(fact.unlisted, undefined);
});
