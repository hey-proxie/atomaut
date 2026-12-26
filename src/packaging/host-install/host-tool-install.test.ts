// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh
/**
 * Nothing here reaches the network or a real `gh`: every git command runs in a disposable repository that `withGitSandbox` builds.
 * `DRAIN_MARKER`, `REVIEWER_STATE_DIR`, `LIVE_STATE_DIR` and `ledgerPathFrom`'s default still spell a11ign's state path, and this file does not wire them to `stateFilePath`.
 * The tests that build a11ign's tool host take its project from this run's checkout, not from the host's absolute path, because a CI runner does not have that path.
 */
import type { RefusableCall, ProjectDirectories, ProjectsBody, UpstreamBody } from "./host-tool-install.types.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { REPO_ROOT, SHIPPED_DIR, TOOL_UPDATE_EXEC, shippedUnitText, workTickToolForm } from "../../host-units/shipped-unit-texts-and-declarations.ts";
import { identityDrift, unitsSpendingGh } from "../../host-units/host-drift-findings-and-notes.ts";
import { HostConfigRefusal, homeHostConfig, parseBeforeTick, parseHostConfig, renderTemplate, stateEntryPath, stateFilePath, templateValues }
  from "../../host/host-config.ts";
import { handoffQueuePath, ledgerPathFrom } from "../../wake/seat-reset.ts";
import { keptClaimsPath } from "../../wake/ci-class-and-spares.ts";
import { reviewerPathsFrom } from "../../wake/reviewer-tokens-and-checkouts.ts";
import { sparePathsFrom } from "../../wake/session-endings.ts";
import { updateTool } from "../../update-tool-program.ts";
import { sandboxGitEnvironment, withGitSandbox, type GitSandbox } from "../../lib/git/git-sandbox.ts";
import { trackedTopLevelDirectories } from "../../specs/region-paths.ts";

const sha256 = (text: string) => createHash("sha256").update(text).digest("hex");

/**
 * The digest of the `work-tick` unit the host runs today, which `host-project-paths.test.ts` pins too.
 * It moved when the unit started declaring `CPUWeight=400`.
 */
const TODAYS_WORK_TICK_SHA = "1b1e446961eda27b22f54163c9c52370119a722b5093d3aebb396661551be6f9";

/** Strips `tool` and `stateDir` from a11ign's host, so the plain template text can be rendered for it. */
const plainA11ignHost = (() => {
  const plain: Record<string, unknown> = { ...homeHostConfig() };
  delete plain.tool;
  delete plain.stateDir;
  return Object.freeze(plain);
})() as never;

/**
 * A host that is nothing like a11ign's: a different account, prefix, home, state directory and project set.
 * @param extra the fields added to or replacing the host's defaults
 */
const acmeHost = (extra: Record<string, unknown> = {}) => ({
  schema: 1, home: "/srv/acme", binDir: "/srv/acme/bin", primary: "widgets",
  projects: [{ id: "widgets", checkout: "/srv/acme/repos/widgets" }, { id: "gadgets", checkout: "/srv/acme/repos/gadgets" }],
  gh: { workers: "/srv/acme/workers", leads: "/srv/acme/leads", leadsHeader: ["acme leads"], leadsWorkspaces: [{ id: "w1", role: "lead" }] },
  ...extra,
});
const parse = (host: Record<string, unknown>) => parseHostConfig(JSON.stringify(host), "acme host.json");
const ACME_UNITS = { prefix: "acme-", boardReportWorkflow: "board.yml", own: [] as string[] };

function refusal(function_: RefusableCall): HostConfigRefusal {
  const found = refusalOrNull(function_);
  if (found === null) throw new assert.AssertionError({ message: "expected a refusal, and nothing was refused" });
  return found;
}

function refusalOrNull(function_: RefusableCall): HostConfigRefusal | null {
  try {
    function_();
    return null;
  } catch (error) {
    assert.ok(error instanceof HostConfigRefusal, `expected a HostConfigRefusal, got ${String(error)}`);
    return error;
  }
}

