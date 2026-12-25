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
 * THE APP'S KEY IS READ BY THE MINTER ALONE (`app-token.ts`, run as a program), never in this process.
 *
 * THE HOST'S `gh` MAY BE THE ROUTING WRAPPER. It hands a call that names no token to a role's App, so the account's calls turn that off (`A11Y_APP_ROLES` empty), and it refuses a call that names no config
 * folder, token or not, so the App's calls name the workers' folder too.
 *
 * A READ GITHUB REFUSES IS NOT "NO BOARD": a board is created only where GitHub answered that there is none, so no second board is made over a missing permission. GitHub may give that same answer for a private
 * board the asking account was not given, which nothing here could tell apart; an App with the organisation's Projects permission sees every one.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { RoleIdentity } from "../../../src/plugins/contracts/code-host.ts";
import type { DeclaredProject, PluginCheck, PluginDeps, PluginRepairs, PluginSettings, Repair } from "../../../src/plugins/manifest.ts";
import type { Edit } from "../../../src/ticket-mode/settings-view/json-edit.ts";
import type { OwnerInstallation, RepositoryInstallations } from "../app-token.ts";
import { type AsyncGh, asyncGhRunner, GhFailure } from "../gh.ts";
import { workerAccount } from "../stack/stack-extension.ts";
import { NOT_SIGNED_IN } from "./doctor-gh.ts";
import { appsOfSettings, identityOfRole, MINTER } from "../wrapper.ts";

type App = Extract<RoleIdentity, { mode: "github-apps" }>;
type TrackerEntry = DeclaredProject["tracker"][number];

/** One declared board: the title one is created with (the repository's name of the first entry that declares it), and the keys of every entry that declares it. */
type Board = Readonly<{ owner: string; number: number; title: string; keys: readonly string[] }>;

/** What the rows are read with. */
type Asking = Readonly<{ settings: PluginSettings; deps: PluginDeps }>;

/** A board's owner as GitHub knows it. */
type Owner = Readonly<{ id: string; kind: "Organization" | "User" }>;

/** How the boards of one owner are reached: the `gh` that asks, whether it may create one, and what a person grants when it may not. */
type Access = Readonly<{ gh: AsyncGh; mayCreate: boolean; grant: string }>;

/** A board's owner, and how its boards are reached. */
type Reach = Readonly<{ owner: Owner; access: Access }>;

/** A role the host declares an App for. */
type RoleApp = Readonly<{ role: string; app: App }>;

/** The code repositories of one owner. */
type OwnedRepos = Readonly<{ owner: string; repos: readonly string[] }>;

/** A question for the minter: the App it is about, its arguments, and the environment laid over the App's own. */
type MinterQuestion = Readonly<{ app: App; args: readonly string[]; env?: Readonly<Record<string, string>> }>;

/** Something only a person can do on GitHub, so the row names it and no repair runs it. Its message, which a repair that met it prints, is why and what they do. */
class NeedsPerson extends Error {
  readonly why: string;
  readonly says: string;
  constructor(why: string, says: string) {
    super(`${why}: ${says}`);
    this.why = why;
    this.says = says;
  }
}

const SCHEDULER = "scheduler";
/** How long one run of the minter may take. */
const MINTER_MS = 30_000;
/** The `gh` refusals that are a missing permission or scope, which a person grants. A rate limit is none of them. */
const REFUSED_PERMISSION = /resource not accessible|not been granted the required scopes|does not have (?:the correct )?permissions?|insufficient[_ ]scopes|must have admin rights/i;
const NO_SUCH_BOARD = /could not resolve to a projectv2 with the number/i;

const ok = (name: string, detail: string): PluginCheck => ({ name, ok: true, detail, fix: null });
const failed = (name: string, detail: string, fix: string): PluginCheck => ({ name, ok: false, detail, fix });

