// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh
/**
 * Nothing here reaches the network or a real `gh`: the board-report dispatcher runs under a stub `gh` first on its PATH, and every other read is of repository files or a temp directory this file deletes.
 * ATOMAUT_HOST is set before the tool is imported, and the tool is imported dynamically after it, so the tool reads the recorded host and project and never a11ign's live tree.
 * `wake.ts`, `work-gate.ts` and `lib/worktree-resolution.ts` still name `/home/agent` and belong to rows 3b and 3c, and a11ign's own units and `host.json` are pinned in a11ign, not here.
 */
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { testEach } from "../../lib/test-each.ts";
import { withoutKeys } from "../../lib/values/without-keys.ts";
import type { ClassifiedEntry, HostCheckFixture, HostEdit, ParseAttempt, ProblemFinding, UnclassifiedFixture, UnitNamed } from "./host-project-paths.types.ts";
import { compareCodeUnits } from "../../work-gate/code-unit-order.ts";

const SCRATCH = mkdtempSync(join(tmpdir(), "host-project-paths-"));
after(() => rmSync(SCRATCH, { recursive: true, force: true }));
const FIXTURES = fileURLToPath(new URL("../fixtures/host-project-paths/", import.meta.url));
/** The recorded fixture project, copied so that an edit to a11ign's own units cannot move a verdict here. */
const PROJECT = join(SCRATCH, "project");
cpSync(join(FIXTURES, "project"), PROJECT, { recursive: true });
const HOST_FILE = join(SCRATCH, "host.json");
writeFileSync(HOST_FILE, JSON.stringify({ schema: 1, home: SCRATCH, binDir: join(SCRATCH, "bin"), primary: "fixture", projects: [{ id: "fixture", checkout: PROJECT }],
  gh: { workers: join(SCRATCH, "workers"), leads: join(SCRATCH, "leads"), leadsHeader: [], leadsWorkspaces: [] } }));
process.env.ATOMAUT_HOST = HOST_FILE;

const { SHIPPED_DIR, PLUGIN_HOST_DIR, PLUGIN_HOST_SCRIPTS, TOOL_ENTRIES, TOOL_FOLDERS, HOST_DATA_ENTRIES, leadsListText, shippedUnitText, shippedUnits } = await import("../../host-units/shipped-unit-texts-and-declarations.ts");
const { hostUnitDrift, unclassifiedEntries } = await import("../../host-units.ts");
const { identityDrift, ownedIdentityFiles } = await import("../../host-units/host-drift-findings-and-notes.ts");
const { wrapperInputsOf } = await import("../../plugins/host-place.ts");
/** `host:check` compares the code host's reviewer door (`reviewerDoorDrift`), so this process needs a code host, and the fake's door posts nothing. */
const { substituteCodeHost } = await import("../../plugins/active.ts");
const { createFakeCodeHost } = await import("../../plugins/fakes/code-host.ts");
substituteCodeHost(createFakeCodeHost());
const { createWrapper } = await import("../../../plugins/github/wrapper.ts");
/** The GitHub plugin's wrapper, reading its template from disk (A11-160: the renderer is the plugin's). */
const githubWrapper = () => createWrapper({ exec: () => ({ status: null, stdout: "", stderr: "no program" }), readFile: (path) => readFileSync(path, "utf8"), env: {} });
const { HostConfigRefusal, hostConfigPath, leadsWorkspacesText, parseHostConfig, parseUnitsDeclaration, readUnitsDeclaration, renderTemplate, renderedName, templateValues } =
  await import("../../host/host-config.ts");

/** a11ign's host values, RECORDED: what the templates are rendered from, with no `tool` (the cut, #2974): the tool form is asserted in `host-tool-install.test.ts`. */
const A11IGN_TEXT = readFileSync(join(FIXTURES, "a11ign-host.json"), "utf8");
const host = parseHostConfig(A11IGN_TEXT, "fixtures/host-project-paths/a11ign-host.json");
const units = readUnitsDeclaration(PROJECT);
const plainHost = host as never;
/** The directory the tool's own sources sit in, read from this file's location and never from a project's layout. */
const TOOL_SRC = fileURLToPath(new URL("../../", import.meta.url));

