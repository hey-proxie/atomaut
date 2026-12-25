/**
 * no-token: none -- every check's reading is injected: no `node`, PATH, Keychain, service manager or port is asked
 *
 * THE FAKE MACHINE the doctor's tests read: every dependency of `diagnose` answered in memory, as a working install answers it.
 */

import type { HerdrPlace } from "../herdr/herdr-place.ts";
import type { ReviewerHelpers } from "../../plugins/manifest.ts";
import { gateHelpers } from "../../plugins/reviewing-gate.ts";
import type { DoctorDeps as DoctorDependencies } from "./doctor-deps.ts";
import { tmpDirForFile } from "../../lib/tmp-fixture.ts";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { diagnose } from "./diagnose.ts";
import type { ChromiumReport } from "../programs/chromium.ts";
import { fakeAgentOrgPlugins } from "../../plugins/fakes/doctor-seam.ts";
import type { PluginState } from "../../ticket-mode/plugin-settings/plugins.ts";
import type { ContractRow } from "../../ticket-mode/plugin-settings/plugin-contract.ts";
import type { Check } from "./rows/check-row.ts";
import assert from "node:assert/strict";
import { report } from "./report.ts";
import type { HerdrStatusFile } from "../herdr-upkeep.ts";
import type { ShellReading } from "../shell-command/shell-command.ts";
import type { RepairSeams } from "./doctor-repair.ts";

export const NOW = Date.parse("2026-10-18T10:00:00.000Z");
/** Where a herdr server runs on a host that has moved it (A11-169): its own service. */
const UNIT_PLACE: HerdrPlace = { kind: "unit", where: "/user.slice/atomaut-herdr.service" };
export const HOUR = 3600e3;
export const TERMINAL = "http://127.0.0.1:7318/?ws={workspace}&pane={pane}&view=terminal";
/**
 * The tracker and the exposure each have their own provider settings, so no alias is read.
 */
export const HOST = JSON.stringify({ clones: { netbox: "/src/netbox" }, tickets: { dependencyEpic: "FAKE-1", providers: { tracker: { provider: "linear", key: { keychain: "agent-org-linear" }, ticketLabel: "Ticket mode" },
  exposure: { provider: "local", port: 4800, uiPort: 4801, terminal: TERMINAL } } } });
/** The same host file with a `primary` project, which is the host that installs the `gh` wrapper. */
export const HOST_WITH_PROJECT = JSON.stringify({ ...JSON.parse(HOST), primary: "p", projects: [] });
const MCP_LIST = "Checking MCP server health…\n\nbookctx: http://127.0.0.1:8421/mcp (HTTP) - ✔ Connected\nlinear: https://linear.invalid/mcp (HTTP) - ✔ Connected\n";
export const KEY = "lin_api_SECRETSECRETSECRET";
/** The `agent-org` command the doctor tests find on PATH: a file whose copy is the installed tool (A11-285). */
const SHIM = "/home/me/.local/bin/agent-org";
export const GH_LISTING = "gh stack  github/gh-stack  v0.2.1\n";
/** The repositories the organisation lists to the merge flow row (A11-274): the one the doctor tests' clone names. */
const ORGANISATION = ["a11ign/nbl-ui-netbox"];
type Answer = { status: number | null; stdout: string; stderr: string };
/**
 * The GitHub CLI as the doctor tests see it: the extension is `listing`, and a repository's stacks answer `stacks` (a function of the repository).
 * @param listing what `gh extension list` prints
 * @param stacks the answer for a repository's stacks, given its owner/name
 * @param mergeFlow the merge flow of a repository, or null when the organisation does not list it
 */
export const ghFake = (listing = GH_LISTING, stacks: (repository: string) => Answer = () => ({ status: 0, stdout: "[]", stderr: "" }), mergeFlow: MergeFlow = () => ({ autoMerge: true, workflow: true })) =>
  (arguments_: readonly string[]): Answer => {
    if (arguments_[0] === "extension") return { status: 0, stdout: listing, stderr: "" };
    if (arguments_[1] === "graphql") return mergeFlowAnswer(arguments_, mergeFlow);
    return stacks(arguments_[1].split("/").slice(1, 3).join("/"));
  };

