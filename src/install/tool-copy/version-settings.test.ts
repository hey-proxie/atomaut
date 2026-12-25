// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- small files written to a temporary folder are imported; nothing is spawned
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { knowsName } from "../../ticket-mode/settings/unknown-settings.ts";
import { newerVersionSettings, versionSettingsOf } from "./version-settings.ts";
import type { VersionFolderOptions } from "./version-settings.types.ts";

/** A version folder under `tool` named `name`, whose schema describes `tickets.max` and whose one plugin declares `pluginKey`. */
function version({ tool, name, pluginKey = "tickets.p" }: VersionFolderOptions): string {
  const root = join(tool, "versions", name);
  put(join(root, "src/ticket-mode/config-schema/config-schema.ts"), `export const SCHEMA = ${JSON.stringify([{ key: "tickets.max", file: "host.json" }])};\n`);
  put(join(root, "plugins/r/package.json"), JSON.stringify({ agentOrg: { settings: { x: { key: pluginKey, file: "host.json" } } } }));
  return root;
}

function put(path: string, text: string): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
}

test("reads what a version knows from its folder, and answers null for a folder with no schema", async () => {
  const tool = temporaryDirectory("version-settings-");
  const known = await versionSettingsOf(version({ tool, name: "v1.0.0", pluginKey: "tickets.providers.r.x" }));
  assert.ok(known);
  assert.deepEqual(["tickets.max", "tickets.providers.r.x", "tickets.providers.r.y"].map((name) => knowsName(known, name)), [true, true, false]);
  assert.equal(await versionSettingsOf(join(tool, "versions", "v0.1.0")), null);
});

test("the newer versions are the release folders above the running one, newest first", async () => {
  const tool = temporaryDirectory("newer-versions-");
  for (const name of ["v1.0.0", "v1.2.0", "v1.10.0"]) version({ tool, name });
  mkdirSync(join(tool, "versions", "main-abc"));
  const newer = await newerVersionSettings(tool, "v1.0.0");
  assert.deepEqual(newer.map(({ version: name }) => name), ["v1.10.0", "v1.2.0"]);
  assert.deepEqual(await newerVersionSettings(tool, "main-abc"), []);
});
