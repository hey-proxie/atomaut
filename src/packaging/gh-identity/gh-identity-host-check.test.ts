/**
 * Nothing here spawns `gh` or reaches the network: every reader is injected, and the real reads are of the tool's own `host/` directory, a fixture project and a temp directory. `git config` is read by a stand-in (`git-config.test.support.ts`), which `gh-identity-host-check.e2e.test.ts` compares with git. A checkout that changes under the test, or whose history depth someone else chose, is never read.
 */

import "../host-units-project.ts";

import assert from "node:assert/strict";
import { mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, test } from "node:test";

import { hostIdentityInstall } from "../../host-units/gh-wrapper-and-notes/identity-install.ts";
import { driftReport } from "../../host-units/host-check/host-check-report.ts";
import { hostIdentityNotes } from "../../host-units/host-drift-findings-and-notes/git-identity-notes.ts";
import { hostIdentityDrift, ownedIdentityFiles, WORKERS_README } from "../../host-units/host-drift-findings-and-notes/identity-files-findings.ts";
import { hostUnitDrift } from "../../host-units/unit-drift/installed-unit-drift.ts";
import { standInForFile } from "../../lib/stand-ins/stand-in-programs.test.support.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import { identityStandIn } from "../host-units/git-config.test.support.ts";
import { EXECUTABLE, helperFile, hostWithOneUnit, identityHost, NO_SYSTEMD } from "../host-units/host-units-fixture.ts";

/**
 * Orders strings by code unit, as the plain sort does.
 *
 * @param a the first string
 * @param b the second string
 */
const byCodeUnit = (a: string, b: string) => (a < b ? -1 : (a > b ? 1 : 0));

after(standInForFile(identityStandIn));

const identityDependencies = () => {
  const root = temporaryDirectory("host-identity-2332-");
  const where = { shippedDir: join(root, "shipped"), scriptDir: join(root, "bin"),
    workersDir: join(root, "workers"), leadsDir: join(root, "leads"), gitConfigPath: join(root, "gitconfig") };
  mkdirSync(where.shippedDir);
  return { root, where, ...where, host: identityHost(where) };
};

const inIdentityDependencies = (body: (dependencies: ReturnType<typeof identityDependencies>) => void): void => {
  const dependencies = identityDependencies();
  try {
    body(dependencies);
  } finally {
    rmSync(dependencies.root, { recursive: true, force: true });
  }
};

test("#2332: an in-sync host reads clean, and the installer wrote a runnable, executable wrapper", () => {
  inIdentityDependencies(({ where }) => {
    assert.deepEqual(hostIdentityDrift(where), [], "the control every DIVERGED case below is a one-change mutation of");
    assert.equal(statSync(join(where.scriptDir, "gh")).mode & EXECUTABLE, EXECUTABLE, "gh is executable");
    assert.equal(readFileSync(join(where.workersDir, "README.md"), "utf8"), WORKERS_README);
    assert.doesNotMatch(WORKERS_README, /everything else uses the default \(human\) config/,
      "the sentence #1950 made false must not survive in the file host:install writes");
    assert.doesNotMatch(WORKERS_README, /Only a shell with no workspace id is a person/,
      "#3665: the wrapper refuses a call with no workspace id and no GH_CONFIG_DIR (#3642), it does not use the default config");
    assert.match(WORKERS_README, /neither a workspace id nor GH_CONFIG_DIR is REFUSED/);
  });
});

test("#2332: `host:check` reports DIVERGED for ~/.local/bin/gh when its bytes differ, and NOT INSTALLED when absent", () => {
  inIdentityDependencies(({ where }) => {
    writeFileSync(join(where.scriptDir, "gh"), "#!/bin/sh\nexec /usr/bin/gh \"$@\"\n");
    const [finding, ...rest] = hostIdentityDrift(where);
    assert.deepEqual(rest, [], "exactly one file drifted, so exactly one finding");
    assert.equal(finding.unit, join(where.scriptDir, "gh"));
    assert.equal(finding.problem, "DIVERGED");
    assert.notEqual(finding.manualFix, true, "host:install DOES fix a copied file, so the remedy line is honest for it");
    rmSync(join(where.scriptDir, "gh"));
    assert.deepEqual(hostIdentityDrift(where).map((d) => d.problem), ["NOT INSTALLED"]);
  });
});

test("#2332: the leads list and the README each report DIVERGED too, and host:install repairs all three", () => {
  inIdentityDependencies(({ where }) => {
    writeFileSync(join(where.leadsDir, "workspaces.txt"), "w6\nw2\nw5\nw9\n");
    writeFileSync(join(where.workersDir, "README.md"), "everything else uses the default (human) config\n");
    writeFileSync(join(where.scriptDir, "gh"), "stale\n");
    assert.deepEqual(hostIdentityDrift(where).map((d) => `${d.unit.split("/").pop()}:${d.problem}`),
      ["gh:DIVERGED", "workspaces.txt:DIVERGED", "README.md:DIVERGED"]);
    hostIdentityInstall({ ...where, out: () => {} });
    assert.deepEqual(hostIdentityDrift(where), [], "the shared remedy clears every file finding it names");
    const [gh, kept, ...left] = readdirSync(where.scriptDir).toSorted(byCodeUnit);
    assert.deepEqual([gh, kept?.startsWith("gh.bak-"), left], ["gh", true, []], "the atomic write left no temp file behind, and the copy it replaced is the only other file (A11-354)");
    assert.equal(readFileSync(join(where.scriptDir, kept), "utf8"), "stale\n", "and it holds the stale text");
  });
});

