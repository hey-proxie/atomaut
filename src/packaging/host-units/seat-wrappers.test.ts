// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh
/**
 * Nothing here spawns `gh` or reaches the network: every reader is injected, and the real reads are of the tool's own `host/` directory, a fixture project and a two-commit repository built in a temp directory. A checkout that changes under the test, or whose history depth someone else chose, is never read.
 */

import { after, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, mkdirSync, rmSync, writeFileSync, statSync, existsSync } from "node:fs";
import { join } from "node:path";
import "../host-units-project.ts";
import { SHIPPED_DIR, shippedScriptText, TOOL_ENTRIES, autoMemorySeatLabels } from "../../host-units/shipped-unit-texts-and-declarations.ts";
import { hostIdentityDrift, ownedIdentityFiles, seatWrapperNotes } from "../../host-units/host-drift-findings-and-notes.ts";
import { hostIdentityInstall } from "../../host-units/gh-wrapper-and-notes.ts";
import { homeHostConfig } from "../../host/host-config.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import type { UnitProblemEntry } from "./index.types.ts";
import { standInForFile } from "../../lib/stand-ins/stand-in-programs.test.support.ts";
import { hostProbes } from "../../lib/stand-ins/host-probes.test.support.ts";

after(standInForFile(hostProbes));

test("#4823: the seats are the roster's standing entries minus ceo: not spare, not a family, and a name herdr could label", () => {
  const projectRoot = roster([
    { name: "ceo", role: "ceo" }, { name: "product-manager" }, { name: "orchestrator" }, { name: "liaison", persistent: true },
    { name: "worker-<n>", role: "engineer", spare: true, family: { prefix: "worker-", from: 4 } },
    { name: "reviewer", spare: true }, { name: "has space" }, { name: "a;rm" }, { role: "nameless" },
  ]);
  assert.deepEqual(autoMemorySeatLabels({ projectRoot }), ["product-manager", "orchestrator", "liaison"]);
});

test("#4823: a project that declares no roles has no seats ([]), and one whose declaration or roster cannot be read is NULL, which is not []", () => {
  const directory = temporaryDirectory("claude-wrapper-");
  mkdirSync(join(directory, "none/.agent-org"), { recursive: true });
  writeFileSync(join(directory, "none/.agent-org/project.json"), JSON.stringify({ schema: 1 }));
  assert.deepEqual(autoMemorySeatLabels({ projectRoot: join(directory, "none") }), [], "the declaration is readable and has no `roles`: it says it has none");
  assert.equal(autoMemorySeatLabels({ projectRoot: join(directory, "absent") }), null, "no declaration at all is a reading that could not be made");
  const noRoster = roster([]);
  rmSync(join(noRoster, ".agent-org/roles/sessions.json"));
  assert.equal(autoMemorySeatLabels({ projectRoot: noRoster }), null, "roles are declared and the roster is not there");
  writeFileSync(join(noRoster, ".agent-org/roles/sessions.json"), "{ not json");
  assert.equal(autoMemorySeatLabels({ projectRoot: noRoster }), null, "malformed");
  assert.deepEqual(autoMemorySeatLabels({ projectRoot: roster([]) }), [], "the control: a roster that names no standing seat is empty, and readable");
});

test("#4823: an unreadable roster renders no wrapper, and the install refuses rather than write one that switches nobody", () => {
  const directory = temporaryDirectory("claude-wrapper-");
  const dependencies = { host: { ...homeHostConfig(), binDir: join(directory, "bin") }, projectRoot: join(directory, "absent") };
  assert.equal(shippedScriptText("claude", dependencies as never), null);
  assert.throws(() => hostIdentityInstall({ ...dependencies, scriptDir: join(directory, "bin"), seatDir: join(directory, "seat"), workersDir: join(directory, "w"), leadsDir: join(directory, "l"),
    out: () => {} } as never), /shipped copy could not be read/);
});

/**
 * A host whose directories are temp directories, with the credential helper already right, since `hostIdentityDrift` reads that person's dotfile and a fixture that is wrong there would carry a finding into every test.
 */
function where() {
  const projectRoot = roster([{ name: "ceo" }, { name: "product-manager" }, { name: "liaison" }]);
  const root = temporaryDirectory("claude-wrapper-");
  const binDirectory = join(root, "bin");
  const gitConfigPath = join(root, "gitconfig");
  writeFileSync(gitConfigPath, `[credential "https://github.com"]\n\thelper = \n\thelper = !${binDirectory}/gh auth git-credential\n`);
  return { host: { ...homeHostConfig(), binDir: binDirectory }, projectRoot, scriptDir: binDirectory, seatDir: join(root, "seat"), workersDir: join(root, "workers"),
    leadsDir: join(root, "leads"), gitConfigPath, out: () => {} };
}

