// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- doctor, onboard and the install move run on injected fakes and a temporary home; no `gh` is spawned and no token is read
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { temporaryDirectory, temporaryDirectoryForFile } from "../../lib/temporary-fixture.ts";
import { fakeAgentOrgPlugins } from "../../plugins/fakes/doctor-seam.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import { defaultCatalog } from "../../plugins/registry.ts";
import { loadEnabled } from "../../plugins/loader.ts";
import { gateHelpers } from "../../plugins/reviewing-gate.ts";
import { COMMANDS } from "../../commands.ts";
import { diagnose } from "../doctor/diagnose.ts";
import type { DoctorDependencies } from "../doctor/doctor-dependencies.types.ts";
import { planHostFix } from "../migration/migrate-host.ts";
import { onboard, type OnboardDependencies, type OnboardOptions } from "../onboard.ts";
import { realShellDependencies, shellContext } from "../shell-command/shell-command.ts";
import { shimTextFor } from "../shell-command/launcher.ts";
import type { Prompts } from "../prompts.types.ts";
import type { QueryBody, ShimOutcome, ToolPointer } from "./ticket-only-shape-readers.types.ts";
import { unitFor, type RunResult, type ServiceDependencies } from "../service.ts";
import { migrateInstall } from "../tool-copy/tool-migrate.ts";
import type { ChromiumReport } from "../programs/chromium.types.ts";
import { standInForFile } from "../../lib/stand-ins/stand-in-programs.test.support.ts";
import type { StandIn } from "../../lib/stand-ins/stand-in-programs.test.support.types.ts";

const NO_RELEASE_TAGS: StandIn = ({ file, args }) => (file === "git" && args[0] === "tag" ? { stdout: "" } : undefined);
after(standInForFile(NO_RELEASE_TAGS));

const TICKETS = { dependencyEpic: "FAKE-1", providers: { tracker: { provider: "linear", key: { keychain: "agent-org-linear" }, ticketLabel: "Ticket mode" }, exposure: { provider: "local", port: 4800, uiPort: 4801 } } };
/** A ticket-only host's file, as the chairman's work Mac holds it: the clones and the tickets, and nothing of a project. */
const TICKET_ONLY = { clones: { netbox: "/src/netbox" }, tickets: TICKETS };
/** A host file with `tickets`, no `primary` and a project: ticket-only to a reader that tests `primary` alone, and a refusal to `resolveHomeProject`. */
const MIXED = { ...TICKET_ONLY, projects: [{ id: "p" }] };
const KEY = "lin_api_SECRETSECRETSECRET";

const BROWSERS_READY: ChromiumReport = {
  builds: [{ build: "chromium", binary: "/cache/chromium-1243/chrome", missing: [] }, { build: "chromium-headless-shell", binary: "/cache/shell/chrome-headless-shell", missing: [] }],
  unchecked: null,
};
const CODEX_HOME = temporaryDirectoryForFile("shape-readers-codex-");
writeFileSync(join(CODEX_HOME, "config.toml"), '[projects."/src/netbox"]\ntrust_level = "trusted"\n');

/** The `gh` answer of a run where the gh stack extension is listed: a successful run, with its one line. */
const ghStackRun = () => ({ status: 0, stdout: "gh stack  github/gh-stack  v0.2.1\n", stderr: "" });

/** Whether the shell command's context for `host` owns a launcher for an organisation host: a host file with a `primary`, or with projects. */
const isOrgHost = (host: object | null): boolean => shellContext({}, "/home/me", host === null ? null : JSON.stringify(host)).orgHost;

/** Linear as the tracker's rows ask it: the workspace's one team, FAKE, and the ticket FAKE-1; `init` carries the query. Nothing reaches the network. */
const linear: typeof fetch = async (_url, init) => {
  const { query } = JSON.parse(String(init?.body)) as QueryBody;
  const data = query.includes("issueLabels") ? { issueLabels: { nodes: [{ name: "Ticket mode", isGroup: false }] } }
    : (query.includes("issues(") ? { issues: { nodes: [{ id: "uuid-FAKE-1" }] } } : { teams: { nodes: [{ id: "t1", key: "FAKE" }] } });
  return Response.json({ data }, { status: 200 });
};