test("#2332: an unreadable shipped copy is a finding and an install REFUSES, never writing an empty gh", () => {
  inIdentityDependencies(({ where }) => {
    const fake = createFakeCodeHost().wrapper as NonNullable<ReturnType<typeof createFakeCodeHost>["wrapper"]>;
    const unreadable = { ...fake, file: (inputs: Parameters<typeof fake.file>[0]) => ({ ...fake.file(inputs), expected: null }) };
    const unreadableWhere = { ...where, wrapper: unreadable };
    assert.ok(hostIdentityDrift(unreadableWhere).some((d) => d.problem === "SHIPPED COPY UNREADABLE"));
    const before = readFileSync(join(where.scriptDir, "gh"), "utf8");
    assert.throws(() => hostIdentityInstall({ ...unreadableWhere, out: () => {} }), /shipped copy could not be read/);
    assert.equal(readFileSync(join(where.scriptDir, "gh"), "utf8"), before,
      "the installed wrapper is untouched: an empty gh on every agent's PATH is worse than a stale one");
    assert.equal(ownedIdentityFiles(unreadableWhere).find((f) => f.label === "gh")?.expected, null);
  });
});

test("#2332: `host:check` reports DIVERGED for the global gitconfig when the github.com helper is not the wrapper", () => {
  inIdentityDependencies(({ where }) => {
    const wrapper = `!${where.scriptDir}/gh auth git-credential`;
    const check = (lines: string[] | null) => {
      if (lines === null) {rmSync(where.gitConfigPath, { force: true });}
      else {writeFileSync(where.gitConfigPath, helperFile(lines));}
      return hostIdentityDrift(where).filter((d) => d.unit === where.gitConfigPath);
    };
    const assertDiverged = (name: string, lines: string[]) => {
      const [finding, ...rest] = check(lines);
      assert.deepEqual(rest, [], name);
      assert.equal(finding?.problem, "DIVERGED", name);
      assert.equal(finding?.manualFix, true, `${name}: host:install writes no line of a person's dotfile`);
    };
    assert.deepEqual(check(["", wrapper]), [], "CONTROL: an empty reset then the wrapper is the correct shape");
    assert.deepEqual(check([wrapper]), [], "and the wrapper alone is too");
    const divergedCases = Object.entries({
      "the REAL binary (the measured defect)": ["", "!/usr/bin/gh auth git-credential"],
      "the wrapper's own name with no reset, after another helper": ["!/usr/bin/gh auth git-credential", wrapper],
      "the wrapper followed by a second helper": ["", wrapper, "cache"],
      "a reset that FORGETS the wrapper": [wrapper, ""],
      "no helper at all": [],
    });
    for (const [name, lines] of divergedCases) assertDiverged(name, lines);
    assert.equal(check(null)[0]?.problem, "DIVERGED", "a missing global gitconfig has no helper, so it is not the wrapper");
    assert.equal(hostIdentityDrift({ ...where, gitConfig: () => null })
      .find((d) => d.unit === where.gitConfigPath)?.problem, "UNREADABLE", "unknown is not wrong, and not fine");
  });
});

test("#2332: the report says a diverged global gitconfig is NOT fixed by the remedy printed under it", () => {
  inIdentityDependencies(({ where }) => {
    writeFileSync(where.gitConfigPath, helperFile(["", "!/usr/bin/gh auth git-credential"]));
    const report = driftReport(hostIdentityDrift(where));
    assert.match(report, /!! .*gitconfig is NOT fixed by the remedy below/);
    assert.match(report, /Remedy for all of them: pnpm run host:install/);
    writeFileSync(join(where.scriptDir, "gh"), "stale\n");
    assert.doesNotMatch(driftReport(hostIdentityDrift(where).filter((d) => d.unit.endsWith("/gh"))),
      /NOT fixed by the remedy below/, "CONTROL: a copied file's finding does not carry the warning");
  });
});

test("#2332: `host:check` is WIRED to the identity check, and a machine with no user systemd is told nothing", () => {
  const host = hostWithOneUnit("");
  writeFileSync(join(host.scriptDir, "gh"), "stale\n");
  assert.ok(hostUnitDrift(host).some((d) => d.unit === join(host.scriptDir, "gh") && d.problem === "DIVERGED"));
  assert.deepEqual(hostUnitDrift({ ...host, systemctl: NO_SYSTEMD }), [],
    "a laptop has no ~/.local/bin/gh of ours and is not an agent host");
});

test("#2332: a person's global user.name/user.email is a NOTE -- reported, never counted, never a failure", () => {
  inIdentityDependencies(({ where }) => {
    const config = (text: string) => { writeFileSync(where.gitConfigPath, text); return hostIdentityNotes(where); };
    const [note, ...rest] = config("[user]\n\tname = Dan Beck\n\temail = 46429371+DanBeckDev@users.noreply.github.com\n");
    assert.deepEqual(rest, []);
    assert.equal(note.problem, "GLOBAL GIT IDENTITY IS A PERSON'S");
    assert.match(note.detail, /user\.name = Dan Beck, user\.email = 46429371\+DanBeckDev@/);
    assert.deepEqual(config(""), [], "CONTROL: nothing set, nothing to report");
    assert.deepEqual(config("[user]\n\tname = github-actions[bot]\n\temail = a11ign-ai-workers@example.org\n"), [],
      "a machine's identity is not a person's");
    const report = driftReport([], hostIdentityNotes({ ...where, gitConfig: () => ["Dan Beck"] }));
    assert.match(report, /^host units: every shipped unit is installed/, "notes never turn a clean host into problems");
    assert.match(report, /notes \(not failures\):/);
    assert.doesNotMatch(report, /problem\(s\)/);
    assert.doesNotMatch(driftReport([], []), /notes/, "and with none there is no heading");
  });
});
