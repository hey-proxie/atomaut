import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { newTeam, stubLinear } from "../../../plugins/linear/stub.ts";
import { present } from "../../lib/present.ts";
import { fakeAgentOrgPlugins } from "../../plugins/fakes/doctor-seam.ts";
import { gateHelpers } from "../../plugins/handed-to-plugins/reviewing-gate.ts";
import type { ExecResult } from "../../plugins/manifest/dependencies.types.ts";
import { parseProjectDeclaration } from "../../project/project-config.ts";
import { editProjectDeclaration } from "../../ticket-mode/settings-view/settings-edit.ts";
import { diagnose } from "../doctor/diagnose.ts";
import type { DoctorDependencies } from "../doctor/doctor-dependencies.types.ts";
import type { RepairSeams } from "../doctor/doctor-repair.types.ts";
import { editHostFile } from "../doctor/doctor-repair/real-repair-seams.ts";
import type { Check } from "../doctor/rows/check-row.types.ts";
import { type OnboardDependencies } from "../onboard.ts";
import { PromptCancelledError } from "../prompts/prompts.ts";
import type { Prompts } from "../prompts/prompts.types.ts";
import type { ShellReading } from "../shell-command/shell-command.types.ts";
import type { DiagnoseRun, GraphqlOf, GreenPart, HomeOf, NewTrackerTeamOptions, ProjectMachineParts, RealDoctorParts } from "./onboard-doctor-fixture.types.ts";
import { BROWSERS_READY, hostOf, KEY, linearKnowsTheKey, NO_PROMPTS, onboardWorld, PEM, STACK_LISTED } from "./onboard-world-fixture.ts";
import { pluginWorld } from "./onboard-world-fixture/example-plugin.ts";

export const TRACKER_ROWS = ["tracker states", "ticket label", "dependency epic"];


/**
 * A fake home for HEY-8's offers: the doctor is the real one, the Linear plugin's rows and repairs are the real ones, and Linear is a stub workspace whose one team is `team`. `confirm` answers each offer, `over`
 * replaces onboard's deps, and `refuse` names a mutation the workspace refuses. The fake onboard keeps the key it was given in memory, so the doctor's readings of it are answered here. `startedOn` holds the epic the host file named each time the board's instance was started,
 * which is what the running board has read. `machine` answers what else the doctor and its repairs see of the machine at `home`.
 */
export function newTrackerTeam({ confirm, over = {}, team = newTeam("ZZ"), refuse, machine = () => ({}) }: NewTrackerTeamOptions) {
  const world = stubLinear({ teams: [team], ...(refuse !== undefined && { refuse }) });
  const offered: string[] = [];
  let home = "";
  const rows: Check[][] = [];
  const answers: string[] = [];
  const base = onboardWorld({ platform: "linux", diagnose: realDoctorOf({ home: () => home, world, rows, machine }), prompts: offeringPrompts(offered, confirm), fetch: linearKnowsTheKey, ...over }, answers, pluginWorld(() => home).runOver);
  home = base.home;
  seedTrackerHome(home, base.stored, answers);
  const startedOn: unknown[] = [];
  return { ...base, deps: recordingStarts(base.deps, () => home, startedOn), world, offered, rows, tracker: () => trackerReadingsOf(rows), startedOn };
}

function seedTrackerHome(home: string, stored: Map<string, string>, answers: string[]): void {
  const pem = join(home, "example-reviewer.pem");
  writeFileSync(pem, PEM);
  answers.push(pem);
  stored.set("keychain:agent-org-linear", KEY);
  mkdirSync(join(home, ".atomaut"), { recursive: true });
  writeFileSync(join(home, ".atomaut", "host.json"), JSON.stringify({ tickets: { pick: { team: "ZZ" }, providers: { tracker: { provider: "linear", workingState: "In Progress", plannedState: "Planned" } } } }));
}

const keyOrFile = (path: string): string => (path.endsWith("linear.key") ? KEY : readFileSync(path, "utf8"));

function realDoctorOf({ home, world, rows, machine }: RealDoctorParts): DiagnoseRun {
  return async () => {
    const seams = { editHostFile: (edits) => editHostFile(join(home(), ".atomaut", "host.json"), edits, new Date()) } as Pick<RepairSeams, "editHostFile"> as RepairSeams;
    const doctor = greenWithKeyRead(home());
    const { seams: more = {}, ...seen } = machine(home(), doctor);
    rows.push(await diagnose({ ...doctor, readFile: keyOrFile, fetch: world.fetch, repairs: { ...seams, ...more }, ...seen }));
    return present(rows.at(-1), "the last row the doctor produced");
  };
}

function offeringPrompts(offered: string[], confirm: boolean | "cancel" | undefined): Prompts {
  return { ...NO_PROMPTS, confirm: async ({ message, initial }) => {
    if (message.startsWith("Answer a short interview")) return false;
    offered.push(`${message} [${initial ? "yes" : "no"}]`);
    if (confirm === "cancel") throw new PromptCancelledError();
    if (confirm === undefined) throw new Error(`nothing is asked of this run: ${message}`);
    return confirm;
  } };
}