/** The fixture's `units.prefix` is `fixture-`, so no `a11ign-*` unit is shipped there and the rendered text is empty. */
const SKIP_FIXTURE = trackedTopLevelDirectories().includes("packages") ? false
  : "the fixture's units.prefix is fixture-, so no a11ign-* unit is shipped there: these subtests render a11ign-work-tick.service and its siblings, which only the a11ign checkout ships";

test("#2793: `tool` and `stateDir` are read when present, and the KEY IS ABSENT when they are not", () => {
  const without = parse(acmeHost());
  assert.equal(Object.hasOwn(without, "tool"), false, "a host with no tool has no `tool` key, so a deepEqual of today's host is unchanged");
  assert.equal(Object.hasOwn(without, "stateDir"), false);
  const withBoth = parse(acmeHost({ tool: "/srv/acme/tools/agent-org", stateDir: "/srv/acme/state" }));
  assert.equal(withBoth.tool, "/srv/acme/tools/agent-org");
  assert.equal(withBoth.stateDir, "/srv/acme/state");
  assert.notDeepEqual(without, withBoth, "POSITIVE CONTROL: the two hosts differ, so the reads above are of two different things");
});

test("#2793: a malformed `tool` or `stateDir` is REFUSED NAMING THE FIELD", () => {
  const cases: [string, Record<string, unknown>, string][] = [
    ["a relative tool", { tool: "tools/agent-org" }, "tool"],
    ["a null tool", { tool: null }, "tool"],
    ["a numeric tool", { tool: 7 }, "tool"],
    ["a tool with a trailing slash", { tool: "/srv/acme/tools/agent-org/" }, "tool"],
    ["a tool a unit line would split", { tool: "/srv/acme/my tools/agent-org" }, "tool"],
    ["a tool carrying a systemd specifier", { tool: "/srv/acme/%h/agent-org" }, "tool"],
    ["a tool that IS a project's checkout", { tool: "/srv/acme/repos/widgets" }, "tool"],
    ["a tool INSIDE a project's checkout", { tool: "/srv/acme/repos/gadgets/tools/agent-org" }, "tool"],
    ["a relative stateDir", { stateDir: "state" }, "stateDir"],
    ["an empty stateDir", { stateDir: "" }, "stateDir"],
    ["a list stateDir", { stateDir: ["/srv/acme/state"] }, "stateDir"],
  ];
  assert.ok(cases.length >= 10, "POSITIVE CONTROL: the table is not empty");
  for (const [what, extra, field] of cases) {
    assert.equal((refusal(() => parse(acmeHost(extra))) as any).field, field, `${what} must be refused, naming \`${field}\``);
  }
});

test("#2793: a tool BESIDE a project's checkout is not inside it (`widgets-tool` is not under `widgets`)", () => {
  assert.equal(parse(acmeHost({ tool: "/srv/acme/repos/widgets-tool" })).tool, "/srv/acme/repos/widgets-tool",
    "the prefix test is on `checkout + /`, so a sibling whose name starts with the same letters is allowed");
});

test("#2793: a project's `beforeTick` is read, ABSENT is null, and a malformed one is refused naming the field", () => {
  assert.equal(parseBeforeTick('{"schema":1,"beforeTick":"npm run primary:update"}'), "npm run primary:update");
  assert.equal(parseBeforeTick('{"schema":1}'), null, "a project may need no command");
  const bad: [string, string][] = [
    ["a number", '{"beforeTick":3}'], ["null", '{"beforeTick":null}'], ["empty", '{"beforeTick":""}'],
    ["leading space", '{"beforeTick":" npm run x"}'], ["a command separator", '{"beforeTick":"npm run x; rm -rf y"}'],
    ["a pipeline", '{"beforeTick":"a | b"}'], ["a variable", '{"beforeTick":"echo $HOME"}'],
    ["a systemd specifier", '{"beforeTick":"npm run %h"}'], ["a quote", String.raw`{"beforeTick":"npm run \"x\""}`],
    ["a newline", String.raw`{"beforeTick":"npm run x\nrm y"}`],
  ];
  for (const [what, text] of bad) {
    assert.equal((refusal(() => parseBeforeTick(text, "project.json")) as any).field, "beforeTick", `${what} must be refused, naming \`beforeTick\``);
  }
  assert.equal((refusal(() => parseBeforeTick("{not json")) as any).field, "(file)");
});