/** A home-directory path, however it continues: what "the tool names a host" means in text. */
const HOME_LITERAL = /\/home\/[A-Za-z_][\w.-]*/;

/** The three files of the tool's own source this row edited, and every entry of the tool's host directory. */
const TOOL_SOURCES = ["host-units.ts", "host/host-config.ts", "board/board-snapshot-scope.ts"];
/** The wrapper's template and its renderer are the GitHub plugin's since A11-160, and are still the tool's own files that name no host. */
const PLUGIN_SOURCES = ["wrapper/gh", "wrapper.ts"].map((name) => fileURLToPath(new URL(`../../../plugins/github/${name}`, import.meta.url)));
/** The scripts that run `gh` are the GitHub plugin's since A11-160 (step 9): `plugins/github/host/`, beside no unit, and still the tool's own files that name no host. */
const toolFiles = () => [...TOOL_SOURCES.map((name) => join(TOOL_SRC, name)), ...PLUGIN_SOURCES, ...TOOL_ENTRIES.map((name) => join(SHIPPED_DIR, name)), ...PLUGIN_HOST_SCRIPTS.map((name) => join(PLUGIN_HOST_DIR, name))];

const sha256 = (text: string) => createHash("sha256").update(text).digest("hex");

test("#2620: no home-directory literal remains in the tool's sources, its templates or its scripts", () => {
  const files = toolFiles();
  assert.equal(files.length, 3 + 2 + 39, "POSITIVE CONTROL: forty-four files are scanned (three sources, the wrapper's template and its renderer, which are the GitHub plugin's since A11-160, thirty-nine host entries --the event receiver's socket, HEY-414, the compile cache janitor's pair, HEY-320, the event receiver's funnel, a11ign/a11ign#5197, the after-crash unit's service, a11ign#5127, the trace store's clock pair, a11ign/agent-org#498, the two the shadow window added, #2867, the two chairman-watch templates, #2901, the listener's, #2907, the atomaut launcher, #3532, the weekly report's pair and script, a11ign/a11ign#3627, the trace pages' pair, a11ign/a11ign#3515, the trace pages' server, a11ign/agent-org#1159, the /tmp janitor's pair and tmpfiles rule, a11ign/a11ign#3849, the OTel receiver's service, a11ign/a11ign#4071, and the kernel reboot's pair, a11ign/a11ign#4053, and the daily confidence reading's pair, a11ign/a11ign#4885, the GitHub event receiver's service, agent-org#980, and the daily manager-spend reading's pair and script, agent-org#912, included), so an emptiness below is not a scan of nothing, the `claude` seat wrapper, a11ign#4823");
  const offenders = files.filter((file) => HOME_LITERAL.test(readFileSync(file, "utf8")));
  assert.deepEqual(offenders, [], "each of these names a host path the tool must read from host.json instead");
});

test("#2620: the scan CAN see the literal -- the matcher matches a plain path, and a unit that names its host is found by it", () => {
  assert.match("Environment=HOME=/home/agent", HOME_LITERAL);
  assert.match("Environment=GH_CONFIG_DIR=/home/other-user/workers/gh", HOME_LITERAL);
  assert.doesNotMatch("Environment=HOME=%h\nWorkingDirectory=@@checkout@@", HOME_LITERAL, "a template that names no host is not flagged");
});

test("#2620: a host.json's values are what `templateValues` hands the templates, and the recorded a11ign host reproduces every path the tool used to hard-code", () => {
  assert.deepEqual(templateValues(host, units), {
    home: "/home/agent", binDir: "/home/agent/.local/bin", checkout: "/home/agent/repos/a11y-witness",
    workersDir: "/home/agent/workers", leadsDir: "/home/agent/leads", prefix: "a11ign-",
  });
  assert.deepEqual(host.gh.leadsWorkspaces.map((w) => w.id), ["w6", "w2", "w5"], "the leads list is the file it replaced");
});

