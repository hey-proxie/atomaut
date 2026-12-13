import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { projectCauseDeclarations } from "./cause-declaration.ts";
import { HostConfigRefusal, parseHostConfig, primarySettingsOf, settingsOf } from "./host-config.ts";
import { sandboxGitEnv } from "./lib/git-env.ts";
import { isSettingsPath, settingsRootOf } from "./lib/settings-root.ts";
import { readMessagingConfig } from "./messaging/config.ts";
import { trackerRepo } from "./messaging/state.ts";
import { readTeamAccess } from "./org-health/sweep-readings.ts";
import { ProjectDeclarationRefusal, oneFolder, projectPath, resolveHomeCheckout, resolveHomeProject, settingsFileFromCheckout } from "./project-config.ts";
import { homeRolesDir, roleBriefPath } from "./project-roles.ts";
import { updatePrimary } from "./update-primary.ts";

const made: string[] = [];
test.after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});
const scratch = (name: string): string => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), `hey-2-${name}-`)));
  made.push(dir);
  return dir;
};
const write = (path: string, text: string) => {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
};

/**
 * HEY-2: a project's settings kept on the person's machine, apart from the repository they point into. This builds a settings folder holding
 * `.agent-org/project.json` (the fixture's fields and `declaration`'s), a checkout, and the host file naming both, as atomaut's is kept:
 * `~/.agent-org/projects/atomaut` and `~/repos/atomaut`. A path under `.agent-org/` is read in the settings folder; every other relative path
 * names a file of the repository and is read in the checkout. A host that names no `settings` keeps one folder, as every host did before.
 */
function apart(declaration: Record<string, unknown> = {}) {
  const settings = scratch("settings");
  const checkout = scratch("checkout");
  const host = join(scratch("host"), "host.json");
  write(join(settings, ".agent-org/project.json"), JSON.stringify({ schema: 1, tracker: [{ key: "", repo: "acme/widgets", board: { owner: "acme", number: 1 } }],
    code: [{ key: "", repo: "acme/widgets" }], roles: { dir: ".agent-org/roles" }, ...declaration }));
  write(host, JSON.stringify({ schema: 1, primary: "widgets", projects: [{ id: "widgets", checkout, settings }] }));
  return { settings, checkout, host, env: { AGENT_ORG_HOST: host } };
}

test("HEY-2: a host file that names `settings` resolves the project's two folders apart; one that does not keeps them one folder, as before", () => {
  const fixture = apart();
  assert.deepEqual(resolveHomeProject({ env: fixture.env }), { checkout: fixture.checkout, settings: fixture.settings });
  assert.equal(resolveHomeCheckout({ env: fixture.env }), fixture.checkout, "the checkout is the repository, never the settings folder");

  const together = scratch("together");
  const host = join(scratch("host"), "host.json");
  write(host, JSON.stringify({ schema: 1, primary: "widgets", projects: [{ id: "widgets", checkout: together }] }));
  assert.deepEqual(resolveHomeProject({ env: { AGENT_ORG_HOST: host } }), { checkout: together, settings: together }, "CONTROL: no `settings` is one folder");
});

test("HEY-2: a `settings` that is not an absolute path is REFUSED naming the field, never resolved against where the tool runs", () => {
  const hostNaming = (settings: unknown) => {
    const host = join(scratch("host"), "host.json");
    write(host, JSON.stringify({ schema: 1, primary: "widgets", projects: [{ id: "widgets", checkout: scratch("checkout"), settings }] }));
    return host;
  };
  for (const [what, settings] of [["relative", "projects/widgets"], ["a number", 3]] as const) {
    const host = hostNaming(settings);
    assert.throws(() => resolveHomeProject({ env: { AGENT_ORG_HOST: host } }), (error: unknown) => {
      assert.ok(error instanceof ProjectDeclarationRefusal, what);
      assert.match(error.field, /settings$/, `${what}: the refusal names \`settings\``);
      return true;
    });
  }
});