/**
 * Two project checkouts on disk, each with a declaration, the first asking for a command before each tick.
 * @param function_ the test body, given the two checkouts and the tool path
 */
function withProjects<T>(function_: ProjectsBody<T>): T {
  const scratchPrefix = join(tmpdir(), "a11y-host-tool-");
  const root = realpathSync(mkdtempSync(scratchPrefix));
  try {
    return function_(declareProjects(root));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

function declareProjects(root: string) {
  const directories = { widgets: join(root, "repos/widgets"), gadgets: join(root, "repos/gadgets"), tool: join(root, "tools/agent-org") };
  for (const [name, beforeTick] of [["widgets", 'npm run widgets:update'], ["gadgets", undefined]] as const) {
    mkdirSync(join(directories[name], ".agent-org"), { recursive: true });
    writeFileSync(join(directories[name], ".agent-org/project.json"), JSON.stringify({ schema: 1, ...(beforeTick ? { beforeTick } : {}) }));
  }
  return directories;
}

const hostAt = (directories: ProjectDirectories, extra: Record<string, unknown>) => parse(acmeHost({
  projects: [{ id: "widgets", checkout: directories.widgets }, { id: "gadgets", checkout: directories.gadgets }], ...extra,
}));
const workTickOf = (host: ReturnType<typeof parse>) => shippedUnitText("acme-work-tick.service", { host, units: ACME_UNITS }) ?? "";

/**
 * The lines of `a` that are not lines of `b`, comments left out: what a form ADDED, in order.
 * @param a the text whose lines are kept
 * @param b the text whose lines are left out
 */
const linesOnlyIn = (a: string, b: string) => a.split("\n").filter((line) => line !== "" && !line.startsWith("#") && !b.split("\n").includes(line));

test("#2793: with NO `tool` the work-tick unit is today's text BYTE FOR BYTE -- a11ign's, and any host's", { skip: SKIP_FIXTURE }, () => {
  assert.equal(Object.hasOwn(plainA11ignHost as object, "tool"), false, "POSITIVE CONTROL: the host asked here names no tool, so this is the plain render");
  assert.equal(Object.hasOwn(plainA11ignHost as object, "stateDir"), false, "and no stateDir");
  assert.equal(sha256(shippedUnitText("a11ign-work-tick.service", { host: plainA11ignHost }) ?? ""), TODAYS_WORK_TICK_SHA, "the unit's plain render, unchanged");
  withProjects((directories) => {
    const host = hostAt(directories, {});
    const template = readFileSync(join(SHIPPED_DIR, "work-tick.service.in"), "utf8");
    assert.equal(workTickOf(host), renderTemplate(template, templateValues(host, ACME_UNITS), "work-tick"),
      "a host without `tool` gets the plain render of the template, which is what it got before this row");
  });
});

test("#2793 + #2974: with `tool` set, THREE lines are decision 3's, ONE is the host variable the tool needs, and the rest is today's", () => {
  withProjects((directories) => {
    const plain = workTickOf(hostAt(directories, {}));
    const installed = workTickOf(hostAt(directories, { tool: directories.tool }));
    assert.notEqual(installed, plain, "POSITIVE CONTROL: the two renderings differ, so `equal` above is not one text compared to itself");
    assert.deepEqual(linesOnlyIn(plain, installed), [
      "WorkingDirectory=" + directories.widgets,
      "ExecStartPre=-%h/.local/bin/pnpm run primary:update",
      "ExecStart=%h/.local/bin/node --import=./packages/agent-org/src/lib/crash-exit.ts packages/agent-org/src/work-tick.ts",
    ], "the three lines that leave");
    assert.deepEqual(linesOnlyIn(installed, plain), [
      "WorkingDirectory=" + directories.tool,
      `Environment=ATOMAUT_HOST=${directories.widgets}/.agent-org/host.json`,
      "ExecStartPre=-" + TOOL_UPDATE_EXEC,
      `ExecStartPre=-/usr/bin/env -C ${directories.widgets} npm run widgets:update`,
      "ExecStart=%h/.local/bin/node --import=./src/lib/crash-exit.ts src/work-tick.ts",
    ], "the tool's path, then the tool update and THEN the declared beforeTick, then the shorter ExecStart");
    const order = installed.split("\n").filter((line) => line.startsWith("ExecStartPre="));
    assert.deepEqual(order, ["ExecStartPre=-" + TOOL_UPDATE_EXEC, `ExecStartPre=-/usr/bin/env -C ${directories.widgets} npm run widgets:update`],
      "the gadgets project declares none, so it adds no line: only a declared beforeTick runs");
  });
});

test("HEY-2: settings kept APART from the checkout -- the beforeTick is read from the settings folder and runs in the checkout, and the board's report units read the declaration there", () => {
  withProjects((directories) => {
    const settings = join(directories.tool, "..", "..", "settings", "widgets");
    mkdirSync(join(settings, ".agent-org"), { recursive: true });
    writeFileSync(join(settings, ".agent-org/project.json"), JSON.stringify({ schema: 1, beforeTick: "npm run settings:update", code: [{ key: "", repo: "acme/widgets" }] }));
    rmSync(join(directories.widgets, ".agent-org"), { recursive: true });
    const host = parse(acmeHost({ projects: [{ id: "widgets", checkout: directories.widgets, settings }, { id: "gadgets", checkout: directories.gadgets }], tool: directories.tool }));
    const installed = workTickOf(host);
    assert.deepEqual(installed.split("\n").filter((line) => line.startsWith("ExecStartPre=")),
      ["ExecStartPre=-" + TOOL_UPDATE_EXEC, `ExecStartPre=-/usr/bin/env -C ${directories.widgets} npm run settings:update`],
      "the settings folder's beforeTick, run in the checkout it moves (the checkout holds no `.agent-org/` at all)");
    const hostFile = "/home/acme/.agent-org/host.json";
    const environment = { ...process.env, ATOMAUT_HOST: hostFile };
    const board = shippedUnitText("acme-board-report.service", { host, units: ACME_UNITS, env: environment }) ?? "";
    assert.match(board, new RegExp(String.raw`^Environment=ATOMAUT_PROJECT=${settings}/\.agent-org/project\.json$`, "m"), "the dispatcher reads the declaration in the settings folder");
    assert.match(board, /^Environment=GH_REPO=acme\/widgets$/m, "and the repository it names from there");
    const tick = shippedUnitText("acme-work-tick.service", { host, units: ACME_UNITS, env: environment }) ?? "";
    assert.equal(tick.match(/^Environment=ATOMAUT_HOST=.*$/gm)?.join("\n"), `Environment=ATOMAUT_HOST=${hostFile}`,
      "the units name the host file the installer read, never one in the repository, which holds none");
  });
});

test("#2793: the tool update the rendered ExecStartPre names EXISTS, at the path it names relative to the tool's `src/`", () => {
  const script = /node --import=\.\/src\/lib\/crash-exit\.ts (src\/update-tool\.ts)$/.exec(TOOL_UPDATE_EXEC)?.[1];
  assert.equal(script, "src/update-tool.ts", "POSITIVE CONTROL: the command names a script, so the existence check below is of something");
  assert.ok(existsSync(join(SHIPPED_DIR, "..", script ?? "")), "the monorepo keeps the tool's `src/` at packages/agent-org/src");
});

test("#2793: a template edited out from under the tool form REFUSES, and never installs a unit still in the old form", () => {
  const template = readFileSync(join(SHIPPED_DIR, "work-tick.service.in"), "utf8");
  const parsedHost = parse(acmeHost());
  const rendered = renderTemplate(template, templateValues(parsedHost, ACME_UNITS), "work-tick");
  assert.match(workTickToolForm(rendered, "/srv/acme/tools/agent-org", []), /^WorkingDirectory=\/srv\/acme\/tools\/agent-org$/m,
    "POSITIVE CONTROL: the intact text is transformed");
  const noStart = rendered.replace(/^ExecStart=.*$/m, "");
  assert.equal(refusal(() => workTickToolForm(noStart, "/srv/acme/tools/agent-org", [])).name, "HostConfigRefusal", "an anchor that matches nothing");
  const twoPre = rendered.replace(/^ExecStartPre=.*$/m, (line) => `${line}\n${line}`);
  assert.equal(refusal(() => workTickToolForm(twoPre, "/srv/acme/tools/agent-org", [])).name, "HostConfigRefusal", "an anchor that matches twice");
});

test("#2793: a project whose declaration cannot be read, or holds a bad beforeTick, refuses the render", () => {
  withProjects((directories) => {
    writeFileSync(join(directories.gadgets, ".agent-org/project.json"), JSON.stringify({ schema: 1, beforeTick: "npm run x | tee y" }));
    assert.equal((refusal(() => workTickOf(hostAt(directories, { tool: directories.tool }))) as any).field, "beforeTick");
    rmSync(join(directories.gadgets, ".agent-org/project.json"));
    assert.equal((refusal(() => workTickOf(hostAt(directories, { tool: directories.tool }))) as any).field, "(file)",
      "an unreadable declaration is a refusal, not a skipped project whose checkout would go stale unseen");
  });
});

test("#3464: a tool command in a beforeTick is for the host's PRIMARY project only, since the tool resolves its project from the host, not from where it runs", () => {
  withProjects((directories) => {
    writeFileSync(join(directories.widgets, ".agent-org/project.json"), JSON.stringify({ schema: 1, beforeTick: "atomaut primary:update" }));
    assert.match(workTickOf(hostAt(directories, { tool: directories.tool })), new RegExp(String.raw`^ExecStartPre=-/usr/bin/env -C ${directories.widgets} %h/\.local/bin/node ${directories.tool}/src/update-primary\.ts$`, "m"),
      "POSITIVE CONTROL: the primary (widgets) may declare one, and it renders");
    writeFileSync(join(directories.gadgets, ".agent-org/project.json"), JSON.stringify({ schema: 1, beforeTick: "atomaut primary:update" }));
    assert.equal((refusal(() => workTickOf(hostAt(directories, { tool: directories.tool }))) as any).field, "beforeTick", "a second project would have the PRIMARY moved instead of itself");
    writeFileSync(join(directories.gadgets, ".agent-org/project.json"), JSON.stringify({ schema: 1, beforeTick: "atomaut\tprimary:update" }));
    assert.equal((refusal(() => workTickOf(hostAt(directories, { tool: directories.tool }))) as any).field, "beforeTick",
      "a TAB between the words is the same command, so the foreign project is refused for it too and not let through as 'the project's own'");
  });
});

/** The services the tool ships and a11ign installs (the work-tick, the worktree prune, the board report, the dormant shadow window). */
const TOOL_SERVICES = ["work-tick", "worktree-prune", "board-report", "shadow-window"] as const;
const serviceOf = (host: ReturnType<typeof parse>, name: string) => shippedUnitText(`acme-${name}.service`, { host, units: ACME_UNITS }) ?? "";
const nonComment = (text: string) => text.split("\n").filter((line) => line.trim() !== "" && !line.trimStart().startsWith("#"));

function assertServiceRunsFromTool({ name, dirs, plainHost, toolHost }: { name: string; dirs: ProjectDirectories; plainHost: ReturnType<typeof parse>; toolHost: ReturnType<typeof parse> }) {
  const plain = nonComment(serviceOf(plainHost, name));
  const installed = nonComment(serviceOf(toolHost, name));
  assert.notDeepEqual(installed, plain, `POSITIVE CONTROL: ${name} renders differently under a tool, so the checks below are of the tool form`);
  assert.ok(installed.includes(`WorkingDirectory=${dirs.tool}`), `${name} runs from the tool: ${installed.join(" | ")}`);
  assert.deepEqual(installed.filter((line) => line.includes("packages/agent-org")), [], `${name} names a path inside the monorepo copy`);
  assert.doesNotMatch(serviceOf(toolHost, name), /packages\/agent-org/, `${name}: not even in a comment, because \`systemctl cat\` shows comments and #2974's done-when 1 reads it`);
  assert.ok(installed.includes(`Environment=ATOMAUT_HOST=${dirs.widgets}/.agent-org/host.json`),
    `${name} must say where the host's declaration is: a tool run from its own checkout refuses without it`);
}

test("#2974: with `tool` set, every shipped service runs from the tool's checkout and names no `packages/agent-org` path", () => {
  withProjects((directories) => {
    const plainHost = hostAt(directories, {});
    const toolHost = hostAt(directories, { tool: directories.tool });
    for (const name of TOOL_SERVICES) assertServiceRunsFromTool({ name, dirs: directories, plainHost, toolHost });
    assert.ok(nonComment(serviceOf(plainHost, "work-tick")).some((line) => line.includes("packages/agent-org")),
      "POSITIVE CONTROL: the plain work-tick DOES name the path, so an empty filter above means the tool form removed it");
  });
});

test("#2974: the prune and the board report take their project from the checkout the host names, not from a working directory", () => {
  withProjects((directories) => {
    const toolHost = hostAt(directories, { tool: directories.tool });
    const prune = nonComment(serviceOf(toolHost, "worktree-prune"));
    assert.ok(prune.includes(`ExecStart=%h/.local/bin/node src/prune-worktrees.ts --apply ${directories.widgets}`),
      `the prune is handed the repository it prunes (its cwd is the tool's now): ${prune.join(" | ")}`);
    const report = nonComment(serviceOf(toolHost, "board-report"));
    assert.ok(report.includes("ExecStart=/usr/bin/bash plugins/github/host/board-report-dispatch.sh"));
    assert.ok(report.includes(`Environment=ATOMAUT_PROJECT=${directories.widgets}/.agent-org/project.json`),
      "the dispatcher reads the project's declaration from $ATOMAUT_PROJECT, which its default would otherwise look for in the tool's directory");
    const timer = shippedUnitText("acme-work-tick.timer", { host: toolHost, units: ACME_UNITS });
    assert.equal(timer, shippedUnitText("acme-work-tick.timer", { host: hostAt(directories, {}), units: ACME_UNITS }), "a timer names no path of its own, so the tool form leaves it alone");
  });
});

/**
 * Writes the repository a project's units aim `gh` at, since a tool run from its own checkout would otherwise ask the checkout's repository.
 * @param directory the project checkout whose declaration is written
 * @param repository the repository the declaration names
 */
const declareRepository = (directory: string, repository: unknown) =>
  writeFileSync(join(directory, ".agent-org/project.json"), JSON.stringify({ schema: 1, code: [{ key: "", repo: repository }] }));

test("#2974: every shipped service in tool form says which repository `gh` asks about, and a plain one does not", () => {
  withProjects((directories) => {
    const plainHost = hostAt(directories, {});
    const toolHost = hostAt(directories, { tool: directories.tool });
    for (const name of TOOL_SERVICES) {
      assert.equal(nonComment(serviceOf(toolHost, name)).some((line) => line.startsWith("Environment=GH_REPO=")), false,
        `CONTROL: ${name} for a project whose declaration names no repository gets no line, since there is nothing to aim at`);
    }
    declareRepository(directories.widgets, "acme/widgets");
    for (const name of TOOL_SERVICES) {
      assert.ok(nonComment(serviceOf(toolHost, name)).includes("Environment=GH_REPO=acme/widgets"),
        `${name}: a tool run from its own checkout would otherwise ask the checkout's repository: ${nonComment(serviceOf(toolHost, name)).join(" | ")}`);
      assert.equal(nonComment(serviceOf(plainHost, name)).some((line) => line.startsWith("Environment=GH_REPO=")), false,
        `${name}: a host with no tool runs from the project, where gh already finds it, and its bytes do not change`);
    }
  });
});

test("#2974: a repository that is not owner/name is refused naming the field, because it is written into a unit line", () => {
  withProjects((directories) => {
    for (const bad of ["acme", "acme/widgets extra", "acme/widgets\nExecStartPre=/bin/false", "", 7]) {
      declareRepository(directories.widgets, bad);
      assert.equal((refusal(() => workTickOf(hostAt(directories, { tool: directories.tool }))) as any).field, "code[0].repo", `${JSON.stringify(bad)} must be refused`);
    }
  });
});

test("#2974: a11ign's own declaration puts `GH_REPO=a11ign/a11ign` on all four services it installs from the tool", { skip: SKIP_FIXTURE }, () => {
  const toolHost = { ...homeHostConfig(), projects: [{ id: homeHostConfig().primary, checkout: REPO_ROOT.replace(/\/$/, "") }], tool: "/home/agent/repos/agent-org" } as never;
  for (const name of TOOL_SERVICES) {
    const lines = nonComment(shippedUnitText(`a11ign-${name}.service`, { host: toolHost }) ?? "");
    assert.ok(lines.includes("Environment=GH_REPO=a11ign/a11ign"), `a11ign-${name}.service: ${lines.join(" | ")}`);
  }
});

test("#2974: the gh-identity check still SEES a unit in tool form -- the population does not lose its work-tick", { skip: SKIP_FIXTURE }, () => {
  const toolHost = { ...homeHostConfig(), projects: [{ id: homeHostConfig().primary, checkout: REPO_ROOT.replace(/\/$/, "") }], tool: "/home/agent/repos/agent-org" } as never;
  const spending = unitsSpendingGh({ host: toolHost }).map((u) => u.unit);
  assert.ok(spending.includes("a11ign-work-tick.service"), `the tick is in the population: ${spending.join(", ")}`);
  assert.ok(spending.includes("a11ign-worktree-prune.service"), `and so is the prune: ${spending.join(", ")}`);
  assert.deepEqual(identityDrift({ host: toolHost }), [], "and every one of them still declares whose account it spends");
});

test("#2793: a fixture host's `stateDir` moves every state path the readers derive, and the default's is not among them", () => {
  const host = parse(acmeHost({ stateDir: "/srv/acme/state" }));
  const ledger = stateFilePath(host, "wake-ledger");
  assert.equal(ledger, "/srv/acme/state/wake-ledger");
  const spare = sparePathsFrom(ledger);
  const reviewer = reviewerPathsFrom(ledger);
  const paths = [ledgerPathFrom([`--ledger=${ledger}`]), handoffQueuePath(ledger), keptClaimsPath(ledger), ...Object.values(spare), ...Object.values(reviewer)];
  assert.equal(paths.length, 3 + Object.keys(spare).length + Object.keys(reviewer).length,
    "POSITIVE CONTROL: every path the readers derive is checked -- the count is the three singles plus each spare and reviewer path, derived from the two objects rather than floored");
  assert.ok(Object.keys(spare).length > 0 && Object.keys(reviewer).length > 0, "POSITIVE CONTROL: both derivations name paths, so the count above is not 3 + 0 + 0");
  const defaultState = stateEntryPath("", { host: parse(acmeHost()), env: {} });
  assert.match(defaultState, /\/\.cache\/atomaut$/, "POSITIVE CONTROL: the default IS the tool's state directory, so the exclusion below is against something");
  const outside = paths.filter((path) => !path.startsWith("/srv/acme/state/") || path.startsWith(`${defaultState}/`));
  assert.deepEqual(outside, [], "every reader's path is under the fixture's stateDir, and none is under the default's");
});

test("#2793: a host with no `stateDir` gets a REFUSAL from `stateFilePath`, never a11ign's directory", () => {
  assert.equal((refusal(() => stateFilePath(parse(acmeHost()), "wake-ledger")) as any).field, "stateDir");
  assert.equal((refusal(() => stateFilePath(plainA11ignHost, "wake-ledger")) as any).field, "stateDir", "and the run's own host with its stateDir taken out");
});

/**
 * git in a directory, with every `GIT_*` variable stripped so a leaked one cannot reach a real repository.
 * @param directory the directory git runs in
 */
const gitAt = (directory: string) => (arguments_: string[]) => execFileSync("git", arguments_, { cwd: directory, env: sandboxGitEnvironment(), encoding: "utf8" });

/**
 * An upstream on `main` with one commit and two clones of it (the tool and a project's checkout), each at that commit.
 * @param function_ the test body, given the upstream runner, the commit helper, both clone paths and `gitAt`
 */
function withUpstreamAndClones<T>(function_: UpstreamBody<T>): T {
  return withGitSandbox((sandbox) => {
    const scratchPrefix = join(tmpdir(), "a11y-update-tool-");
    const scratch = realpathSync(mkdtempSync(scratchPrefix));
    try {
      const clones = cloneUpstreamInto(sandbox, scratch);
      return function_(clones);
    } finally {
      rmSync(scratch, { recursive: true, force: true });
    }
  });
}

function cloneUpstreamInto(sandbox: GitSandbox, scratch: string) {
  sandbox.run(["symbolic-ref", "HEAD", "refs/heads/main"]);
  const commit = (name: string) => commitFile(sandbox, name);
  commit("first");
  const tool = join(scratch, "tool");
  const project = join(scratch, "project");
  for (const clone of [tool, project]) execFileSync("git", ["clone", "-q", sandbox.dir, clone], { env: sandboxGitEnvironment(), encoding: "utf8" });
  return { upstream: sandbox.run, commit, tool, project, at: gitAt };
}

function commitFile(sandbox: GitSandbox, name: string) {
  writeFileSync(join(sandbox.dir, "file.txt"), `${name}\n`);
  sandbox.run(["add", "file.txt"]);
  sandbox.commit(name);
  return sandbox.run(["rev-parse", "HEAD"]).trim();
}

test("#2793: `update-tool` REFUSES a tree with a modified tracked file, naming it, and moves nothing", () => {
  withUpstreamAndClones(({ commit, tool, at }) => {
    const first = at(tool)(["rev-parse", "HEAD"]).trim();
    commit("second");
    writeFileSync(join(tool, "file.txt"), "edited by hand\n");
    assert.match(at(tool)(["status", "--porcelain"]), /file\.txt/, "POSITIVE CONTROL: the fixture is dirty BEFORE it is refused");
    assert.throws(() => updateTool(tool, { run: at(tool) }), /uncommitted changes[\s\S]*file\.txt/);
    assert.equal(at(tool)(["rev-parse", "HEAD"]).trim(), first, "HEAD did not move");
    assert.equal(readFileSync(join(tool, "file.txt"), "utf8"), "edited by hand\n", "and the edit was neither stashed nor reset");
  });
});

test("#2793: `update-tool` REFUSES a linked worktree, which detaching would take off its branch", () => {
  withUpstreamAndClones(({ tool, at }) => {
    const linked = `${tool}-linked`;
    at(tool)(["worktree", "add", "-q", "-b", "elsewhere", linked]);
    assert.throws(() => updateTool(linked, { run: at(linked) }), /not a primary checkout/);
    assert.equal(at(linked)(["rev-parse", "--abbrev-ref", "HEAD"]).trim(), "elsewhere", "the worktree is still on its branch");
    rmSync(linked, { recursive: true, force: true });
  });
});
