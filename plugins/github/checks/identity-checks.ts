import type { HostPlace } from "../../../src/plugins/contracts/code-host.ts";
import type { PluginDependencies } from "../../../src/plugins/manifest/dependencies.types.ts";
import type { PluginCheck } from "../../../src/plugins/manifest/doctor.types.ts";
import type { PluginSettings } from "../../../src/plugins/manifest/module.types.ts";
import { GH_TIMEOUT_MS } from "../gh.ts";
import { githubRepositoryOf } from "../stack/stack-extension.ts";
import { createWrapper, mintScriptOf, probeMint, probePermissions } from "../wrapper.ts";
import { appsOfSettings, identityOfRole, inputsOfSettings } from "../wrapper/identity-settings.ts";
import { MINTER } from "../wrapper/minter-answer.ts";
import { appRolesOf } from "../wrapper/render.ts";
import { wrapperRoles } from "../wrapper/rendered-text.ts";
import type { AppStatusRowInputs, ClaimIdentity, DeclaredWrapper, ScriptLookup, UnreadableAccount } from "./identity-checks.types.ts";

const ok = (name: string, detail: string): PluginCheck => ({ name, ok: true, detail, fix: null });
const failed = (name: string, detail: string, fix: string): PluginCheck => ({ name, ok: false, detail, fix });

/** The fix for a wrapper that could not be checked: the checks read the host file the tool's own checkout resolves. */
const FROM_THE_TOOLS_CHECKOUT = "run `atomaut doctor` from the checkout that host.json's `tool` names";
const REINSTALL = "run `atomaut host:install`, which renders the wrapper from host.json and writes it, or start the instance, which re-renders it";

const mintRow = (role: string, failure: string | null): PluginCheck => failure === null ? ok(`app token ${role}`, `the ${role} App mints a token`)
  : failed(`app token ${role}`, `the ${role} App's token mint failed: ${failure}`, `fix the key or the App host.json declares for ${role}, then run \`atomaut host:install\``);

/**
 * One role's row of the list: `workers, reviewer`, or `no role`.
 * @param roles the role names, in the order the row shows them
 */
const listOf = (roles: readonly string[]): string => (roles.length === 0 ? "no role" : roles.join(", "));

/** The permission GitHub names the commit status access by, and the choice it is granted with. */
const COMMIT_STATUSES = "Commit statuses";
const GRANT_WORDS = { read: "Read-only", write: "Read and write" } as const;

/**
 * Whether a granted level of `statuses` is the access the claim needs: `write` for a write, and `read` or `write` for a read.
 * @param access the access the claim needs, `read` or `write`
 * @param granted the level granted for the commit statuses permission, or undefined when none is
 */
const isGrantSufficient = (access: ClaimIdentity["access"], granted: string | undefined): boolean => granted === "write" || (access === "read" && granted === "read");

/**
 * The wrapper's rows: the installed copy is the one the host file declares, the roles it routes to Apps are the declared ones, and each declared role's App mints. A role whose mint fails names the
 * reason the minter printed first, so a key that moved or an App that was removed is the one thing to fix. A host with no project loads no gate, so it starts no reviewer and writes no review claim,
 * and gets no commit status rows; the App such a host declares is still minted for by this plugin's own minter.
 * @param settings the plugin's settings, which name the roles and the Apps they use
 * @param dependencies the functions the checks run through, including the host's place and the minter
 */
export async function wrapperChecks(settings: PluginSettings, dependencies: PluginDependencies): Promise<PluginCheck[]> {
  const reading = await dependencies.place();
  if (reading.kind === "skipped") return [];
  if (reading.kind === "unreadable") return [failed("gh wrapper", `cannot be checked: ${reading.reason}`, FROM_THE_TOOLS_CHECKOUT)];
  if (reading.kind === "no-project") {
    return [ok("gh wrapper", "not applicable: host.json declares no project, so this machine installs no wrapper"),
      ...appsOfSettings(settings).map(({ role, app }) => mintRow(role, probeMint(dependencies, MINTER, { role, app })))];
  }
  return installedWrapperRows(settings, dependencies, reading.place);
}

/**
 * The wrapper's rows for the `settings` and `deps` of the host's `place`, or the one row that says it cannot be checked.
 * @param settings the plugin's settings, which the wrapper's inputs are read from
 * @param dependencies the functions the checks run through
 * @param place the host's place, as the host file resolves it
 */
