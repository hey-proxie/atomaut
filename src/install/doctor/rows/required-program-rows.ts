// @ts-check
/**
 * CHECK THE PROGRAMS AN INSTALL NEEDS: Node, pnpm, the launcher and Chromium.
 */

import { BUILD_LABELS, isBuildStarting, PLAYWRIGHT_CLI } from "../../programs/chromium.ts";
import { COREPACK_FIXES, TOOL_PNPM_VERSION } from "../../programs/pnpm.ts";
import type { PnpmRunner } from "../../programs/pnpm.types.ts";
import { updateRepair } from "../atomaut-repairs.ts";
import type { DoctorDependencies } from "../doctor-dependencies.types.ts";
import { programRepair } from "../doctor-repair/repair-makers.ts";
import { failed, ok, withRepair } from "./check-row.ts";
import type { Check } from "./check-row.types.ts";

export const MIN_NODE_MAJOR = 24;

/** The command that shows why a runner cannot start the pinned pnpm, as a person types it. */
const RUNNER_COMMAND: Record<PnpmRunner, string> = {
  "corepack beside node": `corepack pnpm@${TOOL_PNPM_VERSION} --version`,
  "corepack on PATH": `corepack pnpm@${TOOL_PNPM_VERSION} --version`,
  "npm exec": `npm exec --yes pnpm@${TOOL_PNPM_VERSION} -- --version`,
};

/**
 * The `launcher`'s row: where it is when it is on PATH, else the failure and the fix that puts it there.
 * @param launcher where `atomaut` is found on PATH, or null when it is not
 */
export function launcherCheck(launcher: string | null): Check {
  return launcher === null
    ? failed("launcher", "`atomaut` is not on PATH", `add its directory to PATH: export PATH="$HOME/.local/bin:$PATH" in your shell's rc file`)
    : ok("launcher", launcher);
}

/**
 * Install and update run one pinned pnpm through corepack beside node, a corepack on PATH, or `npm exec`; a machine where none can start it can install nothing.
 * @param dependencies the doctor's readings of this machine, which say which pnpm answers and through what
 */
export function pnpmCheck(dependencies: DoctorDependencies): Check {
  const { version, via } = dependencies.pnpmVersion();
  if (version === TOOL_PNPM_VERSION) return ok("pnpm", `${version} through ${via}, which install and update use`);
  if (via === null) return failed("pnpm", `pnpm ${TOOL_PNPM_VERSION} cannot run: there is no corepack beside node or on PATH, and no npm to run \`npm exec\` with`, `run \`${COREPACK_FIXES[0]}\` or \`${COREPACK_FIXES[1]}\``);
  const addCorepack = `or add corepack with \`${COREPACK_FIXES[0]}\` or \`${COREPACK_FIXES[1]}\``;
  const detail = version === null ? `pnpm ${TOOL_PNPM_VERSION} cannot run through ${via}` : `pnpm ${TOOL_PNPM_VERSION} was asked for and ${version} answered`;
  return failed("pnpm", detail, `run \`${RUNNER_COMMAND[via]}\` to see why, ${addCorepack}`);
}

export function nodeCheck(dependencies: DoctorDependencies): Check {
  const version = dependencies.nodeVersion();
  const install = `install Node ${MIN_NODE_MAJOR} or newer from https://nodejs.org, or with your version manager (\`fnm install ${MIN_NODE_MAJOR}\`, \`nvm install ${MIN_NODE_MAJOR}\`)`;
  if (version === null) return failed("node", "no `node` on PATH", install);
  const major = Number(/^v?(\d+)\./.exec(version)?.[1]);
  return major >= MIN_NODE_MAJOR ? ok("node", version) : failed("node", `${version} is older than ${MIN_NODE_MAJOR}`, install);
}

/**
 * One check per Chromium build, so each names what it lacks. A missing binary is fixed by the browser install, which the person runs; missing libraries by
 * `install-deps`, which runs as root and is never run from here (A11-151). `ticket:capture` needs both builds, so each is checked.
 * @param dependencies the doctor's readings of this machine, including its Chromium report and its repairs
 */
export function chromiumChecks(dependencies: DoctorDependencies): Check[] {
  const report = dependencies.chromium();
  if (report.unchecked !== null) return [withRepair(failed("chromium", `cannot be checked: ${report.unchecked}`, "run `atomaut update`, which installs this checkout's dependencies"), updateRepair(dependencies))];
  const { repairs } = dependencies;
  return report.builds.map((build) => chromiumBuildCheck(build, repairs));
}

function chromiumBuildCheck(build: ReturnType<DoctorDependencies["chromium"]>["builds"][number], repairs: DoctorDependencies["repairs"]): Check {
  const label = BUILD_LABELS[build.build];
  if (isBuildStarting(build)) return ok(label, build.binary ?? "");
  if (build.binary === null) return noBrowserCheck(label, repairs);
  const asRoot = `run \`sudo node ${PLAYWRIGHT_CLI} install-deps chromium\``;
  return withRepair(failed(label, `lacks ${build.missing.join(", ")}`, asRoot), { item: "access", says: `${asRoot} as root` });
}

function noBrowserCheck(label: string, repairs: DoctorDependencies["repairs"]): Check {
  return withRepair(failed(label, "no browser is installed", `run \`node ${PLAYWRIGHT_CLI} install chromium\``),
    repairs === undefined ? undefined : programRepair(repairs, { file: "node", args: [PLAYWRIGHT_CLI, "install", "chromium"] }));
}
