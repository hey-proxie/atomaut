/** The seams the real hook runs with: the session, the host's state directory, the project's trackers and the code host's pull requests. */
import type { Seams, StopPr } from "../agents/worker-stop-hook.types.ts";
import { rows } from "../plugins/rows.ts";
import type { Gh } from "../worker-state/index.types.ts";
import { ghRowLook } from "../worker-state/row-resolution.ts";
import type { ProjectCode, SeamModules } from "./live-seams.types.ts";

/**
 * The seams the real hook runs with, each imported when it is first needed (`worker-state/`'s rule): a hook that is allowed on `stop_hook_active` pays for none. `gh` is made when a call is made, so a code host that cannot be loaded fails that call, which every read allows the stop on, rather than the hook. `owns` is `ownsPr` plus the Closes rung, which `ownsPr` does not read: a pull request whose body closes the row by its reference, or by a bare number in the repository the pull request is listed in. A bare Region path belongs to the first code repository, as `region-paths.ts` reads it, and a key the declaration does not list names no repository.
 * @param argv the command-line arguments
 * @param environment the variables the hook was started with
 */
export async function liveSeams(argv: string[], environment: NodeJS.ProcessEnv): Promise<Seams> {
  const session = await sessionOf(argv, environment);
  const modules = await loadSeamModules();
  const { code } = modules.homeProjectDeclaration();
  return {
    session, stateDir: modules.stateEntryPath(""), now: Date.now(), trackers: modules.homeProjectDeclaration().tracker,
    prs: (repository) => pullsOfRepository(repository, liveGh), owns: liveOwns(modules), regionRepos: liveRegionRepos(modules, liveGh, code),
    gh: liveGh, answerPrefix: modules.ANSWER_PREFIX, sessionPrefix: modules.SESSION_PREFIX,
  };
}

/**
 * The `gh` runner the live hook lists and reads through: made when a call is made, so a code host that cannot be loaded fails the call and not the import.
 * @param commandArguments the arguments of the `gh` call
 */
const liveGh: Gh = (commandArguments) => rows().runnerWith({ timeoutMs: 20_000, maxBuffer: 1024 * 1024, echo: false })(commandArguments);

/**
 * The session the hook was started for: `--session`, else the sender of the herdr workspace.
 * @param argv the command-line arguments
 * @param environment the variables the hook was started with
 */
async function sessionOf(argv: string[], environment: NodeJS.ProcessEnv): Promise<string | null> {
  return sessionFlag(argv) ?? await workspaceSession(environment);
}

/**
 * The sender of the herdr workspace the hook was started in.
 * @param environment the variables the hook was started with
 */
async function workspaceSession(environment: NodeJS.ProcessEnv): Promise<string | null> {
  const { defaultRun } = await import("../sessions/prompt-session-program.ts");
  const { resolveSender } = await import("../prompt-session/sender-identity.ts");
  return resolveSender(defaultRun, environment.HERDR_WORKSPACE_ID);
}

/** Imported in this order, which is the order the modules load in. */
export async function loadSeamModules() {
  const { stateEntryPath } = await import("../host/host-config.ts");
  const { homeProjectDeclaration } = await import("../project/project-config.ts");
  const { ownsPr } = await import("../pulls/pr-state/pr-ownership.ts");
  const { closedRefsOf } = await import("../board-truth-audit/row-readings.ts");
  const { declaredRegionFiles } = await import("../specs/region-paths.ts");
  const { splitRegionEntry } = await import("../region-paths/region-entries.ts");
  const { ANSWER_PREFIX, SESSION_PREFIX } = await import("../project/project-vocabulary.ts");
  return { stateEntryPath, homeProjectDeclaration, ownsPr, closedRefsOf, declaredRegionFiles, splitRegionEntry, ANSWER_PREFIX, SESSION_PREFIX };
}

function liveOwns(modules: SeamModules): Seams["owns"] {
  return (claim, pr) => modules.ownsPr(claim, pr) !== null || modules.closedRefsOf(pr.body ?? null).some((ref) => ref.number === claim.row && (ref.repo ?? pr.repo) === claim.trackerRepo);
}

function liveRegionRepos(modules: SeamModules, gh: Gh, code: ProjectCode): Seams["regionRepos"] {
  return (claim) => {
    const fact = ghRowLook(gh)(claim.repo, claim.row);
    if (fact === null) throw new Error(`${claim.repo} has no row ${claim.row}`);
    const repos = (modules.declaredRegionFiles(fact.body ?? "") ?? []).map((entry) => code.find((repository) => repository.key === modules.splitRegionEntry(entry).key)?.repo);
    return [...new Set(repos.filter((repository): repository is string => repository !== undefined))];
  };
}

/**
 * `--session=<label>`, the one flag, for a caller outside a herdr workspace (the same flag `worker:state` takes).
 * @param argv the command-line arguments
 */
function sessionFlag(argv: string[]): string | null {
  const flag = argv.find((argument) => argument.startsWith("--session="));
  return flag === undefined ? null : flag.slice("--session=".length);
}

/**
 * The newest hundred pull requests of `repo`, in any state, each with the repository it was listed from. The code host lists them; THROWS when it cannot, which is not "no pull requests" (the hook allows the stop and
 * says it could not read them).
 * @param repository the repository whose pull requests are listed
 * @param gh the `gh` runner the listing goes through
 */
export function pullsOfRepository(repository: string, gh: Gh): StopPr[] {
  return (rows().pullsListedForStop({ repo: repository, limit: 100, run: gh }) as StopPr[]).map((pr) => ({ ...pr, repo: repository }));
}