test("HEY-2: the host file's reader keeps a declared `settings`, refuses a relative one by field name, and parses a host that names none BYTE FOR BYTE as before", () => {
  const base = { schema: 1, home: "/srv/acme", binDir: "/srv/acme/bin", primary: "widgets",
    gh: { workers: "/srv/acme/workers", leads: "/srv/acme/leads", leadsHeader: [], leadsWorkspaces: [] } };
  const declared = parseHostConfig(JSON.stringify({ ...base, projects: [{ id: "widgets", checkout: "/srv/acme/repos/widgets", settings: "/srv/acme/.agent-org/projects/widgets" }] }), "host.json");
  assert.deepEqual(declared.projects, [{ id: "widgets", checkout: "/srv/acme/repos/widgets", settings: "/srv/acme/.agent-org/projects/widgets" }]);
  assert.equal(settingsOf(declared.projects[0]), "/srv/acme/.agent-org/projects/widgets");
  const none = parseHostConfig(JSON.stringify({ ...base, projects: [{ id: "widgets", checkout: "/srv/acme/repos/widgets" }] }), "host.json");
  assert.deepEqual(none.projects, [{ id: "widgets", checkout: "/srv/acme/repos/widgets" }], "no `settings` key is added to a host that declares none");
  assert.equal(settingsOf(none.projects[0]), "/srv/acme/repos/widgets", "and its settings are its checkout");
  assert.throws(() => parseHostConfig(JSON.stringify({ ...base, projects: [{ id: "widgets", checkout: "/srv/acme/repos/widgets", settings: "widgets" }] }), "host.json"),
    (error: unknown) => error instanceof HostConfigRefusal && error.field === "projects[0].settings");  assert.equal(primarySettingsOf(declared), "/srv/acme/.agent-org/projects/widgets", "the primary project's settings root");
  assert.equal(primarySettingsOf(none), "/srv/acme/repos/widgets", "CONTROL: its checkout when it names none");
  const withTool = (settings: string) => JSON.stringify({ ...base, tool: "/srv/acme/tools/agent-org", projects: [{ id: "widgets", checkout: "/srv/acme/repos/widgets", settings }] });
  assert.equal(parseHostConfig(withTool("/srv/acme/settings/widgets"), "host.json").projects[0].settings, "/srv/acme/settings/widgets", "POSITIVE CONTROL: a unit-safe settings with a tool");
  assert.throws(() => parseHostConfig(withTool("/srv/acme/my settings/widgets"), "host.json"),
    (error: unknown) => error instanceof HostConfigRefusal && error.field === "projects[0].settings",
    "a settings root is written into unit lines once `tool` is set, so a space in it is refused as one in `checkout` is");
});

test("HEY-2: a path under `.agent-org/` is a settings file, read in the settings folder; any other relative path is the repository's, read in the checkout", () => {
  const project = { checkout: "/home/ai/repos/atomaut", settings: "/home/ai/.agent-org/projects/atomaut" };
  assert.equal(projectPath(".agent-org/roles/engineer.md", project), "/home/ai/.agent-org/projects/atomaut/.agent-org/roles/engineer.md");
  assert.equal(projectPath("./.agent-org/lane-ownership.json", project), "/home/ai/.agent-org/projects/atomaut/.agent-org/lane-ownership.json");
  assert.equal(projectPath("docs/lane-ownership.json", project), "/home/ai/repos/atomaut/docs/lane-ownership.json", "a11ign's lane file stays a file of its repository");
  assert.equal(projectPath("docs/.agent-org/x.json", project), "/home/ai/repos/atomaut/docs/.agent-org/x.json", "only the FIRST part decides");
  assert.equal(projectPath("/etc/x.json", project), "/etc/x.json", "an absolute path is itself");
  assert.equal(isSettingsPath(".agent-org"), true);
  assert.equal(isSettingsPath(".agent-orgs/x"), false);

  assert.equal(settingsFileFromCheckout(".agent-org/roles/ceo.md", project), "/home/ai/.agent-org/projects/atomaut/.agent-org/roles/ceo.md",
    "a seat started in the checkout is sent to the settings folder by an absolute path, since no checkout holds it");
  assert.equal(settingsFileFromCheckout("roles/ceo.md", project), "/home/ai/.agent-org/projects/atomaut/roles/ceo.md", "a brief is a settings file wherever `roles.dir` puts it");
  assert.equal(settingsFileFromCheckout("/etc/brief.md", project), "/etc/brief.md", "an absolute brief is itself");
  assert.equal(settingsFileFromCheckout(".agent-org/roles/ceo.md", oneFolder("/srv/widgets")), ".agent-org/roles/ceo.md", "CONTROL: one folder keeps the relative path it always named");
});

test("HEY-2: the role briefs are found under the settings folder, which the checkout does not hold", () => {
  const fixture = apart();
  write(join(fixture.settings, ".agent-org/roles/engineer.md"), "the engineer's brief\n");
  assert.equal(homeRolesDir(fixture.settings), ".agent-org/roles");
  assert.equal(roleBriefPath("engineer.md", fixture.settings).absolute, join(fixture.settings, ".agent-org/roles/engineer.md"));
  assert.throws(() => roleBriefPath("engineer.md", fixture.checkout), ProjectDeclarationRefusal, "CONTROL: the checkout holds no declaration and no roles");
});