/**
 * The sha-256 digests of the unit texts for the recorded a11ign values: `host:check` compares the live host's bytes against them, and a rendering that differs by one byte reports every installed unit STALE.
 */
const TODAYS_TEXT = {
  "a11ign-work-tick.service": "1b1e446961eda27b22f54163c9c52370119a722b5093d3aebb396661551be6f9",
  "a11ign-work-tick.timer": "7daa5c14c8c1db69424b7f5dfac22c8168858f2fd9f8eaaa95530a07b3e0b931",
  "a11ign-worktree-prune.service": "d06f9ef4fd19f80426b949e712e7131ab9150bfb31966fa404981f3a3db78ffa",
  "a11ign-worktree-prune.timer": "82d72dd99d18eddb5285245bc4f5b9b750b1e88536be7759cdc524d9b1cbe467",
  "a11ign-board-report.service": "4bc913ef8138c4d76f9a3ab3774c7a3cdd86fab06842c6817190f17891efa3cf",
  "a11ign-board-report.timer": "6edd74ab8a7d4117197dddd448e30a2ab63ab9972799dd90f5f500c067f033f1",
};
/**
 * The sha-256 of the wrapper as installed at `~/.local/bin/gh`, with its two programs at the paths they had.
 * The GitHub plugin renders the template, and the two programs it runs moved to `plugins/github/`, so the test puts them back before hashing.
 */
const TODAYS_GH_WRAPPER = "5a4cae6cfc07a0e2bb163344bfbf71f198e10a47d9a5fd4ef2344930c67932ae";
const TODAYS_LEADS_LIST = "dbca070c4bb7934ff1e9cdc9505f9edee638d98fcff10963b18d5d3a743770a2";

test("#2620: the three tool units, the wrapper and the leads list render to TODAY'S text for the recorded a11ign values", () => {
  assert.equal(Object.keys(TODAYS_TEXT).length, 6, "POSITIVE CONTROL: six units (three services, three timers), not a subset");
  const rendering = { host: plainHost, units, projectUnitsDir: null };
  for (const [unit, digest] of Object.entries(TODAYS_TEXT)) {
    assert.equal(sha256(shippedUnitText(unit, rendering) ?? ""), digest, `${unit} is not byte-identical to the unit the host runs`);
  }
  const rendered = githubWrapper().file(wrapperInputsOf(plainHost as never)).expected ?? "";
  assert.ok(rendered.includes("/packages/agent-org/plugins/github/app-token.ts") && rendered.includes("/packages/agent-org/plugins/github/author-flag.ts"), "POSITIVE CONTROL: the two moved programs are named where they now are");
  const asItWas = rendered.replace("/packages/agent-org/plugins/github/app-token.ts", "/packages/agent-org/src/app-token.ts").replace("/packages/agent-org/plugins/github/author-flag.ts", "/packages/agent-org/src/gh-author-fallback.ts");
  assert.equal(sha256(asItWas), TODAYS_GH_WRAPPER, "the wrapper installed at ~/.local/bin/gh, with its two programs at the paths they had");
  assert.equal(sha256(leadsListText(rendering)), TODAYS_LEADS_LIST, "the leads list installed at ~/leads/workspaces.txt");
});

