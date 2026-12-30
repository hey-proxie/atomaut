/** `../host-units-project.ts` must be the first tool import: it makes a fixture project the tool's before `host-units/` resolves one. */
import "../host-units-project.ts";

import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";

import { present } from "../../lib/present.ts";
import { moduleSource } from "../../lib/source-reading/source-text-reads.ts";
import { standInForFile } from "../../lib/stand-ins/stand-in-programs.test.support.ts";
import type { HostUnitDrift, TemporaryBinBody } from "./reviewer-door-install.types.ts";

/** The programs the whole drift report asks about answer that they cannot say: the door finding reads files alone. */
const silentPrograms = standInForFile(({ file }) => (["codex", "git"].includes(file) ? { status: 1 } : undefined));
after(silentPrograms);

const { reviewerDoorDrift, reviewerDoorState } = await import("../../host-units/gh-wrapper-and-notes/reviewer-door.ts");
const { activeCodeHost } = await import("../../plugins/active.ts");
const { driftReport } = await import("../../host-units/host-check/host-check-report.ts");
const { hostUnitDrift } = await import("../../host-units/unit-drift/installed-unit-drift.ts");
const { reviewerDoorPath } = await import("../../reviewer/reviewer-door-path.ts");

const here = (relative: string) => fileURLToPath(new URL(relative, import.meta.url));
const INSTALLER = here("../../../plugins/github/reviewer/install-reviewer-bin.sh");
/** The door the active code host ships. Core's tests run on the fake code host, which posts nothing; the GitHub plugin's own door is tested in `plugins/github/verdict-door.test.ts`. */
const REVIEWER_DOOR_SOURCE = present(activeCodeHost().verdictDoor, "the verdict door of the active code host").source;
/** The door as it stood before the fix: the file the reviewers were running when their posts failed. */
const PRE_3030 = readFileSync(here("../fixtures/reviewer-door/pr-review-verdict.pre-3030.sh"), "utf8");
const INCIDENT_BYTES = 7227;
/** Only `home` is read; the rest of the host config is not what these tests are about. */
const NO_HOST = { host: { home: "/nonexistent-home" } } as unknown as Parameters<typeof reviewerDoorPath>[0];

/** The spelling the installer writes to, READ from its default and not restated: `${A11Y_REVIEWER_BIN:-$HOME/reviewer/bin}/pr-review-verdict`. */
function installerDefault(): string {
  const line = readFileSync(INSTALLER, "utf8").split("\n").find((candidate) => candidate.startsWith("dest="));
  const spelled = /\$\{A11Y_REVIEWER_BIN:-([^}]+)\}\/(pr-review-verdict)\}?"?$/.exec(line ?? "");
  assert.ok(spelled, `could not read the installer's default out of: ${line}`);
  return `${spelled[1]}/${spelled[2]}`;
}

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

test("the positive control IS the incident: the pre-#3030 door is 7,227 bytes and the shipped one is not", () => {
  assert.equal(Buffer.byteLength(PRE_3030), INCIDENT_BYTES);
  assert.notEqual(PRE_3030, readFileSync(REVIEWER_DOOR_SOURCE, "utf8"), "the code host's door is not the incident's (the GitHub plugin's own is held to it by its verdict-door test)");
});

test("1. a drifted door is DRIFTED in the report; an identical copy is CURRENT and the report says so", () => {
  inTemporaryBin((reviewerBin) => {
    const target = plant(reviewerBin, PRE_3030);
    const [finding, ...rest] = reviewerDoorDrift({ ...NO_HOST, reviewerBin });
    assert.deepEqual([finding.problem, finding.unit, rest.length], ["DRIFTED", target, 0]);
    assert.equal(reviewerDoorState({ ...NO_HOST, reviewerBin }).installedBytes, INCIDENT_BYTES, "the state carries the incident's byte count");
    assert.match(driftReport([finding]), new RegExp(`${target}: DRIFTED`));
    assert.match(driftReport([finding]), /Remedy for all of them: pnpm run host:install/);

    writeFileSync(target, readFileSync(REVIEWER_DOOR_SOURCE));
    assert.deepEqual(reviewerDoorDrift({ ...NO_HOST, reviewerBin }), [], "the one-change control: only the bytes differ");
    assert.equal(reviewerDoorState({ ...NO_HOST, reviewerBin }).state, "CURRENT");
    assert.match(driftReport([]), /reviewer door is CURRENT/);
  });
});

test("1. an absent door is NOT INSTALLED, and an unreadable source is neither CURRENT nor DRIFTED", () => {
  inTemporaryBin((reviewerBin) => {
    assert.equal(reviewerDoorDrift({ ...NO_HOST, reviewerBin })[0].problem, "NOT INSTALLED");
    plant(reviewerBin, "");
    const unreadable = { ...NO_HOST, reviewerBin, source: join(reviewerBin, "no-such-source") };
    assert.equal(reviewerDoorState(unreadable).state, "SOURCE UNREADABLE", "an empty installed file must not equal an unreadable source");
  });
});

test("1. `host:check` is WIRED to it: hostUnitDrift carries the door finding, and drops it once CURRENT", () => {
  inTemporaryBin((reviewerBin) => {
    const target = plant(reviewerBin, PRE_3030);
    const asked = { reviewerBin, systemctl: () => "LANG=C\n", shippedDir: reviewerBin, installedDir: reviewerBin };
    const mine = () => (hostUnitDrift(asked as never) as HostUnitDrift[]).filter((d) => d.unit === target);
    assert.deepEqual(mine().map((d) => d.problem), ["DRIFTED"]);
    writeFileSync(target, readFileSync(REVIEWER_DOOR_SOURCE));
    assert.deepEqual(mine(), []);
  });
});

test("the door `host:check` compares is the installer's default, read from the script", () => {
  assert.equal(installerDefault(), "$HOME/reviewer/bin/pr-review-verdict");
  const home = "/home/somebody";
  assert.equal(reviewerDoorPath({ host: { home } } as never), installerDefault().replace("$HOME", () => home),
    "host:check compares the file the installer writes, not a second opinion about where it is");
});

test("3. the door step is part of `host:install`, not just exported", () => {
  const source = moduleSource("host-units.ts");
  const installBody = /^function runInstall\([^]*?^\}/m.exec(source)?.[0] ?? "";
  assert.match(source, /includes\("--install"\)\) return runInstall\(/, "the --install branch of main() runs runInstall");
  assert.match(installBody, /^ {2}reviewerDoorInstall\(\);$/m, "reviewerDoorInstall() is called inside runInstall");
});