test("HEY-2: a messaging reader handed the CHECKOUT (the working directory, `--root=`, `HOME_CHECKOUT`) reads the declaration in the settings folder the host file names for it", () => {
  const fixture = apart({ messaging: { provider: "telegram", tokenFile: "~/.config/agent-org/token", chairmanFile: "~/.config/agent-org/chairman", milestones: "docs/milestones.json" } });
  assert.equal(settingsRootOf(fixture.checkout, { env: fixture.env }), fixture.settings);
  assert.equal(settingsRootOf(scratch("other"), { env: fixture.env }).startsWith(fixture.settings), false, "CONTROL: another checkout is not this project's");
  assert.equal(settingsRootOf(fixture.checkout, { env: {} }), fixture.checkout, "CONTROL: no host file, one folder");
  assert.equal(settingsRootOf(fixture.checkout, { env: { AGENT_ORG_HOST: join(fixture.checkout, "absent.json") } }), fixture.checkout, "an unreadable host file moves nothing");

  const config = readMessagingConfig(fixture.checkout, { home: "/home/x", env: fixture.env });
  assert.equal(config.enabled, true, "the settings folder's `messaging` key is read, though the checkout holds no declaration");
  assert.equal(config.enabled && config.milestones, join(fixture.checkout, "docs/milestones.json"), "a milestones file of the repository is read in the checkout");
  assert.throws(() => readMessagingConfig(fixture.checkout, { home: "/home/x", env: {} }), /declaration cannot be read/, "CONTROL: without the host file the checkout has none");

  const inSettings = apart({ messaging: { provider: "telegram", tokenFile: "~/.config/agent-org/t", chairmanFile: "~/.config/agent-org/c", milestones: ".agent-org/milestones.json" } });
  const settingsConfig = readMessagingConfig(inSettings.checkout, { home: "/home/x", env: inSettings.env });
  assert.equal(settingsConfig.enabled && settingsConfig.milestones, join(inSettings.settings, ".agent-org/milestones.json"), "one under `.agent-org/` is read in the settings folder");
});

/** Runs `read` with `$AGENT_ORG_HOST` naming `host`, and puts the variable back as it was (`before`) whatever `read` does. */
function underHost<T>(host: string, read: () => T, before = process.env.AGENT_ORG_HOST): T {
  try {
    process.env.AGENT_ORG_HOST = host;
    return read();
  } finally {
    if (before === undefined) delete process.env.AGENT_ORG_HOST;
    else process.env.AGENT_ORG_HOST = before;
  }
}

test("HEY-2: the messaging leaf `trackerRepo`, handed a checkout, reads the declaration under the settings folder (`declaredCodeRepos`: messaging/sources/releases.test.ts)", () => {
  const fixture = apart();
  assert.equal(underHost(fixture.host, () => trackerRepo(fixture.checkout)), "acme/widgets");
});

test("HEY-2: the project's cause plugin is its CODE and is read in the checkout's `.agent-org/`, while the declaration that names it is read in the settings folder", () => {
  const fixture = apart({ causes: { module: "plugins/causes.cjs" } });
  write(join(fixture.checkout, ".agent-org/plugins/causes.cjs"), "module.exports = { causeDeclarations: [{ from: 'the checkout' }] };\n");
  assert.deepEqual(projectCauseDeclarations({ checkout: fixture.checkout, settings: fixture.settings }), [{ from: "the checkout" }]);
  const together = scratch("together");
  write(join(together, ".agent-org/project.json"), JSON.stringify({ causes: { module: "plugins/causes.cjs" } }));
  write(join(together, ".agent-org/plugins/causes.cjs"), "module.exports = { causeDeclarations: [{ from: 'one folder' }] };\n");
  assert.deepEqual(projectCauseDeclarations(together), [{ from: "one folder" }], "CONTROL: one folder reads both there, as before");
});

test("HEY-2: the team-access reading takes `teamAccess` from the settings folder's declaration and the file it names from the checkout", () => {
  const fixture = apart({ teamAccess: { declaration: "docs/repository-access.json" } });
  write(join(fixture.checkout, "docs/repository-access.json"), JSON.stringify({ teams: { bots: { layer: "write" } }, repositories: { "acme/widgets": {} } }));
  const run = (args: string[]) => (args.some((arg) => arg.includes("teams/bots/repos")) ? JSON.stringify([{ full_name: "acme/widgets", role_name: "write" }]) : "[]");
  const fact = readTeamAccess(run, { root: fixture.checkout, settings: fixture.settings });
  assert.ok(fact !== undefined && "teams" in fact, `the declaration was read: ${JSON.stringify(fact)}`);
  assert.equal(fact.teams[0].team, "bots");
  const control = readTeamAccess(run, { root: fixture.checkout, settings: fixture.checkout });
  assert.ok(control !== undefined && "unreadable" in control, "CONTROL: the checkout holds no declaration, so reading it there is a stated unknown");
});

