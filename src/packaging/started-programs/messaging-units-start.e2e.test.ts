// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the children this file starts run against a scratch project with no `messaging` key and a scratch HOME, so they stop before any secret, lock, `gh` or network call
import { toolNodeModules } from "../tool-copy/tool-node-modules.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { localImports } from "../../lib/local-import-closure.ts";
import { SHIPPED_DIR, toolForm } from "../../host-units/shipped-unit-texts-and-declarations.ts";
import { parseHostConfig, renderTemplate, templateValues } from "../../host/host-config.ts";
import type { Scratch, Started } from "./messaging-units-start.types.ts";

const TOOL_ROOT = fileURLToPath(new URL("../../../", import.meta.url));
const NODE = "%h/.local/bin/node";
const CHILD_TIMEOUT_MS = 30_000;
const REFUSED = 2;

const scratchDirectories: string[] = [];
test.after(() => {
  for (const directory of scratchDirectories) rmSync(directory, { recursive: true, force: true });
});

/** The smallest declaration the tool's modules read at import, and NO `messaging` key: messaging is switched off, so a started program stops at once. */
const DECLARATION = {
  schema: 1,
  tracker: [{ key: "", repo: "acme/widgets", board: { owner: "acme", number: 1 } }],
  code: [{ key: "", repo: "acme/widgets" }],
  units: { prefix: "acme-", boardReportWorkflow: "board.yml", own: [] },
  vocabulary: {
    labels: { backlog: "backlog", needsChairman: "needs:chairman", outOfRelease: "out-of-release", blocked: "blocked" },
    prefixes: { lane: "lane:", session: "session:", answer: "answer:" },
    milestones: { roadToVersionOne: "Road to one", outOfRelease: "Out of release" },
    lanesFile: "lanes.json",
    templateFields: { acceptance: "Acceptance", closes: "Closes", fleet: "Fleet" },
    fleetQuestion: "Does it need the fleet?",
    resources: [],
  },
};

/** A scratch HOME and a scratch project holding `.agent-org/project.json` and `host.json`: the host the units are rendered for. */
function scratchHost(): Scratch {
  const root = scratch();
  const home = join(root, "home");
  const project = join(root, "project");
  mkdirSync(home);
  mkdirSync(join(project, ".agent-org"), { recursive: true });
  writeFileSync(join(project, ".agent-org/project.json"), JSON.stringify(DECLARATION));
  const hostFile = join(project, ".agent-org/host.json");
  writeFileSync(hostFile, JSON.stringify({
    schema: 1, home, binDir: join(home, "bin"), primary: "widgets", projects: [{ id: "widgets", checkout: project }],
    gh: { workers: join(home, "workers"), leads: join(home, "leads"), leadsHeader: ["acme leads"], leadsWorkspaces: [{ id: "w1", role: "lead" }] },
  }));
  return { home, project, hostFile };
}
function scratch(): string {
  const directory = mkdtempSync(join(tmpdir(), "messaging-units-start-"));
  scratchDirectories.push(directory);
  return directory;
}

/**
 * Renders the shipped template `name` as a unit of this host in tool form, using the real `toolForm` and not a copy of its lines.
 * It renders in this process: the start of the rendered unit is the program under test.
 * @param name the shipped template's name, such as `chairman-listen`
 * @param host the scratch host the unit is rendered for
 * @param tool the checkout the unit runs from
 * @returns the rendered unit text
 */
function renderedToolForm(name: string, host: Scratch, tool: string): string {
  const parsed = parseHostConfig(readFileSync(host.hostFile, "utf8"), "scratch host.json");
  const template = readFileSync(join(SHIPPED_DIR, `${name}.service.in`), "utf8");
  const values = templateValues(parsed, { prefix: "acme-", boardReportWorkflow: "board.yml", own: [] });
  return toolForm(`${name}.service.in`, renderTemplate(template, values, name), { tool, checkout: host.project, beforeTicks: [] });
}

/**
 * Starts the unit's `ExecStart` as a child from the unit's `WorkingDirectory` with the unit's environment. `%h/.local/bin/node` is the unit's; it is run as the node of this process.
 * @param unit the rendered unit text
 * @param home the scratch HOME that `%h` stands for
 */
function startUnit(unit: string, home: string): Started {
  const [workingDirectory] = directiveOf(unit, "WorkingDirectory");
  const [execStart, ...extra] = directiveOf(unit, "ExecStart");
  assert.equal(extra.length, 0, "a unit with two ExecStart= lines is not one a test can start");
  const [program, ...arguments_] = execStart.split(" ");
  assert.equal(program, NODE, `the unit runs ${NODE} directly, as the tool form does (it was \`pnpm run\` from the project before #3443)`);
  const environment = environmentOf(unit, home);
  const run = spawnSync(process.execPath, arguments_, { cwd: workingDirectory, env: environment, encoding: "utf8", timeout: CHILD_TIMEOUT_MS });
  return { workingDirectory, execStart, env: environment, status: run.status, stdout: run.stdout, stderr: run.stderr };
}

/**
 * The unit's single value for `directive`: the test's own reading of the unit, so a unit with two (or none) is a failure of the rendering and says so.
 * @param unit the rendered unit text
 * @param directive the directive's name, such as `ExecStart`
 */