test("#2620: NO UNIT IS RENAMED -- the tool's units carry the names they had, and the shadow window's two (#2867)", () => {
  assert.deepEqual(shippedUnits({ directory: SHIPPED_DIR, projectUnitsDir: null, prefix: "a11ign-", declaredKeys: new Set(["causes", "units"]) }), [
    "a11ign-board-report.service", "a11ign-board-report.timer",
    "a11ign-compile-cache-prune.service", "a11ign-compile-cache-prune.timer",
    "a11ign-confidence-post.service", "a11ign-confidence-post.timer",
    "a11ign-crash-recover.service",
    "a11ign-kernel-reboot.service", "a11ign-kernel-reboot.timer",
    "a11ign-manager-spend-post.service", "a11ign-manager-spend-post.timer",
    "a11ign-otel-receiver.service",
    "a11ign-shadow-window.service", "a11ign-shadow-window.timer",
    "a11ign-tmp-prune.service", "a11ign-tmp-prune.timer",
    "a11ign-trace-ingest.service", "a11ign-trace-ingest.timer",
    "a11ign-trace-publish-serve.service",
    "a11ign-trace-publish.service", "a11ign-trace-publish.timer",
    "a11ign-trace-weekly.service", "a11ign-trace-weekly.timer",
    "a11ign-work-tick.service", "a11ign-work-tick.timer",
    "a11ign-worktree-prune.service", "a11ign-worktree-prune.timer",
  ]);
});

/** The entries the tool's directory holds beyond the original eight: what files each one, and how many there are. */
const CLASSIFIED_BEYOND_THE_EIGHT: ClassifiedEntry[] = [
  { name: "shadow-window pair", matches: (name) => name.startsWith("shadow-window."), count: 2, message: "POSITIVE CONTROL: #2867's pair is two of them, so the 8 below is the original eight and the pair" },
  { name: "chairman-watch pair", matches: (name) => name.startsWith("chairman-watch."), count: 2, message: "POSITIVE CONTROL: #2901's optional pair is two more, so the 8 below is still the original eight" },
  { name: "chairman listener", matches: (name) => name === "chairman-listen.service.in", count: 1, message: "POSITIVE CONTROL: #2907's listener service is one more, with no timer, so the 8 below is still the original eight" },
  { name: "atomaut launcher", matches: (name) => name === "atomaut", count: 1, message: "POSITIVE CONTROL: #3532's launcher is one more, copied to binDir, so the 8 below is still the original eight" },
  { name: "trace-weekly pair", matches: (name) => name.startsWith("trace-weekly"), count: 2, message: "POSITIVE CONTROL: a11ign/a11ign#3627's pair is two more (its script is the GitHub plugin's since A11-160), so the 8 below is still the original eight" },
  { name: "manager-spend pair", matches: (name) => name.startsWith("manager-spend-post"), count: 2, message: "POSITIVE CONTROL: agent-org#912's pair is two more (its script is the GitHub plugin's since A11-160), so the 8 below is still the original eight" },
  { name: "trace-ingest pair", matches: (name) => name.startsWith("trace-ingest"), count: 2, message: "POSITIVE CONTROL: a11ign/agent-org#498's pair is two more, so the 8 below is still the original eight" },
  { name: "trace-publish pair", matches: (name) => name.startsWith("trace-publish."), count: 2, message: "POSITIVE CONTROL: a11ign/a11ign#3515's pair is two more, so the 8 below is still the original eight" },
  { name: "trace-publish server", matches: (name) => name === "trace-publish-serve.service.in", count: 1, message: "POSITIVE CONTROL: a11ign/agent-org#1159's server is one more, with no timer, so the 8 below is still the original eight" },
  { name: "tmp janitor trio", matches: (name) => name.startsWith("tmp-prune.") || name === "a11ign-tmp.tmpfiles.conf.in", count: 3, message: "POSITIVE CONTROL: a11ign/a11ign#3849's pair and its tmpfiles rule are three more, so the 8 below is still the original eight" },
  { name: "OTel receiver", matches: (name) => name === "otel-receiver.service.in", count: 1, message: "POSITIVE CONTROL: a11ign/a11ign#4071's service is one more, with no timer, so the 8 below is still the original eight" },
  { name: "kernel reboot pair", matches: (name) => name.startsWith("kernel-reboot."), count: 2, message: "POSITIVE CONTROL: a11ign/a11ign#4053's pair is two more, so the 8 below is still the original eight" },
  { name: "confidence-post pair", matches: (name) => name.startsWith("confidence-post."), count: 2, message: "POSITIVE CONTROL: a11ign/a11ign#4885's pair is two more, so the 8 below is still the original eight" },
  { name: "crash-recover service", matches: (name) => name === "crash-recover.service.in", count: 1, message: "POSITIVE CONTROL: a11ign#5127's service is one more, with no timer, so the 8 below is still the original eight" },
  { name: "event receiver", matches: (name) => name === "event-receiver.service.in", count: 1, message: "POSITIVE CONTROL: agent-org#980's service is one more, with no timer, so the 8 below is still the original eight" },
  { name: "event receiver socket", matches: (name) => name === "event-receiver.socket.in", count: 1, message: "POSITIVE CONTROL: HEY-414's socket is one more, so the 8 below is still the original eight" },
  { name: "event tunnel", matches: (name) => name === "event-tunnel.service.in", count: 1, message: "POSITIVE CONTROL: a11ign/a11ign#5197's service is one more, with no timer, so the 8 below is still the original eight" },
  { name: "compile-cache janitor pair", matches: (name) => name.startsWith("compile-cache-prune."), count: 2, message: "POSITIVE CONTROL: HEY-320's pair is two more, so the 8 below is still the original eight" },
  { name: "claude seat wrapper", matches: (name) => name === "claude", count: 1, message: "POSITIVE CONTROL: a11ign#4823's wrapper is one more, copied to the first PATH directory and not binDir, so the 8 below is still the original eight" },
];

