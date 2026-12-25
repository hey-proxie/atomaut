/** Imports Node's modules, core's types (ADR 0001) and `app-token.ts` beside it, and nothing else. */
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir, userInfo } from "node:os";
import { isAbsolute, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { CodeHostWrapper, HostPlace, RoleIdentity, WrapperFile, WrapperInputs, WrapperWrite } from "../../src/plugins/contracts/code-host.ts";
import type { PluginDeps as PluginDependencies } from "../../src/plugins/manifest.ts";
import { GITHUB_ROLES } from "./app-token.ts";
import type { DivergentRolesInput, FoundWrapper, InstallationPermissions, MintFailureInput, PermissionFailure, PermissionsReading, ProbeRole, RoleApp } from "./wrapper.types.ts";
import type { PluginSettings } from "../../src/plugins/manifest.types.ts";

/** The wrapper's template, shipped beside this file. */
export const WRAPPER_TEMPLATE = fileURLToPath(new URL("./wrapper/gh", import.meta.url));

/** Where the minter and the authoring switch are, inside the tool's checkout: this folder, relative to its root. */
const PLUGIN_FOLDER = "plugins/github";
/** The canary state's file name in the host's state directory, which the authoring switch reads. Core's `host-config.ts` holds the same name (`CANARY_STATE_NAME`); `wrapper.test.ts` holds the two to one. `org-health` writes it in the host's state directory. */
export const CANARY_STATE_NAME = "machinery-canary.json";

/** The nine placeholders the template carries, filled by {@link valuesOf}. */
const PLACEHOLDER = /@@([A-Za-z0-9]+)@@/g;

/**
 * A word a `sh` single-quoted string carries exactly, whatever the declaration holds.
 *
 * @param value the text to quote
 */
const shellQuote = (value: string): string => `'${value.replaceAll('\'', String.raw`'\''`)}'`;

/**
 * Where a program of this folder is run from: the installed tool's checkout when the host names one, else the primary project's own copy of the tool.
 *
 * @param place the host's place, which names the tool's checkout when it has one
 * @param file the program's file name in this folder
 */
const programOf = (place: HostPlace, file: string): string => place.tool === undefined ? join(place.checkout, "packages/agent-org", PLUGIN_FOLDER, file) : join(place.tool, PLUGIN_FOLDER, file);

/** The default of `APP_ROLES` in a rendered wrapper, the one place a role table is written as a list. */
const WRAPPER_ROLE_DEFAULT = /^APP_ROLES=\$\{A11Y_APP_ROLES-([^}\n]*)\}$/m;
/** An arm of `app_declared()`: one role, one app. A table with no arm mints nothing, whatever `APP_ROLES` says. */
const WRAPPER_APP_ARM = /^ {4}[a-z]+\) app_id=/gm;
/** The minter's path, as the rendered wrapper names it: the one default the mint reads. */
const WRAPPER_MINT_SCRIPT = /^  app_script=\$\{A11Y_APP_TOKEN_SCRIPT:-([^}\n]+)\}$/m;
/** The defaults of the two scripts a rendered wrapper RUNS: the App minter and the authoring switch's flag script (`${TMPDIR:-/tmp}` is a scratch file, not a script). */
const WRAPPER_SCRIPT_DEFAULTS = /\$\{(?:A11Y_APP_TOKEN_SCRIPT|A11Y_GH_FLAG_SCRIPT):-([^}\n]+)\}/g;
/** The two places the wrapper carries the identity: the roles line and the `app_declared()` body. */
const WRAPPER_APP_ROLES = /^APP_ROLES=.*$/m;
const WRAPPER_APP_DECLARED = /^app_declared\(\) \{\n[\s\S]*?\n\}$/m;

/**
 * The programs a rendered wrapper runs, as the paths it defaults them to: the minter and the authoring switch's script.
 *
 * @param text the rendered wrapper's text
 */
const programsOf = (text: string): string => text.matchAll(WRAPPER_SCRIPT_DEFAULTS).map(([, path]) => path).toArray().join("\n");

/** The real home's `.local/bin`, found by the account's home and NOT by `$HOME`, which a test overrides (the incident's `binDir` came in through a copied host file). */
const realBinDirectory = (): string => join(userInfo().homedir, ".local", "bin");

/** How long a mint probe may run. */
const MINT_PROBE_MS = 30_000;

/** The minter this plugin ships, for a host that installs no wrapper to name one (a ticket-only host). */
export const MINTER = fileURLToPath(new URL("./app-token.ts", import.meta.url));