type MergeFlow = (repository: string) => { autoMerge: boolean; workflow: boolean } | null;

/** A11-291, A11-274: the merge flow's one read, of the organisation `args` names: the setting, the default branch, the arm workflow's file and, with it, the merge queue ruleset requiring `gate`, each as `mergeFlow` says. */
function mergeFlowAnswer(arguments_: readonly string[], mergeFlow: MergeFlow): Answer {
  const owner = /organization\(login: "([^"]+)"\)/.exec(arguments_.find((argument) => argument.startsWith("query=")) ?? "")?.[1];
  const nodes = ORGANISATION.filter((repository) => repository.startsWith(`${owner}/`)).map((repository) => {
    const flow = mergeFlow(repository);
    return flow === null ? { name: repository.split("/", 2)[1] } : { name: repository.split("/", 2)[1], isArchived: false, autoMergeAllowed: flow.autoMerge, isPrivate: false, defaultBranchRef: { name: "main" }, object: flow.workflow ? { __typename: "Blob" } : null, bot: null,
      rulesets: { nodes: flow.workflow ? [{ enforcement: "ACTIVE", rules: { nodes: [{ type: "MERGE_QUEUE" }, { type: "REQUIRED_STATUS_CHECKS", parameters: { requiredStatusChecks: [{ context: "gate" }] } }] } }] : [] } };
  });
  return { status: 0, stdout: JSON.stringify({ data: { organization: { repositories: { pageInfo: { hasNextPage: false }, nodes } } } }), stderr: "" };
}

/** The reviewer's helpers as a doctor test sees them: the gate loads (or refuses with `refusal`), and no module is read. */
export const gateLoads = (refusal: string | null = null): ReviewerHelpers => ({ ...gateHelpers(), loadGate: async () => undefined, gateRefusal: () => refusal });

/** `herdr integration status` as herdr 0.9.3 prints it (A11-184): claude, codex and opencode current, the others not installed. The opencode line is the one measured on the box 2026-12-06. */
export const INTEGRATIONS = "pi: not installed (/h/.pi/agent/extensions/herdr-agent-state.ts)\nclaude: current (v10) (/h/.claude/hooks/herdr-agent-state.sh)\ncodex: current (v8) (/h/.codex/herdr-agent-state.sh)\nopencode: current (v13) (/h/.config/opencode/plugins/herdr-agent-state.js)\ncopilot: not installed (/h/.copilot/hooks/herdr-agent-state.sh)\n";
export const integrationsSaying = (stdout: string): DoctorDependencies["herdrIntegrations"] => () => ({ status: 0, stdout, stderr: "" });

/** A Codex home that trusts the clone `HOST` names (A11-221: the atomic reviewer's doctor reads Codex's config), so no test reads the machine's own ~/.codex. */
export const CODEX_HOME = tmpDirForFile("doctor-codex-");
writeFileSync(join(CODEX_HOME, "config.toml"), '[projects."/src/netbox"]\ntrust_level = "trusted"\n');

/** Linear as the tracker's rows ask it (A11-500, HEY-8): the workspace's one team, FAKE, whose labels are `labels`, and the ticket FAKE-1, which {@link HOST} names as the dependency epic. Nothing reaches the network. */
const linearLabels = (labels: readonly string[] = ["Ticket mode"]): typeof fetch => async (_url, init) => {
  const { query } = JSON.parse(String(init?.body)) as { query: string };
  const data = query.includes("issueLabels") ? { issueLabels: { nodes: labels.map((name) => ({ name, isGroup: false })) } }
    : (query.includes("issues(") ? { issues: { nodes: [{ id: "uuid-FAKE-1" }] } } : { teams: { nodes: [{ id: "t1", key: "FAKE" }] } });
  return Response.json({ data }, { status: 200 });
};

export const byName = (checks: Awaited<ReturnType<typeof diagnose>>) => Object.fromEntries(checks.map((check) => [check.name, check]));