testEach("#2620: the tool's 35 entries are classified -- the original 8, the trace store's clock pair (a11ign/agent-org#498), the shadow window's two (#2867), the chairman watcher's two (#2901), the listener's one (#2907), the atomaut launcher (#3532) the weekly report's two (a11ign/a11ign#3627; its script, and the daily manager-spend reading's, are the GitHub plugin's since A11-160) the daily manager-spend reading's two (agent-org#912) the trace pages' two (a11ign/a11ign#3515) the trace pages' server (a11ign/agent-org#1159) the /tmp janitor's three (a11ign/a11ign#3849) the OTel receiver's one (a11ign/a11ign#4071) the kernel reboot's two (a11ign/a11ign#4053) the daily confidence reading's two (a11ign/a11ign#4885) the GitHub event receiver's one (agent-org#980) the compile cache janitor's two (HEY-320) and the `claude` seat wrapper (a11ign#4823) -- and the host-data entry is host.json's, not a file", CLASSIFIED_BEYOND_THE_EIGHT, (testCase) => {
  const inTool = readdirSync(SHIPPED_DIR).toSorted(compareCodeUnits);
  assert.equal(inTool.filter(testCase.matches).length, testCase.count, testCase.message);
});

test("#2620: the tool's directory holds the original eight (six since the `gh` wrapper and the board dispatcher moved to plugins/github, A11-160) beside those classified above, and the host-data entry is host.json's, not a file", () => {
  const inTool = readdirSync(SHIPPED_DIR).filter((name) => !TOOL_FOLDERS.includes(name)).toSorted(compareCodeUnits);
  const hostData = Object.keys(HOST_DATA_ENTRIES);
  assert.equal(inTool.length - CLASSIFIED_BEYOND_THE_EIGHT.reduce((total, c) => total + inTool.filter(c.matches).length, 0), 6, "POSITIVE CONTROL: six entries stay in the tool's host directory, the other two, the `gh` wrapper and the board dispatcher, being the GitHub plugin's since A11-160");
  assert.equal(hostData.length, 1, "POSITIVE CONTROL: one is host data");
  assert.deepEqual(inTool, [...TOOL_ENTRIES].toSorted(compareCodeUnits), "the tool's directory holds exactly what the tool records");
  for (const name of hostData) assert.ok(!existsSync(join(SHIPPED_DIR, name)), `${name} is host.json's now, not a file`);
  assert.deepEqual(unclassifiedEntries({ shippedDir: SHIPPED_DIR, projectUnitsDir: null, units, host: plainHost }), [], "and nothing in it is classified nowhere");
});