/**
 * What the role's App installation is granted, read by the minter's `permissions` mode with the same App `probeMint` mints for, or the reason it could not be read (the first line the minter printed). A dry
 * read: nothing is minted and nothing is written. The minter runs as a program, so the key is read there and never in this process.
 *
 * @param dependencies the exec and environment seams the minter runs through
 * @param script the minter program to run
 * @param options the role and the App it is read for, each named below
 * @param options.role the role whose installation is read
 * @param options.app the App the role's identity declares
 */
export function probePermissions(dependencies: Pick<PluginDependencies, "exec" | "env">, script: string, { role, app }: ProbeRole): InstallationPermissions | PermissionFailure {
  const result = dependencies.exec(dependencies.env.A11Y_APP_NODE ?? "node", [script, "permissions", role], { timeoutMs: MINT_PROBE_MS,
    env: { A11Y_APP_ID: app.appId, A11Y_APP_KEY_PATH: app.keyPath, A11Y_APP_INSTALLATION_ID: app.installationId ?? "" } });
  if (result.status !== 0) return { failure: minterReason(result) };
  return printedPermissions(result.stdout);
}

/** Why the minter that answered `result` failed: the first line it printed, or its exit status. */
function minterReason(result: ReturnType<PluginDependencies["exec"]>): string {
  return result.stderr.split("\n").find((line) => line.trim() !== "") ?? `the minter exited ${result.status}`;
}

/** The permissions the minter printed on `stdout`, or why they cannot be read from it. */
function printedPermissions(stdout: string): InstallationPermissions | PermissionFailure {
  try {
    return permissionsIn(JSON.parse(stdout));
  } catch {
    return { failure: "the minter printed something that is not JSON" };
  }
}

/** The installation's permissions, slug and page in what the minter printed, `read`, or why it holds none. */
function permissionsIn(read: PermissionsReading): InstallationPermissions | PermissionFailure {
  if (typeof read.permissions !== "object" || read.permissions === null) return { failure: "the minter printed no permissions" };
  return { permissions: read.permissions as Record<string, string>, appSlug: typeof read.appSlug === "string" ? read.appSlug : null, htmlUrl: typeof read.htmlUrl === "string" ? read.htmlUrl : null };
}

/**
 * The minter the installed wrapper would run for `inputs`, as it names it, or undefined when the wrapper names none.
 *
 * @param dependencies the seams the wrapper's text is rendered with
 * @param inputs the wrapper's inputs
 */
export const mintScriptOf = (dependencies: Pick<PluginDependencies, "exec" | "readFile" | "env">, inputs: WrapperInputs): string | undefined => WRAPPER_MINT_SCRIPT.exec(createWrapper(dependencies).file(inputs).expected ?? "")?.[1];

/** The wrapper's text for `inputs`, read from this folder, for a caller that has no dependencies of its own (a test that runs the wrapper): null when the template cannot be read. THROWS what the render refuses. */
export const renderWrapper = (inputs: WrapperInputs): string | null => createWrapper({ exec: () => ({ status: null, stdout: "", stderr: "no program" }), readFile: (path) => readFileSync(path, "utf8"), env: {} }).file(inputs).expected;

/**
 * The wrapper's operations, over the seams a test injects: `readFile` reads the template, and `exec` runs the minter for a probe.
 *
 * @param dependencies the seams the wrapper reads its template and runs its minter through
 */
export function createWrapper(dependencies: Pick<PluginDependencies, "exec" | "readFile" | "env">): CodeHostWrapper {
  const file = (inputs: WrapperInputs): WrapperFile => wrapperFileOf(dependencies, inputs);
  return {
    file,
    appRoles: (inputs) => appRolesOf(inputs),
    refusal: (write) => refusalOf(write, appRolesOf(write.inputs)),
    divergence: (inputs, found) => divergenceOf(inputs, found, file(inputs).expected),
    identityStale: (inputs, installed) => isIdentityStale(inputs, installed, file(inputs).expected),
    mintFailure: (inputs, role) => mintFailureOf({ dependencies, file, inputs, role }),
  };
}

function wrapperFileOf(dependencies: Pick<PluginDependencies, "readFile">, inputs: WrapperInputs): WrapperFile {
  const template = readTemplate(dependencies);
  return { target: join(inputs.place.binDir, "gh"), mode: 0o755, expected: template === null ? null : render(template, valuesOf(inputs)) };
}

function divergenceOf(inputs: WrapperInputs, found: FoundWrapper, expected: string | null): string | null {
  if (expected === null) return "the repository's gh wrapper could not be read, so this host cannot be compared to it";
  if (found.installed === null) return `there is no gh wrapper at ${found.target}`;
  if (found.installed === expected) return null;
  return divergentRolesOf({ inputs, target: found.target, installed: found.installed, expected });
}

