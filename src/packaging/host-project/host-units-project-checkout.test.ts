// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- nothing here spawns `gh` or `git`: git's answer is handed in, and the install stubs every write and every removal
/**
 * (#1505) `host:check` AND `host:install` NAME WHAT THEY READ. Two directories on one host gave one reading `1 problem` and another `14 files not
 * shipped`, and neither said which checkout it had read. The first line of each names the project checkout and its HEAD; `host:install` lists each
 * unit it will delete, and the directory it compared against, before it deletes anything; and a project units directory that exists and holds none of
 * its units is a PROBLEM line, not silence.
 *
 * Imports `host-units-project.ts` first, for the fixture project's `ATOMAUT_HOST` and its two units.
 * An unreadable project directory withholds the install remedy, since `host:install` would act on contents nobody could read.
 * A missing project directory is silence, since the missing-unit check reports it.
 * One real checkout, the proof of the order `rev-parse` prints in, is `host-units-project-checkout.e2e.test.ts`.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { copyFileSync, mkdirSync, readdirSync, realpathSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { PROJECT_ROOT } from "../host-units-project.ts";
import { driftReport, emptyProjectUnitsFinding, hostUnitsInstall, projectUnitsLine } from "../../host-units.ts";
import { compareCodeUnits } from "../../lib/code-unit-order.ts";
import { answeringProgramsSync } from "../../lib/stand-ins/stand-in-programs.test.support.ts";
import type { StandIn } from "../../lib/stand-ins/stand-in-programs.test.support.types.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import type { CheckoutFixture } from "./host-units-project-checkout.types.ts";

/** The fixture project's own units: two files, a timer and the service it starts. */
const PROJECT_UNITS = join(PROJECT_ROOT, ".agent-org/units");

/** A git stub that answers "on no ref": an orphan with no history is a plain orphan, and no real `git` is asked about this repository. */
const ON_NO_REF = (() => "") as never;

/** The short sha the stand-in gives a checkout. */
const SHA = "abc1234";

/** A checkout git knows, and the sha it gives it. */
function checkout(): CheckoutFixture {
  return { directory: temporaryDirectory("project-checkout-"), sha: SHA };
}

/**
 * What `git -C <dir> rev-parse --show-toplevel --short HEAD` says: the checkout `dir` is in and its short sha, or status 128 for a directory in none.
 * @param checkouts the directories that are checkouts
 */
const gitAnswering = (...checkouts: string[]): StandIn => ({ file, args }) => {
  if (file !== "git" || args.join(" ") !== `-C ${args[1]} rev-parse --show-toplevel --short HEAD`) return undefined;
  const top = checkouts.find((directory) => args[1] === directory || args[1].startsWith(`${directory}/`));
  return top === undefined ? { status: 128 } : { stdout: `${realpathSync(top)}\n${SHA}\n` };
};

/**
 * An installed directory holding copies of every fixture unit, and empty files named by `extra`.
 * @param extra the names of empty files to add beside them
 */
function installedWith(extra: string[] = []): string {
  const installed = temporaryDirectory("installed-units-");
  for (const name of PROJECT_FILES) copyFileSync(join(PROJECT_UNITS, name), join(installed, name));
  for (const name of extra) writeFileSync(join(installed, name), "");
  return installed;
}

const PROJECT_FILES = readdirSync(PROJECT_UNITS).toSorted(compareCodeUnits);

test("#1505: the first line of the project-units reading names the checkout and its HEAD", () => {
  const { directory, sha } = checkout();
  const units = join(directory, ".agent-org/units");
  mkdirSync(units, { recursive: true });
  for (const name of PROJECT_FILES) writeFileSync(join(units, name), "");
  const bare = temporaryDirectory("no-checkout-");
  answeringProgramsSync(gitAnswering(directory), () => {
    assert.equal(projectUnitsLine(units), `project units read from ${realpathSync(directory)} @ ${sha}, ${PROJECT_FILES.length} files\n`);
    assert.equal(projectUnitsLine(bare), `project units read from ${bare} @ no HEAD (not a git checkout), 0 files\n`);
  });
  assert.equal(projectUnitsLine(null), "project units: none read -- this run reads no project units directory.\n");
});