/** A tool directory and a project directory holding exactly the classified entries (the tool's, and the fixture project's declared `units.own`), in a temp directory. */
function classifiedFixture() {
  const root = mkdtempSync(join(tmpdir(), "host-partition-2620-"));
  const tool = join(root, "host");
  const project = join(root, "units");
  mkdirSync(tool);
  mkdirSync(project);
  for (const name of TOOL_ENTRIES) writeFileSync(join(tool, name), "");
  for (const name of units.own) writeFileSync(join(project, name), "");
  return { root, tool, project, deps: { shippedDir: tool, projectUnitsDir: project, units, host: plainHost } };
}

function assertUnclassifiedEntriesRefused({ tool, project, deps }: UnclassifiedFixture) {
  assert.deepEqual(unclassifiedEntries(deps), [], "MATCHED PAIR: exactly the classified entries read clean, so the refusal below is not a check that always fires");
  writeFileSync(join(tool, "stray.service"), "");
  assert.deepEqual(unclassifiedEntries(deps).map((f) => f.unit), ["stray.service"]);
  rmSync(join(tool, "stray.service"));
  writeFileSync(join(project, "a11ign-new-thing.timer"), "");
  const foreign = unclassifiedEntries(deps);
  assert.deepEqual(foreign.map((f) => f.unit), ["a11ign-new-thing.timer"], "a unit in the project's directory its declaration does not list");
  assert.match(foreign[0].detail, /units\.own/, "and the refusal says where to list it");
  rmSync(join(project, "a11ign-new-thing.timer"));
  writeFileSync(join(tool, "gh-leads-workspaces.txt"), "w6\n");
  assert.match(unclassifiedEntries(deps)[0].detail, /host\.json/, "the host-data entry, put back as a file, is refused and told where it went");
}

test("#2620: an entry classified nowhere is REFUSED, in either directory, and the classified fixture reads clean", () => {
  const { root, tool, project, deps } = classifiedFixture();
  try {
    assertUnclassifiedEntriesRefused({ tool, project, deps });
  } finally { rmSync(root, { recursive: true, force: true }); }
});

function assertHostCheckCarriesRefusal({ root, tool, deps }: HostCheckFixture) {
  const asked = { ...deps, systemctl: (() => "LANG=C\n") as never, installedDir: join(root, "installed"), git: (() => "") as never, wrapper: githubWrapper() };
  const unclassified = () => hostUnitDrift(asked).filter((f: ProblemFinding) => f.problem === "UNCLASSIFIED ENTRY");
  assert.deepEqual(unclassified(), []);
  writeFileSync(join(tool, "stray.service"), "");
  assert.deepEqual(unclassified().map((f: UnitNamed) => f.unit), ["stray.service"]);
}

test("#2620: `host:check` carries the refusal -- an unclassified entry is a FINDING, and the clean fixture has none", () => {
  const { root, tool, deps } = classifiedFixture();
  try {
    assertHostCheckCarriesRefusal({ root, tool, deps });
  } finally { rmSync(root, { recursive: true, force: true }); }
});

const ACME_HOST = parseHostConfig(JSON.stringify({
  schema: 1, home: "/srv/ci", binDir: "/srv/ci/bin", primary: "acme",
  projects: [{ id: "acme", checkout: "/srv/ci/repos/widgets" }],
  gh: { workers: "/srv/ci/workers", leads: "/srv/ci/leads", leadsHeader: ["acme's leads"], leadsWorkspaces: [{ id: "x1", role: "lead" }] },
}));
const ACME_UNITS = parseUnitsDeclaration(JSON.stringify({ units: { prefix: "acme-", boardReportWorkflow: "daily.yml", own: [] } }));
const ACME = { host: ACME_HOST, units: ACME_UNITS, projectUnitsDir: null };