function installedWrapperRows(settings: PluginSettings, dependencies: PluginDependencies, place: HostPlace): PluginCheck[] {
  const wrapper = createWrapper(dependencies);
  const inputs = inputsOfSettings(settings, place);
  try {
    return rowsOfWrapper(settings, dependencies, { wrapper, inputs });
  } catch (error) {
    return [failed("gh wrapper", `cannot be checked: ${String((error as Error)?.message ?? error).split("\n", 1)[0]}`, FROM_THE_TOOLS_CHECKOUT)];
  }
}

/**
 * The wrapper's rows for the `settings` and `deps` of the host. THROWS when the wrapper cannot be read.
 * @param settings the plugin's settings, which name the roles and the Apps they use
 * @param dependencies the functions the checks run through
 * @param declared the wrapper and the inputs it is rendered from
 * @param declared.wrapper the wrapper the rows are read from
 * @param declared.inputs the inputs the wrapper is rendered from
 */
function rowsOfWrapper(settings: PluginSettings, dependencies: PluginDependencies, declared: DeclaredWrapper): PluginCheck[] {
  const { wrapper, inputs } = declared;
  const { target } = wrapper.file(inputs);
  const installed = textOf(target, dependencies);
  const divergence = wrapper.divergence(inputs, { target, installed });
  return [
    divergence === null ? ok("gh wrapper", "the installed wrapper is the one host.json declares") : failed("gh wrapper", divergence, REINSTALL),
    rolesRow(appRolesOf(inputs), installed),
    ...appRolesOf(inputs).map((role) => mintRow(role, wrapper.mintFailure(inputs, role))),
    ...claimStatusChecks(settings, dependencies, () => mintScriptOf(dependencies, inputs)),
  ];
}

/**
 * The rows for the identities the review claim uses, one per role core names, each App or account asked whether it can write or list a commit status. None on a machine that starts no reviewer.
 * @param settings the plugin's settings, which say how each role's identity is held
 * @param dependencies the functions the checks run through, including the policy's claim identities
 * @param script the minter's script for a role, or undefined when the wrapper names none
 */
function claimStatusChecks(settings: PluginSettings, dependencies: PluginDependencies, script: ScriptLookup): PluginCheck[] {
  return dependencies.policy.claimIdentities.map((claim) => {
    const identity = identityOfRole(settings, claim.role);
    return identity.mode === "github-apps" ? appStatusRow({ deps: dependencies, script: script(claim.role), claim, app: identity }) : accountStatusRow(dependencies, claim);
  });
}

/**
 * The row for one identity the review claim uses, when its role is an App: the App's installation is READ with its JWT, which writes nothing and mints no token, and `statuses` must be the access the claim
 * needs. A failure names the App and the exact permission to grant, and says the organisation must accept the change on the installation, since an App's permission change takes effect only then.
 * @param input the arguments of the row
 * @param input.claim.role the role of the identity the review claim uses
 * @param input.claim.access the access the claim asks for
 * @param input.deps the functions the checks run through
 * @param input.script the minter's script for the role, or undefined when the wrapper names none
 * @param input.claim the identity the review claim uses
 * @param input.app the App the role is declared as
 */
function appStatusRow({ deps, script, claim: { role, access }, app }: AppStatusRowInputs): PluginCheck {
  const name = `commit statuses ${role}`;
  const said = script === undefined ? { failure: "the wrapper names no minter, so the installation cannot be read" } : probePermissions(deps, script, { role, app });
  if ("failure" in said) {
    return failed(name, `the ${role} App's installation permissions could not be read: ${said.failure}`, `fix the key or the App host.json declares for ${role} (see the app token ${role} row), then run \`atomaut doctor\``);
  }
  const named = said.appSlug ?? `${role}`;
  if (isGrantSufficient(access, said.permissions.statuses)) return ok(name, `the ${named} App's installation has the "${COMMIT_STATUSES}" ${said.permissions.statuses} permission the review claim needs (${access})`);
  const accept = said.htmlUrl === null ? "on its installation" : `on its installation (${said.htmlUrl})`;
  return failed(name, `the ${named} App's installation has no "${COMMIT_STATUSES}" ${access} permission (it has: ${said.permissions.statuses ?? "none"})`,
    `grant the ${named} App "${COMMIT_STATUSES}: ${GRANT_WORDS[access]}" (Repository permissions) and accept the change ${accept}, then run \`atomaut doctor\``);
}