test("#1505: host:install prints the project reading as its first line, and lists each orphan before it removes it", () => {
  const installed = installedWith(["a11ign-retired.timer"]);
  const out: string[] = [];
  const removed: string[] = [];
  answeringProgramsSync(gitAnswering(dirname(PROJECT_UNITS)), () => {
    hostUnitsInstall({
      installedDir: installed,
      projectUnitsDir: PROJECT_UNITS,
      declaredKeys: new Set(),
      systemctl: (() => "") as never,
      write: (() => undefined) as never,
      mkdir: (() => undefined) as never,
      rm: ((path: string) => { removed.push(path); }) as never,
      git: ON_NO_REF,
      out: (line: string) => { out.push(line); },
    });
    assert.equal(out[0], projectUnitsLine(PROJECT_UNITS), "the first line is the reading, before anything is written or removed");
  });
  const orphan = out.findIndex((line) => line.startsWith("ORPHAN a11ign-retired.timer -- not shipped by the directories compared: "));
  const removal = out.findIndex((line) => line.startsWith("REMOVED a11ign-retired.timer"));
  assert.ok(orphan > 0, `the orphan is listed, with the directories it was compared against: ${out.join("")}`);
  assert.ok(orphan < removal, "the list comes before the removal");
  assert.ok(out[orphan].includes(PROJECT_UNITS), "and it names the project units directory it compared against");
  assert.deepEqual(removed, [join(installed, "a11ign-retired.timer")], "and it removed exactly the orphan");
});

test("#1505: a project units directory that holds none of its units, with units installed, is a PROBLEM line", () => {
  const installed = installedWith();
  const empty = temporaryDirectory("empty-project-units-");
  const findings = emptyProjectUnitsFinding({ projectUnitsDir: empty, installedDir: installed });
  assert.equal(findings.length, 1);
  assert.match(driftReport(findings), /host units: 1 problem\(s\)\.\n {2}\S+: PROJECT UNITS EMPTY/);
  assert.deepEqual(emptyProjectUnitsFinding({ projectUnitsDir: PROJECT_UNITS, installedDir: installed }), []);
  assert.deepEqual(emptyProjectUnitsFinding({ projectUnitsDir: empty, installedDir: temporaryDirectory("nothing-installed-") }), []);
});

test("#1505: a project units directory that exists and cannot be read is a PROBLEM line, never silence; a missing one is silence", () => {
  const installed = installedWith();
  const denied = Object.assign(new Error("EACCES: permission denied"), { code: "EACCES" });
  const unreadable = emptyProjectUnitsFinding({ projectUnitsDir: PROJECT_UNITS, installedDir: installed, readDir: (() => { throw denied; }) as never });
  assert.equal(unreadable.length, 1);
  assert.equal(unreadable[0].problem, "PROJECT UNITS UNREADABLE");
  assert.match(driftReport(unreadable), /host units: 1 problem\(s\)\.\n {2}\S+: PROJECT UNITS UNREADABLE/);
  const missing = Object.assign(new Error("ENOENT: no such file or directory"), { code: "ENOENT" });
  assert.deepEqual(emptyProjectUnitsFinding({ projectUnitsDir: PROJECT_UNITS, installedDir: installed, readDir: (() => { throw missing; }) as never }), []);
});

test("#1505: an unreadable installed directory is unknown, not an empty install; an unreadable project directory withholds the install remedy", () => {
  const empty = temporaryDirectory("empty-project-units-");
  const installed = installedWith();
  const denied = Object.assign(new Error("EACCES: permission denied"), { code: "EACCES" });
  const onlyInstalledDenied = (path: unknown) => { if (String(path) === installed) throw denied; return readdirSync(String(path)); };
  const findings = emptyProjectUnitsFinding({ projectUnitsDir: empty, installedDir: installed, readDir: onlyInstalledDenied as never });
  assert.equal(findings.length, 1);
  assert.equal(findings[0].problem, "PROJECT UNITS UNREADABLE");
  assert.equal(findings[0].unit, installed);
  const report = driftReport(findings);
  assert.match(report, /host units: 1 problem\(s\)\./);
  assert.doesNotMatch(report, /pnpm run host:install/, "no install is named as the remedy while the contents are unknown");
  assert.match(report, /No remedy is named:/);
});
