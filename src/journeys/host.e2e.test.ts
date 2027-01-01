/** What the journeys command reads of a real git checkout. */
import assert from "node:assert/strict";
import { appendFileSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { fixtureGit } from "../lib/git/git-fixture.ts";
import { temporaryDirectory } from "../lib/temporary-fixture.ts";
import { journeyHost } from "./host.ts";
import type { TestRun } from "./journeys.types.ts";

function repository(): string {
  const root = temporaryDirectory("journeys-host-");
  fixtureGit(root, "init", "--quiet");
  writeFileSync(join(root, "kept"), "one\n");
  writeFileSync(join(root, "other"), "one\n");
  fixtureGit(root, "add", "-A");
  fixtureGit(root, "-c", "user.name=fixture", "-c", "user.email=fixture@example.invalid", "commit", "--quiet", "-m", "first");
  return root;
}

test("the checkout's revision and changes are read, a change or a new file under a path is told, and an unknown revision counts as changed", () => {
  const root = repository();
  const host = journeyHost(root);
  const { revision, dirty } = host.head();
  assert.match(revision, /^[0-9a-f]{40}$/);
  assert.equal(dirty, false);
  assert.equal(host.changedSince(revision, ["kept", "other"]), false);
  appendFileSync(join(root, "kept"), "two\n");
  assert.equal(host.head().dirty, true);
  assert.deepEqual([host.changedSince(revision, ["kept"]), host.changedSince(revision, ["other"])], [true, false]);
  writeFileSync(join(root, "new"), "one\n");
  assert.equal(host.changedSince(revision, ["new"]), true);
  assert.equal(host.changedSince("0000000000000000000000000000000000000000", ["other"]), true);
});

test("a file that is not there reads as null, one that cannot be read throws, and a written file is there with its folder", () => {
  const root = temporaryDirectory("journeys-files-");
  const host = journeyHost(root);
  assert.equal(host.read(join(root, "out", "results.json")), null);
  const nested = join(root, "out", "deeper", "results.json");
  host.write(nested, "{}");
  assert.equal(host.read(nested), "{}");
  assert.throws(() => host.read(root), { code: "EISDIR" });
});

const SUITE_FILE = "src/a.test.ts";
const UI_FILE = "ui/test/a.page.test.ts";

/** A runner that reports one passing test per run: its file, and in its title the config, the fault and the telemetry switch it was given. */
const RUNNER = `printf '{"tests":[{"testPath":"%s","fullName":"%s|%s|%s","status":"pass"}],"files":[],"unhandledErrors":[]}' "$4" "$3" "$ATOMAUT_JOURNEY_FAULT" "$ASTRO_TELEMETRY_DISABLED" > "$ATOMAUT_JOURNEY_REPORT"`;

/** A builder that builds only when asked to, in `ui/`, with telemetry off. */
const BUILDER = `[ "$1" = build ] && [ "$(basename "$PWD")" = ui ] && [ "$ASTRO_TELEMETRY_DISABLED" = 1 ] || exit 1`;

const installed = { "node_modules/.bin/rstest": RUNNER, "ui/node_modules/.bin/rstest": RUNNER, "ui/node_modules/.bin/astro": BUILDER };

const ran = ({ report }: TestRun): string[] => (report?.tests ?? []).map(({ testPath, fullName }) => `${testPath} ${fullName}`);

const SUITE_RAN = `${SUITE_FILE} scripts/journeys/rstest.config.ts|J-1|1`;
const UI_RAN = `${UI_FILE} journeys.rstest.config.ts|J-1|1`;

/** Any file that is there stands for Chromium. */
const CHROMIUM = process.execPath;

test("each file is run by the runner of its package, with the fault and with telemetry off, and only the packages that have files run", () => {
  const host = journeyHost(checkoutWith(installed), CHROMIUM);
  assert.deepEqual(ran(host.runTests([SUITE_FILE, UI_FILE], "J-1")), [SUITE_RAN, UI_RAN]);
  assert.deepEqual(ran(host.runTests([SUITE_FILE], "J-1")), [SUITE_RAN]);
  assert.deepEqual(ran(host.runTests([UI_FILE], "J-1")), [UI_RAN]);
});

/** Why the UI's file was not run in a checkout of `programs`, with the Chromium at `chromium`. */
const unrunIn = (programs: Readonly<Record<string, string>>, chromium: string = CHROMIUM) => journeyHost(checkoutWith(programs), chromium).runTests([UI_FILE], null).report?.unrun?.[UI_FILE];

/** A checkout whose programs are the shell lines of `programs`, each named by its path. */
function checkoutWith(programs: Readonly<Record<string, string>>): string {
  const root = temporaryDirectory("journeys-runners-");
  mkdirSync(join(root, "node_modules", ".bin"), { recursive: true });
  mkdirSync(join(root, "ui", "node_modules", ".bin"), { recursive: true });
  for (const [path, lines] of Object.entries(programs)) writeFileSync(join(root, path), `#!/bin/sh\n${lines}\n`, { mode: 0o755 });
  return root;
}

test("the UI's tests are skipped without its runner, its builder or Chromium, and fail with the builder's words when it does not build", () => {
  const states = [unrunIn({ "ui/node_modules/.bin/astro": "exit 0" }), unrunIn({ "ui/node_modules/.bin/rstest": RUNNER }), unrunIn(installed, "/no/chromium")].map((unrun) => unrun?.state);
  assert.deepEqual(states, ["skipped", "skipped", "skipped"]);
  assert.deepEqual(unrunIn({ ...installed, "ui/node_modules/.bin/astro": "echo no such page; exit 1" }), { state: "failed", reason: "the UI did not build: no such page\n" });
});

test("a run with no report answers the end of the runner's output, or why it did not start", () => {
  const quiet = journeyHost(checkoutWith({ "node_modules/.bin/rstest": "echo crashed" }), CHROMIUM).runTests([SUITE_FILE], null);
  assert.deepEqual(quiet, { report: null, output: "crashed\n" });
  const absent = journeyHost(checkoutWith({}), CHROMIUM).runTests([SUITE_FILE], null);
  assert.match(absent.output, /ENOENT/);
});
