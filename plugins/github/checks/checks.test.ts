// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- `gh` and `git` are a fake `exec`: no GitHub CLI runs, and no extension or remote is asked of the machine
import { test } from "node:test";
import { fakePluginDependencies } from "../../../src/plugins/fakes/dependencies.ts";
import { fakePluginRepairs } from "../../../src/plugins/fakes/repairs.ts";
import type { Runnable } from "../../../src/install/doctor/doctor-repair.types.ts";
import { stackChecks } from "./checks.ts";
import type { AskedCommand, AskedWithEnvironment, Stacks } from "./checks.types.ts";
import type { ExecResult, ExecOptions } from "../../../src/plugins/manifest.types.ts";
import type { PluginDependencies } from "../../../src/plugins/manifest.ts";
import assert from "node:assert/strict";

const LISTING = "gh stack  github/gh-stack  v0.2.1\n";
const GITHUB_ORIGIN = "git@github.com:a11ign/nbl-ui-netbox.git";
const WORKERS = { workers: "/home/agent/workers" };
const NOT_ENABLED = (): ExecResult => ({ status: 1, stdout: "", stderr: "gh: Not Found (HTTP 404)" });

const ENABLED: Stacks = () => ({ status: 0, stdout: "[]", stderr: "" });

/**
 * A machine whose `gh` lists `listing` as its extensions and answers each repository's stacks with `stacks`, and whose clones' origin is `origin`.
 * @param options the machine's answers, every field defaulted
 * @param options.listing the text `gh extension list` prints
 * @param options.stacks answers the stacks of a repository
 * @param options.origin the origin of each clone, or null for none
 * @param options.env the environment the machine runs in
 */
function machine({ listing = LISTING, stacks = ENABLED as Stacks, origin = null as string | null, env: environment = {} as Record<string, string> } = {}) {
  const asked: AskedCommand[] = [];
  const exec = (file: string, commandArguments: readonly string[], options?: ExecOptions): ExecResult => {
    asked.push({ file, args: commandArguments, options });
    if (file === "git") return origin === null ? { status: 1, stdout: "", stderr: "no origin" } : { status: 0, stdout: `${origin}\n`, stderr: "" };
    if (commandArguments[0] === "extension") return { status: 0, stdout: listing, stderr: "" };
    const repository = commandArguments[1].split("/").slice(1, 3).join("/");
    return stacks(repository);
  };
  return { asked, deps: fakePluginDependencies({ exec, execAsync: (file, commandArguments, options) => Promise.resolve(exec(file, commandArguments, options)), env: environment, clones: { netbox: "/src/netbox" } }) };
}

test("A11-106: doctor fails a missing gh stack with the install command for the workers' account, and passes when it is listed", async () => {
  const [missing] = await stackChecks({ gh: WORKERS }, machine({ listing: "gh dash  dlvhdr/gh-dash  v4.0.0\n" }).deps);
  assert.equal(missing.name, "gh stack");
  assert.equal(missing.ok, false);
  assert.equal(missing.detail, "`gh stack` is not installed, so a worker cannot link a stacked pull request");
  assert.equal(missing.fix, "GH_CONFIG_DIR=/home/agent/workers/gh gh extension install github/gh-stack, or run `atomaut onboard`");
  const [listed] = await stackChecks({ gh: WORKERS }, machine().deps);
  assert.deepEqual([listed.ok, listed.detail], [true, "github/gh-stack v0.2.1 (for GH_CONFIG_DIR=/home/agent/workers/gh)"]);
});