/** The doctor's deps for a machine whose host file reads `host`, and a record of what it asked of the project: the host place and the declared repositories. */
function doctorOf(host: object) {
  const asked: string[] = [];
  const dependencies: DoctorDependencies = {
    env: { ATOMAUT_HOST: "/home/me/.agent-org/host.json", HOME: "/home/me", CODEX_HOME }, home: "/home/me",
    nodeVersion: () => "v24.7.0", which: (name) => `/home/me/.local/bin/${name}`,
    readFile: (path) => { if (path.endsWith("/linear-calls.json")) throw Object.assign(new Error(`ENOENT: ${path}`), { code: "ENOENT" }); return JSON.stringify(host); },
    exec: (file, arguments_) => (file === "security" && arguments_[0] === "find-generic-password" ? { status: 0, stdout: `${KEY}\n`, stderr: "" } : { status: null, stdout: "", stderr: `${file} cannot start` }),
    mode: () => 0o600, serviceState: () => "running", answers: async () => true, pnpmVersion: () => ({ version: "10.34.5", via: "npm exec" as const }),
    healthy: async () => true, unitProblem: () => null, probe: async () => 200, fetch: linear,
    hostPlace: async () => { asked.push("host place"); throw new Error("the host file declares projects and no `primary`\nsecond line"); },
    platform: "linux", arch: "x64", herdrPlace: () => ({ kind: "unit", where: "/user.slice/atomaut-herdr.service" }), updateStatus: () => ({ kind: "absent" }), updatesOff: () => false, drain: () => ({ kind: "none" }),
    herdrIntegrations: () => ({ status: 0, stdout: "claude: current (v10)\ncodex: current (v8)\n", stderr: "" }), herdrVersion: () => "herdr 0.9.3", herdrPlugins: () => null, exists: () => true, herdrStatus: () => ({ kind: "absent" }), standingFolders: () => [],
    uiBuild: () => ({ found: "/t/ui-build", declared: true, looked: "/t/ui-build", version: "v0.280.0" }),
    runs: () => [], longWaits: () => [], boardFigures: async () => null, reliabilityWatches: () => null, watchdog: () => null, instanceVersion: () => "v0.280.0", pluginCopies: () => [], releaseTags: () => [],
    plugins: () => ({ states: { readable: true, plugins: [] }, unreachable: [], rows: [], contracts: [] }), reviewing: { ...gateHelpers(), loadGate: async () => undefined, gateRefusal: () => null },
    declaredRepositories: async () => { asked.push("declared repositories"); return [{ key: "agent-org", repo: "a11ign/agent-org" }]; },
    reviewerRefusals: () => [], flakes: () => ({ limit: 3, days: 7, tests: [] }), chromium: () => BROWSERS_READY, agentOrgPlugins: fakeAgentOrgPlugins(), now: () => Date.parse("2026-10-18T10:00:00.000Z"),
    shellCommand: () => ({ kind: "file", said: "/home/me/.local/bin/atomaut", launcher: "/home/me/.local/bin/atomaut", copyRoot: "/home/me/.agent-org/tool/current", defined: { file: "/home/me/.local/bin/atomaut", line: null }, comparison: { kind: "installed" }, noInstall: false }),
  };
  return { deps: dependencies, asked };
}

test("HEY-151: doctor reads a host with `tickets`, no `primary` and projects as a project host: it asks the host place and the clone rows, and a ticket-only host as neither", async () => {
  const plain = doctorOf(TICKET_ONLY);
  const plainChecks = await diagnose(plain.deps);
  assert.deepEqual(plain.asked, [], "a ticket-only host asks the project nothing");
  assert.deepEqual(plainChecks.filter((check) => check.name.startsWith("clone of ")), []);

  const mixed = doctorOf(MIXED);
  const mixedChecks = await diagnose(mixed.deps);
  assert.deepEqual(mixed.asked, ["host place", "declared repositories"], "a host with projects and no `primary` is not ticket-only, so doctor asks the project, and the refusal reaches its place row");
  const clone = mixedChecks.find((check) => check.name === "clone of a11ign/agent-org");
  assert.equal(clone?.ok, false, "the clone rows run as on an org host");
});