/** Both Chromium builds start: the default the doctor tests read. */
export const BROWSERS_READY: ChromiumReport = {
  builds: [{ build: "chromium", binary: "/cache/chromium-1243/chrome", missing: [] }, { build: "chromium-headless-shell", binary: "/cache/shell/chrome-headless-shell", missing: [] }],
  unchecked: null,
};

/** The host, its services and its network, as a working install reads them. */
const machineReadings = () => ({
  env: { ATOMAUT_HOST: "/home/me/.atomaut/host.json", HOME: "/home/me", CODEX_HOME }, home: "/home/me",
  nodeVersion: () => "v24.7.0", which: (name) => `/home/me/.local/bin/${name}`,
  readFile: () => HOST, exec: execOf(), mode: () => 0o600, serviceState: () => "running", answers: async (port) => port === 4800 || port === 4801,
  pnpmVersion: () => ({ version: "10.34.5", via: "npm exec" as const }),
  healthy: async (port) => port === 7318, unitProblem: () => null,
  probe: async ({ port }) => (port === 4800 || port === 4801 ? 200 : null), fetch: linearLabels(),
  hostPlace: async () => ({ kind: "unreadable", reason: "this test reads no host place" }),
  platform: "linux", arch: "x64", herdrPlace: () => UNIT_PLACE, updateStatus: () => ({ kind: "absent" }), updatesOff: () => false, drain: () => ({ kind: "none" }),
}) satisfies Partial<DoctorDependencies>;

/** herdr, the board, the plugins and the releases, as a working install reads them. */
const installReadings = () => ({
  herdrIntegrations: integrationsSaying(INTEGRATIONS), herdrVersion: () => "herdr 0.9.3", herdrPlugins: () => null, exists: () => true, herdrStatus: () => ({ kind: "absent" }), standingFolders: () => [],
  uiBuild: () => ({ found: "/home/me/.atomaut/tool/versions/v0.280.0/ui-build", declared: true, looked: "/home/me/.atomaut/tool/versions/v0.280.0/ui-build", version: "v0.280.0" }),
  runs: () => [], longWaits: () => [], boardFigures: async () => null, reliabilityWatches: () => null, watchdog: () => null, instanceVersion: () => "v0.280.0", pluginCopies: () => [], releaseTags: () => [], toolVersion: () => "v0.280.0",
  plugins: () => ({ states: { readable: true, plugins: [] }, unreachable: [], rows: [], contracts: [] }), reviewing: gateLoads(),
  declaredRepositories: async () => [], reviewerRefusals: () => [], flakes: () => ({ limit: 3, days: 7, tests: [] }), chromium: () => BROWSERS_READY, agentOrgPlugins: fakeAgentOrgPlugins(), now: () => NOW,
  shellCommand: () => ({ kind: "file", said: SHIM, launcher: SHIM, copyRoot: "/home/me/.atomaut/tool/current", defined: { file: SHIM, line: null }, comparison: { kind: "installed" }, noInstall: false }),
}) satisfies Partial<DoctorDependencies>;

export function deps(over: Partial<DoctorDependencies> = {}): DoctorDependencies {
  return withoutCallsCount({ ...machineReadings(), ...installReadings(), ...over });
}

/**
 * The Linear plugin's calls count (A11-359) is absent on these installs, as on a board that has not called Linear yet: a fake `readFile` that answers every path
 * with one text would hand the doctor a host file as the count, which it rightly fails as unknown.
 * @param made the fake machine's readings, whose `readFile` is wrapped
 */
function withoutCallsCount(made: DoctorDependencies): DoctorDependencies {
  const read = made.readFile;
  return { ...made, readFile: (path) => { if (path.endsWith("/linear-calls.json")) throw Object.assign(new Error(`ENOENT: ${path}`), { code: "ENOENT" }); return read(path); } };
}

/**
 * The programs the Linear plugin's checks run, as the doctor tests see them (A11-159): `security` prints `key` (or fails, for null), and `claude mcp list` prints `mcp` (or cannot run,
 * for null). Any other program cannot start.
 * @param options the answers of the programs, each by its name
 * @param options.key the key `security` prints, or null for one that cannot be found
 * @param options.mcp the listing `claude mcp list` prints, or null for a claude that cannot run
 * @param options.gh the answer to each `gh` call
 * @param options.origin the clone's origin remote, or null for none
 * @param options.codex where `which codex` finds Codex, or null for none
 * @param options.codexStatus the exit status of `codex login status`, or null for a Codex that cannot run it
 */
