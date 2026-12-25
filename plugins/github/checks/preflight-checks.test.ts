// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- `gh` and the minter are stand-ins handed to the plugin; nothing is spawned and nothing reaches the network
/**
 * The declaration and the host file are written into a temporary folder.
 *
 * HEY-8: a project board the declaration names and GitHub does not hold is created and its number written into `project.json`; an App the host declares and a code repository's owner has not installed is said,
 * with the page to install it on.
 */
import { test } from "node:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { repairAll } from "../../../src/install/doctor/doctor-repair.ts";
import { temporaryDirectory } from "../../../src/lib/temporary-fixture.ts";
import { fakePluginDependencies } from "../../../src/plugins/fakes/dependencies.ts";
import { fakePluginRepairs } from "../../../src/plugins/fakes/repairs.ts";
import type { PluginDependencies } from "../../../src/plugins/manifest.ts";
import { parseProjectDeclaration } from "../../../src/project/project-config.ts";
import { editProjectDeclaration } from "../../../src/ticket-mode/settings-view/settings-edit.ts";
import { preflightChecks } from "./preflight-checks.ts";
import type { RecordedCall, World } from "./preflight-checks.types.ts";
import type { PluginRepairs, ExecResult, ExecOptions } from "../../../src/plugins/manifest.types.ts";
import assert from "node:assert/strict";

const done = (stdout: unknown): ExecResult => ({ status: 0, stdout: typeof stdout === "string" ? stdout : JSON.stringify(stdout), stderr: "" });
const refused = (stderr: string): ExecResult => ({ status: 1, stdout: "", stderr });
const refusedExec = async (): Promise<ExecResult> => refused("app token: key: /keys/scheduler.pem cannot be read\n");

const SCHEDULER_APP = { identity: { scheduler: { mode: "github-apps", appId: "1", keyPath: "/keys/scheduler.pem" } } };
test("a board GitHub holds passes, and a host whose declaration is not read has no row", async () => {
  const world = github({ owners: { acme: { kind: "Organization", projects: [{ number: 1, title: "app" }] } } });
  const at = project([entry("", "acme/app", "acme#1")]);
  assert.deepEqual(await preflightChecks({}, dependenciesOf(world, at)), [{ name: "project board acme#1", ok: true, detail: "acme has it", fix: null }]);
  assert.deepEqual(await preflightChecks({}, fakePluginDependencies({ execAsync: world.execAsync })), []);
  assert.deepEqual(await preflightChecks({}, dependenciesOf(world, at, { declaredProject: async () => null })), []);
});