/** The rows about the project's boards and the Apps' installations, read with the code host's `settings` through `deps`; none on a host whose declaration names no project. */
export async function preflightChecks(settings: PluginSettings, deps: PluginDeps): Promise<PluginCheck[]> {
  const project = (await deps.declaredProject?.()) ?? null;
  if (project === null) return [];
  const boards = boardsOf(project.tracker).map((board) => boardCheck(board, { settings, deps }));
  return Promise.all([...boards, ...installationChecks({ settings, deps }, project.code.map(({ repo }) => repo))]);
}

/** Each board `tracker` declares, once. PURE. */
function boardsOf(tracker: readonly TrackerEntry[]): Board[] {
  const declared = tracker.filter(({ board }) => board.owner !== "");
  const sameBoard = (one: TrackerEntry, other: TrackerEntry): boolean => one.board.owner === other.board.owner && one.board.number === other.board.number;
  return declared.filter((entry, at) => declared.findIndex((other) => sameBoard(entry, other)) === at).map((entry) => ({
    ...entry.board, title: entry.repo.slice(entry.repo.indexOf("/") + 1), keys: declared.filter((other) => sameBoard(entry, other)).map(({ key }) => key),
  }));
}

/** The row of one declared `board`, read with `asking`. One that cannot be asked about is unknown, which is not a pass. */
async function boardCheck(board: Board, asking: Asking): Promise<PluginCheck> {
  const name = `project board ${board.owner}#${board.number}`;
  try {
    return await readBoard(name, board, asking);
  } catch (err) {
    return unansweredRow(name, board, err);
  }
}

/** The failing row `name` of a `board` whose reading threw `err`: a person's to grant, or unknown. */
function unansweredRow(name: string, board: Board, err: unknown): PluginCheck {
  if (err instanceof NeedsPerson) return leftForPerson(name, err.why, err.says);
  return failed(name, `whether ${board.owner} has it is unknown: ${reasonOf(err)}`, "fix what it names, then run `atomaut doctor` again");
}

/** A failing row `name` of `detail` whose fix is a person's, as `says` it. */
const leftForPerson = (name: string, detail: string, says: string): PluginCheck => ({ ...failed(name, detail, says), repair: { item: "access", says } });

/** The first line that says why `err` happened: what `gh` printed, or the error's own message. */
function reasonOf(err: unknown): string {
  const text = err instanceof GhFailure ? err.stderr : err instanceof Error ? err.message : String(err);
  return text.split("\n").find((line) => line.trim() !== "")?.trim() ?? "no reason given";
}

/** The row `name` of `board` as GitHub answers it, with the repair that creates one where there is none. THROWS when it cannot be asked through `asking`. */
async function readBoard(name: string, board: Board, asking: Asking): Promise<PluginCheck> {
  const { owner, access } = await reachOf(board.owner, asking);
  const held = await refusalIsAPersons(access, () => hasBoard({ owner, access }, board));
  return held ? ok(name, `${board.owner} has it`) : absentRow(name, board, { reach: { owner, access }, deps: asking.deps });
}

/** The failing row `name` of a `board` GitHub does not hold, with its repair where `deps` give repairs. THROWS a {@link NeedsPerson} when the `reach` may only read there. */
function absentRow(name: string, board: Board, { reach, deps }: Readonly<{ reach: Reach; deps: PluginDeps }>): PluginCheck {
  const missing = `${board.owner} has no project board #${board.number}, which project.json declares for ${board.title}`;
  if (!reach.access.mayCreate) throw new NeedsPerson(`${missing}, and it may only be read there`, reach.access.grant);
  const row = failed(name, missing, `run \`atomaut doctor --fix\`, which creates a board and writes its number into project.json, or set that board.number to a board ${board.owner} has`);
  const { repairs } = deps;
  return repairs === undefined ? row : { ...row, repair: boardRepair(board, reach, { repairs, deps }) };
}

/** What `work` answers, with a permission GitHub refuses it thrown as the person's to grant, in the words of `access`. */
async function refusalIsAPersons<T>(access: Access, work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (err) {
    if (REFUSED_PERMISSION.test(reasonOf(err))) throw new NeedsPerson(`GitHub refused (${reasonOf(err)})`, access.grant);
    throw err;
  }
}