test("HEY-151: doctor --fix refuses a host with projects and no `primary` by name, with an alias to move or not, and moves a ticket-only host's aliases", async () => {
  const aliased = (host: object) => JSON.stringify({ ...host, tickets: { ...TICKETS, port: 4800 } });
  const plain = await planHostFix(aliased(TICKET_ONLY));
  assert.equal(plain.kind, "move");
  const mixed = await planHostFix(aliased(MIXED));
  assert.deepEqual(mixed, { kind: "refused", reason: "the host file declares projects and no `primary`, so no reader can name its project: add `primary`, or remove `projects` for a ticket-only host; nothing is written" });
  assert.deepEqual(await planHostFix(JSON.stringify(MIXED)), mixed, "a host with projects and no `primary` is refused by name even when no alias needs moving");
  const ticketOnlyPlan = await planHostFix(JSON.stringify(TICKET_ONLY));
  assert.equal(ticketOnlyPlan.kind, "nothing", "a ticket-only host with no alias to move is still `nothing`");
});

const done: RunResult = { status: 0, stdout: "", stderr: "" };
const OLD_CHECKOUT = "/old/checkout";

/** An install run from a checkout: a launcher that names it, and a host file of `host` whose `tool` names it too. `migrate` moves the install to `<tool>/current`. */
function checkoutInstall(host: object) {
  const home = temporaryDirectory("shape-readers-migrate-");
  const tool = join(home, ".atomaut", "tool");
  const hostPath = join(home, ".atomaut", "host.json");
  const binDirectory = join(home, ".local", "bin");
  const launcher = join(binDirectory, "atomaut");
  mkdirSync(binDirectory, { recursive: true });
  mkdirSync(join(home, ".atomaut"), { recursive: true });
  writeFileSync(launcher, `#!/bin/sh\nexec node ${OLD_CHECKOUT}/src/bin.ts "$@"\n`, { mode: 0o755 });
  writeFileSync(hostPath, JSON.stringify({ ...host, tool: OLD_CHECKOUT }));
  const files = new Map<string, string>();
  const services: ServiceDependencies = {
    platform: "linux", env: { PATH: "/opt/bin:/usr/bin" }, home, uid: 1000, node: "/opt/node/bin/node", toolRoot: OLD_CHECKOUT, commands: COMMANDS, user: "alice",
    exists: (path) => files.has(path), read: (path) => files.get(path) ?? null, write: (path, text) => { files.set(path, text); }, run: () => done, pause: () => undefined,
  };
  for (const name of ["instance", "ui", "auto-update"] as const) files.set(unitFor(name, services).path, unitFor(name, services).text);
  const migrate = () => migrateInstall({ oldRoot: OLD_CHECKOUT, tool, home, env: {}, services, hostPath, binDir: binDirectory, warn: () => undefined });
  return { migrate, entry: join(tool, "current"), launcherText: () => readFileSync(launcher, "utf8"), toolOf: () => (JSON.parse(readFileSync(hostPath, "utf8")) as ToolPointer).tool };
}

test("HEY-151: the install move from a checkout rewrites the launcher and `tool` of a ticket-only host, and neither of a host with projects and no `primary`", () => {
  const plain = checkoutInstall(TICKET_ONLY);
  plain.migrate();
  assert.match(plain.launcherText(), new RegExp(plain.entry), "the launcher runs through current");
  assert.equal(plain.toolOf(), plain.entry, "the host file's tool names current");

  const mixed = checkoutInstall(MIXED);
  mixed.migrate();
  assert.match(mixed.launcherText(), new RegExp(OLD_CHECKOUT), "the launcher is left to host:install");
  assert.equal(mixed.toolOf(), OLD_CHECKOUT, "the tool stays the checkout `update-tool` moves");
});

const options = (over: Partial<OnboardOptions> = {}): OnboardOptions => ({
  repos: [], keychain: undefined, keyFile: undefined, profile: undefined, start: true, terminal: true, autoUpdate: true, updateChannel: undefined, verbose: false, ...over,
});
/** Prompts nobody answers: a run that reaches one has asked a person something it should not have. */
const NO_PROMPTS: Prompts = {
  pickMany: () => Promise.reject(new Error("a list was shown")), confirm: () => Promise.reject(new Error("a yes or no was asked")), text: () => Promise.reject(new Error("a line was asked")),
};