test("an absent board fails, and its repair creates it with createProjectV2 and writes GitHub's number into project.json, changing nothing else", async () => {
  const world = github({ owners: { acme: { kind: "Organization", projects: [{ number: 4, title: "something else" }] } } });
  const at = project([entry("", "acme/app", "acme#1")]);
  const rows = await preflightChecks({}, dependenciesOf(world, at));
  assert.deepEqual(rows.map(({ name, ok }) => [name, ok]), [["project board acme#1", false]]);
  assert.equal(rows[0].repair !== undefined && "creates" in rows[0].repair ? rows[0].repair.creates : null, 'a project board "app" for acme');
  const lines = await repaired(rows);
  assert.match(lines[0], /^repaired project board acme#1: created the project board acme#5 "app"; wrote board\.number 5 in project\.json/);
  assert.deepEqual(world.created, ["acme#5 app"]);
  assert.equal(at.read(), at.text.replace('"number":1}', '"number":5}'), "one number changed, and the file's layout is kept");
  assert.equal(readFileSync(`${at.projectPath}.bak`, "utf8"), at.text);
  const rowsAfter = await preflightChecks({}, dependenciesOf(world, at));
  assert.deepEqual(rowsAfter.map(({ name, ok }) => [name, ok]), [["project board acme#5", true]]);
});

test("two absent boards of one owner are two repairs, each with a board of its own, though GitHub numbers the first as the second is declared", async () => {
  const world = github({ owners: { acme: { kind: "Organization", projects: [] } } });
  const at = project([entry("", "acme/app", "acme#2"), entry("tool", "acme/tool", "acme#1")]);
  await repaired(await preflightChecks({}, dependenciesOf(world, at)));
  assert.deepEqual(world.created, ["acme#1 app", "acme#2 tool"]);
  assert.deepEqual(JSON.parse(at.read()).tracker.map((one: ReturnType<typeof entry>) => one.board.number), [1, 2]);
});

test("a board created under the number another entry declares does not become that entry's: the two numbers change places, and it is still to be made", async () => {
  const world = github({ owners: { acme: { kind: "Organization", projects: [] } } });
  const at = project([entry("", "acme/app", "acme#2"), entry("tool", "acme/tool", "acme#1")]);
  const [app] = await preflightChecks({}, dependenciesOf(world, at));
  const [byNumber] = await repaired([app]);
  assert.match(byNumber, /an entry that declared acme#1 now declares #2/);
  assert.deepEqual(world.created, ["acme#1 app"]);
  const rowsAfter = await preflightChecks({}, dependenciesOf(world, at));
  assert.deepEqual(rowsAfter.map(({ name, ok }) => [name, ok]), [["project board acme#1", true], ["project board acme#2", false]]);
});

test("two entries that declare one board have one row, and both get the number", async () => {
  const world = github({ owners: { acme: { kind: "Organization", projects: [] } } });
  const at = project([entry("", "acme/app", "acme#9"), entry("tool", "acme/tool", "acme#9")]);
  const rows = await preflightChecks({}, dependenciesOf(world, at));
  assert.equal(rows.length, 1);
  await repaired(rows);
  assert.deepEqual(JSON.parse(at.read()).tracker.map((one: ReturnType<typeof entry>) => one.board.number), [1, 1]);
});

test("a board the owner already has by the repository's name is taken, not made twice, unless it is closed or another entry's", async () => {
  const held = [{ number: 3, title: "app", closed: true }, { number: 5, title: "app" }, { number: 6, title: "app" }];
  const world = github({ owners: { acme: { kind: "Organization", projects: held } } });
  const at = project([entry("", "acme/app", "acme#1"), entry("tool", "acme/app", "acme#5")]);
  const lines = await repaired(await preflightChecks({}, dependenciesOf(world, at)));
  assert.match(lines[0], /acme has the project board "app" already, #6; wrote board\.number 6/);
  assert.deepEqual(world.created, []);
});

test("a declaration that since the row was read names another owner, or a board the owner has, creates nothing", async () => {
  const world = github({ owners: { acme: { kind: "Organization", projects: [{ number: 8, title: "kept" }] } } });
  const at = project([entry("", "acme/app", "acme#1")]);
  const rows = await preflightChecks({}, dependenciesOf(world, at));
  writeFileSync(at.projectPath, at.text.replace('"number":1}', '"number":8}'));
  const [byNumber] = await repaired(rows);
  assert.match(byNumber, /acme has #8, which project\.json declares by now/);
  writeFileSync(at.projectPath, at.text.replace('"owner":"acme"', '"owner":"other"'));
  const [byOwner] = await repaired(rows);
  assert.match(byOwner, /project\.json changed since the row was read, so nothing was created/);
  assert.deepEqual(world.created, []);
});

test("a board that was made but whose number cannot be written is named, so a person writes it", async () => {
  const world = github({ owners: { acme: { kind: "Organization", projects: [] } } });
  const at = project([entry("", "acme/app", "acme#7")]);
  const repairs: PluginRepairs = { ...at.repairs, editProjectFile: async () => { throw new Error("EACCES: project.json"); } };
  const lines = await repaired(await preflightChecks({}, dependenciesOf(world, at, { repairs })));
  assert.equal(lines[0], "could not repair project board acme#7: the board is acme#1, but project.json could not be written (EACCES: project.json): set its tracker board.number to 1");
});

test("a declaration that changes while the board is being made is not said to hold its number", async () => {
  const world = github({ owners: { acme: { kind: "Organization", projects: [] } } });
  const at = project([entry("", "acme/app", "acme#7"), entry("tool", "acme/tool", "acme#1")]);
  const changed = at.text.replace('"number":7}', '"number":9}');
  const repairs: PluginRepairs = { ...at.repairs, editProjectFile: async (edits) => {
    writeFileSync(at.projectPath, changed);
    return at.repairs.editProjectFile(edits);
  } };
  const [app] = await preflightChecks({}, dependenciesOf(world, at, { repairs }));
  const [line] = await repaired([app]);
  assert.equal(line, 'repaired project board acme#7: created the project board acme#1 "app"; project.json changed meanwhile, so it was not written: set its tracker board.number to 1');
  assert.equal(at.read(), changed, "no other entry's number is moved either");
});

test("an organisation's board is read and created with a token of the scheduler App's installation there, and a person's with the gh account", async () => {
  const world = github({ owners: { acme: { kind: "Organization", projects: [] }, casey: { kind: "User", projects: [] } }, apps: { acme: "write" } });
  const at = project([entry("", "acme/app", "acme#1"), entry("own", "casey/own", "casey#1")]);
  await repaired(await preflightChecks({ ...SCHEDULER_APP, gh: { workers: "/w" } }, dependenciesOf(world, at)));
  assert.deepEqual(world.created.toSorted((one, other) => Number(one > other) - Number(one < other)), ["acme#1 app", "casey#1 own"]);
  const mint = world.calls.find(({ said }) => said === "node scheduler")!;
  assert.equal(mint.env.A11Y_APP_INSTALLATION_ID, "7", "the installation on that organisation, not the one the host file names");
  const creations = world.calls.filter(({ said }) => said === "gh mutation").map(({ env }) => env).toSorted((one, other) => Number("GH_TOKEN" in one) - Number("GH_TOKEN" in other));
  assert.deepEqual(creations, [{ A11Y_APP_ROLES: "", GH_CONFIG_DIR: "/w/gh" }, { GH_CONFIG_DIR: "/w/gh", GH_TOKEN: "ghs_scheduler" }],
    "the account's call is kept from the routing wrapper's App, and the App's call names the folder the wrapper refuses a call without");
});

test("a permission GitHub refuses is a person's to grant: no board is offered, since a missing permission is not a missing board", async () => {
  const world = github({ owners: { acme: { kind: "Organization", projects: [] } }, refuse: "read" });
  const at = project([entry("", "acme/app", "acme#1")]);
  const [row] = await preflightChecks({}, dependenciesOf(world, at));
  assert.deepEqual([row.ok, row.repair?.item], [false, "access"]);
  assert.match(row.fix!, /gh auth refresh -s project/);
});

test("a scheduler App with no permission, or a read-only one over an absent board, is the grant of Projects read and write; one not installed is the install page", async () => {
  const at = project([entry("", "acme/app", "acme#1")]);
  const rowOf = async (apps: Record<string, string | null>) => {
    const [row] = await preflightChecks(SCHEDULER_APP, dependenciesOf(github({ owners: { acme: { kind: "Organization", projects: [] } }, apps }), at));
    return row;
  };
  const grant = [false, "access", "grant the scheduler App Projects: read and write on acme, then run `atomaut doctor --fix`"];
  for (const level of [null, "read"]) {
    const row = await rowOf({ acme: level });
    assert.deepEqual([row.ok, row.repair?.item, row.fix], grant, `level ${level}`);
  }
  const installRow = await rowOf({});
  assert.equal(installRow.fix, "install atom-bot on acme: https://github.com/apps/atom-bot/installations/new");
  assert.deepEqual(await repaired([await rowOf({})]), ["left for a person (access): project board acme#1: install atom-bot on acme: https://github.com/apps/atom-bot/installations/new"]);
});

test("a creation GitHub refuses says the grant that mends it", async () => {
  const world = github({ owners: { acme: { kind: "Organization", projects: [] } }, apps: { acme: "write" }, refuse: "create" });
  const at = project([entry("", "acme/app", "acme#1")]);
  const lines = await repaired(await preflightChecks(SCHEDULER_APP, dependenciesOf(world, at)));
  assert.match(lines[0], /^could not repair project board acme#1: GitHub refused .*: grant the scheduler App Projects: read and write on acme/);
});

test("a read that fails for any other reason leaves the board unknown, with nothing to create", async () => {
  const world = github({ owners: {} });
  const at = project([entry("", "acme/app", "acme#1")]);
  const [row] = await preflightChecks({}, dependenciesOf(world, at));
  assert.deepEqual([row.ok, row.repair, row.detail], [false, undefined, "whether acme has it is unknown: GitHub has no organisation or user named acme"]);
});

test("each declared App is checked on each code repository's owner: installed passes, and a repository it is not on fails with the install page", async () => {
  const world = github({ owners: {}, uninstalled: ["other/site"] });
  const code = [{ key: "", repo: "acme/app" }, { key: "site", repo: "other/site" }, { key: "lab", repo: "acme/lab" }];
  const at = project([entry("", "acme/app", "acme#1")], code);
  const identity = { identity: { reviewer: { mode: "github-apps", appId: "2", keyPath: "/keys/reviewer.pem", slug: "atom-reviewer" } } };
  const allRows = await preflightChecks(identity, dependenciesOf(world, at));
  const rows = allRows.filter(({ name }) => name.startsWith("app "));
  assert.deepEqual(rows, [
    { name: "app reviewer on acme", ok: true, detail: "atom-reviewer is installed on acme/app, acme/lab", fix: null },
    { name: "app reviewer on other", ok: false, detail: "the reviewer App atom-reviewer is not installed, or is suspended, on other/site",
      fix: "install atom-reviewer on other: https://github.com/apps/atom-reviewer/installations/new",
      repair: { item: "access", says: "install atom-reviewer on other: https://github.com/apps/atom-reviewer/installations/new" } },
  ]);
  assert.ok(world.calls.some(({ said }) => said === "node installed reviewer acme/app acme/lab"));
});

test("an installation that cannot be asked about is unknown, not installed and not absent", async () => {
  const at = project([], [{ key: "", repo: "acme/app" }]);
  const rows = await preflightChecks(SCHEDULER_APP, fakePluginDependencies({ execAsync: refusedExec, declaredProject: async () => ({ tracker: [], code: [{ repo: "acme/app" }] }), repairs: at.repairs }));
  assert.deepEqual([rows[0].ok, rows[0].repair], [false, undefined]);
  assert.equal(rows[0].detail, "whether the scheduler App is installed on acme/app is unknown: app token: key: /keys/scheduler.pem cannot be read");
});

test("HEY-75: with a scheduler App an organisation's board is read with the App's token alone, so an account that is not signed in is not asked", async () => {
  const world = github({ owners: { acme: { kind: "Organization", projects: [{ number: 1, title: "app" }] } }, apps: { acme: "write" }, signedOut: true });
  const boardProject = project([entry("", "acme/app", "acme#1")]);
  const rows = await preflightChecks(SCHEDULER_APP, dependenciesOf(world, boardProject));
  assert.deepEqual(rows.find(({ name }) => name === "project board acme#1"), { name: "project board acme#1", ok: true, detail: "acme has it", fix: null });
  const asked = world.calls.filter(({ said }) => said.startsWith("gh "));
  assert.deepEqual(asked.map(({ env }) => env.GH_TOKEN), ["ghs_scheduler", "ghs_scheduler"]);
});

test("HEY-75: where the App is not installed and the account is signed out, the row is a person's: install the App, or sign their own account in", async () => {
  const world = github({ owners: {}, signedOut: true });
  const boardProject = project([entry("", "acme/app", "acme#1")]);
  const [row] = await preflightChecks({ ...SCHEDULER_APP, gh: { workers: "/w" } }, dependenciesOf(world, boardProject));
  assert.deepEqual([row.ok, row.repair?.item], [false, "access"]);
  assert.equal(row.fix, "install atom-bot on acme: https://github.com/apps/atom-bot/installations/new, or, if acme is your own account, sign it in (`GH_CONFIG_DIR=/w/gh gh auth login`)");
});

test("HEY-75: a person's board is still read with the account when the App cannot be asked, and an organisation's then says why it could not be", async () => {
  const owners = { casey: { kind: "User" as const, projects: [{ number: 1, title: "own" }] }, acme: { kind: "Organization" as const, projects: [] } };
  const world = github({ owners, minterFails: "app token: key: /keys/scheduler.pem cannot be read" });
  const boardProject = project([entry("", "casey/own", "casey#1"), entry("app", "acme/app", "acme#1")]);
  const rows = await preflightChecks(SCHEDULER_APP, dependenciesOf(world, boardProject));
  const [own, org] = rows.filter(({ name }) => name.startsWith("project board"));
  assert.deepEqual([own.ok, org.ok, org.detail], [true, false, "whether acme has it is unknown: app token: key: /keys/scheduler.pem cannot be read"]);
});

/** The plugin's deps over `world` and the project `at`, with `over` laid over them. */
function dependenciesOf(world: ReturnType<typeof github>, at: ReturnType<typeof project>, over: Partial<PluginDependencies> = {}): PluginDependencies {
  return fakePluginDependencies({ execAsync: world.execAsync, declaredProject: at.declaredProject, repairs: at.repairs, ...over });
}

/** The `rows`' repairs, run as `doctor --fix` runs them. */
function repaired(rows: Awaited<ReturnType<typeof preflightChecks>>): Promise<string[]> {
  return repairAll(rows, { context: "doctor", dryRun: false, runsLive: () => false });
}

/** A project folder with its declaration of `tracker` and `code`, the repairs that edit it, and the reading of it, fresh each time. */
function project(tracker: ReturnType<typeof entry>[], code = [{ key: "", repo: "acme/app" }]) {
  const directory = temporaryDirectory("preflight-");
  const hostPath = join(directory, "host.json");
  const projectPath = join(directory, "project.json");
  writeFileSync(hostPath, "{}");
  const text = `{\n  "schema": 1,\n  "tracker": [\n${tracker.map((one) => `    ${JSON.stringify(one)}`).join(",\n")}\n  ],\n  "code": ${JSON.stringify(code)}\n}\n`;
  writeFileSync(projectPath, text);
  const repairs: PluginRepairs = { ...fakePluginRepairs(), editProjectFile: (edits) => editProjectDeclaration({ hostPath, projectPath }, edits) };
  const declaredProject: NonNullable<PluginDependencies["declaredProject"]> = async () => parseProjectDeclaration(readFileSync(projectPath, "utf8"), projectPath);
  return { projectPath, text, repairs, declaredProject, read: () => readFileSync(projectPath, "utf8") };
}

/** A tracker entry of `key` and `repository`, whose board is `at`, written `owner#number`. */
function entry(key: string, repository: string, at: string) {
  const [owner, number] = at.split("#", 2);
  return { key, repo: repository, board: { owner, number: Number(number) } };
}

/** The value of the field `name` in a `gh api graphql` call's `arguments_`. */
const fieldOf = (arguments_: readonly string[], name: string): string => arguments_.find((argument) => argument.startsWith(`${name}=`))?.slice(name.length + 1) ?? "";

/**
 * GitHub as `gh api graphql` and the minter answer it. `owners` holds each owner's boards. `refuse` names a mutation or a read it refuses for want of a permission. `apps` says where the scheduler App is installed and
 * with what permission on projects, and `uninstalled` the repositories it is not on (all of `given`). `calls` records each call with the token or folder it ran with, and `created` each board made.
 */
function github(given: Omit<World, "created">) {
  const world: World = { ...given, created: [] };
  const calls: RecordedCall[] = [];
  const execAsync = async (file: string, arguments_: readonly string[], options: ExecOptions = {}): Promise<ExecResult> => {
    const said = file === "gh" ? /(mutation|projectsV2|projectV2|repositoryOwner)/.exec(arguments_.join(" "))?.[0] : arguments_.slice(1).join(" ");
    calls.push({ said: `${file} ${said}`, env: options.env ?? {} });
    if (file === "gh" && world.signedOut && options.env?.GH_TOKEN === undefined) return refused("the gh account in /w/gh is not signed in, so GitHub was not asked");
    return file === "gh" ? graphql(world, arguments_) : minter(world, arguments_);
  };
  return { execAsync, calls, created: world.created };
}

/** `gh api graphql` with `arguments_`, in `world`. */
function graphql(world: World, arguments_: readonly string[]): ExecResult {
  const query = fieldOf(arguments_, "query");
  if (query.includes("createProjectV2")) return createdBoard(world, arguments_);
  const login = fieldOf(arguments_, "login");
  const owner = world.owners[login];
  if (query.includes("repositoryOwner")) return done({ data: { repositoryOwner: owner === undefined ? null : { __typename: owner.kind, id: `id-${login}` } } });
  const root = owner.kind === "User" ? "user" : "organization";
  assert.match(query, new RegExp(String.raw`\b${root}\(login:`),`${login} is asked for as a ${owner.kind}`);
  return query.includes("projectsV2") ? done({ data: { [root]: { projectsV2: { nodes: owner.projects.map((project) => ({ closed: false, ...project })) } } } }) : readBoard(world, arguments_, root);
}

/** What GitHub answers the mutation that makes a board, with its `arguments_`, in `world`. */
function createdBoard(world: World, arguments_: readonly string[]): ExecResult {
  if (world.refuse === "create") return refused("gh: Resource not accessible by integration");
  const login = fieldOf(arguments_, "ownerId").replace("id-", "");
  const number = Math.max(0, ...world.owners[login].projects.map((project) => project.number)) + 1;
  world.owners[login].projects.push({ number, title: fieldOf(arguments_, "title") });
  world.created.push(`${login}#${number} ${fieldOf(arguments_, "title")}`);
  return done({ data: { createProjectV2: { projectV2: { number } } } });
}

/** What GitHub answers a read of the board numbered in `arguments_`, of an owner reached by `root`, in `world`. */
function readBoard(world: World, arguments_: readonly string[], root: string): ExecResult {
  if (world.refuse === "read") return refused("gh: Your token has not been granted the required scopes to execute this query. The 'projectV2' field requires one of the following scopes: ['read:project']");
  const found = world.owners[fieldOf(arguments_, "login")].projects.find((project) => project.number === Number(fieldOf(arguments_, "number")));
  return found === undefined ? refused(`gh: Could not resolve to a ProjectV2 with the number ${fieldOf(arguments_, "number")}.`) : done({ data: { [root]: { projectV2: { id: "p" } } } });
}

/** The minter run with `arguments_`, in `world`: a token for a role alone, else where the App is installed. */
function minter(world: World, arguments_: readonly string[]): ExecResult {
  const [, mode, , ...rest] = arguments_;
  if (world.minterFails !== undefined) return refused(world.minterFails);
  if (arguments_.length === 2) return done(`ghs_${arguments_[1]}\n`);
  if (mode === "installed") return done({ appSlug: "atom-bot", missing: rest.filter((repository) => world.uninstalled?.includes(repository)) });
  const level = world.apps?.[rest[0]];
  return done({ appSlug: "atom-bot", installation: level === undefined ? null : { id: "7", permissions: level === null ? {} : { organization_projects: level } } });
}
