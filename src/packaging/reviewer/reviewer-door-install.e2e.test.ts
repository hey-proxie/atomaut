// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the installer script runs into a temporary folder; nothing reaches GitHub
/** #3316: the reviewer's door, installed by the real script. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import "../host-units-project.ts";
import type { TemporaryBinBody } from "./reviewer-door-install.types.ts";

const { reviewerDoorDrift, reviewerDoorInstall } = await import("../../host-units/gh-wrapper-and-notes.ts");
const { activeCodeHost } = await import("../../plugins/active.ts");
import type { reviewerDoorPath } from "../../reviewer/reviewer-door-path.ts";

const here = (relative: string) => fileURLToPath(new URL(relative, import.meta.url));
/** The door the active code host ships. Core's tests run on the fake code host, which posts nothing; the GitHub plugin's own door is tested in `plugins/github/verdict-door.test.ts`. */
const REVIEWER_DOOR_SOURCE = activeCodeHost().verdictDoor!.source;
/** The door as it stood before the fix: the file the reviewers were running when their posts failed. */
const PRE_3030 = readFileSync(here("../fixtures/reviewer-door/pr-review-verdict.pre-3030.sh"), "utf8");
/** Only `home` is read; the rest of the host config is not what these tests are about. */
const NO_HOST = { host: { home: "/nonexistent-home" } } as unknown as Parameters<typeof reviewerDoorPath>[0];

function inTemporaryBin(body: TemporaryBinBody): void {
  const root = mkdtempSync(join(tmpdir(), "reviewer-door-3316-"));
  try {
    body(join(root, "reviewer", "bin"));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

function plant(reviewerBin: string, text: string): string {
  mkdirSync(reviewerBin, { recursive: true });
  const target = join(reviewerBin, "pr-review-verdict");
  writeFileSync(target, text);
  return target;
}

test("3. host:install's door step leaves a byte-identical, executable door at the declared path, and keeps what it replaced", () => {
  inTemporaryBin((reviewerBin) => {
    const printed: string[] = [];
    const target = plant(reviewerBin, PRE_3030);
    const installed = reviewerDoorInstall({ ...NO_HOST, reviewerBin, out: (line: string) => { printed.push(line); } });
    assert.equal(installed, target);
    assert.ok(readFileSync(target).equals(readFileSync(REVIEWER_DOOR_SOURCE)), "byte-identical to the source");
    assert.ok((statSync(target).mode & 0o111) !== 0, "executable");
    assert.match(printed.join(""), /kept the previous door at .*\.bak-/);
    assert.deepEqual(reviewerDoorDrift({ ...NO_HOST, reviewerBin }), [], "and the check now reads CURRENT");
  });
});

test("3. the changed lines the door step prints leave out what a secret is set to", () => {
  inTemporaryBin((reviewerBin) => {
    const printed: string[] = [];
    plant(reviewerBin, "GH_TOKEN=made-up-value\n");
    reviewerDoorInstall({ ...NO_HOST, reviewerBin, out: (line: string) => { printed.push(line); } });
    assert.match(printed.join(""), /: - GH_TOKEN=<not logged>/);
    assert.doesNotMatch(printed.filter((line) => line.startsWith("  ")).join(""), /made-up-value/);
  });
});