function divergentRolesOf(input: DivergentRolesInput): string {
  const { inputs, target, installed, expected } = input;
  const declared = appRolesOf(inputs);
  const named = wrapperRoles(installed) ?? [];
  if (named.length === 0 && declared.length > 0) {
    return `${target} names no App role, but host.json declares ${declared.join(", ")}, so no App token is minted for any of them`;
  }
  return wrapperIdentity(installed) === wrapperIdentity(expected)
    ? `${target} is not the wrapper this repository renders from host.json, though its App roles agree`
    : `${target} names ${named.join(", ") || "no App"}, and host.json declares ${declared.join(", ") || "no App"}`;
}

function isIdentityStale(inputs: WrapperInputs, installed: string, expected: string | null): boolean {
  const wanted = expected === null ? null : wrapperIdentity(expected);
  if (wanted === null) return false;
  const has = wrapperIdentity(installed);
  if (has === null && appRolesOf(inputs).length === 0) return false;
  if (has !== wanted) return true;
  return appRolesOf(inputs).length > 0 && programsOf(installed) !== programsOf(expected!);
}

function mintFailureOf(input: MintFailureInput): string | null {
  const { dependencies, file, inputs, role } = input;
  const app = inputs.identity[role];
  if (app?.mode !== "github-apps") return null;
  const script = WRAPPER_MINT_SCRIPT.exec(file(inputs).expected ?? "")?.[1];
  return script === undefined ? "the wrapper names no minter, so no App token can be minted" : probeMint(dependencies, script, { role, app });
}

/**
 * The wrapper's template as `dependencies` read it, or null when it cannot be read.
 * @param dependencies the seam the template is read through
 */
function readTemplate(dependencies: Pick<PluginDependencies, "readFile">): string | null {
  try {
    return dependencies.readFile(WRAPPER_TEMPLATE);
  } catch {
    return null;
  }
}

/**
 * Why `role`'s token cannot be minted for `app` by `script`, or null when it can. It runs the minter the INSTALLED wrapper would run, with the declared app, into a token directory of its own,
 * so the probe never reads or writes the cache the wrapper reads. The reason is the first line the minter printed, so a key that moved or an App that was removed is the one thing to fix.
 *
 * @param dependencies the exec and environment seams the minter runs through
 * @param script the minter the installed wrapper would run
 * @param options the role and the App it is minted for, each named below
 * @param options.role the role whose token is minted
 * @param options.app the App the role's identity declares
 */
