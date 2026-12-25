// @ts-check
import { readFileSync, realpathSync, renameSync, statSync } from "node:fs";
import { join } from "node:path";
import { RUN_ROOT_ENV } from "../../test-host/private-tmp.ts";
import { realExecAsync } from "../../plugins/real-seams.ts";
import type { ExecResult, Repair, RepairResult, RepairRuns } from "../../plugins/manifest.ts";
import { loadedCodeHost } from "../../plugins/code-host-slot.ts";
import { type Edit, spliceJson } from "../../ticket-mode/settings-view/json-edit.ts";
import { ensureCloned } from "../../ticket-mode/worktree-ready/org-repos.ts";
import { defaultGit } from "../../ticket-mode/worktree-ready/worktree.ts";
import { ensureBun, realBunDeps as realBunDependencies } from "../programs/bun.ts";
import { installHerdr, realHerdrInstallDeps as realHerdrInstallDependencies } from "../herdr/herdr-install.ts";
import { reinstallPlugin } from "../herdr-upkeep.ts";
import { hostFilePath, readOrNull, TOOL_ROOT } from "../paths.ts";
import type { Env as Environment } from "../paths.types.ts";
import { defaultServiceDependencies } from "../service.ts";
import { fetchMissingUiBuild } from "../tool-copy/tool-install.ts";
import { writeAtomic } from "../write-atomic.ts";

/** A repair that has something to run: every one but those that name an escalation item. */
export type Runnable = Extract<Repair, { run: unknown }>;

/** A row as the runner reads it: its name, whether it passed or warns, and its repair. `Check` and `PluginCheck` are both this. */
export type RepairableRow = Readonly<{ name: string; ok: boolean; warning?: true; repair?: Repair }>;

/** Who runs the repairs: `doctor --fix`, at a person's terminal or from a worker; or the update service, every ten minutes. */
export type RepairContext = "doctor" | "update";

export type RepairOptions = Readonly<{
  context: RepairContext;
  /** Say what each repair would do, and run none. */
  dryRun: boolean;
  /** Whether a run is live now: a repair that restarts what runs use waits while one is. Asked only when a row needs such a repair. */
  runsLive: () => boolean;
}>;

/** What a repair needs of the machine: each is a seam, so a test runs none of it. */
export type RepairSeams = Readonly<{
  /** Runs `atomaut <args>` as this copy of the tool runs it: its exit status and what it printed. */
  agentOrg: (arguments_: readonly string[]) => Promise<ExecResult>;
  /** Runs a program (`herdr`, `node`, `pnpm`) in `cwd`: its exit status and what it printed. */
  run: (file: string, arguments_: readonly string[], cwd?: string) => Promise<ExecResult>;
  /** Puts the herdr this release pins in place, and answers where; THROWS with the reason. */
  installHerdr: () => Promise<{ path: string; version: string }>;
  /** Renames the file at `path` aside, to `<path>.unreadable-<UTC time>`, and answers the new path; THROWS with the reason. */
  moveAside: (path: string) => string;
  /**
   * Makes the edits `edits` asks for of the host file as it reads now, keeping every other byte and the old file beside it (`<host file>.before-repair-<UTC time>`), and answers that backup's path, or null when
   * `edits` asks for none; THROWS with the reason.
   */
  editHostFile: (edits: (host: Readonly<Record<string, unknown>>) => readonly Edit[]) => string | null;
  /** {@link RepairSeams.editHostFile} for the project's declaration (HEY-8), refused when its reader refuses the result, with the old file kept at `project.json.bak`. */
  editProjectFile: (edits: (project: Readonly<Record<string, unknown>>) => readonly Edit[]) => Promise<string | null>;
  /** Fetches the running release's missing UI build, as `doctor --fix` always has: the line to say, and whether it failed. */
  fetchUiBuild: () => { line: string; failed: boolean };
  /** Clones the repository `owner/name` beside the machine's other clones and records it in the host file's `clones`, and answers the key; THROWS with the reason. */
  cloneRepository: (fullName: string, clones: Readonly<Record<string, string>>) => Promise<string>;
  /**
   * Installs bun when this machine has none, then reinstalls the herdr plugin `repo` (`owner/repo`) where it is, or moves it to `tag`, and makes the terminal run it, as the update moves one (A11-469), and
   * answers what it did; THROWS with the reason.
   */
  reinstallHerdrPlugin: (repository: string, tag?: string) => Promise<string>;
}>;

