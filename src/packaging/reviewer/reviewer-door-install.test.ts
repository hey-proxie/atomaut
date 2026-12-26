/** `../host-units-project.ts` must be the first tool import: it makes a fixture project the tool's before `host-units.ts` resolves one. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import "../host-units-project.ts";
import { moduleSource } from "../../lib/source-reading/source-text-reads.ts";
import type { HostUnitDrift, TemporaryBinBody } from "./reviewer-door-install.types.ts";

const { reviewerDoorDrift, reviewerDoorInstall, reviewerDoorState } = await import("../../host-units/gh-wrapper-and-notes.ts");
const { activeCodeHost } = await import("../../plugins/active.ts");
const { driftReport, hostUnitDrift } = await import("../../host-units.ts");
const { reviewerDoorPath } = await import("../../reviewer/reviewer-door-path.ts");

const here = (relative: string) => fileURLToPath(new URL(relative, import.meta.url));
const INSTALLER = here("../../../plugins/github/reviewer/install-reviewer-bin.sh");
const WAKE = here("../../wake.ts");
const PR_ORDERS = here("../../work-gate/pr-orders.ts");
/** The door the active code host ships. Core's tests run on the fake code host, which posts nothing; the GitHub plugin's own door is tested in `plugins/github/verdict-door.test.ts`. */
const REVIEWER_DOOR_SOURCE = activeCodeHost().verdictDoor!.source;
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

test("the spelling orders print is the installer's default, read from the script", () => {
  assert.equal(installerDefault(), "$HOME/reviewer/bin/pr-review-verdict");
  for (const [file, text] of [[WAKE, moduleSource("wake.ts")], [PR_ORDERS, moduleSource("work-gate/pr-orders.ts")]]) {
    assert.equal(/const REVIEWER_DOOR = "([^"]+)"/.exec(text)?.[1], installerDefault(),
      `${file} keeps the spelling it prints in step with the installer's default`);
  }
  const home = "/home/somebody";
  assert.equal(reviewerDoorPath({ host: { home } } as never), installerDefault().replace("$HOME", () => home),
    "host:check compares the file the installer writes, not a second opinion about where it is");
});

/**
 * Matches a line of code that tells a reviewer to post by the bare door name or the constant, but not a comment or the constant's own definition.
 * A line that regressed to the bare name still matches, so it can be found.
 * @param line the source line to check
 */
function instructsToPost(line: string): boolean {
  return /pr-review-verdict(?!\.sh)|\$\{REVIEWER_DOOR\}/.test(line)
    && !/^\s*(\*|\/\/|\/\*)/.test(line) && !/^\s*(export )?const REVIEWER_DOOR =/.test(line);
}
/**
 * A line in an order that names the door by a spelling that cannot resolve: the bare name, not preceded by the install path.
 * @param line the line of an order to check
 */
function bareDoorName(line: string): boolean {
  return /(^|[\s`])pr-review-verdict(?=[\s`])/.test(line.replaceAll('$HOME/reviewer/bin/pr-review-verdict', ""));
}

test("2. the detector refuses the bare name and accepts the installed path (both directions)", () => {
  assert.equal(bareDoorName("post it as `A11Y_REVIEWER_SESSION=reviewer-6 pr-review-verdict <n>`"), true);
  assert.equal(bareDoorName("post it as `A11Y_REVIEWER_SESSION=reviewer-6 $HOME/reviewer/bin/pr-review-verdict <n>`"), false);
});

test("2. every order in wake.ts and pr-orders.ts that tells a reviewer to post names the installed path", () => {
  const orders = [[WAKE, moduleSource("wake.ts")], [PR_ORDERS, moduleSource("work-gate/pr-orders.ts")]].flatMap(([file, source]) => (source as string).split("\n").map((text, i) => ({ file, text, line: i + 1 })))
    .filter(({ text }) => instructsToPost(text));
  assert.ok(orders.length >= 2, "positive control: both files carry an order that names the door");
  for (const { file, text, line } of orders) {
    assert.ok(text.includes("${REVIEWER_DOOR}"), `${file}:${line} tells a reviewer to post without the installed path: ${text.trim()}`);
    assert.equal(bareDoorName(text), false, `${file}:${line} prints the bare name`);
  }
});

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

test("3. the door step is part of `host:install`, not just exported", () => {
  const main = moduleSource("host-units.ts").split("\n");
  const at = main.findIndex((line) => line.trim() === "reviewerDoorInstall();");
  assert.ok(at > 0 && main.slice(at - 6, at).some((line) => line.includes("--install")), "reviewerDoorInstall() is called inside the --install branch of main()");
});