/**
 * A project root whose declaration names `.agent-org/roles` and whose roster holds the given entries: what `roleBriefPath` resolves, not a path handed in.
 *
 * @param live the entries the roster lists as live
 */
function roster(live: object[]): string {
  const root = temporaryDirectory("claude-wrapper-");
  mkdirSync(join(root, ".agent-org/roles"), { recursive: true });
  writeFileSync(join(root, ".agent-org/project.json"), JSON.stringify({ roles: { dir: ".agent-org/roles" } }));
  writeFileSync(join(root, ".agent-org/roles/sessions.json"), JSON.stringify({ live, retired: [] }));
  return root;
}

test("#4823: the wrapper is shipped by the tool and rendered with the host's binDir and the roster's seats, no placeholder left", () => {
  assert.ok(TOOL_ENTRIES.includes("claude"));
  assert.ok(existsSync(join(SHIPPED_DIR, "claude")));
  const dependencies = where();
  const text = shippedScriptText("claude", dependencies as never);
  assert.ok(text !== null && !text.includes("@@"), "a placeholder no value fills would have been refused");
  assert.ok(text.includes(`REAL=\${A11Y_CLAUDE_REAL:-${dependencies.host.binDir}/claude}`));
  assert.ok(text.includes("SEATS=${A11Y_CLAUDE_SEATS:-product-manager liaison}"));
});

test("#4823: `host:install` writes the rendered wrapper, executable, into seatDir; `host:check` is clean, then DIVERGED, then NOT INSTALLED", () => {
  const dependencies = where();
  hostIdentityInstall(dependencies as never);
  const target = join(dependencies.seatDir, "claude");
  assert.equal(readFileSync(target, "utf8"), shippedScriptText("claude", dependencies as never));
  assert.ok((statSync(target).mode & 0o111) === 0o111);
  const claude = (found: UnitProblemEntry[]) => found.filter((f) => f.unit === target);
  assert.deepEqual(hostIdentityDrift(dependencies as never), [], "the control: the installed host reads clean");
  writeFileSync(target, "#!/bin/sh\nexec /bin/true\n");
  assert.deepEqual(claude(hostIdentityDrift(dependencies as never)).map((f) => f.problem), ["DIVERGED"]);
  rmSync(target);
  assert.deepEqual(claude(hostIdentityDrift(dependencies as never)).map((f) => f.problem), ["NOT INSTALLED"]);
});

test("#4823: a roster that moves is a DIVERGED wrapper, since the seat list is baked into the file", () => {
  const dependencies = where();
  hostIdentityInstall(dependencies as never);
  const moved = { ...dependencies, projectRoot: roster([{ name: "product-manager" }, { name: "liaison" }, { name: "newcomer" }]) };
  assert.deepEqual(hostIdentityDrift(moved as never).map((f) => f.problem), ["DIVERGED"]);
});

test("#4823: a caller that moved scriptDir and named no seatDir is not made to own the real home's wrapper", () => {
  const { seatDir, ...fixture } = where();
  const labels = (d: object) => ownedIdentityFiles(d as never).map((f) => f.label);
  assert.ok(!labels(fixture).includes("claude seat wrapper"));
  assert.ok(labels({ ...fixture, seatDir }).includes("claude seat wrapper"), "the control: named, it is owned");
  const { scriptDir, ...production } = fixture;
  void scriptDir;
  assert.ok(ownedIdentityFiles(production as never).some((f) => f.label === "claude seat wrapper" && f.target.endsWith("/.opencode/bin/claude")),
    "the control: with nothing moved it is the real home's first PATH directory");
});

test("#4823: a pane that resolves claude to the symlink is reported; one that resolves to the wrapper is clean; one that could not be asked is said so", () => {
  const seatDirectory = "/h/.opencode/bin";
  assert.deepEqual(seatWrapperNotes({ seatDir: seatDirectory, resolve: () => `${seatDirectory}/claude` }), []);
  const shadowed = seatWrapperNotes({ seatDir: seatDirectory, resolve: () => "/h/.local/bin/claude" });
  assert.equal(shadowed.length, 1);
  assert.match(shadowed[0].detail, /resolves `claude` to \/h\/\.local\/bin\/claude/);
  const unknown = seatWrapperNotes({ seatDir: seatDirectory, resolve: () => null });
  assert.equal(unknown.length, 1);
  assert.match(unknown[0].detail, /could not be asked/);
  assert.doesNotMatch(unknown[0].detail, /resolves `claude` to/);
});
