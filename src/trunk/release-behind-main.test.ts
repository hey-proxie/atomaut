/**
 * The project this file runs against is a recorded one: the host file is set first and the tool imported after it, dynamically.
 * The predicate test's table restates the gate's four rules (TEST_FILE, the releasable prefix, NO_RELEASE_LINE, PLACEHOLDER), so it moves with toolchain when one of them moves.
 */
import assert from "node:assert/strict";
import { cpSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, afterEach, test } from "node:test";
import { fileURLToPath } from "node:url";

import { forgetActivation } from "../plugins/active.ts";

const SCRATCH = mkdtempSync(join(tmpdir(), "release-behind-"));
after(() => rmSync(SCRATCH, { recursive: true, force: true }));
const PROJECT = join(SCRATCH, "project");
cpSync(fileURLToPath(new URL("../packaging/fixtures/org-health/project", import.meta.url)), PROJECT, { recursive: true });
const HOST_FILE = join(SCRATCH, "host.json");
writeFileSync(HOST_FILE, JSON.stringify({ schema: 1, home: SCRATCH, binDir: join(SCRATCH, "bin"), primary: "fixture",
  projects: [{ id: "fixture", checkout: PROJECT }],
  gh: { workers: join(SCRATCH, "workers"), leads: join(SCRATCH, "leads"), leadsHeader: [], leadsWorkspaces: [] } }));
process.env.ATOMAUT_HOST = HOST_FILE;

const { isShipped, noReleaseReason } = await import("./release-behind-main.ts");

afterEach(() => forgetActivation());

test("the predicate agrees with the gate's: a11ign/toolchain scripts/changeset-required.mjs (row 1, a11ign/a11ign#4127) decides these the same way", () => {
  const paths = ["src/", "packages/nvda-speech/"];
  const shipped: [string, boolean][] = [["src/a.ts", true], ["src/a/b.mjs", true], ["packages/nvda-speech/x.ts", true], ["src/a.test.ts", false], ["src/a.spec.js", false],
    ["src/a.test", true], ["src/atest.ts", true], ["lib/a.ts", false], ["srcs/a.ts", false], [".changeset/a.md", false], ["docs/src/a.ts", false]];
  for (const [path, expected] of shipped) assert.equal(isShipped(path, paths), expected, path);
  assert.equal(isShipped(".changeset/a.md", [""]), false, "a changeset is not shipped even under a catch-all prefix");
  assert.equal(isShipped("src/a.ts", [""]), true, "CONTROL: the same prefix counts a source file");
  const reasons: [string, string | null][] = [["no-release: a refactor", "a refactor"], ["  no-release:   x  ", "x"], ["a\r\nno-release: crlf\r\nb", "crlf"], ["no-release:", null],
    ["no-release: <reason>", null], ["NO-RELEASE: x", null], ["see no-release: x", null], ["no-release:\nno-release: second", "second"], ["", null]];
  for (const [body, expected] of reasons) assert.equal(noReleaseReason(body), expected, JSON.stringify(body));
});
