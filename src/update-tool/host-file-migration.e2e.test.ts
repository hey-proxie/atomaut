/**
 * A host file of format 1 updated with `update-tool` (HEY-475), with real git and the real program. The clone is at a commit without the program, and the release's copy of it imports this checkout's
 * file, so a passing run shows that the release's program ran and not the mover's code. The service manager is a stand-in.
 * FIRST: the import of `host-units-project.ts` below makes the tool a project, which `update-tool.ts` resolves at import.
 */
import { PROJECT_ROOT, TOOL_ROOT } from "../packaging/host-units-project.ts";

import assert from "node:assert/strict";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";

import { FORMAT_VERSION } from "../install/migration/host-format.ts";
import { WORK_HOST } from "../install/migration/host-shapes.test.support.ts";
import { realWorld } from "../install/update/release-world-real.ts";
import { compareCodeUnits } from "../lib/code-unit-order.ts";
import { temporaryDirectory } from "../lib/temporary-fixture.ts";
import { moveAndRestart } from "../update-tool-program.ts";
import { restoringHostName } from "./host-file-migration.test.support.ts";
import type { MigratedHostFile, ReleasedFile } from "./host-file-migration.types.ts";

const PROGRAM = join("src", "install", "migration", "migrate-host-file.ts");

const writeFile = (path: string, text: string) => {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
};

/** A clone in `scratch` at v1.0.0, which has no program, of an upstream there whose v1.0.1 has it. */
function toolBeforeRelease(scratch: string): string {
  const upstream = join(scratch, "upstream");
  const tool = join(scratch, "tool");
  releaseOf(upstream, "v1.0.0", { path: "package.json", text: `${JSON.stringify({ name: "atomaut", type: "module" })}\n` });
  realWorld().clone(upstream, tool);
  const programUrl = pathToFileURL(join(TOOL_ROOT, PROGRAM)).href;
  releaseOf(upstream, "v1.0.1", { path: PROGRAM, text: `import ${JSON.stringify(programUrl)};\n` });
  return tool;
}

/** Commits `file` in `upstream`, which is made first when it is not there, and tags the commit `tag`. */
function releaseOf(upstream: string, tag: string, file: ReleasedFile): void {
  const world = realWorld();
  if (mkdirSync(upstream, { recursive: true }) !== undefined) world.init(upstream);
  writeFile(join(upstream, file.path), file.text);
  world.commit(upstream, tag);
  world.tag(upstream, tag);
}

test("HEY-475: a host file of format 1 updated with `update-tool` ends at the newest format, with the backup file the other path makes", async () => {
  const scratch = temporaryDirectory("update-tool-release-");
  const host = formatOneHost();
  const tool = toolBeforeRelease(scratch);

  const [first, second] = await restoringHostName(() => {
    process.env.ATOMAUT_HOST = host.path;
    return updatedTwice(tool, host);
  });

  const migrated = JSON.parse(first.text);
  assert.equal(migrated.formatVersion, FORMAT_VERSION);
  assert.equal(migrated.tickets.linearKey, undefined);
  assert.deepEqual(migrated.tickets.providers.tracker.key, WORK_HOST.tickets.linearKey);
  const copies = first.files.filter((name) => name !== "host.json");
  assert.equal(copies.length, 1);
  assert.match(copies[0], /^host\.json\.bak-format-1-/);
  const copy = join(dirname(host.path), copies[0]);
  assert.equal(readFileSync(copy, "utf8"), host.text);
  assert.deepEqual(second, first, "a second run writes nothing and makes no second backup");
});

/** Updates `tool` twice on the file of `host`: the file and its folder after each. */
async function updatedTwice(tool: string, host: ReturnType<typeof formatOneHost>): Promise<MigratedHostFile[]> {
  const first = await updatedOnce(tool, host);
  return [first, await updatedOnce(tool, host)];
}

async function updatedOnce(tool: string, host: ReturnType<typeof formatOneHost>): Promise<MigratedHostFile> {
  await moveAndRestart(tool, { exec: () => {} });
  return { text: readFileSync(host.path, "utf8"), files: host.files() };
}

/** The fixture project's host file with old keys that migration 2 moves, and no `formatVersion`, in a folder of its own. */
function formatOneHost() {
  const fixture = JSON.parse(readFileSync(join(PROJECT_ROOT, ".agent-org", "host.json"), "utf8"));
  const path = join(temporaryDirectory("update-tool-host-"), "host.json");
  const old = { ...fixture, clones: WORK_HOST.clones, tickets: WORK_HOST.tickets };
  const text = `${JSON.stringify(old, null, 2)}\n`;
  writeFileSync(path, text);
  return { path, text, files: () => readdirSync(dirname(path)).toSorted(compareCodeUnits) };
}
