// @ts-check
/**
 * The GitHub plugin's doctor rows about what the board needs of GitHub (HEY-8): each project board the declaration names is there, and each App the host declares is installed on the code repositories.
 *
 * NOTHING CHECKED EITHER, so a new project's board was made by hand and a missing installation was found by the first call that failed. `project board <owner>#<number>` asks GitHub for the board each
 * `tracker[]` entry of the declaration names, and its repair creates one and writes the number GitHub gave into `project.json`. `app <role> on <owner>` asks, as the App, whether it is installed on each `code[]`
 * repository; installing one takes a person in the browser, so that row only reports.
 *
 * WHO ASKS ABOUT A BOARD. An organisation's board is read and created as the scheduler App, where the host declares one, and so is who the owner is (HEY-75): the App is asked first, so the workers' account need
 * not be signed in. A person's board never is asked as the App: GitHub gives an App no access to a user's projects. That board, and every board on a host with no App, is asked as the workers' `gh` account.
 *
 * THE HOST'S `gh` MAY BE THE ROUTING WRAPPER. It hands a call that names no token to a role's App, so the account's calls turn that off (`A11Y_APP_ROLES` empty), and it refuses a call that names no config
 * folder, token or not, so the App's calls name the workers' folder too.
 *
 * A READ GITHUB REFUSES IS NOT "NO BOARD": a board is created only where GitHub answered that there is none, so no second board is made over a missing permission. GitHub may give that same answer for a private
 * board the asking account was not given, which nothing here could tell apart; an App with the organisation's Projects permission sees every one.
 *
 * `preflight-checks/` holds the minter's questions, the queries, the repair of an absent board and the installation rows. Who asks about a board stays here: a token is minted into a folder of its own.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { AttemptAsyncWork, Attempted } from "../../../src/lib/attempt.types.ts";
import type { PluginDependencies } from "../../../src/plugins/manifest.ts";
import type { PluginCheck } from "../../../src/plugins/manifest/doctor.types.ts";
import type { PluginSettings } from "../../../src/plugins/manifest/module.types.ts";
import { asyncGhRunner } from "../gh.ts";
import { workerAccount } from "../stack/stack-extension.ts";
import { identityOfRole } from "../wrapper/identity-settings.ts";
import { NOT_SIGNED_IN } from "./doctor-gh.ts";
import type { App, AppInstallation, Asking, Board, Reach, Refusal, TrackerEntry, UninstalledApp } from "./preflight-checks.types.ts";
import { absentRow } from "./preflight-checks/absent-board.ts";
import { accountGrant, accountRunnerOf } from "./preflight-checks/account-access.ts";
import { hasBoard, ownerNamed } from "./preflight-checks/board-queries.ts";
import { installationChecks } from "./preflight-checks/installation-rows.ts";
import { askMinter, installationOn, SCHEDULER } from "./preflight-checks/minter.ts";
import { failed, installWords, leftForPerson, NeedsPersonError, ok, reasonOf, refusalIsAPersons } from "./preflight-checks/rows.ts";

/** The rows about the project's boards and the Apps' installations, read with the code host's `settings` through `dependencies`; none on a host whose declaration names no project. */
export async function preflightChecks(settings: PluginSettings, dependencies: PluginDependencies): Promise<PluginCheck[]> {
  const project = (await dependencies.declaredProject?.()) ?? null;
  if (project === null) return [];
  const boards = boardsOf(project.tracker).map((board) => boardCheck(board, { settings, deps: dependencies }));
  return Promise.all([...boards, ...installationChecks({ settings, deps: dependencies }, project.code.map(({ repo }) => repo))]);
}

/** Each board `tracker` declares, once. PURE. */
function boardsOf(tracker: readonly TrackerEntry[]): Board[] {
  const declared = tracker.filter(({ board }) => board.owner !== "");
  const isSameBoard = (one: TrackerEntry, other: TrackerEntry): boolean => one.board.owner === other.board.owner && one.board.number === other.board.number;
  return declared.filter((entry, at) => declared.findIndex((other) => isSameBoard(entry, other)) === at).map((entry) => ({
    ...entry.board, title: entry.repo.slice(entry.repo.indexOf("/") + 1), keys: declared.filter((other) => isSameBoard(entry, other)).map(({ key }) => key),
  }));
}

/** The row of one declared `board`, read with `asking`. One that cannot be asked about is unknown, which is not a pass. */
async function boardCheck(board: Board, asking: Asking): Promise<PluginCheck> {
  const name = `project board ${board.owner}#${board.number}`;
  try {
    return await readBoard(name, board, asking);
  } catch (error) {
    return unansweredRow(name, board, error);
  }
}

/** The failing row `name` of a `board` whose reading threw `error`: a person's to grant, or unknown. */
function unansweredRow(name: string, board: Board, error: unknown): PluginCheck {
  if (error instanceof NeedsPersonError) return leftForPerson(name, error.why, error.says);
  return failed(name, `whether ${board.owner} has it is unknown: ${reasonOf(error)}`, "fix what it names, then run `atomaut doctor` again");
}

