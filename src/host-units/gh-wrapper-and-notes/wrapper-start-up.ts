/** The installed `gh` wrapper against what `host.json` declares, and the instance's start-up check of it. */

import { readFileSync } from "node:fs";

import { GITHUB_ROLES, type GithubRole, homeHostConfig, roleIdentity } from "../../host/host-config.ts";
import type { CodeHostWrapper } from "../../plugins/contracts/code-host.ts";
import { wrapperInputsOf } from "../../plugins/handed-to-plugins/host-place.ts";
import type { LineReporter, LineReporterOption, MintFailureRow, ReadFileOption, RerenderOutcome, RunsFromOption, StartRerender, TargetAnnouncer, WrapperWrite } from "../gh-wrapper-and-notes.types.ts";
import type { ownedIdentityFiles} from "../host-drift-findings-and-notes/identity-files-findings.ts";
import { wrapperFile, wrapperOf } from "../host-drift-findings-and-notes/identity-files-findings.ts";
import { type HostConfig, textOf } from "../shipped-unit-texts-and-declarations.ts";
import { writeGhWrapper } from "./wrapper-write.ts";

/**
 * THE INSTANCE'S START-UP: the detector's reading, LOUDLY (an `ERROR` line), then a re-render of the whole wrapper through `writeGhWrapper` when it has
 * diverged, logged as a re-render. A refused re-render is logged and returned, and the instance stays up: it must never run silent, and it need not die for it.
 * Every declared role whose mint fails is logged with its reason, on every start.
 * @param given the start-up's host and wrapper inputs
 * @param given.err writes each ERROR and re-render line, stderr by default
 */
export function startupGhWrapper({ err: reportLine = (line) => process.stderr.write(line), ...dependencies }: Parameters<typeof ghWrapperDivergence>[0] & LineReporterOption & RunsFromOption = {}) {
  const wrapper = wrapperOf(dependencies);
  if (wrapper === null) return { divergence: null, rerendered: null, refused: null, mints: [] };
  const host = dependencies.host ?? homeHostConfig();
  const divergence = ghWrapperDivergence({ ...dependencies, host, wrapper });
  const { rerendered, refused } = divergence === null ? { rerendered: null, refused: null }
    : rerenderAtStart(divergence, { ...dependencies, host, wrapper, err: reportLine });
  const inputs = wrapperInputsOf(host);
  const mints = appRolesOf(host).map((role) => ({ role, failure: wrapper.mintFailure(inputs, role) }));
  reportMintFailures(mints, reportLine);
  return { divergence, rerendered, refused, mints };
}

function reportMintFailures(mints: MintFailureRow[], reportLine: LineReporter): void {
  for (const { role, failure } of mints) {
    if (failure !== null) reportLine(`ERROR app role ${role}: its token mint failed: ${failure}\n`);
  }
}

function rerenderAtStart(divergence: string, { err, wrapper, ...dependencies }: StartRerender): RerenderOutcome {
  err(`ERROR gh wrapper: ${divergence}\n`);
  const outcome = rewriteInstalledWrapper(wrapper, dependencies, (target) => err(`re-rendered ${target} from host.json: ${divergence}\n`));
  if (outcome.refused !== null) err(`ERROR gh wrapper NOT re-rendered: ${outcome.refused}. The instance starts anyway, and the installed wrapper is left as it is.\n`);
  return outcome;
}

/**
 * Re-renders the installed wrapper when there is one. A start never creates the wrapper, since a missing file is what `host:install` is for.
 * @param wrapper the activated code host's wrapper
 * @param dependencies the host, and the reader the wrapper is found and read with
 * @param announce called with the path of each file it re-renders
 */
function rewriteInstalledWrapper(wrapper: CodeHostWrapper, dependencies: Omit<StartRerender, "err" | "wrapper">, announce: TargetAnnouncer): RerenderOutcome {
  const file = wrapperFile(wrapper, dependencies);
  if (textOf(file.target, dependencies.read ?? readFileSync) !== null) return rewriteWrapper(file, { host: dependencies.host, read: dependencies.read, runsFrom: dependencies.runsFrom, wrapper }, announce);
  return { rerendered: null, refused: `there is no wrapper at ${file.target}, and a start does not create the file every agent's PATH resolves` };
}

function rewriteWrapper(file: ReturnType<typeof wrapperFile>, writeDependencies: WrapperWrite, announce: TargetAnnouncer): RerenderOutcome {
  let rerendered: string | null = null;
  try {
    rerendered = writeShippedWrapper(file, writeDependencies);
    return announced(rerendered, announce);
  } catch (error) {
    return { rerendered, refused: String((error as Error)?.message ?? error).split("\n", 1)[0] };
  }
}

function writeShippedWrapper({ target, mode, expected }: ReturnType<typeof wrapperFile>, writeDependencies: WrapperWrite): string {
  if (expected === null) throw new Error("the shipped copy could not be read");
  writeGhWrapper({ target, mode, text: expected, ...writeDependencies });
  return target;
}

function announced(target: string, announce: TargetAnnouncer): RerenderOutcome {
  announce(target);
  return { rerendered: target, refused: null };
}

/**
 * What is wrong with the installed `gh` wrapper, said as a reason, or `null` when it is the one `host.json` declares: no file, a file that is not the shipped
 * rendering of the declaration, or a table that names no App while the host declares one. The reason says which, so `doctor` and the start-up can name the fix.
 * A code host with no wrapper has nothing to diverge from.
 * @param dependencies where the wrapper is found, and the host and reader it is compared with
 * @returns the reason, or null
 */
export function ghWrapperDivergence(dependencies: Parameters<typeof ownedIdentityFiles>[0] & ReadFileOption = {}): string | null {
  const wrapper = wrapperOf(dependencies);
  if (wrapper === null) return null;
  const host = dependencies.host ?? homeHostConfig();
  const { read = readFileSync } = dependencies;
  const { target } = wrapperFile(wrapper, { ...dependencies, host });
  return wrapper.divergence(wrapperInputsOf(host), { target, installed: textOf(target, read) });
}

/**
 * The Apps a host declares, as the roles `GITHUB_ROLES` names that are `github-apps`.
 * @param host the host config whose role modes are read
 */
function appRolesOf(host: Readonly<HostConfig>): GithubRole[] {
  return GITHUB_ROLES.filter((role) => roleIdentity(host, role).mode === "github-apps");
}
