/** What a repair does to this machine for real: the programs it runs, the files it edits, the clones and plugins it installs. Each refuses under the test runner. */
import { readFileSync, realpathSync, renameSync, statSync } from "node:fs";
import { join } from "node:path";

import { loadedCodeHost } from "../../../plugins/activation/code-host-slot.ts";
import type { ExecResult } from "../../../plugins/manifest/dependencies.types.ts";
import { realExecAsync } from "../../../plugins/programs/real-seams.ts";
import { RUN_ROOT_ENV } from "../../../test-host/private-temporary.ts";
import { spliceJson } from "../../../ticket-mode/settings-view/json-edit.ts";
import { ensureCloned } from "../../../ticket-mode/worktree-ready/org-repos.ts";
import { defaultGit } from "../../../ticket-mode/worktree-ready/worktree.ts";
import { installHerdr, realHerdrInstallDependencies } from "../../herdr/herdr-install.ts";
import { reinstallPlugin } from "../../herdr-upkeep/herdr-upkeep.ts";
import { hostFilePath, readOrNull, TOOL_ROOT } from "../../paths.ts";
import type { Environment } from "../../paths.types.ts";
import { ensureBun, realBunDependencies } from "../../programs/bun.ts";
import { defaultServiceDependencies } from "../../service.ts";
import { fetchMissingUiBuild } from "../../tool-copy/tool-install.ts";
import type * as updateModule from "../../update.ts";
import { writeAtomic } from "../../write-atomic.ts";
import type { HostFileEdits, HostFileLocation, RepairMachine, RepairSeams } from "../doctor-repair.types.ts";

/** What a real seam answers when the test runner is running: nothing is started, for every program a repair runs. */
const UNDER_TESTS = "refused: a test never runs a repair's real program (A11-500); inject RepairSeams";

const isUnderTests = (environment: Environment): boolean => {
  const runRoot = environment[RUN_ROOT_ENV];
  return Boolean(runRoot);
};

const refusedUnderTests: ExecResult = { status: null, stdout: "", stderr: UNDER_TESTS, spawnError: UNDER_TESTS };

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
export function realRepairSeams({ env, home, platform, arch }: RepairMachine): RepairSeams {
  const machine = { env, home, platform, arch };
  return { ...programSeams(machine), ...hostFileSeams(env, home), ...cloneSeams(env, home), ...pluginSeams(machine) };
}

function programSeams({ env, home, platform, arch }: RepairMachine): Pick<RepairSeams, "agentOrg" | "run" | "installHerdr" | "fetchUiBuild"> {
  const bin = join(TOOL_ROOT, "src", "bin.ts");
  return {
    agentOrg: (arguments_) => (isUnderTests(env) ? Promise.resolve(refusedUnderTests) : realExecAsync(process.execPath, [bin, ...arguments_], { timeoutMs: REPAIR_TIMEOUT_MS })),
    run: (file, arguments_, cwd) => (isUnderTests(env) ? Promise.resolve(refusedUnderTests) : realExecAsync(file, arguments_, { timeoutMs: REPAIR_TIMEOUT_MS, ...(cwd !== undefined && { cwd }) })),
    installHerdr: () => (isUnderTests(env) ? Promise.reject(new Error(UNDER_TESTS)) : installHerdr(realHerdrInstallDependencies({ home, env, platform, arch }))),
    fetchUiBuild: () => (isUnderTests(env) ? { line: UNDER_TESTS, failed: true } : fetchMissingUiBuild(TOOL_ROOT)),
  };
}

function hostFileSeams(environment: Environment, home: string): Pick<RepairSeams, "moveAside" | "editHostFile" | "editProjectFile"> {
  return {
    moveAside: (path) => moveFileAside(environment, path),
    editHostFile: (edits) => {
      if (isUnderTests(environment)) throw new Error(UNDER_TESTS);
      return editHostFile(hostFilePath(environment, home, readOrNull), edits, new Date());
    },
    editProjectFile: (edits) => editProjectFileOf({ env: environment, home }, edits),
  };
}

function moveFileAside(environment: Environment, path: string): string {
  if (isUnderTests(environment)) throw new Error(UNDER_TESTS);
  const aside = `${path}.unreadable-${stampOf(new Date())}`;
  renameSync(path, aside);
  return aside;
}

async function editProjectFileOf({ env, home }: HostFileLocation, edits: Parameters<RepairSeams["editProjectFile"]>[0]): Promise<string | null> {
  if (isUnderTests(env)) throw new Error(UNDER_TESTS);
  const { editProjectDeclaration } = await import("../../../ticket-mode/settings-view/settings-edit.ts");
  return editProjectDeclaration({ hostPath: hostFilePath(env, home, readOrNull) }, edits);
}

function cloneSeams(environment: Environment, home: string): Pick<RepairSeams, "cloneRepository"> {
  return {
    cloneRepository: (fullName, clones) => {
      if (isUnderTests(environment)) return Promise.reject(new Error(UNDER_TESTS));
      const name = fullName.slice(fullName.indexOf("/") + 1);
      return ensureCloned({ name, fullName }, { clones, recordClone: () => {}, hostFile: hostFilePath(environment, home, readOrNull), codeHost: loadedCodeHost(environment), git: defaultGit });
    },
  };
}

function pluginSeams({ env, home, platform, arch }: RepairMachine): Pick<RepairSeams, "reinstallHerdrPlugin"> {
  return {
    reinstallHerdrPlugin: async (repository, tag) => {
      if (isUnderTests(env)) throw new Error(UNDER_TESTS);
      const bun = await ensureBun(realBunDependencies({ home, env, platform, arch }));
      const { herdrPluginWiring } = await importUpdate();
      const did = reinstallPlugin(herdrPluginWiring(defaultServiceDependencies()), repository, tag);
      return bun.installed ? `installed bun at ${bun.path}; ${did}` : did;
    },
  };
}

/** `update.ts`, imported when a repair needs it: the update it wires runs `repairAll` itself, so a static import would tie the two in a cycle. */
const importUpdate = (): Promise<typeof updateModule> => import("../../update.ts");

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
export function editHostFile(hostFile: string, edits: HostFileEdits, now: Date): string | null {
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