export function execOf({ key = KEY, mcp = MCP_LIST, gh = ghFake(), origin = null, codex = "/home/me/.local/bin/codex", codexStatus = 0 }: { key?: string | null; mcp?: string | null; gh?: (arguments_: readonly string[]) => Answer; origin?: string | null;
  codex?: string | null; codexStatus?: number | null } = {}): DoctorDependencies["exec"] {
  return (file, arguments_) => {
    if (file === "gh") return gh(arguments_);
    if (file === "which" && arguments_[0] === "codex") return codexPathAnswer(codex);
    if (file === "codex" && arguments_.join(" ") === "login status") return { status: codexStatus, stdout: "", stderr: "" };
    if (file === "git" && arguments_.includes("get-url")) return originAnswer(origin);
    if (file === "security" && arguments_[0] === "find-generic-password") return keyAnswer(key);
    if (file === "claude" && arguments_.join(" ") === "mcp list") return mcpListAnswer(mcp);
    return { status: null, stdout: "", stderr: `${file} cannot start` };
  };
}

/**
 * The answer `which codex` gives: where Codex is found, or the exit status of a Codex that cannot run it (A11-161).
 * @param codex where `which codex` finds Codex, or null for none
 */
function codexPathAnswer(codex: string | null): Answer {
  return codex === null ? { status: 1, stdout: "", stderr: "" } : { status: 0, stdout: `${codex}\n`, stderr: "" };
}

/**
 * The answer `git get-url` gives: the clone's origin remote, or none.
 * @param origin the clone's origin remote, or null for none
 */
function originAnswer(origin: string | null): Answer {
  return origin === null ? { status: 1, stdout: "", stderr: "no origin" } : { status: 0, stdout: `${origin}\n`, stderr: "" };
}

/**
 * The answer `security find-generic-password` gives: the key, or that it could not be found.
 * @param key the keychain's value, or null for one that could not be found
 */
function keyAnswer(key: string | null): Answer {
  return key === null ? { status: 44, stdout: "", stderr: "could not be found" } : { status: 0, stdout: `${key}\n`, stderr: "" };
}

/**
 * The answer `claude mcp list` gives: the listing, or that claude cannot run.
 * @param mcp the listing, or null for a claude that cannot run
 */
function mcpListAnswer(mcp: string | null): Answer {
  return mcp === null ? { status: null, stdout: "", stderr: "claude: command not found" } : { status: 0, stdout: mcp, stderr: "" };
}

/** A host file whose `tickets` block is `tickets`, over the ports and key every doctor test here uses. */
export const hostWith = (tickets: Record<string, unknown>) => JSON.stringify({ clones: { netbox: "/src/netbox" }, tickets: { port: 4800, uiPort: 4801, linearKey: { keychain: "agent-org-linear" }, dependencyEpic: "FAKE-1", ...tickets } });

export const loaded = (plugin: string): PluginState => ({ plugin, installs: [], loads: true, why: null, installPath: `/cache/${plugin}` });

/**
 * The plugins check, injected with what the install record says of each plugin, and the contract rows `pluginProblems` returns for them.
 * @param plugins the install state of each plugin
 * @param rows the contract rows for the plugins
 * @param options the install record's readability
 * @param options.readable whether the install record can be read, true by default
 */
export const pluginsAs = (plugins: PluginState[], rows: ContractRow[] = [], { readable = true }: { readable?: boolean } = {}): DoctorDependencies["plugins"] => () => ({ states: { readable, plugins }, unreachable: [], rows, contracts: [] });

export const hostWithProviders = (providers: Record<string, unknown>): string => JSON.stringify({ clones: { netbox: "/src/netbox" }, tickets: { dependencyEpic: "FAKE-1", providers: { ...JSON.parse(HOST).tickets.providers, ...providers } } });