test("A11-500: a missing stacking extension is repaired by the install the update and onboard run, for the workers' account, and a failed install is the repair's line", async () => {
  let listing = "gh dash  dlvhdr/gh-dash  v4.0.0\n";
  let install: ExecResult = { status: 0, stdout: "", stderr: "" };
  const asked: AskedWithEnvironment[] = [];
  const exec = (file: string, commandArguments: readonly string[], options?: ExecOptions): ExecResult => {
    asked.push({ args: commandArguments, env: options?.env });
    if (commandArguments[1] === "install") {
      if (install.status === 0) listing = LISTING;
      return install;
    }
    return { status: 0, stdout: listing, stderr: "" };
  };
  const dependencies = fakePluginDependencies({ exec, execAsync: (file, commandArguments, options) => Promise.resolve(exec(file, commandArguments, options)) });
  const [withoutRepair] = await stackChecks({ gh: WORKERS }, dependencies);
  assert.equal(withoutRepair.repair, undefined, "deps that give no repairs build none");
  const [missing] = await stackChecks({ gh: WORKERS }, { ...dependencies, repairs: fakePluginRepairs() });
  const repair = missing.repair as Runnable;
  assert.equal(repair.says, "run `GH_CONFIG_DIR=/home/agent/workers/gh gh extension install github/gh-stack`");
  assert.deepEqual(await repair.run(), { ok: true, line: "installed the github/gh-stack extension (v0.2.1)" });
  const installs = asked.filter(({ args }) => args[1] === "install");
  assert.deepEqual(installs.map(({ args, env }) => [args.join(" "), env?.GH_CONFIG_DIR]), [["extension install github/gh-stack", "/home/agent/workers/gh"]], "installed once, as the workers' account");
  listing = "";
  install = { status: 1, stdout: "", stderr: "HTTP 401: Bad credentials" };
  assert.deepEqual(await repair.run(), { ok: false, line: "could not install the github/gh-stack extension: HTTP 401: Bad credentials" });
});

test("A11-106: the checks ask gh as the workers' account, and name the install command without one when no host file names it", async () => {
  const { asked, deps } = machine();
  (await stackChecks({ gh: WORKERS }, deps));
  assert.deepEqual(asked.filter(({ file }) => file === "gh").map(({ options }) => options?.env), [{ GH_CONFIG_DIR: "/home/agent/workers/gh" }]);
  const [bare] = await stackChecks({}, machine({ listing: "" }).deps);
  assert.equal(bare.fix, "gh extension install github/gh-stack, or run `atomaut onboard`");
  const fromEnvironment = machine({ listing: "", env: { GH_CONFIG_DIR: "/home/me/gh" } });
  const [fromEnvironmentCheck] = await stackChecks({}, fromEnvironment.deps);
  assert.equal(fromEnvironmentCheck.fix, "GH_CONFIG_DIR=/home/me/gh gh extension install github/gh-stack, or run `atomaut onboard`", "the environment names the account when the host file does not");
});

const enoentExec = (): ExecResult => ({ status: null, stdout: "", stderr: "spawn gh ENOENT" });

test("A11-106: the checks say gh could not list its extensions, rather than that the extension is missing", async () => {
  const [check] = await stackChecks({}, fakePluginDependencies({ exec: enoentExec, execAsync: () => Promise.resolve(enoentExec()) }));
  assert.equal(check.ok, false);
  assert.match(check.detail, /could not list its extensions.*spawn gh ENOENT/);
  assert.equal(check.fix, "install the GitHub CLI and put `gh` on PATH, then run `atomaut onboard`");
});