/** Onboard on a fake home with an installed tool and the host file `host`, run unattended: the shim it writes is the thing seen. */
async function onboardedWith(host: object): Promise<ShimOutcome> {
  const home = temporaryDirectory("shape-readers-onboard-");
  const repository = join(home, "src", "netbox");
  mkdirSync(repository, { recursive: true });
  const tool = join(home, ".atomaut", "tool");
  mkdirSync(join(tool, "versions", "v0.304.1", "src"), { recursive: true });
  writeFileSync(join(tool, "versions", "v0.304.1", "src", "bin.ts"), "");
  symlinkSync("versions/v0.304.1", join(tool, "current"));
  writeFileSync(join(home, ".atomaut", "host.json"), JSON.stringify(host));
  const shim = join(home, ".local", "bin", "atomaut");
  const stored = new Map<string, string>([["keychain:agent-org-linear", KEY]]);
  const shell = { ...realShellDependencies({ SHELL: "/bin/zsh" }, home, tool), type: () => (existsSync(shim) ? `atomaut is ${shim}\n` : "atomaut not found\n"), compare: () => ({ kind: "installed" as const }) };
  const dependencies: OnboardDependencies = {
    env: {}, home, platform: "linux", arch: "x64", interactive: false, ask: async () => "", askHidden: async () => KEY,
    exec: (file, arguments_) => {
      if (file === "security" && arguments_[0] === "find-generic-password") return { status: 0, stdout: `${stored.get(`keychain:${arguments_[2]}`)}\n`, stderr: "" };
      if (file === "gh") return { status: 0, stdout: arguments_[1] === "list" ? "gh stack  github/gh-stack  v0.2.1\n" : "", stderr: "" };
      if (file === "which" && arguments_[0] === "codex") return { status: 0, stdout: "/usr/local/bin/codex\n", stderr: "" };
      return done;
    },
    catalog: defaultCatalog, loadPlugins: (providers, pluginDependencies) => loadEnabled(providers, defaultCatalog(), { deps: pluginDependencies }),
    readFile: (path) => readFileSync(path, "utf8"),
    writeFile: (path, text) => { mkdirSync(join(path, ".."), { recursive: true }); writeFileSync(path, text, { mode: 0o600 }); },
    exists: (path) => existsSync(path), now: () => new Date("2026-10-20T10:00:00.000Z"),
    isDirectory: (path) => { try { return statSync(path).isDirectory(); } catch { return false; } },
    listDir: (path) => { try { return readdirSync(path); } catch { return []; } },
    cwd: join(home, "repos"), codeHost: () => { const fake = createFakeCodeHost(); fake.seedOwners(null); return fake; }, prompts: NO_PROMPTS,
    ensureBun: async () => ({ path: "/h/.bun/bin/bun", installed: false }),
    installHerdr: async () => { throw new Error("must not be asked: herdr is on PATH"); }, putOnPath: () => { throw new Error("must not be asked"); },
    herdrPlugins: () => null, newestPluginTag: () => "v0.4.13", run: () => done, which: () => "/usr/local/bin/tool", ghAs: () => ghStackRun,
    diagnose: async () => [], shell, chromium: () => BROWSERS_READY, isRoot: () => false, startServices: async () => [], keepListener: () => ({ said: [], failed: [] }),
    fetch: linear, color: false, out: { log: () => undefined },
  };
  await onboard(options({ repos: [`netbox=${repository}`], keychain: "agent-org-linear", start: false }), dependencies);
  return { shim, wrote: existsSync(shim) && readFileSync(shim, "utf8") === shimTextFor(tool) };
}

test("HEY-151: onboard writes the atomaut shim for a ticket-only host, and refuses a host with projects and no `primary` by name, writing none", async () => {
  const { wrote } = await onboardedWith({ tickets: {} });
  assert.equal(wrote, true, "the host file onboard writes holds `tickets`, so a ticket-only host gets the shim");
  await assert.rejects(onboardedWith({ tickets: {}, projects: [{ id: "p" }] }), /declares projects and no `primary`/);
});

test("HEY-151: the shell command's context owns no launcher for a ticket-only host or none, and does for a host with a `primary` or with projects and no `primary`", () => {
  assert.deepEqual([isOrgHost(TICKET_ONLY), isOrgHost(null), isOrgHost({})], [false, false, false]);
  assert.deepEqual([isOrgHost({ ...TICKET_ONLY, primary: "p" }), isOrgHost(MIXED)], [true, true]);
});

test("HEY-151: doctor --fix keeps naming the ticket settings a host file refuses, and not its projects, when it declares none", async () => {
  const plan = await planHostFix(JSON.stringify({ clones: { netbox: "/src/netbox" }, tickets: [], gh: { workers: "/w", leads: "/l" } }));
  assert.equal(plan.kind, "refused");
  assert.doesNotMatch(plan.kind === "refused" ? plan.reason : "", /declares projects/);
});