/**
 * A row's verdict, and its detail and fix where the test names them (text must match whole, a pattern must match).
 * @param checks the report's rows, by name
 * @param name the row to check
 * @param expected the verdict, and the detail and fix the test names, when it names them
 */
export function assertRow(checks: Record<string, Check>, name: string, expected: Readonly<{ ok: boolean; detail?: string | RegExp; fix?: string | RegExp }>): void {
  const row = checks[name];
  assert.ok(row !== undefined, `there is a row named ${name}`);
  assert.equal(row.ok, expected.ok, `${name} ok`);
  for (const field of ["detail", "fix"] as const) {
    const want = expected[field];
    if (typeof want === "string") assert.equal(row[field], want, `${name} ${field}`);
    else if (want !== undefined) assert.match(row[field] ?? "", want, `${name} ${field}`);
  }
}

/**
 * The report's lines.
 * @param checks the rows the report prints
 */
export const linesOf = (checks: Check[]): string[] => report(checks).split("\n");

export const web = (ref: string | null) => JSON.stringify([{ plugin_id: "devswha.herdr-web-ui", plugin_root: "/h/p/devswha.herdr-web-ui-1", source: { kind: "github", owner: "devswha", repo: "herdr-web-ui", ...(ref === null ? {} : { requested_ref: ref }), resolved_commit: "35bf28fa1234567890" } }]);

export const newestSeen = (newest: string, failed?: { command: string; tag: string; output: string; at: string }): HerdrStatusFile => ({
  kind: "status", status: { checkedAt: "2026-10-25T09:50:00.000Z", herdr: { newest: "0.9.5" }, plugins: [{ repo: "devswha/herdr-web-ui", newest, ...(failed === undefined ? {} : { failed }) }] },
});

export const OLD_ALIAS = { kind: "alias", said: "node ~/old/agent-org/src/bin.ts", launcher: null, copyRoot: "/home/me/old/agent-org", defined: { file: "/home/me/.zshrc", line: 42 }, comparison: { kind: "older", copy: "v0.276.0", installed: "v0.304.1" }, noInstall: false } as const satisfies ShellReading;

const DONE = { status: 0, stdout: "", stderr: "" };

/** The seams that run a program or fetch something, each recorded in `calls`. */
const commandSeams = (calls: string[]) => ({
  agentOrg: async (arguments_) => { calls.push(`atomaut ${arguments_.join(" ")}`); return DONE; },
  run: async (file, arguments_, cwd) => { calls.push(`${file} ${arguments_.join(" ")}${cwd === undefined ? "" : ` in ${cwd}`}`); return DONE; },
  installHerdr: async () => { calls.push("install herdr"); return { path: "/home/me/.local/bin/herdr", version: "0.9.3" }; },
  fetchUiBuild: () => { calls.push("fetch ui build"); return { line: "fetched", failed: false }; },
  cloneRepository: async (repository) => { calls.push(`clone ${repository}`); return repository.split("/", 2)[1]; },
  reinstallHerdrPlugin: async (repository, tag) => { calls.push(`reinstall herdr plugin ${repository}${tag === undefined ? "" : ` at ${tag}`}`); return `reinstalled ${repository}`; },
}) satisfies Partial<RepairSeams>;

/** The seams that change a file, each recorded in `calls`; a host edit is applied to `host`. */
const fileSeams = (calls: string[], host: string) => ({
  moveAside: (path) => { calls.push(`move aside ${path}`); return `${path}.aside`; },
  editHostFile: (edits) => { const made = edits(JSON.parse(host) as Record<string, unknown>); calls.push(`edit host ${JSON.stringify(made)}`); return made.length === 0 ? null : "/home/me/host.json.before"; },
  editProjectFile: async () => { calls.push("edit project"); return "/repo/.agent-org/project.json.bak"; },
}) satisfies Partial<RepairSeams>;

/**
 * Seams that record what each repair would run, as one line each, and answer that it worked.
 * @param host the host file the edits apply to, as JSON text
 */
export function recordingSeams(host = HOST): { calls: string[]; seams: RepairSeams } {
  const calls: string[] = [];
  return { calls, seams: { ...commandSeams(calls), ...fileSeams(calls, host) } };
}
