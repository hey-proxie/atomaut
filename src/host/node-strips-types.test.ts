/**
 * `ATOMAUT_HOST` is set before the tool is imported, because `host-units.ts` resolves the project it serves at import: the imports below are dynamic for that reason.
 * `src/host/node-strips-types.ts` and `org-health`'s `node-cannot-strip` (a11ign/a11ign#4390, ADR 0043 Decision 8): A `node` THE HOST RUNS THAT CANNOT STRIP TYPES IS RAISED, NAMING THE BINARY AND ITS CALLER.
 *
 * THE FIXTURE IS THE DISTRO BUILD'S OWN READING: a stand-in `node` whose `-p process.features.typescript` prints `false` (Ubuntu's `nodejs 22.22.1+dfsg`) against ones printing `strip` and
 * `transform` (upstream Node 24). Here each stand-in is an executable file that is answered through the `run` seam, so nothing starts; `node-strips-types.e2e.test.ts` runs a real one. POSITIVE CONTROLS: the emptiness of "nothing raised"
 * is read against the same run with ONE bad binary among the good ones, which raises exactly one signal naming only the bad one. MUTATIONS, each run by hand and recorded on the row: accept every
 * reading (the `false` and unreadable tests go red), reject `transform` (the transform test goes red), read an unreadable binary as clear (the missing and non-zero tests go red), and leave the
 * signal out of `orgHealthReadings` (the wiring tests go red, and only they).
 */
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { cpSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const SCRATCH = mkdtempSync(join(tmpdir(), "node-strips-types-"));
after(() => rmSync(SCRATCH, { recursive: true, force: true }));
const PROJECT = join(SCRATCH, "project");
cpSync(fileURLToPath(new URL("../packaging/fixtures/host-project-paths/project", import.meta.url)), PROJECT, { recursive: true });
const HOST_FILE = join(SCRATCH, "host.json");
writeFileSync(HOST_FILE, JSON.stringify({ schema: 1, home: SCRATCH, binDir: join(SCRATCH, "bin"), primary: "fixture", projects: [{ id: "fixture", checkout: PROJECT }],
  gh: { workers: join(SCRATCH, "workers"), leads: join(SCRATCH, "leads"), leadsHeader: [], leadsWorkspaces: [] } }));
process.env.ATOMAUT_HOST = HOST_FILE;

const { unitNodeBinaries } = await import("./node-strips-types.ts");
test("unitNodeBinaries reads node from any Exec line, expands %h, and leaves bash and pnpm to the PATH node", () => {
  const found = unitNodeBinaries([{ name: "x.service", text: [
    "[Service]", "ExecStartPre=-%h/.local/bin/node src/update.ts", "ExecStart=/usr/bin/bash host/run.sh", "ExecStart=%h/.local/bin/pnpm run messaging:listen", "ExecStart=/usr/bin/node --import tsx src/x.ts"].join("\n") }], "/home/agent");
  assert.deepEqual(found.map((f) => f.binary).toSorted((a, b) => (a < b ? -1 : Number(a > b))), ["/home/agent/.local/bin/node", "/usr/bin/node"]);
});