function directiveOf(unit: string, directive: string): string[] {
  return unit.split("\n").filter((line) => line.startsWith(`${directive}=`)).map((line) => line.slice(directive.length + 1));
}

/**
 * `Environment=` lines as systemd reads them, with `%h` the unit's HOME: only what the unit declares, which is the point (nothing of THIS process's reaches the child).
 * The unit's `NODE_COMPILE_CACHE` puts node's compile cache under `%h/.cache`, which the home check ignores; secrets and state live under `.config` and `.local`.
 * @param unit the rendered unit text
 * @param home the scratch HOME that `%h` stands for
 */
function environmentOf(unit: string, home: string): Record<string, string> {
  const environment: Record<string, string> = {};
  for (const assignment of directiveOf(unit, "Environment")) {
    const at = assignment.indexOf("=");
    environment[assignment.slice(0, at)] = assignment.slice(at + 1).replaceAll("%h", () => home);
  }
  return environment;
}

/** What each unit does when it starts for a project with messaging off: the next real step after the declaration is read. */
const UNITS = [
  { name: "chairman-listen", entry: "src/messaging/listen.ts", stdout: /messaging: OFF/ },
  { name: "chairman-watch", entry: "src/messaging/watch.ts", stdout: /^$/ },
];

/**
 * A copy of the tool whose messaging root is `process.cwd()`, made by undoing the one line that sets it to the home checkout.
 * The unit resolves its packages from its WorkingDirectory, so the copy needs a `package.json` and `node_modules` too.
 * @param entry the tool's entry file, relative to its root, such as `src/messaging/listen.ts`
 */
function preFixTool(entry: string): string {
  const tool = join(scratch(), "tool");
  const files = closureOf(join(TOOL_ROOT, entry));
  for (const file of files) copyIntoTool(file, tool);
  writeFileSync(join(tool, "package.json"), '{"type":"module"}');
  symlinkSync(toolNodeModules(), join(tool, "node_modules"));
  const copied = join(tool, entry.replace(/\.ts$/, "-program.ts"));
  const fixed = readFileSync(copied, "utf8");
  const mutated = fixed.replace("root: HOME_CHECKOUT,", "root: process.cwd(),");
  assert.notEqual(mutated, fixed, `the copy of ${entry} must carry the line this row changed, or the mutant is not the pre-fix tool`);
  writeFileSync(copied, mutated);
  return tool;
}

function copyIntoTool(file: string, tool: string) {
  const target = join(tool, relative(TOOL_ROOT, file));
  mkdirSync(dirname(target), { recursive: true });
  copyFileSync(file, target);
}

/**
 * The tool's own files this entry imports, so a copy of the tool can run it (the files; `preFixTool` adds `node_modules`).
 * @param entry the absolute path of the tool's entry file
 */
function closureOf(entry: string): Set<string> {
  const files = new Set<string>();
  const visit = (file: string): void => {
    if (files.has(file)) return;
    files.add(file);
    for (const next of localImports(file)) visit(next);
  };
  visit(entry);
  return files;
}

for (const { name, entry, stdout } of UNITS) {
  test(`#3485 (1)(2): ${name}, rendered in tool form and started from its own WorkingDirectory, reads the project through ATOMAUT_HOST and reaches its next step`, () => {
    const host = scratchHost();
    const started = startUnit(renderedToolForm(name, host, TOOL_ROOT), host.home);
    assert.equal(started.workingDirectory, TOOL_ROOT, "the unit starts in the TOOL's checkout");
    assert.ok(!existsSync(join(started.workingDirectory, ".agent-org", "project.json")), "and that directory holds no project declaration (it may hold the tool's own `.agent-org/generated.json`, A11-558): the property the defect lives in");
    assert.equal(started.env.ATOMAUT_HOST, host.hostFile, "the unit tells the tool where the project is");
    assert.equal(started.env.HOME, host.home, "a scratch HOME: the host's real ~/.config/agent-org is never read");
    assert.equal(started.status, 0, `${started.execStart}: ${started.stderr}`);
    assert.equal(started.stderr, "");
    assert.match(started.stdout.split("\n").filter((line) => line.startsWith("messaging:")).join("\n"), stdout, "messaging OFF is the step it reaches");
    assert.deepEqual(readdirSync(host.home).filter((entry) => entry !== ".cache"), [], "(4) messaging off constructs nothing: no secret, lock or state directory under the scratch HOME, and no network");
    const declared = JSON.parse(readFileSync(join(host.project, ".agent-org/project.json"), "utf8"));
    assert.equal(declared.messaging, undefined, "(4) the project has no `messaging` key, so nothing starts a poller");
  });

  test(`#3485 (3): the MUTANT -- ${name} reading its root from process.cwd() again -- exits 2 and names the declaration under the tool directory`, () => {
    const host = scratchHost();
    const tool = preFixTool(entry);
    const started = startUnit(renderedToolForm(name, host, tool), host.home);
    assert.equal(started.workingDirectory, tool);
    assert.equal(started.status, REFUSED, `POSITIVE CONTROL: the pre-fix tool must exit 2 here, got ${started.status}: ${started.stderr}`);
    assert.ok(started.stderr.includes(join(tool, ".agent-org/project.json")), `it names the file it looked for under the tool: ${started.stderr}`);
  });
}