test("#2620: a fixture project's paths and prefix change the units, the wrapper and the leads list", () => {
  const work = shippedUnitText("acme-work-tick.service", ACME) ?? "";
  assert.match(work, /^WorkingDirectory=\/srv\/ci\/repos\/widgets$/m);
  assert.match(work, /^Environment=GH_CONFIG_DIR=\/srv\/ci\/workers\/gh$/m);
  assert.match(work, /^Environment=PATH=\/srv\/ci\/bin:/m);
  assert.match(work, /^Environment=HOME=\/srv\/ci$/m);
  assert.match(shippedUnitText("acme-work-tick.timer", ACME) ?? "", /^Requires=acme-work-tick\.service$/m);
  assert.deepEqual(shippedUnits({ directory: SHIPPED_DIR, projectUnitsDir: null, prefix: "acme-", declaredKeys: new Set() }).filter((u) => u.endsWith(".service")),
    ["acme-board-report.service", "acme-compile-cache-prune.service", "acme-confidence-post.service", "acme-crash-recover.service", "acme-kernel-reboot.service", "acme-manager-spend-post.service", "acme-otel-receiver.service", "acme-shadow-window.service", "acme-tmp-prune.service", "acme-trace-ingest.service", "acme-trace-publish-serve.service", "acme-trace-publish.service", "acme-trace-weekly.service", "acme-work-tick.service", "acme-worktree-prune.service"], "the prefix names the tool's units");
  const acmeWrapper = githubWrapper().file(wrapperInputsOf(ACME_HOST)).expected ?? "";
  for (const text of [work, acmeWrapper]) assert.doesNotMatch(text, /\/home\/agent/, "and none of a11ign's host survives");
  assert.match(acmeWrapper, /A11Y_GH_REAL:-\/srv\/ci\/bin\/gh-real/);
  const files = ownedIdentityFiles({ ...ACME, wrapper: githubWrapper() });
  assert.deepEqual(files.map((f) => f.target), ["/srv/ci/bin/gh", "/srv/ci/.opencode/bin/claude", "/srv/ci/leads/workspaces.txt", "/srv/ci/workers/README.md"]);
  assert.equal(files[2].expected, "# acme's leads\n# x1 lead\nx1\n");
  assert.equal(leadsWorkspacesText(ACME_HOST), files[2].expected);
});

function assertHumanHomeFlagged(root: string) {
  writeFileSync(join(root, "acme-job.service"), "[Service]\nExecStart=/usr/bin/true\nEnvironment=GH_CONFIG_DIR=/srv/ci/.config/gh\n");
  const shipped = { shippedDir: root, projectUnitsDir: null };
  const human = (dependencies: object) => identityDrift({ ...shipped, ...dependencies }).filter((f: ProblemFinding) => f.problem === "DECLARES THE HUMAN ACCOUNT");
  assert.equal(human({ host: ACME_HOST, units: ACME_UNITS }).length, 1, "/srv/ci/.config/gh IS the person's on a host whose home is /srv/ci");
  assert.deepEqual(human({ host: plainHost, units: ACME_UNITS }), [], "CONTROL: on the recorded a11ign host (home /home/agent) the same line is somebody else's directory, so nothing is flagged");
}

