/**
 * The stand-ins and the throwaway host's files that `loop-load.ts` starts its instance on: nothing a stand-in runs reaches GitHub, herdr or the tailnet, and the host file names the throwaway's ports and key.
 * The host also names a project and has its `gh` wrapper installed, so the instance's start-up check of the wrapper passes and says nothing (HEY-67).
 */
import { chmodSync, cpSync, mkdirSync, rmdirSync, writeFileSync } from "node:fs";
import { delimiter, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { parseHostConfig } from "../../src/host/host-config.ts";
import { MEMINFO_ENV } from "../../src/host/spawn-memory-floor.ts";
import { present } from "../../src/lib/present.ts";
import { loadActive, realPluginDependencies } from "../../src/plugins/active.ts";
import { wrapperInputsOf } from "../../src/plugins/handed-to-plugins/host-place.ts";
import { gateHelpers } from "../../src/plugins/handed-to-plugins/reviewing-gate.ts";
import { defaultCatalog } from "../../src/plugins/registry.ts";
import { BASE_ENV, privateBase } from "../../src/test-host/private-temporary.ts";
import { DOCTOR_ROWS_ENV } from "../../src/ticket-mode/doctor-rows/write.ts";
import { RUNS_CGROUP_ENV } from "../../src/ticket-mode/host-memory/reading.ts";
import { HOST_FILE_ENV } from "../../src/ticket-mode/jobserver/ticket-state-directory.ts";
import { accountMemoryBase, liveMemoryPlaceSeams, memoryBaseOf } from "../../src/ticket-mode/memory-folder/place.ts";
import { providersOfText } from "../../src/ticket-mode/providers/providers.ts";
import { LEGACY_TMP_ROOT_ENV } from "../../src/ticket-mode/run-environment/legacy-temporary.ts";
import { captureHost, HERDR_STUB } from "../../src/ticket-mode/ui-server/capture.ts";
import type { BoardHold, EnvironmentInput, GhHold, HostFilesInput, MemoryBaseRemoval, StandInsInput, ThrowawayRun, ThrowawaySeams } from "./loop-load-stand-ins.types.ts";

export const CHECKOUT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
/** The suite's offline `fetch` but for how it refuses (`loop-load-fetch.ts`), preloaded into the instance: the tracker's reads are refused at once, and never reach Linear with the placeholder key. */
const OFFLINE = new URL("loop-load-fetch.ts", import.meta.url).href;
export const BOARD_KEY = "0123456789abcdef".repeat(3);
/** The project the throwaway host declares as its primary one: a copy of the suite's fixture project. */
const PROJECT_ID = "fixture";
const PROJECT_TREE = join(CHECKOUT, "src", "packaging", "fixtures", "project-tree");
const projectIn = (directory: string): string => join(directory, "project");
/** How long the stand-in `gh` takes per call, in seconds: the ticket's 2 s. */
export const GH_SECONDS = 2;
/** How long the stand-in `herdr` takes per call, in seconds: past the 100 ms a synchronous call is counted as a hold at (`HOLD_MS`), and about what a loaded host takes. */
export const HERDR_SECONDS = 0.15;
/** The tick, the tracker refresh and the feedback sweeps, all this often, so background work is always running while the reads are made. */
export const SWEEP_MS = 1000;
/** How often a quiet board ticks. A board makes no pass before its first tick, so it has to tick; this far apart, a test that stops it once that pass has answered starts no program for a second one, even when its stop is some seconds late. */
const QUIET_TICK_MS = 5000;
/** How often a quiet board refreshes the tracker and sweeps for feedback: longer than any test runs, so it does each only as it starts. */
const QUIET_SWEEP_MS = 10 * 60_000;
/** The period of a board whose passes are asked for (`loop-load-pass.ts`): a value no other timer has, which is how the preload knows the pass's. */
const ASKED_PASS_MS = 2_000_000_017;
/** The preload that makes a board's pass when the test asks (`loop-load-pass.ts`). */
const PASS_PRELOAD = new URL("loop-load-pass.ts", import.meta.url).href;
/** The file in the throwaway folder that asks for a pass. */
export const PASS_START = "pass.start";
/** The file in the throwaway folder where such a board says it has settled: `started` before its pass, `passed` after. */
export const PASS_SETTLED = "pass.settled";
/** The clone sweep's interval: the longest a timer takes, so it never runs. It would check out and install this checkout, the host's one clone, since the project the host declares lets it read that nothing else moves the clone. */
const NO_CLONE_SWEEP_MS = 2 ** 31 - 1;

/** The file in the throwaway folder where the held call of the board thread (`loop-load-hold.ts`) says it began. */
export const HOLD_LOG = "board-thread-hold.log";
/** The preload that holds the board thread when the test asks (`loop-load-hold.ts`). */
const HOLD_PRELOAD = new URL("loop-load-hold.ts", import.meta.url).href;

/** The longest a gated stand-in `gh` waits for its gate, in 50 ms polls (5 minutes): past any test's own timeout, so it never returns on its own while a test runs, and a test that dies without opening the gate still leaves no `gh` behind for long. */
const GATE_POLLS = 6000;

/** The file in the throwaway folder where the stand-ins of a quiet board (`loop-load-quiet.ts`) note what they answered. */
export const QUIET_LOG = "quiet.log";
/** The preload that answers the board's background checks and calms its host's pressure (`loop-load-quiet.ts`). */
const QUIET_PRELOAD = new URL("loop-load-quiet.ts", import.meta.url).href;
/** The memory a quiet board reads of its host: far above the floor under which it starts nothing. */
const AMPLE_MEMORY = "MemTotal: 67108864 kB\nMemAvailable: 62914560 kB\nSwapTotal: 0 kB\nSwapFree: 0 kB\n";

/**
 * The variables the preload that holds the board thread reads (`loop-load-hold.ts`): the file that starts the hold, the gate that ends it and the log it writes.
 * @param directory the directory the three files are in
 */
export const boardHoldIn = (directory: string): BoardHold => ({ env: { LOOP_LOAD_HOLD_START: join(directory, "board-thread.start"), LOOP_LOAD_HOLD_GATE: join(directory, "gh.gate"), LOOP_LOAD_HOLD_LOG: join(directory, HOLD_LOG) } });

/**
 * The throwaway host file, board key and stand-ins in `dir`, and the environment the instance runs in.
 * The stand-ins keep the run off GitHub, herdr and the tailnet, and the systemctl one answers at once, because the tick's read of herdr's start is asynchronous.
 * @param seams the throwaway folder, the instance's ports, and how the stand-ins and the board thread are held
 * @param seams.dir the throwaway folder
 * @param seams.port the instance's port
 * @param seams.uiPort the port of the board's page
 * @param seams.hold how the `gh` stand-in holds its calls
 * @param seams.boardHold the variables that hold the board thread, or null when it is not held
 * @param seams.quiet whether the board makes no background checks and sees a calm host
 * @param seams.passes `asked` for a board that makes a pass only when the test asks
 */
export async function throwaway({ dir, port, uiPort, hold, boardHold, quiet, passes }: ThrowawaySeams): Promise<ThrowawayRun> {
  const stateDirectory = join(dir, "state");
  const stub = join(dir, "stub");
  mkdirSync(stub, { recursive: true });
  const temporaryFolders = Object.values(temporaryPlacesIn(dir));
  for (const folder of temporaryFolders) mkdirSync(folder, { recursive: true });
  await writeHostFiles({ dir, stateDirectory, port, uiPort });
  writeStandIns({ dir, stub, hold });
  return { env: environmentOf({ dir, stub, boardHold, quiet, passes }), ghLog: join(dir, "gh.log"), herdrLog: join(dir, "herdr.log") };
}

async function writeHostFiles({ dir, stateDirectory, port, uiPort }: HostFilesInput): Promise<void> {
  mkdirSync(join(stateDirectory, "tickets"), { recursive: true });
  const host = JSON.stringify(hostFileOf({ dir, stateDirectory, port, uiPort }));
  writeFileSync(join(dir, "host.json"), host, { mode: 0o600 });
  cpSync(PROJECT_TREE, projectIn(dir), { recursive: true });
  await installGhWrapper(host);
  writeFileSync(join(dir, "linear-key"), "placeholder\n", { mode: 0o600 });
  writeFileSync(join(stateDirectory, "tickets", "board.key"), `${BOARD_KEY}\n`, { mode: 0o600 });
}

/**
 * `captureHost`'s ticket-only host, completed with what the start-up check of the `gh` wrapper reads.
 * @param files what the host files are written from
 * @param files.dir the throwaway folder, which the home, the project and the `gh` folders are under
 * @param files.stateDirectory the instance's state folder
 * @param files.port the instance's port
 * @param files.uiPort the port of the board's page
 */
function hostFileOf({ dir, stateDirectory, port, uiPort }: HostFilesInput): Record<string, unknown> {
  return {
    ...captureHost({ checkout: CHECKOUT, stateDir: stateDirectory, binDir: join(dir, "bin"), port, uiPort, keyPath: join(dir, "linear-key") }),
    home: join(dir, "home"),
    primary: PROJECT_ID,
    projects: [{ id: PROJECT_ID, checkout: projectIn(dir) }],
    gh: { workers: join(dir, "workers"), leads: join(dir, "leads"), leadsHeader: [], leadsWorkspaces: [] },
  };
}

/**
 * Writes the `gh` wrapper that `hostFile` declares into its bin folder, which is not on the instance's PATH: its `gh` calls still reach the stand-in. The wrapper is the code host plugin's,
 * which core reaches through the plugin loader, and it is rendered in this process.
 * @param hostFile the text of the throwaway host file
 */
async function installGhWrapper(hostFile: string): Promise<void> {
  const host = parseHostConfig(hostFile, "the throwaway host.json");
  const dependencies = realPluginDependencies({ reviewing: gateHelpers(), env: process.env, stateDir: "", pick: "assigned" });
  const active = await loadActive(providersOfText(hostFile), defaultCatalog(), { deps: dependencies, blocks: ["codeHost"] });
  const { target, mode, expected } = present(active.codeHost().wrapper, "the code host's gh wrapper").file(wrapperInputsOf(host));
  mkdirSync(host.binDir, { recursive: true });
  writeFileSync(target, present(expected, "the text of the gh wrapper"), { mode });
}

function writeStandIns({ dir, stub, hold }: StandInsInput): void {
  for (const program of ["gh", "tailscale"]) writeFileSync(join(stub, program), standIn(program, join(dir, `${program}.log`), hold));
  const herdrHold = hold.kind === "gate" ? `case "$*" in *"agent list"*)\n${holdLines(hold)}esac\n` : `sleep ${HERDR_SECONDS}\n`;
  writeFileSync(join(stub, "herdr"), HERDR_STUB.replace("#!/bin/sh\n", () => `#!/bin/sh\necho "$*" >> '${join(dir, "herdr.log")}'\n${herdrHold}`));
  writeFileSync(join(stub, "systemctl"), `#!/bin/sh\n# loop-load's throwaway systemctl: it logs its arguments and reaches no service manager.\necho "$*" >> '${join(dir, "systemctl.log")}'\nexit 0\n`);
  for (const program of ["gh", "tailscale", "herdr", "systemctl"]) chmodSync(join(stub, program), 0o755);
}

function environmentOf({ dir, stub, boardHold, quiet, passes }: EnvironmentInput): NodeJS.ProcessEnv {
  const hostPath = join(dir, "host.json");
  return { ...process.env, [HOST_FILE_ENV]: hostPath, XDG_CONFIG_HOME: join(dir, "xdg"), PATH: `${stub}${delimiter}${process.env.PATH ?? ""}`,
    NODE_OPTIONS: [process.env.NODE_OPTIONS, `--import=${OFFLINE}`, ...(boardHold === null ? [] : [`--import=${HOLD_PRELOAD}`]), ...(quiet ? [`--import=${QUIET_PRELOAD}`] : []), ...(passes === "asked" ? [`--import=${PASS_PRELOAD}`] : [])].filter(Boolean).join(" "),
    ...temporaryPlacesIn(dir), ...boardHold?.env, [DOCTOR_ROWS_ENV]: "off", ATOMAUT_CLONE_INSTALL_MS: String(NO_CLONE_SWEEP_MS), ...sweepsEvery(quiet ? QUIET_SWEEP_MS : SWEEP_MS), ...(quiet && { ...quietLooks(), ...quietHostIn(dir) }), ...passesEvery(dir, { quiet, passes }) };
}

/**
 * The temporary places of a throwaway board whose folder is `directory`. Its clean-up removes what its own queue does not name, so it must share none of the host's; its memory folders follow from the temp base.
 * @param directory the throwaway folder
 */
const temporaryPlacesIn = (directory: string): Record<string, string> => ({ [BASE_ENV]: join(directory, "private-tmp"), [LEGACY_TMP_ROOT_ENV]: join(directory, "legacy-tmp") });

/**
 * Where the board that runs in `environment` keeps its memory folders.
 * @param environment the throwaway instance's environment
 */
export const memoryBaseIn = (environment: Readonly<NodeJS.ProcessEnv>): string => memoryBaseOf({ ...liveMemoryPlaceSeams(), temporaryBase: privateBase(environment) });

/**
 * Removes a stopped throwaway board's memory base, which is outside its folder, when it is empty. One that is not there is no error; one that cannot be removed is left and said. The account's own is never touched.
 * @param base the board's memory base
 * @param removal the account's own base, and where a base that is left is said
 * @param removal.accountBase the base of the account's own board
 * @param removal.say receives why a base was left
 */
export function removeEmptyMemoryBase(base: string, { accountBase = accountMemoryBase(), say = (line) => { process.stderr.write(`${line}\n`); } }: MemoryBaseRemoval = {}): void {
  try {
    if (base !== accountBase) rmdirSync(base);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") say(`loop-load: the instance's memory base ${base} was left: ${(error as Error).message}`);
  }
}

/**
 * The variables of the board's pass: asked for by a file, else on a timer, further apart on a quiet board.
 * @param directory the throwaway folder, which the files of an asked pass are in
 * @param board whether it is `quiet`, and whether its `passes` are asked for
 * @param board.quiet whether the board is quiet
 * @param board.passes `asked` for a board that makes a pass only when asked
 */
function passesEvery(directory: string, { quiet, passes }: Pick<EnvironmentInput, "quiet" | "passes">): NodeJS.ProcessEnv {
  if (passes === "asked") return { ATOMAUT_TICK_MS: String(ASKED_PASS_MS), LOOP_LOAD_PASS_START: join(directory, PASS_START), LOOP_LOAD_PASS_SETTLED: join(directory, PASS_SETTLED) };
  return { ATOMAUT_TICK_MS: String(quiet ? QUIET_TICK_MS : SWEEP_MS) };
}

/** The variables that make the tracker refresh and the feedback sweeps come every `ms`. */
function sweepsEvery(ms: number): NodeJS.ProcessEnv {
  return { ATOMAUT_TRACKER_MS: String(ms), ATOMAUT_FEEDBACK_MS: String(ms) };
}

/** The variables that put a quiet board's stall look and review start as far apart as its sweeps: on their own minute, a slow host's test lived to see one and a fast host's did not (HEY-539). */
function quietLooks(): NodeJS.ProcessEnv {
  return { ATOMAUT_STALL_LOOK_MS: String(QUIET_SWEEP_MS), ATOMAUT_REVIEW_START_MS: String(QUIET_SWEEP_MS) };
}

/** The variables of a quiet board whose throwaway folder is `directory`, which it writes the memory figures into: the runs' slice is a folder that holds nothing, so systemd is not asked for it. */
function quietHostIn(directory: string): NodeJS.ProcessEnv {
  const meminfo = join(directory, "meminfo");
  writeFileSync(meminfo, AMPLE_MEMORY);
  return { LOOP_LOAD_QUIET_LOG: join(directory, QUIET_LOG), [MEMINFO_ENV]: meminfo, [RUNS_CGROUP_ENV]: join(directory, "runs.slice") };
}

/** The shell lines that hold a call as `hold` says: a sleep of GH_SECONDS, or a wait on the gate file, after which the call is logged to `hold.doneLog`. */
function holdLines(hold: GhHold): string {
  return hold.kind === "gate" ? `i=0\nwhile [ ! -e '${hold.gate}' ] && [ "$i" -lt ${GATE_POLLS} ]; do sleep 0.05; i=$((i + 1)); done\necho "$*" >> '${hold.doneLog}'\n` : `sleep ${GH_SECONDS}\n`;
}

/**
 * A stand-in that appends its arguments to `log`, and for `gh` holds as `hold` says and answers `[]`. A gated `gh` also appends its arguments to `hold.doneLog` when it returns.
 * @param program the stand-in's program name
 * @param log the file its arguments are appended to
 * @param hold how it holds its calls
 */
function standIn(program: string, log: string, hold: GhHold): string {
  const answer = program === "gh" ? `${holdLines(hold)}echo '[]'\n` : "";
  return `#!/bin/sh\n# loop-load's throwaway ${program}: it logs its arguments and reaches nothing.\necho "$*" >> '${log}'\n${answer}exit 0\n`;
}
