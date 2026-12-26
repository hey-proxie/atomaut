// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- git runs in disposable repositories `withGitSandbox` builds and the installed units are files in a temp directory; nothing reaches the network, `gh` or a clock.
/**
 * The checkout's git is the in-memory one, which `tick-survives-a-renamed-program.e2e.test.ts` holds to real git; the `host-units-project.ts` import comes first: it makes a fixture project the tool's, so this runs from a bare clone with no `ATOMAUT_HOST`.
 * Do not import `host-units.ts` here: it reaches `git log --all`, and a test file importing it joins the `history` population that `work-gate.test.ts` ratchets.
 */
import { test } from "node:test";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { PROJECT_ROOT } from "../host-units-project.ts";
import { installPendingFindings, programsLostByMove, programsNamedBy, updateTool } from "../../update-tool-program.ts";
import { moduleSource } from "../../lib/source-reading/source-text-reads.ts";
import { memoryToolGit, shaOf } from "../titles-git-memory/update-tool-git-memory.test.support.ts";
import type { Host, HostCase, Release } from "./tick-survives-a-renamed-program.types.ts";
import type { ToolRepository } from "../titles-git-memory/update-tool-git-memory.test.support.types.ts";
import assert from "node:assert/strict";

/**
 * The gate's own `hostDriftOrders`, loaded AFTER the fixture project is given the one declaration key the gate reads at import and the fixture (made for `host-units.ts`) lacks:
 * `roles` and its roster. Imported statically it would refuse the fixture, and a bare clone has no other project to resolve.
 */
async function gateOrders() {
  const declaration = join(PROJECT_ROOT, ".agent-org", "project.json");
  const parsed = JSON.parse(readFileSync(declaration, "utf8"));
  writeFileSync(declaration, JSON.stringify({ roles: { dir: ".agent-org/roles" }, ...parsed }));
  mkdirSync(join(PROJECT_ROOT, ".agent-org", "roles"), { recursive: true });
  writeFileSync(join(PROJECT_ROOT, ".agent-org", "roles", "sessions.json"), JSON.stringify({ live: [], retired: [] }));
  const gate = await import("../../work-gate-program.ts");
  return gate.hostDriftOrders;
}

const PREFIX = "a11ign-";
const UNIT = `${PREFIX}work-tick.service`;
const LAUNCHER = "the atomaut launcher";

const write = (path: string, text: string) => {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
};

/**
 * The unit text as `toolForm` renders it for the tick: the tool's checkout is its working directory and the programs are relative to it.
 * @param tool the tool's checkout directory
 * @param tick the program the tick runs, relative to the checkout
 */
const unitNaming = (tool: string, tick: string) => [
  "[Service]",
  `WorkingDirectory=${tool}`,
  `ExecStartPre=-/usr/bin/node --import=./src/lib/crash-exit.mjs --import tsx src/update-tool.mjs`,
  `ExecStart=/usr/bin/node --import=./src/lib/crash-exit.mjs --import tsx ${tick}`,
  `ExecStartPre=-/usr/bin/env -C /elsewhere /usr/bin/node --import ${tool}/node_modules/tsx/dist/loader.mjs ${tool}/src/update-primary.mjs`,
  "",
].join("\n");

const launcherNaming = (tool: string, bin: string) => `#!/bin/sh\n# exec src/ghost.mjs is only a comment\nexec node "${tool}/${bin}" "$@"\n`;

const OLD_PROGRAMS = ["work-tick.mjs", "update-tool.mjs", "update-primary.mjs", "bin.mjs", "lib/crash-exit.mjs"].map((file) => `src/${file}`);

/**
 * The tool's checkout detached at v1.0.0 (every program under its old name), holding v1.0.1 made by `release`. Installed units and the launcher name the old programs.
 * @param release makes the release under test from the old programs
 * @param runCase runs one case with the host it is given
 */