/**
 * A row that the runner looks at: one that failed, or one that warns.
 * @param row the row, with whether its check passed and whether it warns
 */
export const needsFix = (row: Pick<RepairableRow, "ok" | "warning">): boolean => !row.ok || row.warning === true;

/**
 * The first line of what a repair threw: the line it is said with.
 * @param err what the repair threw, of any kind
 */
export const messageOf = (err: unknown): string => String((err as Error)?.message ?? err).split("\n", 1)[0];

/**
 * A repair that runs `atomaut <args>`: ok when it exits 0, else the first line it printed.
 * @param seams the seams the repair runs its program through
 * @param args the arguments after `atomaut`
 * @param runs the kind of run the repair starts, when it starts one
 */
export function agentOrgRepair(seams: RepairSeams, args: readonly string[], runs?: RepairRuns): Runnable {
  const command = `atomaut ${args.join(" ")}`;
  return {
    says: `run \`${command}\``, ...(runs === undefined ? {} : { runs }),
    run: async () => {
      const result = await seams.agentOrg(args);
      return result.status === 0 ? { ok: true, line: `\`${command}\` ran` } : { ok: false, line: `\`${command}\` failed: ${firstLineOf(result)}` };
    },
  };
}

/**
 * The first line of what a program printed, or its exit status: what a repair line quotes of a program that failed.
 * @param result the program's exit status and what it printed
 */
export function firstLineOf(result: ExecResult): string {
  return (result.stderr || result.stdout).trim().split("\n", 1)[0] || `exit ${result.status ?? result.signal ?? "unknown"}`;
}

/**
 * A repair that runs `file args` (in `cwd`): ok when it exits 0, else the first line it printed.
 * @param seams the seams the repair runs its program through
 * @param target the program to run
 * @param target.file the program to run
 * @param target.args its arguments
 * @param target.cwd the folder it runs in, when given
 */
export function programRepair(seams: RepairSeams, { file, args, cwd }: Readonly<{ file: string; args: readonly string[]; cwd?: string }>): Runnable {
  const command = [file, ...args].join(" ");
  return {
    says: `run \`${command}\``,
    run: async () => {
      const result = await seams.run(file, args, cwd);
      return result.status === 0 ? { ok: true, line: `\`${command}\` ran` } : { ok: false, line: `\`${command}\` failed: ${firstLineOf(result)}` };
    },
  };
}

/**
 * A repair from a function that may throw: its throw is the failed line.
 * @param says the line the repair is said with before it runs
 * @param work the function that does the repair, answering its line or throwing
 */
export function guardedRepair(says: string, work: () => Promise<string> | string): Runnable {
  return {
    says,
    run: async () => {
      try {
        return { ok: true, line: await work() };
      } catch (error) {
        return { ok: false, line: messageOf(error) };
      }
    },
  };
}

/**
 * Runs, one at a time and in the rows' order, the repair of every row that failed or warns, and answers one line for each row it looked at. A row whose repair names an escalation item is said as left for a person;
 * one held back here (the update's own repair inside the update, a restart while a run is live, the start of a service that is not running, inside the update) is said with why. Two rows with the same repair run it once,
 * and THE FIRST ROW THAT CARRIES A FIX DECIDES IT: the machine's service rows, which read the service's state, come before the plugins' sections, whose rows carry the same start without knowing that state. NEVER THROWS: a repair that fails is its line.
 * The caller diagnoses again to see what is left.
 * @param rows every row the doctor answered, in order
 * @param options who runs the repairs, whether this is a dry run, and whether a run is live
 */
export async function repairAll(rows: readonly RepairableRow[], options: RepairOptions): Promise<string[]> {
  const lines: string[] = [];
  const decided = new Map<string, string | null>();
  let live: boolean | undefined;
  const asked: RepairOptions = { ...options, runsLive: () => (live ??= options.runsLive()) };
  for (const row of rows) {
    const line = await repairLine(row, decided, asked);
    if (line !== null) lines.push(line);
  }
  return lines;
}

/**
 * The line for `row`, or null when it has none: `decided` holds why each fix before it was held back, and `options` say who is running them.
 * @param row the row to answer for
 * @param decided why each fix before it was held back, or null when it ran
 * @param options who is running the repairs
 */