/** The `gh` of the workers' account that `settings` name, run through `deps` and kept from a routing wrapper's App. */
const accountRunnerOf = ({ settings, deps }: Asking): AsyncGh => asyncGhRunner(deps, { ...workerAccount(settings.gh, deps.env), A11Y_APP_ROLES: "" });

/** The field a query reaches an owner of this `kind` by. */
const rootOf = ({ kind }: Owner): "organization" | "user" => (kind === "User" ? "user" : "organization");

/** Whether the `owner` reached through `access` holds the board of `number` that the declaration gives `login`. THROWS when GitHub answers neither way. */
async function hasBoard({ owner, access }: Reach, { owner: login, number }: Board): Promise<boolean> {
  try {
    const data = await graphql(access.gh, `query($login:String!,$number:Int!){ ${rootOf(owner)}(login:$login){ projectV2(number:$number){ id } } }`, { login, number });
    return data[rootOf(owner)].projectV2 !== null;
  } catch (err) {
    if (NO_SUCH_BOARD.test(reasonOf(err))) return false;
    throw err;
  }
}

/** The `data` of one GraphQL document `query` with its `variables` (a number is sent typed), asked through `gh`. */
async function graphql(gh: AsyncGh, query: string, variables: Readonly<Record<string, string | number>>): Promise<any> {
  const fields = Object.entries(variables).flatMap(([name, value]) => [typeof value === "number" ? "-F" : "-f", `${name}=${value}`]);
  return JSON.parse(await gh(["api", "graphql", "-f", `query=${query}`, ...fields])).data;
}

/**
 * Who `login` is and how its boards are reached, `asking` with the settings: as the scheduler App they declare where it is installed on the organisation, else as the workers' account. THROWS a
 * {@link NeedsPerson} when the App cannot see them.
 */
async function reachOf(login: string, asking: Asking): Promise<Reach> {
  const identity = identityOfRole(asking.settings, SCHEDULER);
  if (identity.mode !== "github-apps") return accountReach(login, asking);
  const asked = await installationOn(login, identity, asking.deps).catch((error: unknown) => ({ error }));
  if ("error" in asked) return personsReach(login, asking, () => asked.error);
  const { appSlug, installation } = asked;
  if (installation !== null) return appReach(login, { app: identity, installation }, asking);
  return personsReach(login, asking, (accountError) => notInstalled({ login, slug: identity.slug ?? appSlug }, accountError, asking));
}

/** {@link reachOf} `login` as the account the `settings` name for the workers, asked through `deps`. */
async function accountReach(login: string, { settings, deps }: Asking): Promise<Reach> {
  const account = accountRunnerOf({ settings, deps });
  const owner = await ownerNamed(account, login);
  return { owner, access: { gh: account, mayCreate: true, grant: accountGrant(login, settings, deps) } };
}

/** The owner `login` names, asked through `gh`. THROWS when GitHub has none. */
async function ownerNamed(gh: AsyncGh, login: string): Promise<Owner> {
  const found = (await graphql(gh, "query($login:String!){ repositoryOwner(login:$login){ __typename id } }", { login })).repositoryOwner;
  if (found === null) throw new Error(`GitHub has no organisation or user named ${login}`);
  return { id: found.id, kind: found.__typename };
}

/**
 * {@link accountReach} of `login`, `asking` as it does, for an owner the App does not reach, which only a person's board may still be read for: THROWS what `why` answers for an organisation, and for an owner the account could not read
 * (given why it could not).
 */
async function personsReach(login: string, asking: Asking, why: (accountError: unknown) => unknown): Promise<Reach> {
  const reach = await accountReach(login, asking).catch((error: unknown) => {
    throw why(error);
  });
  if (reach.owner.kind === "User") return reach;
  throw why(null);
}