/** A clone with an `origin` that is one commit ahead, as the project's checkout is after a merge; and a settings folder that is a git repository with NO remote. */
function checkoutBehindOrigin() {
  const git = (cwd: string, args: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.invalid", ...args], { cwd, env: sandboxGitEnv(), encoding: "utf8" }).trim();
  const origin = scratch("origin");
  git(origin, ["init", "-q", "-b", "main"]);
  git(origin, ["commit", "-q", "--allow-empty", "-m", "first"]);
  const checkout = join(scratch("clone"), "widgets");
  git(dirname(checkout), ["clone", "-q", origin, checkout]);
  git(origin, ["commit", "-q", "--allow-empty", "-m", "merged since"]);
  const settings = scratch("settings");
  git(settings, ["init", "-q", "-b", "main"]);
  git(settings, ["commit", "-q", "--allow-empty", "-m", "settings"]);
  return { git, origin, checkout, settings };
}

test("HEY-2 DONE-WHEN 3: `primary:update` moves the CHECKOUT to origin/main, and a settings folder with no remote is not what it fetches", () => {
  const { git, origin, checkout, settings } = checkoutBehindOrigin();
  const host = join(scratch("host"), "host.json");
  write(host, JSON.stringify({ schema: 1, primary: "widgets", projects: [{ id: "widgets", checkout, settings }] }));
  const root = resolveHomeProject({ env: { AGENT_ORG_HOST: host } }).checkout;
  const built: string[] = [];
  const sha = updatePrimary(root, undefined, (at, argv) => { built.push(`${at} ${argv.join(" ")}`); }, () => []);
  assert.equal(sha, git(origin, ["rev-parse", "HEAD"]), "the checkout is at origin/main's newest commit");
  assert.equal(git(checkout, ["rev-parse", "HEAD"]), sha);
  assert.throws(() => updatePrimary(settings, undefined, () => {}, () => []), /origin/, "CONTROL: the settings folder, which has no remote, is what would have failed");
});

const TOOL_SRC = dirname(fileURLToPath(import.meta.url));
const FIXTURE_PROJECT = join(TOOL_SRC, "packaging/fixtures/project-tree");

/** What a fresh process, started with `AGENT_ORG_HOST` naming `host`, resolves: its two folders, the declaration, the lanes, `primary:update`'s checkout and the role briefs. */
function resolvedByProcess(host: string) {
  const script = `const config = await import(${JSON.stringify(join(TOOL_SRC, "project-config.ts"))});
    const { loadLanes } = await import(${JSON.stringify(join(TOOL_SRC, "lane-ownership.ts"))});
    const { PRIMARY_CHECKOUT } = await import(${JSON.stringify(join(TOOL_SRC, "update-primary.ts"))});
    const { roleBriefPath } = await import(${JSON.stringify(join(TOOL_SRC, "project-roles.ts"))});
    console.log(JSON.stringify({ checkout: config.HOME_CHECKOUT, settings: config.HOME_SETTINGS, repo: config.homeProjectDeclaration().repo,
      lanes: loadLanes()?.lanes.length ?? null, primaryUpdate: PRIMARY_CHECKOUT, engineerBrief: roleBriefPath("engineer.md").absolute }));`;
  return JSON.parse(execFileSync(process.execPath, ["--input-type=module", "-e", script], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, AGENT_ORG_HOST: host } }));
}

test("HEY-2 END TO END: the fixture project split into a settings folder and a checkout, as atomaut's is, runs in a fresh process: settings from one folder, repository files and git from the other", () => {
  const settings = scratch("e2e-settings");
  const checkout = scratch("e2e-checkout");
  cpSync(FIXTURE_PROJECT, checkout, { recursive: true });
  renameSync(join(checkout, ".agent-org"), join(settings, ".agent-org"));
  rmSync(join(settings, ".agent-org/host.json"));
  execFileSync("git", ["init", "-q"], { cwd: checkout, env: sandboxGitEnv() });
  const fixtureHost = JSON.parse(readFileSync(join(FIXTURE_PROJECT, ".agent-org/host.json"), "utf8"));
  const host = join(scratch("e2e-host"), "host.json");
  write(host, JSON.stringify({ ...fixtureHost, projects: [{ id: fixtureHost.primary, checkout, settings }] }));

  const resolved = resolvedByProcess(host);

  assert.deepEqual({ ...resolved, lanes: resolved.lanes > 0 }, { checkout, settings, repo: "a11ign/a11ign", lanes: true, primaryUpdate: checkout,
    engineerBrief: join(settings, ".agent-org/roles/engineer.md") }, "the declaration and roles from the settings folder, `docs/lane-ownership.json` and `primary:update` in the checkout");
  const together = join(scratch("e2e-together"), "host.json");
  write(together, JSON.stringify({ ...fixtureHost, projects: [{ id: fixtureHost.primary, checkout }] }));
  assert.throws(() => resolvedByProcess(together), /\.agent-org\/project\.json/, "CONTROL: the same host with no `settings` looks for the declaration in the checkout, which holds none");
});