export function probeMint(dependencies: Pick<PluginDependencies, "exec" | "env">, script: string, { role, app }: ProbeRole): string | null {
  const directory = mkdtempSync(join(tmpdir(), "gh-mint-probe-"));
  try {
    return mintRefusal(dependencies, [script, role], { A11Y_APP_ID: app.appId, A11Y_APP_KEY_PATH: app.keyPath, A11Y_APP_INSTALLATION_ID: app.installationId ?? "", A11Y_APP_TOKEN_DIR: directory });
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

/**
 * Runs the minter with `arguments_` and the App's `environment` through `dependencies`: null when it printed one token, else why it did not.
 * @param dependencies the exec and env seams the minter runs through
 * @param arguments_ the arguments of the minter
 * @param environment the variables the minter runs with
 */
function mintRefusal(dependencies: Pick<PluginDependencies, "exec" | "env">, arguments_: string[], environment: Record<string, string>): string | null {
  const result = dependencies.exec(dependencies.env.A11Y_APP_NODE ?? "node", arguments_, { timeoutMs: MINT_PROBE_MS, env: environment });
  const token = result.stdout.trim();
  if (token !== "" && result.status === 0 && !/\s/.test(token)) return null;
  return minterReason(result);
}

/**
 * The identity a rendered wrapper carries, as the text of those two places, or `null` for a wrapper that has neither (a copy from before #4900). Compared as TEXT so the comparison and the
 * render cannot disagree: both are the one template filled by {@link valuesOf}.
 *
 * @param text the wrapper's text
 */
export function wrapperIdentity(text: string): string | null {
  const roles = WRAPPER_APP_ROLES.exec(text)?.[0];
  const declared = WRAPPER_APP_DECLARED.exec(text)?.[0];
  return roles === undefined || declared === undefined ? null : `${roles}\n${declared}`;
}

/**
 * The roles a rendered or installed wrapper routes to an App: `[]` for an empty table, and `null` for text with no role table at all (a copy from before #4900).
 *
 * @param text the rendered or installed wrapper's text
 */
export function wrapperRoles(text: string): string[] | null {
  const roles = WRAPPER_ROLE_DEFAULT.exec(text)?.[1];
  if (roles === undefined) return null;
  return text.matchAll(WRAPPER_APP_ARM).toArray().length === 0 ? [] : roles.split(" ").filter((role) => role !== "");
}

/**
 * Fills the template. A placeholder the values do not carry is REFUSED, by name, so a template that grew a new one before this did never installs a wrapper that still says `@@name@@`. A shell script never parses JSON on every `gh` call, which is why the wrapper is rendered from the declaration.
 *
 * @param template the wrapper's template text
 * @param values the placeholder values, by name
 */
function render(template: string, values: Readonly<Record<string, string>>): string {
  return template.replaceAll(PLACEHOLDER, (_whole, name: string) => {
    if (!Object.hasOwn(values, name)) throw new Error(`gh: \`@@${name}@@\` is a placeholder no value fills`);
    return values[name];
  });
}

/**
 * The roles the inputs declare as Apps, in the order the wrapper lists them.
 *
 * @param inputs the wrapper's inputs
 */
export function appRolesOf(inputs: WrapperInputs): string[] {
  return GITHUB_ROLES.filter((role) => inputs.identity[role]?.mode === "github-apps");
}

/**
 * What the template's placeholders are filled from.
 *
 * @param inputs the wrapper's inputs
 * @param inputs.place the host's place
 * @param inputs.accounts the folders of the workers' and leads' accounts
 * @param inputs.identity the identity each role acts as
 */
function valuesOf({ place, accounts, identity }: WrapperInputs): Record<string, string> {
  return {
    binDir: place.binDir,
    workersDir: accounts.workers, leadsDir: accounts.leads,
    appRoles: appRolesOf({ place, accounts, identity }).join(" "),
    appDeclared: ["case \"$1\" in", ...appArmsOf(identity), "    *) return 1 ;;", "  esac"].join("\n"),
    appTokenDir: place.stateEntry("app-tokens"),
    appTokenScript: programOf(place, "app-token.ts"),
    authorFlagScript: programOf(place, "author-flag.ts"),
    canaryStateFile: place.stateEntry(CANARY_STATE_NAME),
  };
}

function appArmsOf(identity: WrapperInputs["identity"]): string[] {
  return GITHUB_ROLES.flatMap((role) => {
    const app = identity[role];
    if (app?.mode !== "github-apps") return [];
    return `    ${role}) app_id=${shellQuote(app.appId)}; app_key=${shellQuote(app.keyPath)}; app_inst=${shellQuote(app.installationId ?? "")}; app_slug=${shellQuote(app.slug ?? "")} ;;`;
  });
}

/**
 * Why `write.text` may not be written, each with its reason, in this order:
 *   1. (a test run) the target is inside the real home's bin directory;
 *   2. (production, not a test run) the text runs its minter from a temporary directory;
 *   3. the text has no App role table at all;
 *   4. the text names no App while the host declares `github-apps` roles (the render is broken, or the declaration is not the host's);
 *   5. the text names no App and the installed copy names some, unless `allowNoApps` (the downgrade: the incident's case, which `host:install --allow-no-apps` takes).
 * Every path that puts the wrapper on the host asks this first, since a copy that names no App mints no token. A test run skips the temporary-directory check, since its fixtures render from temporary checkouts, and the real-bin check guards the machine's own wrapper instead.
 *
 * @param write the write that may be refused
 * @param write.target the path the wrapper would be written to
 * @param write.text the wrapper's text to write
 * @param write.installed the installed copy's text, or null when there is none
 * @param write.allowNoApps whether the host really dropped its Apps
 * @param write.under whether this is a test run
 * @param write.realBin the real home's bin directory
 * @param declared the roles the host declares as Apps
 */
function refusalOf({ target, text, installed, allowNoApps, under = process.env.ATOMAUT_UNDER_TEST === "1", realBin = realBinDirectory() }: WrapperWrite, declared: readonly string[]): string | null {
  if (under && isInside(realBin, target)) {
    return "a test run may not write the real home's bin directory: a test takes its bin directory from a fixture";
  }
  const scratch = temporaryDefault(text);
  if (!under && scratch !== null) return `the wrapper runs ${scratch}, which is in a temporary directory, so it was rendered from a scratch checkout`;
  const rendered = wrapperRoles(text);
  if (rendered === null) return "the rendered text has no App role table to check";
  if (rendered.length === 0 && declared.length > 0) return `host.json declares github-apps roles (${declared.join(", ")}), but the rendered wrapper names none`;
  if (!allowNoApps && rendered.length === 0) return droppedAppsRefusal(installed);
  return null;
}

function droppedAppsRefusal(installed: string | null): string | null {
  const named = installed === null ? [] : wrapperRoles(installed) ?? [];
  if (named.length === 0) return null;
  return `the rendered wrapper names no App role and the installed one names ${named.join(", ")}: that drops their identity. `
    + "`host:install --allow-no-apps` writes it, for a host that really dropped its Apps";
}

/** Whether `target` is `directory` or somewhere under it. */
function isInside(directory: string, target: string): boolean {
  const from = relative(resolve(directory), resolve(target));
  return from !== "" && !from.startsWith("..") && !isAbsolute(from);
}

/**
 * The first path a rendered wrapper defaults into `/tmp`, or `null`: the scratch-checkout wrapper the incident's copy was (`/tmp/claude-1000/...`). It is the system
 * `/tmp` and not `os.tmpdir()`, because a test run's own temporary directory is a fixture's, and every such fixture renders from one.
 *
 * @param text the rendered wrapper's text
 */
function temporaryDefault(text: string): string | null {
  const temporary = resolve("/tmp");
  for (const [, value] of text.matchAll(WRAPPER_SCRIPT_DEFAULTS)) {
    if (value === temporary || value.startsWith(`${temporary}/`)) return value;
  }
  return null;
}

/**
 * The wrapper's inputs, from the plugin's settings (`identity`, `gh`) and the host's place. The accounts' folders are empty text when the settings name none, which only a doctor row reads.
 *
 * @param settings the plugin's settings
 * @param place the host's place
 */
export function inputsOfSettings(settings: PluginSettings, place: HostPlace): WrapperInputs {
  const identity = typeof settings.identity === "object" && settings.identity !== null ? settings.identity as Record<string, unknown> : {};
  const gh = typeof settings.gh === "object" && settings.gh !== null ? settings.gh as Record<string, unknown> : {};
  const folder = (name: string): string => (typeof gh[name] === "string" ? gh[name] as string : "");
  return { place, accounts: { workers: folder("workers"), leads: folder("leads") }, identity: Object.fromEntries(GITHUB_ROLES.map((role) => [role, roleIdentityOf(identity[role])])) };
}

/**
 * One role's identity as a plugin's settings hold it, read leniently: the host file's reader has already refused what is malformed, so an entry that is not an App is the person's account.
 *
 * @param raw the settings entry of one role
 */
function roleIdentityOf(raw: unknown): RoleIdentity {
  const entry = typeof raw === "object" && raw !== null ? raw as Record<string, unknown> : {};
  const appId = settingText(entry, "appId");
  const keyPath = settingText(entry, "keyPath");
  if (appId === undefined || keyPath === undefined || entry.mode !== "github-apps") return { mode: "user-accounts" };
  const installationId = settingText(entry, "installationId");
  const slug = settingText(entry, "slug");
  return { mode: "github-apps", appId, keyPath, ...(installationId === undefined ? {} : { installationId }), ...(slug === undefined ? {} : { slug }) };
}

function settingText(entry: Record<string, unknown>, name: string): string | undefined {
  const value = entry[name];
  // eslint-disable-next-line unicorn/prefer-number-is-safe-integer -- an id the settings file wrote in full must come back as written, and Number.isSafeInteger would drop one past 2^53
  if (typeof value === "number" && Number.isInteger(value)) return String(value);
  return typeof value === "string" && value !== "" ? value : undefined;
}

/**
 * One role's identity as the settings declare it: an App, or the person's account when the settings name none.
 *
 * @param settings the plugin's settings
 * @param role the role whose identity is read
 */
export function identityOfRole(settings: PluginSettings, role: string): RoleIdentity {
  const identity = typeof settings.identity === "object" && settings.identity !== null ? settings.identity as Record<string, unknown> : {};
  return roleIdentityOf(identity[role]);
}

/**
 * The Apps the settings declare, by role, in the wrapper's order: what a doctor row mints for even where no wrapper is installed (a ticket-only host).
 *
 * @param settings the plugin's settings
 */
export function appsOfSettings(settings: PluginSettings): readonly RoleApp[] {
  const identity = typeof settings.identity === "object" && settings.identity !== null ? settings.identity as Record<string, unknown> : {};
  return GITHUB_ROLES.flatMap((role) => {
    const app = roleIdentityOf(identity[role]);
    return app.mode === "github-apps" ? { role, app } : [];
  });
}