test("A11-106: the checks name the repository GitHub refuses stacked pull requests for, with the preview requirement", async () => {
  const checks = await stackChecks({ gh: WORKERS }, machine({ origin: GITHUB_ORIGIN, stacks: NOT_ENABLED }).deps);
  const stacks = checks.find(({ name }) => name === "stacked pull requests");
  assert.equal(stacks?.ok, false);
  assert.equal(stacks?.detail, "GitHub refuses stacked pull requests for a11ign/nbl-ui-netbox");
  assert.match(stacks?.fix ?? "", /GitHub preview that must be available to each repository/);
  assert.match(stacks?.fix ?? "", /the organization/);
  assert.match(stacks?.fix ?? "", /github\.github\.com\/gh-stack\//);
});

test("A11-106: the checks ask GitHub about each repository once, pass when GitHub enables it, and say what they could not read", async () => {
  const asked: string[] = [];
  const enabledChecks = await stackChecks({ gh: WORKERS }, machine({ origin: GITHUB_ORIGIN, stacks: (repository: string) => { asked.push(repository); return { status: 0, stdout: "[]", stderr: "" }; } }).deps);
  const enabled = enabledChecks
    .find(({ name }) => name === "stacked pull requests");
  assert.deepEqual([enabled?.ok, enabled?.detail, asked], [true, "available for a11ign/nbl-ui-netbox", ["a11ign/nbl-ui-netbox"]]);
  const unreadChecks = await stackChecks({ gh: WORKERS }, machine({ origin: GITHUB_ORIGIN, stacks: () => ({ status: 1, stdout: "", stderr: "gh: Bad credentials (HTTP 401)" }) }).deps);
  const unread = unreadChecks
    .find(({ name }) => name === "stacked pull requests");
  assert.equal(unread?.ok, false);
  assert.match(unread?.detail ?? "", /could not be read for a11ign\/nbl-ui-netbox: gh: Bad credentials/);
  assert.equal(unread?.fix, "run `gh api repos/<owner>/<repo>/stacks` with the workers' GH_CONFIG_DIR to see why");
});

test("A11-106: a host with no GitHub clone adds no stacked pull requests check, and a missing extension asks GitHub nothing", async () => {
  const none = await stackChecks({ gh: WORKERS }, machine({ origin: "/srv/git/local.git" }).deps);
  assert.deepEqual(none.map(({ name }) => name), ["gh stack"]);
  let isAsked = false;
  (await stackChecks({ gh: WORKERS }, machine({ listing: "", origin: GITHUB_ORIGIN, stacks: () => { isAsked = true; return { status: 0, stdout: "[]", stderr: "" }; } }).deps));
  assert.equal(isAsked, false, "nothing is asked of GitHub without the extension");
});

test("A11-145: a host that sets stack to false is asked nothing: no row, and gh is not run", async () => {
  const { asked, deps } = machine({ origin: GITHUB_ORIGIN });
  assert.deepEqual((await stackChecks({ stack: false, gh: WORKERS }, deps)), []);
  assert.deepEqual(asked, []);
  const found = await stackChecks({ stack: true }, deps);
  assert.equal(found.length > 0, true, "CONTROL: true, and an absent setting, require it");
});

/** `dependencies` over one clone of each of `names`, whose origin is the `a11ign` repository of its folder's name. */
function cloning(dependencies: PluginDependencies, names: readonly string[]) {
  const execAsync: typeof dependencies.execAsync = (file, commandArguments, options) => {
    if (file !== "git") return dependencies.execAsync(file, commandArguments, options);
    const folder = String(options?.cwd ?? commandArguments[1]).split("/").at(-1);
    return Promise.resolve({ status: 0, stdout: `git@github.com:a11ign/${folder}.git\n`, stderr: "" });
  };
  return { ...dependencies, execAsync, clones: Object.fromEntries(names.map((name) => [name, `/src/${name}`])) };
}

/** The stack answer for `repository`: the `limited` one is rate limited, and any other is refused with bad credentials. */
const limitedThenRefused: Stacks = (repository) => ({ status: 1, stdout: "", stderr: repository === "a11ign/limited" ? "rate limited, retry after 2027-01-15T08:00:00Z" : "gh: Bad credentials" });

test("HEY-75: a repository unread for another reason keeps the stacked row a failure beside one a rate limit left unread, which it does not name", async () => {
  const rows = await stackChecks({ gh: WORKERS }, cloning(machine({ stacks: limitedThenRefused }).deps, ["limited", "refused"]));
  assert.equal(rows[1].ok, false);
  assert.equal(rows[1].detail, "GitHub's answer could not be read for a11ign/refused: gh: Bad credentials");
});