test("#2620: which spelling of the home is 'the person's' comes from host.json, not from a literal", () => {
  const root = mkdtempSync(join(tmpdir(), "host-human-2620-"));
  try {
    assertHumanHomeFlagged(root);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

const VALID_HOST = JSON.parse(A11IGN_TEXT);
/**
 * The field `parseHostConfig` refuses in the valid host as `changed` returns it, or null when it parses.
 * @param changed the edit to make to a copy of the valid host before parsing it
 */
const refusalOf = (changed: HostEdit) => {
  const edited = JSON.stringify(changed(structuredClone(VALID_HOST)));
  return fieldRefusedBy(() => parseHostConfig(edited, "fixture"));
};

function fieldRefusedBy(parse: ParseAttempt) {
  try {
    parse();
    return null;
  } catch (error) {
    assert.ok(error instanceof HostConfigRefusal, String(error));
    return (error as any).field;
  }
}

test("#2620: host.json REFUSES, naming the field, and never defaults", () => {
  assert.equal(refusalOf((h) => h), null, "MATCHED PAIR: the shipped declaration parses, so the refusals below are not blanket");
  assert.equal(refusalOf((h) => withoutKeys(h, "home")), "home");
  assert.equal(refusalOf((h) => ({ ...h, binDir: "relative/bin" })), "binDir");
  assert.equal(refusalOf((h) => ({ ...h, gh: { ...(h.gh as Record<string, unknown>), workers: "/x/" } })), "gh.workers", "a trailing slash is two spellings of one path");
  assert.equal(refusalOf((h) => ({ ...h, schema: 2 })), "schema");
  assert.equal(refusalOf((h) => ({ ...h, primary: "nobody" })), "primary");
  assert.equal(refusalOf((h) => ({ ...h, projects: [] })), "projects");
  assert.throws(() => parseUnitsDeclaration("{}", "fixture"), /`units`/);
  assert.throws(() => parseUnitsDeclaration(JSON.stringify({ units: { prefix: "a11ign-", boardReportWorkflow: "b.yml" } }), "fixture"), /units\.own/);
  assert.throws(() => renderTemplate("@@nowhere@@", templateValues(host, units)), /placeholder no value fills/);
});

test("#2620: the declaration is found through $ATOMAUT_HOST, else beside the project's own", () => {
  assert.equal(hostConfigPath({ env: { ATOMAUT_HOST: "/etc/agent-org/host.json" }, root: "/r" }), "/etc/agent-org/host.json");
  assert.equal(hostConfigPath({ env: {}, root: "/r" }), "/r/.agent-org/host.json");
  assert.equal(renderedName("work-tick.service.in", "acme-"), "acme-work-tick.service");
});

const DISPATCH = join(PLUGIN_HOST_DIR, "board-report-dispatch.sh");

function assertDispatchFollowsDeclaration(root: string) {
  mkdirSync(join(root, ".agent-org"));
  writeFileSync(join(root, ".agent-org/project.json"), JSON.stringify({ tracker: [{ repo: "acme/widgets" }], units: { boardReportWorkflow: "daily.yml" } }));
  const other = dispatch(root);
  assert.equal(other.status, 0, other.stderr);
  assert.equal(other.calls[0], "workflow run daily.yml --repo acme/widgets", "a fixture project changes both");
  writeFileSync(join(root, ".agent-org/project.json"), JSON.stringify({ tracker: [{ repo: "acme/widgets" }], units: {} }));
  const refused = dispatch(root);
  assert.notEqual(refused.status, 0, "a declaration that names no workflow FAILS the dispatch");
  assert.deepEqual(refused.calls, [], "and reaches `gh` never: a default would dispatch the wrong project's board");
  assert.match(refused.stderr, /does not declare workflow/);
}

/**
 * Run the dispatcher in `cwd` with a stub `gh` that records its arguments, one call per line.
 * @param cwd the project directory the dispatcher runs in
 */
function dispatch(cwd: string) {
  const bin = mkdtempSync(join(tmpdir(), "dispatch-bin-2620-"));
  const log = join(bin, "calls");
  writeFileSync(join(bin, "gh"), `#!/bin/sh\necho "$*" >> "${log}"\ncase "$1" in run) echo 4242;; esac\n`);
  chmodSync(join(bin, "gh"), 0o755);
  const done = spawnSync("bash", [DISPATCH], { cwd, encoding: "utf8", env: { PATH: `${bin}:${process.env.PATH}` } });
  const calls = existsSync(log) ? readFileSync(log, "utf8").trim().split("\n") : [];
  rmSync(bin, { recursive: true, force: true });
  return { status: done.status, calls, stderr: done.stderr };
}

test("#2620: the dispatcher dispatches the workflow the project declares, on the repository it declares", () => {
  const root = mkdtempSync(join(tmpdir(), "dispatch-project-2620-"));
  try {
    assertDispatchFollowsDeclaration(root);
  } finally { rmSync(root, { recursive: true, force: true }); }
});