/** Why the boards of `login` are not read with the App `slug`, which is not installed there: the `accountError`, unless the account the `settings` and `deps` name is signed out, which is a person's to mend either way. */
function notInstalled({ login, slug }: Readonly<{ login: string; slug: string }>, accountError: unknown, { settings, deps }: Asking): unknown {
  const missing = `the scheduler App is not installed on ${login}, so its boards cannot be read`;
  if (accountError === null) return new NeedsPerson(missing, installWords(slug, login));
  if (!NOT_SIGNED_IN.test(reasonOf(accountError))) return accountError;
  const { GH_CONFIG_DIR: dir } = workerAccount(settings.gh, deps.env);
  const signIn = `${dir === undefined ? "" : `GH_CONFIG_DIR=${dir} `}gh auth login`;
  return new NeedsPerson(`${missing}, and ${reasonOf(accountError)}`, `${installWords(slug, login)}, or, if ${login} is your own account, sign it in (\`${signIn}\`)`);
}

/** What a person grants the workers' account of `settings` (in the environment of `deps`) to reach the projects of `login`. */
function accountGrant(login: string, settings: PluginSettings, deps: PluginDeps): string {
  const { GH_CONFIG_DIR: dir } = workerAccount(settings.gh, deps.env);
  const command = `${dir === undefined ? "" : `GH_CONFIG_DIR=${dir} `}gh auth refresh -s project`;
  return `give the gh account access to the projects of ${login} (\`${command}\`), then run \`atomaut doctor --fix\``;
}

/** Where the scheduler App `app` is installed on the organisation `login`, asked of the minter run through `deps`. */
async function installationOn(login: string, app: App, deps: PluginDeps): Promise<OwnerInstallation> {
  return JSON.parse(await askMinter(deps, { app, args: ["installation", SCHEDULER, login] })) as OwnerInstallation;
}

/** {@link reachOf} as the scheduler App `app`, with a token of its `installation` on `login`, minted through `deps` and sent from the folder `settings` name for the workers. */
async function appReach(login: string, { app, installation }: Readonly<{ app: App; installation: NonNullable<OwnerInstallation["installation"]> }>, { settings, deps }: Asking): Promise<Reach> {
  const grant = `grant the scheduler App Projects: read and write on ${login}, then run \`atomaut doctor --fix\``;
  const level = installation.permissions.organization_projects;
  if (level === undefined) throw new NeedsPerson(`the scheduler App has no permission on the projects of ${login}, so its boards cannot be read`, grant);
  const token = await installationToken(deps, app, installation.id);
  const gh = asyncGhRunner(deps, { ...workerAccount(settings.gh, deps.env), GH_TOKEN: token });
  return { owner: await ownerNamed(gh, login), access: { gh, mayCreate: level !== "read", grant } };
}

/** Where a person installs the App `slug` on `owner`. */
const installWords = (slug: string, owner: string): string => `install ${slug} on ${owner}: https://github.com/apps/${slug}/installations/new`;

/** What the minter, run through `deps`, prints when asked a question: its `args` about its `app`, with its `env` laid over the App's own. THROWS with the first line it printed when it fails. */
async function askMinter(deps: PluginDeps, { app, args, env = {} }: MinterQuestion): Promise<string> {
  const result = await deps.execAsync(deps.env.A11Y_APP_NODE ?? "node", [MINTER, ...args], { timeoutMs: MINTER_MS,
    env: { A11Y_APP_ID: app.appId, A11Y_APP_KEY_PATH: app.keyPath, A11Y_APP_INSTALLATION_ID: "", ...env } });
  if (result.status === 0) return result.stdout;
  throw new Error(result.stderr.split("\n").find((line) => line.trim() !== "") ?? `the minter exited ${result.status}`);
}