/** The row `name` of `board` as GitHub answers it, with the repair that creates one where there is none. THROWS when it cannot be asked through `asking`. */
async function readBoard(name: string, board: Board, asking: Asking): Promise<PluginCheck> {
  const { owner, access } = await reachOf(board.owner, asking);
  const held = await refusalIsAPersons(access, () => hasBoard({ owner, access }, board));
  return held ? ok(name, `${board.owner} has it`) : absentRow(name, board, { reach: { owner, access }, deps: asking.deps });
}

/**
 * Who `login` is and how its boards are reached, `asking` with the settings: as the scheduler App they declare where it is installed on the organisation, else as the workers' account. THROWS a
 * {@link NeedsPersonError} when the App cannot see them.
 */
async function reachOf(login: string, asking: Asking): Promise<Reach> {
  const identity = identityOfRole(asking.settings, SCHEDULER);
  if (identity.mode !== "github-apps") return accountReach(login, asking);
  const asked = await attempted(() => installationOn(login, identity, asking.deps));
  if (!asked.ok) return personsReach(login, asking, () => asked.error);
  const { appSlug, installation } = asked.value;
  if (installation !== null) return appReach(login, { app: identity, installation }, asking);
  return personsReach(login, asking, (accountError) => notInstalled({ login, slug: identity.slug ?? appSlug }, accountError, asking));
}

/** {@link reachOf} `login` as the account the `settings` name for the workers, asked through `deps`. */
async function accountReach(login: string, { settings, deps }: Asking): Promise<Reach> {
  const account = accountRunnerOf({ settings, deps });
  const owner = await ownerNamed(account, login);
  return { owner, access: { gh: account, mayCreate: true, grant: accountGrant(login, settings, deps) } };
}

/**
 * {@link accountReach} of `login`, `asking` as it does, for an owner the App does not reach, which only a person's board may still be read for: THROWS what `why` answers for an organisation, and for an owner the account could not read
 * (given why it could not).
 */
async function personsReach(login: string, asking: Asking, why: Refusal): Promise<Reach> {
  const reach = await attempted(() => accountReach(login, asking));
  if (!reach.ok) throw why(reach.error);
  if (reach.value.owner.kind === "User") return reach.value;
  throw why(null);
}

/** Awaits `work` and returns its value, or what it was refused with. A plugin imports none of core's code, so this is its own copy of core's `attemptAsync`. */
async function attempted<T>(work: AttemptAsyncWork<T>): Promise<Attempted<T>> {
  try {
    return { ok: true, value: await work() };
  } catch (error) {
    return { ok: false, error };
  }
}

/** Why the boards of `login` are not read with the App `slug`, which is not installed there: the `accountError`, unless the account the `settings` and `deps` name is signed out, which is a person's to mend either way. */
function notInstalled({ login, slug }: UninstalledApp, accountError: unknown, { settings, deps }: Asking): unknown {
  const missing = `the scheduler App is not installed on ${login}, so its boards cannot be read`;
  if (accountError === null) return new NeedsPersonError(missing, installWords(slug, login));
  if (!NOT_SIGNED_IN.test(reasonOf(accountError))) return accountError;
  const { GH_CONFIG_DIR: directory } = workerAccount(settings.gh, deps.env);
  const signIn = `${directory === undefined ? "" : `GH_CONFIG_DIR=${directory} `}gh auth login`;
  return new NeedsPersonError(`${missing}, and ${reasonOf(accountError)}`, `${installWords(slug, login)}, or, if ${login} is your own account, sign it in (\`${signIn}\`)`);
}

/** {@link reachOf} as the scheduler App `app`, with a token of its `installation` on `login`, minted through `deps` and sent from the folder `settings` name for the workers. */
async function appReach(login: string, { app, installation }: AppInstallation, { settings, deps }: Asking): Promise<Reach> {
  const grant = `grant the scheduler App Projects: read and write on ${login}, then run \`atomaut doctor --fix\``;
  const level = installation.permissions.organization_projects;
  if (level === undefined) throw new NeedsPersonError(`the scheduler App has no permission on the projects of ${login}, so its boards cannot be read`, grant);
  const token = await installationToken(deps, app, installation.id);
  const gh = asyncGhRunner(deps, { environment: { ...workerAccount(settings.gh, deps.env), GH_TOKEN: token } });
  return { owner: await ownerNamed(gh, login), access: { gh, mayCreate: level !== "read", grant } };
}

/** A token of the scheduler App `app`'s installation `id`, minted through `dependencies` into a folder of its own that is removed, so no cached token of another installation answers. */
async function installationToken(dependencies: PluginDependencies, app: App, id: string): Promise<string> {
  const directory = mkdtempSync(join(tmpdir(), "gh-board-token-"));
  try {
    const minted = await askMinter(dependencies, { app, args: [SCHEDULER], env: { A11Y_APP_INSTALLATION_ID: id, A11Y_APP_TOKEN_DIR: directory } });
    return minted.trim();
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}