function withHost(release: Release, runCase: HostCase) {
  const prefix = join(tmpdir(), "tick-renamed-4392-");
  const scratch = realpathSync(mkdtempSync(prefix));
  try {
    runCase(layOutHost(scratch, release));
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

function layOutHost(scratch: string, release: Release): Host {
  const tool = join(scratch, "tool");
  mkdirSync(join(tool, ".git"), { recursive: true });
  const repository: ToolRepository = { releases: { "v1.0.0": OLD_PROGRAMS, "v1.0.1": release(OLD_PROGRAMS) }, fetched: ["v1.0.0", "v1.0.1"], head: "v1.0.0" };
  const installedDirectory = join(scratch, "units");
  const binDirectory = join(scratch, "bin");
  write(join(installedDirectory, UNIT), unitNaming(tool, "src/work-tick.mjs"));
  write(join(binDirectory, "atomaut"), launcherNaming(tool, "src/bin.mjs"));
  return { tool, installedDir: installedDirectory, binDir: binDirectory, git: memoryToolGit(repository), repository };
}

/**
 * The renames a release makes to the tick's programs: `.mjs` to `.ts`.
 * @param files the old release's files
 */
const renameTickPrograms: Release = (files) => files.map((file) => file.replace(/(work-tick|update-tool|update-primary)\.mjs$/, "$1.ts"));

const renameBin: Release = (files) => files.map((file) => (file === "src/bin.mjs" ? "src/bin.ts" : file));

/**
 * What `host-units.ts` adds to `hostUnitDrift` (and the gate reads from `--json`), for the tool and the units this case laid out.
 * @param host the tool, the installed units and the launcher of one case
 */
const findingsOf = (host: Host) => installPendingFindings({
  tool: host.tool, toolVersion: "latest", binDir: host.binDir, prefix: PREFIX, installedDir: host.installedDir, run: host.git,
});

const lostBy = (host: Host) => (tag: string) => programsLostByMove({
  tag, root: host.tool, run: host.git,
  holders: [{ holder: UNIT, text: unitNaming(host.tool, "src/work-tick.mjs") }, { holder: LAUNCHER, text: launcherNaming(host.tool, "src/bin.mjs") }],
});

const head = (host: Host) => host.git(["rev-parse", "HEAD"]).trim();

test("#4392 (1) the incident: a release that renames the tick's programs is HELD, and the gate's order names the unit as host-install-pending", async () => {
  const hostDriftOrders = await gateOrders();
  withHost(renameTickPrograms, (host) => {
    const before = head(host);
    const said = updateTool(host.tool, { run: host.git, toolVersion: "latest", lostByMove: lostBy(host) });
    assert.equal(head(host), before, "the checkout did NOT move under the installed unit: the tick that wakes the installer still runs");
    assert.match(said, /HELD .*NOT moved to v1\.0\.1.*host-install-pending/);
    assert.match(said, new RegExp(String.raw`${UNIT} runs .*src/work-tick\.mjs`));
    assert.doesNotMatch(said, /ghost/, "a comment in the launcher is not a program it runs");

    const findings = findingsOf(host);
    assert.ok(findings.some((f) => f.unit === UNIT && f.problem === "host-install-pending"), JSON.stringify(findings));
    const [order] = hostDriftOrders(findings);
    assert.equal(order.session, "orchestrator", "the installer is woken");
    assert.match(order.prompt, new RegExp(`${UNIT}: host-install-pending`), "with the unit's name in the order");
    assert.match(order.prompt, /src\/work-tick\.mjs/);
    assert.match(order.prompt, /worktree add --detach .* refs\/tags\/v1\.0\.1 && \(cd \S+ && \S+ \S+host-units-cli\.ts --install --unattended\); \(cd \S+ && node src\/update-tool\.ts && \S+ \S+host-units-cli\.ts --install\)/, "and the install-then-advance command, in that order");
  });
});

test("#4392 (2) positive control: a release that renames nothing a unit runs advances as before and raises no host-install-pending", () => {
  withHost((files) => [...files, "src/something-new.ts"], (host) => {
    const tag = host.git(["rev-parse", "refs/tags/v1.0.1"]).trim();
    assert.deepEqual(findingsOf(host), []);
    assert.match(updateTool(host.tool, { run: host.git, toolVersion: "latest", lostByMove: lostBy(host) }), /^atomaut v1\.0\.1 \(/);
    assert.equal(head(host), tag, "it moved to the release");
  });
});

test("#4392: a release tagged since the last fetch is fetched and moved to", () => {
  withHost((files) => files, (host) => {
    Object.assign(host.repository, { fetched: ["v1.0.0"] });
    assert.equal(updateTool(host.tool, { run: host.git, toolVersion: "latest", lostByMove: lostBy(host) }), `atomaut v1.0.1 (${shaOf("v1.0.1")})`);
  });
});

test("#4392 (3) after the install -- the holders name programs the release HAS -- the held checkout advances on the next update", () => {
  withHost(renameTickPrograms, (host) => {
    const before = head(host);
    assert.match(updateTool(host.tool, { run: host.git, toolVersion: "latest", lostByMove: lostBy(host) }), /HELD/, "CONTROL: it is held before the install");
    write(join(host.installedDir, UNIT), unitNaming(host.tool, "src/work-tick.ts").replaceAll("update-tool.mjs", "update-tool.ts").replaceAll("update-primary.mjs", "update-primary.ts"));
    assert.deepEqual(findingsOf(host), [], "the finding clears by itself once the install has run");
    const installed = [{ holder: UNIT, text: unitNaming(host.tool, "src/work-tick.ts").replaceAll("update-tool.mjs", "update-tool.ts").replaceAll("update-primary.mjs", "update-primary.ts") },
      { holder: LAUNCHER, text: launcherNaming(host.tool, "src/bin.mjs") }];
    const said = updateTool(host.tool, { run: host.git, toolVersion: "latest", lostByMove: (tag) => programsLostByMove({ tag, root: host.tool, run: host.git, holders: installed }) });
    assert.match(said, /^atomaut v1\.0\.1 \(/);
    assert.notEqual(head(host), before);
    assert.equal(head(host), host.git(["rev-parse", "refs/tags/v1.0.1"]).trim());
  });
});

test("#4392 (4) the launcher is in the class: a rename of the file it execs holds the move on its own, and the finding names the launcher", () => {
  withHost(renameBin, (host) => {
    const before = head(host);
    assert.match(updateTool(host.tool, { run: host.git, toolVersion: "latest", lostByMove: lostBy(host) }), /HELD.*the atomaut launcher runs src\/bin\.mjs/);
    assert.equal(head(host), before);
    const findings = findingsOf(host);
    assert.deepEqual(findings.map((f) => [f.unit, f.problem]), [[LAUNCHER, "host-install-pending"]], "only the launcher: the unit's programs all survive");
    write(join(host.binDir, "atomaut"), launcherNaming(host.tool, "src/bin.ts"));
    assert.deepEqual(findingsOf(host), [], "and it clears when the launcher names the new file");
  });
});

test("#4392 (5) what is NOT lost: a program already absent, an untracked loader, and a file outside the checkout", () => {
  withHost(renameTickPrograms, (host) => {
    const text = [unitNaming(host.tool, "src/never-existed.mjs"), `ExecStartPre=/usr/bin/node /usr/lib/elsewhere/tool.mjs`].join("\n");
    const lost = programsLostByMove({ tag: "v1.0.1", root: host.tool, run: host.git, holders: [{ holder: UNIT, text }] });
    assert.deepEqual(lost.flatMap((loss) => loss.programs).toSorted((a, b) => (a < b ? -1 : Number(a > b))), ["src/update-primary.mjs", "src/update-tool.mjs"],
      "never-existed.mjs is not lost (the move cannot make it worse), node_modules/... is untracked, /usr/lib/... is not the checkout's; the two renamed programs ARE");
  });
});

test("#4392: `programsNamedBy` reads the Exec lines and the launcher's exec, resolved against the unit's last WorkingDirectory", () => {
  const unit = "[Service]\nWorkingDirectory=/t\nWorkingDirectory=/t/sub\nExecStart=/usr/bin/node --import tsx src/a.ts --flag=b.mjs\n# ExecStart=src/commented.ts\n";
  assert.deepEqual(programsNamedBy(unit, "/t"), ["sub/src/a.ts", "sub/b.mjs"]);
  assert.deepEqual(programsNamedBy(launcherNaming("/t", "src/bin.mjs"), "/t"), ["src/bin.mjs"]);
  assert.deepEqual(programsNamedBy("[Service]\nExecStart=/usr/bin/node src/a.ts\n", "/t"), [], "no WorkingDirectory: a relative path names nothing under the checkout");
});

test("#4392: `hostUnitDrift` includes the finding -- the wiring that lets the gate's `hostDriftOrders` see it (text pin: importing `host-units.ts` here would charge this file with history)", () => {
  const source = moduleSource("host-units.ts");
  const drift = source.slice(source.indexOf("export function hostUnitDrift"));
  assert.match(drift.slice(0, drift.indexOf("\n}\n")), /\.\.\.hostInstallPending\(dependencies\)/, "hostUnitDrift spreads hostInstallPending");
  assert.match(source, /export function hostInstallPending[\s\S]*?installPendingFindings\(\{ tool: host\.tool/, "and it asks update-tool's question");
});