function trackerReadingsOf(rows: Check[][]) {
  return present(rows.at(-1), "the last row the doctor produced").filter(({ name }) => TRACKER_ROWS.includes(name)).map(({ name, ok: passed, warning = false }) => [name, passed, warning]);
}

function recordingStarts(onboardDependencies: OnboardDependencies, home: HomeOf, startedOn: unknown[]): OnboardDependencies {
  return { ...onboardDependencies, startServices: (names) => {
    if (names.includes("instance")) startedOn.push(hostOf(home()).tickets.dependencyEpic ?? null);
    return onboardDependencies.startServices(names);
  } };
}

function greenWithKeyRead(home: string): DoctorDependencies {
  const doctor = greenDoctor(home);
  return { ...doctor, exec: (file, arguments_) => (file === "security" ? { status: 0, stdout: KEY, stderr: "" } : doctor.exec(file, arguments_)) };
}

/**
 * The doctor's readings of the fake `home`, each green: what `atomaut doctor` asks, answered for a machine with every secret and install in place. Linear is a stub workspace whose one team is set up and has the
 * label Ticket mode, so nothing reaches the network. The code host's checks ask `gh`, which lists the stacking extension and finds no clone with a GitHub remote. The code host plugin's identity rows mint a token for the reviewer's App on a ticket-only host too: the minter answers one.
 * @param home the fake home the doctor reads
 */
export function greenDoctor(home: string): DoctorDependencies {
  return { ...greenEnvironment(home), ...greenServices(), ...greenInstalls(), ...greenBoard(), ...greenPlugins(home) };
}

function greenEnvironment(home: string): GreenPart<"env" | "home" | "nodeVersion" | "which" | "readFile" | "exec" | "platform" | "arch" | "exists" | "now"> {
  return {
    env: { HOME: home }, home, nodeVersion: () => "v24.21.0", which: () => "/usr/local/bin/tool", readFile: (path) => readFileSync(path, "utf8"),
    exec: greenProgram, platform: "linux", arch: "x64", exists: () => true, now: () => Date.now(),
  };
}

function greenProgram(file: string, arguments_: readonly string[]): ExecResult {
  if (file === "claude") return { status: 0, stdout: "linear: https://mcp.linear.app/mcp (HTTP) - Connected\n", stderr: "" };
  if (file === "gh") return { status: 0, stdout: arguments_[0] === "extension" ? STACK_LISTED : "[]", stderr: "" };
  if (file === "which" && arguments_[0] === "codex") return { status: 0, stdout: "/usr/local/bin/codex\n", stderr: "" };
  if (file === "codex") return { status: 0, stdout: "", stderr: "" };
  if (file === "node" && arguments_[0]?.endsWith("plugins/github/app-token.ts")) return { status: 0, stdout: "ghs_minted\n", stderr: "" };
  return { status: null, stdout: "", stderr: "cannot start" };
}

function greenServices(): GreenPart<"mode" | "serviceState" | "answers" | "healthy" | "unitProblem" | "pnpmVersion" | "probe" | "fetch" | "hostPlace"> {
  return {
    mode: () => 0o600, serviceState: () => "running", answers: async () => true, healthy: async () => true, unitProblem: () => null,
    pnpmVersion: () => ({ version: "10.34.5", via: "npm exec" as const }),
    probe: async () => 200,
    fetch: stubLinear({ teams: [{ ...newTeam("FAKE"), states: [...newTeam("FAKE").states, { name: "Planned", type: "unstarted" }], labels: [{ name: "Ticket mode", isGroup: false }] }] }).fetch,
    hostPlace: async () => ({ kind: "no-project" }),
  };
}

function greenInstalls(): GreenPart<"herdrPlace" | "updateStatus" | "updatesOff" | "herdrIntegrations" | "herdrVersion" | "herdrPlugins" | "herdrStatus" | "standingFolders" | "uiBuild" | "instanceVersion" | "pluginCopies" | "releaseTags"> {
  return {
    herdrPlace: () => ({ kind: "unit", where: "/user.slice/atomaut-herdr.service" }), updateStatus: () => ({ kind: "absent" }), updatesOff: () => false,
    herdrIntegrations: () => ({ status: 0, stdout: "claude: current (v10)\ncodex: current (v8)\n", stderr: "" }), herdrVersion: () => "herdr 0.9.3", herdrPlugins: () => null, herdrStatus: () => ({ kind: "absent" }), standingFolders: () => [],
    uiBuild: () => ({ found: "/t/ui-build", declared: true, looked: "/t/ui-build", version: "v0.280.0" }),
    instanceVersion: () => "v0.280.0", pluginCopies: () => [], releaseTags: () => [],
  };
}