/** A token of the scheduler App `app`'s installation `id`, minted through `deps` into a folder of its own that is removed, so no cached token of another installation answers. */
async function installationToken(deps: PluginDeps, app: App, id: string): Promise<string> {
  const dir = mkdtempSync(join(tmpdir(), "gh-board-token-"));
  try {
    return (await askMinter(deps, { app, args: [SCHEDULER], env: { A11Y_APP_INSTALLATION_ID: id, A11Y_APP_TOKEN_DIR: dir } })).trim();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** The repair that creates a board for `board`, or takes the one its owner has of that title, through the `reach` given, and writes its number into the declaration `deps` read, with `repairs`. */
function boardRepair(board: Board, reach: Reach, { repairs, deps }: Readonly<{ repairs: PluginRepairs; deps: PluginDeps }>): Repair {
  const creates = `a project board "${board.title}" for ${board.owner}`;
  const says = `create ${creates} in place of #${board.number}, unless it has one, and write its number to project.json`;
  return { ...repairs.guarded(says, () => makeBoard(board, reach, { repairs, deps })), creates };
}

/**
 * The work of {@link boardRepair}: the board through `reach`, and its number written with `repairs`. Answers what it did. The number is read again from the declaration `deps` read, since the repair
 * of another board may have moved it; nothing is done where `board`'s entries no longer name its owner, or name a board the owner has by now.
 */
async function makeBoard(board: Board, reach: Reach, { repairs, deps }: Readonly<{ repairs: PluginRepairs; deps: PluginDeps }>): Promise<string> {
  const declared = (await deps.declaredProject?.())?.tracker ?? [];
  const entry = declared.find((one) => board.keys.includes(one.key) && one.board.owner === board.owner);
  if (entry === undefined) return "project.json changed since the row was read, so nothing was created";
  const current = { ...board, number: entry.board.number };
  if (current.number !== board.number && (await refusalIsAPersons(reach.access, () => hasBoard(reach, current)))) return `${board.owner} has #${current.number}, which project.json declares by now`;
  const taken = declared.filter((other) => other.board.owner === board.owner && !declares(other, current)).map((other) => other.board.number);
  const { number, did } = await refusalIsAPersons(reach.access, () => boardOf(reach, current, taken));
  return `${did}; ${await writeBoardNumber(repairs, current, { number, taken })}`;
}

/** Whether a tracker `entry`, as the declaration holds it, still declares `board`. PURE. */
const declares = (entry: TrackerEntry, board: Board): boolean => board.keys.includes(entry.key) && entry.board.owner === board.owner && entry.board.number === board.number;

/**
 * The board of `board`'s title, reached through `access`: the open one the `owner` has whose number no other entry declares (`taken`), as a repair that could not write its number leaves it, else a new one.
 */
async function boardOf({ owner, access }: Reach, board: Board, taken: readonly number[]): Promise<Readonly<{ number: number; did: string }>> {
  const { title, owner: login } = board;
  const listed = await graphql(access.gh, `query($login:String!,$title:String!){ ${rootOf(owner)}(login:$login){ projectsV2(first:100,query:$title){ nodes{ number title closed } } } }`, { login, title });
  const projects = listed[rootOf(owner)].projectsV2.nodes as { number: number; title: string; closed: boolean }[];
  const found = projects.find((project) => project.title === title && !project.closed && !taken.includes(project.number));
  if (found !== undefined) return { number: found.number, did: `${login} has the project board "${title}" already, #${found.number}` };
  const made = await graphql(access.gh, "mutation($ownerId:ID!,$title:String!){ createProjectV2(input:{ownerId:$ownerId,title:$title}){ projectV2{ number } } }", { ownerId: owner.id, title });
  const { number } = made.createProjectV2.projectV2;
  return { number, did: `created the project board ${login}#${number} "${title}"` };
}

/** The number GitHub gave a board, and the numbers the owner's other entries declared as it was asked for. */
type Numbered = Readonly<{ number: number; taken: readonly number[] }>;

/** Writes the `made` number with `repairs` into each entry that declares `board`, and says what is left to do. THROWS naming the number when it cannot, since the board is there by then. */
async function writeBoardNumber(repairs: PluginRepairs, board: Board, made: Numbered): Promise<string> {
  try {
    const backup = await repairs.editProjectFile((project) => numberEdits(project, board, made.number));
    return writtenWords(board, made, backup);
  } catch (err) {
    throw new Error(`the board is ${board.owner}#${made.number}, but project.json could not be written (${reasonOf(err)}): set its tracker board.number to ${made.number}`);
  }
}

/** What is said after the `number` was written for `board` (`taken` as {@link Numbered}), with the old file kept at `backup`; null is a write that changed nothing, the number declared before or the entries changed meanwhile. */
function writtenWords(board: Board, { number, taken }: Numbered, backup: string | null): string {
  if (backup === null) return number === board.number ? "project.json declares that number already" : `project.json changed meanwhile, so it was not written: set its tracker board.number to ${number}`;
  const written = `wrote board.number ${number} in project.json (the old file is kept at ${backup}): commit it, and restart a running board to read it`;
  return taken.includes(number) ? `${written}; an entry that declared ${board.owner}#${number} now declares #${board.number}, since GitHub gave #${number} to this board` : written;
}

/**
 * The edits that set `number` on each tracker entry of `project` that declares `board`, and none where no entry does. An entry of the same owner that declared `number` takes `board`'s old one: GitHub held no board
 * of its number, so the board just made must not read as that entry's. PURE.
 */
function numberEdits(project: Readonly<Record<string, unknown>>, board: Board, number: number): Edit[] {
  const tracker = project.tracker as TrackerEntry[];
  if (number === board.number || !tracker.some((entry) => declares(entry, board))) return [];
  const nextOf = (entry: TrackerEntry): number | null => {
    if (declares(entry, board)) return number;
    return entry.board.owner === board.owner && entry.board.number === number ? board.number : null;
  };
  return tracker.flatMap((entry, at) => {
    const next = nextOf(entry);
    return next === null ? [] : [{ path: ["tracker", String(at), "board", "number"], value: next }];
  });
}

/** One row for each App that `settings` declare on each owner of the `repos`, asked through `deps`. */
function installationChecks({ settings, deps }: Asking, repos: readonly string[]): Promise<PluginCheck>[] {
  const declared = [...new Set(repos.filter((repo) => repo !== ""))];
  const owners = [...new Set(declared.map((repo) => repo.split("/")[0]))];
  const owned = owners.map((owner): OwnedRepos => ({ owner, repos: declared.filter((repo) => repo.startsWith(`${owner}/`)) }));
  return appsOfSettings(settings).flatMap((roleApp) => owned.map((repositories) => installationCheck(deps, roleApp, repositories)));
}

/** Whether the `role`'s `app` is installed on each of the `owner`'s `repos`, asked as the App through `deps`. */
async function installationCheck(deps: PluginDeps, { role, app }: RoleApp, { owner, repos }: OwnedRepos): Promise<PluginCheck> {
  const name = `app ${role} on ${owner}`;
  try {
    const answer = await askInstalled(deps, { role, app }, repos);
    return installationRow(name, { role, app }, { owner, repos, ...answer });
  } catch (err) {
    return failed(name, `whether the ${role} App is installed on ${repos.join(", ")} is unknown: ${reasonOf(err)}`, `fix the key or the App host.json declares for ${role} (see the app token ${role} row), then run \`atomaut doctor\``);
  }
}

/** Which of `repos` the `role`'s `app` is missing from, asked through `deps`. THROWS as {@link askMinter} does. */
async function askInstalled(deps: PluginDeps, { role, app }: RoleApp, repos: readonly string[]): Promise<RepositoryInstallations> {
  return JSON.parse(await askMinter(deps, { app, args: ["installed", role, ...repos] }));
}

/** The row `name` for what GitHub answered of the `role`'s `app`: the `owner`'s `repos`, those `missing` it, and the App's slug `appSlug`, which the host's declared one wins over. */
function installationRow(name: string, { role, app }: RoleApp, { owner, repos, appSlug, missing }: OwnedRepos & RepositoryInstallations): PluginCheck {
  const slug = app.slug ?? appSlug;
  if (missing.length === 0) return ok(name, `${slug} is installed on ${repos.join(", ")}`);
  return leftForPerson(name, `the ${role} App ${slug} is not installed, or is suspended, on ${missing.join(", ")}`, installWords(slug, owner));
}