/**
 * The row for one identity the review claim uses, when its role is a user account: a commit status is posted with push access to the repository and listed with pull access, so the first GitHub
 * repository a clone names is read as that account and its `permissions` must hold the one the claim needs.
 * @param dependencies the functions the checks run through, including the clones of this host
 * @param claim the identity the review claim uses
 * @param claim.role the role's name
 * @param claim.access the access the claim needs, `read` or `write`
 * @param claim.env the environment the account's `gh` runs in, which names its config directory
 */
function accountStatusRow(dependencies: PluginDependencies, { role, access, env }: ClaimIdentity): PluginCheck {
  const name = `commit statuses ${role}`;
  const repository = firstRepositoryOf(dependencies);
  if (repository === null) return ok(name, `the ${role} role is a user account, and no clone of this host names a GitHub repository to read its access to`);
  const needs = access === "write" ? "push" : "pull";
  const result = dependencies.exec("gh", ["api", `repos/${repository}`, "--jq", ".permissions"], { timeoutMs: GH_TIMEOUT_MS, env });
  if (result.status !== 0) return unreadableAccountRow({ name, role, env, repo: repository, result });
  if (permissionsHeld(result.stdout)[needs] === true) return ok(name, `the ${role} account has ${needs} access to ${repository}, which a commit status needs (${access})`);
  return failed(name, `the ${role} account has no ${needs} access to ${repository}, which ${access === "write" ? "writing" : "listing"} a commit status needs`,
    `give the ${role} account (${env.GH_CONFIG_DIR ?? "this machine's gh account"}) ${needs} access to ${repository}, then run \`atomaut doctor\``);
}

function unreadableAccountRow({ name, role, env, repo, result }: UnreadableAccount): PluginCheck {
  const why = result.stderr.split("\n").find((line) => line.trim() !== "") ?? `exit ${result.status}`;
  return failed(name, `the ${role} account's access to ${repo} could not be read: ${why}`, `check that the ${role} account (${env.GH_CONFIG_DIR ?? "this machine's gh account"}) is signed in, then run \`atomaut doctor\``);
}

/**
 * The permissions the `stdout` of the repository read holds; an answer that is not JSON holds none, which the row says.
 * @param stdout the output of the repository read
 */
function permissionsHeld(stdout: string): Record<string, unknown> {
  try {
    return JSON.parse(stdout) as Record<string, unknown>;
  } catch {
    return {};
  }
}

/**
 * The first GitHub repository a clone of this host names, or null when none does.
 * @param dependencies the clones of this host, and the exec that reads their remotes
 */
function firstRepositoryOf(dependencies: Pick<PluginDependencies, "exec" | "clones">): string | null {
  for (const path of Object.values(dependencies.clones)) {
    const repository = githubRepositoryOfClone(path, dependencies);
    if (repository !== null) return repository;
  }
  return null;
}

/**
 * The GitHub repository the clone at `path` names as its origin, or null when it names none; `deps` runs `git`.
 * @param path the clone's directory
 * @param dependencies the exec that runs `git`
 */
function githubRepositoryOfClone(path: string, dependencies: Pick<PluginDependencies, "exec">): string | null {
  const remote = dependencies.exec("git", ["-C", path, "remote", "get-url", "origin"]);
  return remote.status === 0 ? githubRepositoryOf(remote.stdout) : null;
}

/**
 * Whether the installed wrapper routes the roles the identity setting declares, said as a row: the installed copy's role table against the declared one.
 * Said on a row of its own so a wrapper that lost a role names it.
 * @param declared the role names host.json declares as Apps
 * @param installed the installed wrapper's text, or null when none is installed
 */
function rolesRow(declared: readonly string[], installed: string | null): PluginCheck {
  const name = "wrapper roles";
  if (installed === null) {
    return declared.length === 0 ? ok(name, "no role is declared as an App, and no wrapper is installed")
      : failed(name, `host.json declares ${listOf(declared)} as Apps, and no wrapper is installed to route them`, REINSTALL);
  }
  const named = wrapperRoles(installed) ?? [];
  return named.join(" ") === declared.join(" ") ? ok(name, `the installed wrapper routes ${listOf(named)} to an App, as host.json declares`)
    : failed(name, `the installed wrapper routes ${listOf(named)} to an App, and host.json declares ${listOf(declared)}`, REINSTALL);
}

/**
 * The installed file's text, or null when there is none (or it cannot be read).
 * @param path the installed file's path
 * @param dependencies the readFile that reads it
 */
function textOf(path: string, dependencies: Pick<PluginDependencies, "readFile">): string | null {
  try {
    return dependencies.readFile(path);
  } catch {
    return null;
  }
}