function greenBoard(): GreenPart<"drain" | "runs" | "longWaits" | "boardFigures" | "reliabilityWatches" | "watchdog"> {
  return {
    drain: () => ({ kind: "none" }), runs: () => [], longWaits: () => [], boardFigures: async () => null, reliabilityWatches: () => null, watchdog: () => null,
  };
}

function greenPlugins(home: string): GreenPart<"plugins" | "reviewing" | "declaredRepositories" | "reviewerRefusals" | "reviewerMissing" | "flakes" | "chromium" | "agentOrgPlugins" | "shellCommand"> {
  return {
    plugins: (input) => ({ states: { readable: true, plugins: input.wanted.map((plugin) => ({ plugin, installs: [], loads: true, why: null, installPath: null })) }, unreachable: [], rows: [], contracts: [] }),
    reviewing: { ...gateHelpers(), loadGate: async () => undefined, gateRefusal: () => null }, declaredRepositories: async () => [], reviewerRefusals: () => [], reviewerMissing: () => null, flakes: () => ({ limit: 3, days: 7, tests: [] }),
    chromium: () => BROWSERS_READY, agentOrgPlugins: fakeAgentOrgPlugins(),
    shellCommand: () => installedShell(home),
  };
}

/**
 * The `agent-org` command a green fake home finds: a file on PATH whose copy is the installed tool.
 * @param home the fake home the command is found in
 */
function installedShell(home: string): ShellReading {
  const command = join(home, "bin", "agent-org");
  return { kind: "file", said: command, launcher: command, copyRoot: join(home, ".atomaut", "tool", "current"), defined: { file: command, line: null }, comparison: { kind: "installed" }, noInstall: false };
}

/** What a profile run does not ask for, put in the new machine's `home`: the tracker's key and the App's. */
export function seedNewMachine(home: string): void {
  writeFileSync(join(home, ".atomaut", "linear.key"), KEY, { mode: 0o600 });
  mkdirSync(join(home, ".atomaut", "apps"), { recursive: true });
  writeFileSync(join(home, ".atomaut", "apps", "example-reviewer.pem"), PEM, { mode: 0o600 });
}

/**
 * A project at `home` whose declaration names a board its organisation `acme` does not hold: what the doctor reads of it, the write its repair makes, and GitHub as `gh` and the minter answer for it, over `doctor`.
 * `boards` lists what GitHub holds.
 */
export function projectWithoutABoard() {
  const boards: string[] = [];
  let projectPath = "";
  const machine = (home: string, doctor: DoctorDependencies) => {
    projectPath = join(home, "project.json");
    declareProjectFile(projectPath);
    return projectMachine({ home, doctor, projectPath: () => projectPath, graphql: (query) => boardGraphql(boards, query) });
  };
  return { boards, machine, declaredBoard: () => JSON.parse(readFileSync(projectPath, "utf8")).tracker[0].board };
}

function declareProjectFile(path: string): void {
  if (!existsSync(path)) {
    writeFileSync(path, JSON.stringify({ schema: 1, tracker: [{ key: "", repo: "acme/app", board: { owner: "acme", number: 7 } }], code: [{ key: "", repo: "acme/app" }] }));
  }
}

function projectMachine({ home, doctor, projectPath, graphql }: ProjectMachineParts) {
  return {
    hostPlace: async () => ({ kind: "skipped" as const }),
    declaredProject: async () => parseProjectDeclaration(readFileSync(projectPath(), "utf8"), projectPath()),
    exec: projectExec(doctor, graphql),
    seams: { editProjectFile: (edits: Parameters<RepairSeams["editProjectFile"]>[0]) => editProjectDeclaration({ hostPath: join(home, ".atomaut", "host.json"), projectPath: projectPath() }, edits) },
  };
}

function projectExec(doctor: DoctorDependencies, graphql: GraphqlOf): DoctorDependencies["exec"] {
  return ((file, arguments_, options) => {
    const query = arguments_.find((argument) => argument.startsWith("query="));
    if (file === "gh" && query !== undefined) return { status: 0, stdout: JSON.stringify({ data: graphql(query) }), stderr: "" };
    if (file === "node" && arguments_[1] === "installed") return { status: 0, stdout: JSON.stringify({ appSlug: "example-reviewer", missing: [] }), stderr: "" };
    return doctor.exec(file, arguments_, options);
  }) as DoctorDependencies["exec"];
}

function boardGraphql(boards: string[], query: string): unknown {
  if (query.includes("repositoryOwner")) return { repositoryOwner: { __typename: "Organization", id: "O_1" } };
  if (query.includes("createProjectV2")) {
    boards.push("acme#1");
    return { createProjectV2: { projectV2: { number: 1 } } };
  }
  return { organization: { projectsV2: { nodes: [] }, projectV2: boards.length === 0 ? null : { id: "P_1" } } };
}