function repairLine(row: RepairableRow, decided: Map<string, string | null>, options: RepairOptions): string | Promise<string> | null {
  const { repair } = row;
  if (repair === undefined || !needsFix(row)) return null;
  const held = decided.has(repair.says) ? decided.get(repair.says)! : heldBack(repair, options);
  if (held !== null) {
    decided.set(repair.says, held);
    return `${held}: ${row.name}: ${repair.says}`;
  }
  if (repair.item !== undefined || decided.has(repair.says)) return null;
  decided.set(repair.says, null);
  return options.dryRun ? previewed(row.name, repair) : attempted(row.name, repair);
}

/**
 * Runs `repair` and answers its line; a repair that throws is a failed line.
 * @param name the row's name
 */
async function attempted(name: string, repair: Runnable): Promise<string> {
  const result = await repair.run().catch((error: unknown): RepairResult => ({ ok: false, line: messageOf(error) }));
  return result.ok ? `repaired ${name}: ${result.line}` : `could not repair ${name}: ${result.line}`;
}

/**
 * What `--dry-run` says of `repair`: its preview when it has one, else what it says it does. Nothing is changed.
 * @param name the row's name
 */
async function previewed(name: string, repair: Runnable): Promise<string> {
  if (repair.preview === undefined) return `would repair ${name}: ${repair.says}`;
  const preview = await repair.preview().catch((error: unknown): RepairResult => ({ ok: false, line: messageOf(error) }));
  return `would repair ${name}: ${preview.line}`;
}

/**
 * Why a repair is not run here, or null when it runs. The update runs none that creates something in a shared service (`Repair.creates`, HEY-8): `doctor --fix` and onboarding do.
 * A repair whose fix is a person's names its escalation item (`access`: a login or a secret; `frozen`: a pinned tool or the machine's setup), and is never run.
 * The update holds back a repair that restarts what live runs use while one is live, and a service that is not running, which may be a person's choice (the watchdog's upkeep leaves a stopped watchdog).
 * @param repair the repair to judge
 * @param options who is running the repairs, and whether a run is live
 * @param options.context `doctor` or `update`, who is running them
 * @param options.runsLive whether a run is live now
 */
function heldBack(repair: Repair, { context, runsLive }: RepairOptions): string | null {
  if (repair.item !== undefined) return `left for a person (${repair.item})`;
  if (repair.creates !== undefined && context === "update") return "left for `atomaut doctor --fix`, since the update creates nothing a person has not asked for";
  if (repair.runs === "update" && context === "update") return "left to the update that is running now";
  if (repair.runs === "install" && context === "update") return "left to `atomaut doctor --fix`, since the update installs a plugin only once per release";
  if (repair.runs === "restart" && runsLive()) return "waits until no run is live, since it restarts what the live runs use";
  if (repair.runs === "start" && context === "update") return "left as it is by the update, since a service that is not running may be a person's choice (`atomaut stop`, an onboard opt-out); `atomaut doctor --fix` starts it";
  return null;
}

/** What a real seam answers when the test runner is running: nothing is started, for every program a repair runs. */
const UNDER_TESTS = "refused: a test never runs a repair's real program (A11-500); inject RepairSeams";

const underTests = (environment: Environment): boolean => Boolean(environment[RUN_ROOT_ENV]);
const refusedUnderTests: ExecResult = { status: null, stdout: "", stderr: UNDER_TESTS, spawnError: UNDER_TESTS, signal: null };

/** How long one repair's program may run: an install or a clone takes minutes. */
const REPAIR_TIMEOUT_MS = 600_000;

/**
 * The real seams: `atomaut` is this copy's own `src/bin.ts` under this `node`, since the `atomaut` on PATH may be the very thing that is wrong. Each refuses under the test runner.
 * @param target the machine the repairs run on
 * @param target.env the environment, which marks a test run
 * @param target.home the user's home folder
 * @param target.platform the operating system
 * @param target.arch the processor architecture
 */
export function realRepairSeams({ env, home, platform, arch }: Readonly<{ env: Environment; home: string; platform: NodeJS.Platform; arch: string }>): RepairSeams {
  const machine = { env, home, platform, arch };
  return { ...programSeams(machine), ...hostFileSeams(env, home), ...cloneSeams(env, home), ...pluginSeams(machine) };
}

type Machine = Readonly<{ env: Environment; home: string; platform: NodeJS.Platform; arch: string }>;

function programSeams({ env, home, platform, arch }: Machine): Pick<RepairSeams, "agentOrg" | "run" | "installHerdr" | "fetchUiBuild"> {
  const bin = join(TOOL_ROOT, "src", "bin.ts");
  return {
    agentOrg: (arguments_) => (underTests(env) ? Promise.resolve(refusedUnderTests) : realExecAsync(process.execPath, [bin, ...arguments_], { timeoutMs: REPAIR_TIMEOUT_MS })),
    run: (file, arguments_, cwd) => (underTests(env) ? Promise.resolve(refusedUnderTests) : realExecAsync(file, arguments_, { timeoutMs: REPAIR_TIMEOUT_MS, ...(cwd === undefined ? {} : { cwd }) })),
    installHerdr: () => (underTests(env) ? Promise.reject(new Error(UNDER_TESTS)) : installHerdr(realHerdrInstallDependencies({ home, env, platform, arch }))),
    fetchUiBuild: () => (underTests(env) ? { line: UNDER_TESTS, failed: true } : fetchMissingUiBuild(TOOL_ROOT)),
  };
}

function hostFileSeams(environment: Environment, home: string): Pick<RepairSeams, "moveAside" | "editHostFile" | "editProjectFile"> {
  return {
    moveAside: (path) => moveFileAside(environment, path),
    editHostFile: (edits) => {
      if (underTests(environment)) throw new Error(UNDER_TESTS);
      return editHostFile(hostFilePath(environment, home, readOrNull), edits, new Date());
    },
    editProjectFile: (edits) => editProjectFileOf({ env: environment, home }, edits),
  };
}

function moveFileAside(environment: Environment, path: string): string {
  if (underTests(environment)) throw new Error(UNDER_TESTS);
  const aside = `${path}.unreadable-${stampOf(new Date())}`;
  renameSync(path, aside);
  return aside;
}

async function editProjectFileOf({ env, home }: Readonly<{ env: Environment; home: string }>, edits: Parameters<RepairSeams["editProjectFile"]>[0]): Promise<string | null> {
  if (underTests(env)) throw new Error(UNDER_TESTS);
  const { editProjectDeclaration } = await import("../../ticket-mode/settings-view/settings-edit.ts");
  return editProjectDeclaration({ hostPath: hostFilePath(env, home, readOrNull) }, edits);
}

function cloneSeams(environment: Environment, home: string): Pick<RepairSeams, "cloneRepository"> {
  return {
    cloneRepository: (fullName, clones) => {
      if (underTests(environment)) return Promise.reject(new Error(UNDER_TESTS));
      const name = fullName.slice(fullName.indexOf("/") + 1);
      return ensureCloned({ name, fullName }, { clones, recordClone: () => {}, hostFile: hostFilePath(environment, home, readOrNull), codeHost: loadedCodeHost(environment), git: defaultGit });
    },
  };
}

function pluginSeams({ env, home, platform, arch }: Machine): Pick<RepairSeams, "reinstallHerdrPlugin"> {
  return {
    reinstallHerdrPlugin: async (repository, tag) => {
      if (underTests(env)) throw new Error(UNDER_TESTS);
      const bun = await ensureBun(realBunDependencies({ home, env, platform, arch }));
      const { herdrPluginWiring } = await importUpdate();
      const did = reinstallPlugin(herdrPluginWiring(defaultServiceDependencies()), repository, tag);
      return bun.installed ? `installed bun at ${bun.path}; ${did}` : did;
    },
  };
}

/** `update.ts`, imported when a repair needs it: it runs `repairAll` from this module, so a static import would be a cycle. */
const importUpdate = (): Promise<typeof import("../update.ts")> => import("../update.ts");

const stampOf = (now: Date): string => now.toISOString().replaceAll(/[:.]/g, "-");
/** The permission bits of a file's mode. */
const PERMISSION_BITS = 0o777;

/**
 * The real `editHostFile`: the edits spliced into the text, the old text kept beside it with mode 0600, and the file written whole with its own mode.
 * A host file that is a link is written where the link points, so the link stays one.
 * @param hostFile the host file to edit
 * @param edits asks for the edits, given the host file as it reads now
 * @param now the time the backup's name is stamped with
 */
export function editHostFile(hostFile: string, edits: (host: Readonly<Record<string, unknown>>) => readonly Edit[], now: Date): string | null {
  const path = realpathSync(hostFile);
  const text = readFileSync(path, "utf8");
  const wanted = edits(JSON.parse(text) as Record<string, unknown>);
  if (wanted.length === 0) return null;
  const next = spliceJson(text, wanted);
  const backup = `${path}.before-repair-${stampOf(now)}`;
  writeAtomic(backup, text, 0o600);
  writeAtomic(path, next, statSync(path).mode & PERMISSION_BITS);
  return backup;
}
