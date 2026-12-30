/**
 * Import `host-units-project.ts` first: it names the fixture project the tool resolves at import.
 * The tests import `host-units/`, which reads git history to say where an orphaned unit came from.
 */
import { PROJECT_ROOT } from "../host-units-project.ts";

import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { userInfo } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { createWrapper } from "../../../plugins/github/wrapper.ts";
import { wrapperRoles } from "../../../plugins/github/wrapper/rendered-text.ts";
import { parseHostConfig } from "../../host/host-config.ts";
import { hostIdentityInstall as coreHostIdentityInstall } from "../../host-units/gh-wrapper-and-notes/identity-install.ts";
import { ghWrapperDivergence as coreGhWrapperDivergence, startupGhWrapper as coreStartupGhWrapper } from "../../host-units/gh-wrapper-and-notes/wrapper-start-up.ts";
import { rerenderGhWrapper as coreRerenderGhWrapper, tickRerenderGhWrapper as coreTickRerenderGhWrapper } from "../../host-units/gh-wrapper-and-notes/wrapper-tick-rerender.ts";
import { writeGhWrapper as coreWriteGhWrapper } from "../../host-units/gh-wrapper-and-notes/wrapper-write.ts";
import { TOOL_ROOT } from "../../install/paths.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import type { CodeHostWrapper } from "../../plugins/contracts/code-host.ts";
import { wrapperInputsOf } from "../../plugins/handed-to-plugins/host-place.ts";
import type { Host, MintCall, MintFailureRequest, MintRun, RealBinCase, StartupRequest } from "./gh-wrapper-guard.test.types.ts";

const noMint: MintRun = () => ({ status: null, stdout: "", stderr: "a mint is not asked in this test" });
const failingMint: MintRun = () => ({ status: 2, stdout: "", stderr: "could not read the key /scratch/workers.pem\nand a second line" });
const spacedMint: MintRun = () => ({ status: 0, stdout: "two words\n", stderr: "" });
const unreadableKeyMint: MintRun = () => ({ status: 2, stdout: "", stderr: "could not read the key /scratch/workers.pem" });
/**
 * The GitHub plugin's wrapper, its template read from disk and its minter stubbed by `run`.
 * The rules are the plugin's: core's writer, installer, tick and start-up are each handed this wrapper, and its minter runs through its own exec.
 * @param run the stand-in for the minter, which a test that does not mint leaves unasked
 */
const githubWrapper = (run: MintRun = noMint): CodeHostWrapper => createWrapper({ exec: (_file, commandArguments, options) => run(commandArguments[0], commandArguments[1], { ...options?.env }), readFile: (path) => readFileSync(path, "utf8"), env: {} });
const writeGhWrapper = (request: Parameters<typeof coreWriteGhWrapper>[0]) => coreWriteGhWrapper({ wrapper: githubWrapper(), ...request });
const hostIdentityInstall = (dependencies: Parameters<typeof coreHostIdentityInstall>[0] = {}) => coreHostIdentityInstall({ wrapper: githubWrapper(), ...dependencies });
const ghWrapperDivergence = (dependencies: Parameters<typeof coreGhWrapperDivergence>[0] = {}) => coreGhWrapperDivergence({ wrapper: githubWrapper(), ...dependencies });
const rerenderGhWrapper = (dependencies: Parameters<typeof coreRerenderGhWrapper>[0] = {}) => coreRerenderGhWrapper({ wrapper: githubWrapper(), ...dependencies });
const tickRerenderGhWrapper = (dependencies: Parameters<typeof coreTickRerenderGhWrapper>[0] = {}) => coreTickRerenderGhWrapper({ wrapper: githubWrapper(), ...dependencies });
const startupGhWrapper = ({ run = noMint, ...dependencies }: StartupRequest = {}) => coreStartupGhWrapper({ wrapper: githubWrapper(run), ...dependencies });
/**
 * The wrapper's own mint probe for `role`, as the instance's start-up and doctor ask it.
 * @param role the App role whose token is minted
 * @param options the host declaration and the stand-in minter
 * @param options.host the host declaration whose inputs the wrapper is built from
 * @param options.run the stand-in for the minter
 */
const mintFailure = (role: string, { host, run }: MintFailureRequest) => githubWrapper(run).mintFailure(wrapperInputsOf(host), role);
/**
 * The wrapper as the plugin renders it for a host.
 * @param host the host declaration to render the wrapper for
 */
const wrapperText = (host: Host) => githubWrapper().file(wrapperInputsOf(host)).expected as string;

const baseHost = () => JSON.parse(readFileSync(join(PROJECT_ROOT, ".agent-org/host.json"), "utf8")) as Record<string, unknown>;
const APPS = (roles: string[]) => ({ identity: Object.fromEntries(roles.map((role) => [role, {
  mode: "github-apps", appId: `id-${role}`, keyPath: `/scratch/${role}.pem`, ...(role === "workers" && { installationId: "777" }),
}])) });

/**
 * A wrapper installed from another copy of the tool than `otherHost` names, on a host that declares an App: the tick finds it stale and reaches the writer.
 * That host's `tool` is a folder of its own, so the programs its wrapper would run differ from the installed one's.
 */
function besideAnotherCheckout() {
  const installedWrapper = installed([]);
  const checkout = join(installedWrapper.root, "old-checkout");
  mkdirSync(checkout);
  const otherHost = { ...installedWrapper.host(["workers"]), tool: checkout };
  assert.notEqual(wrapperText(otherHost), rendered(installedWrapper.root, ["workers"]), "the control: the render of the other checkout is another text");
  return { ...installedWrapper, checkout, otherHost };
}

/** A bin directory holding the wrapper as `host:install` renders it for `roles`, and the host declaration for any other set of roles. */
function installed(roles: string[]) {
  const root = temporaryDirectory("gh-wrapper-guard-");
  mkdirSync(join(root, "bin"), { recursive: true });
  const target = join(root, "bin", "gh");
  writeFileSync(target, wrapperText(hostOf(root, roles)), { mode: 0o755 });
  return { root, target, host: (declared: string[]) => hostOf(root, declared), text: () => readFileSync(target, "utf8") };
}

/**
 * A scratch host declaration (never the live one): its bin directory under `root`, and the apps it declares.
 * @param root the temporary folder that holds the bin directory
 * @param roles the App roles the host declares, none for a host with no apps
 */
function hostOf(root: string, roles: string[]) {
  return parseHostConfig(JSON.stringify({
    ...baseHost(), binDir: join(root, "bin"),
    gh: { ...(baseHost().gh as object), workers: join(root, "workers"), leads: join(root, "leads") },
    ...(roles.length > 0 && { github: APPS(roles) }),
  }), "scratch host.json");
}

/**
 * The rendered wrapper for `roles`, as text.
 * @param root the temporary folder the host declaration is built under
 * @param roles the App roles the host declares
 */
const rendered = (root: string, roles: string[]) => wrapperText(hostOf(root, roles));
/**
 * The same wrapper with its minter at a shipped checkout's path, outside any temporary directory: what production writes.
 * @param text the rendered wrapper whose minter paths are repointed
 */
const shippedCheckout = (text: string) => text
  .replace(/(A11Y_APP_TOKEN_SCRIPT:-)[^}\n]*\}/, "$1/opt/agent-org/plugins/github/app-token.ts}")
  .replace(/(A11Y_GH_FLAG_SCRIPT:-)[^}\n]*\}/, "$1/opt/agent-org/plugins/github/author-flag.ts}");

/** A write that must not happen: the refusal is what is under test, so a call here is the failure. */
const noWrite = (() => { throw new Error("a refused wrapper must not be written"); }) as never;
const noWrites = { write: noWrite, rename: noWrite, chmod: noWrite, mkdir: noWrite };
/** The dirs a `hostIdentityInstall` call needs, beside the host's own bin directory, all under `root`. */
const directoriesOf = (root: string) => ({ scriptDir: join(root, "bin"), workersDir: join(root, "workers"), leadsDir: join(root, "leads"), out: () => {} });

test("A11-84 POSITIVE: a host that declares roles renders them, and the one writer writes exactly the rendered text", () => {
  const root = temporaryDirectory("gh-wrapper-guard-write-");
  const host = hostOf(root, ["workers"]);
  const target = join(root, "bin", "gh");
  const text = rendered(root, ["workers"]);
  writeGhWrapper({ target, mode: 0o755, text, host, realBin: join(root, "elsewhere"), under: true });
  assert.equal(readFileSync(target, "utf8"), text, "byte-identical to the render");
  assert.deepEqual(wrapperRoles(readFileSync(target, "utf8")), ["workers"]);
});

test("A11-84 REFUSAL 1: an empty table while host.json declares github-apps roles is refused, and nothing is written", () => {
  const root = temporaryDirectory("gh-wrapper-guard-empty-");
  const host = hostOf(root, ["workers"]);
  const target = join(root, "bin", "gh");
  assert.throws(() => writeGhWrapper({ target, mode: 0o755, text: rendered(root, []), host, realBin: join(root, "elsewhere"), under: true, ...noWrites }),
    /host\.json declares github-apps roles \(workers\), but the rendered wrapper names none, so .* is not written/);
  assert.equal(existsSync(target), false, "nothing was written");
});

test("A11-84 REFUSAL 2, THE INCIDENT REPLAY: a wrapper naming four roles, on a host that declares none, is refused and its bytes are left as they were", () => {
  const installedWrapper = installed(["scheduler", "workers", "managers", "reviewer"]);
  const before = installedWrapper.text();
  assert.deepEqual(wrapperRoles(before), ["scheduler", "workers", "managers", "reviewer"], "the control: the installed wrapper names four roles");
  assert.throws(() => rerenderGhWrapper({ host: installedWrapper.host([]), ...noWrites }),
    /names no App role and the installed one names scheduler, workers, managers, reviewer.*`host:install --allow-no-apps`/);
  assert.equal(installedWrapper.text(), before, "the installed bytes are as they were");
});

test("A11-84 REFUSAL 2 IS THE TICK'S TOO, AS A NOTE: the tick never passes `allowNoApps`, so a downgrade is said and not written", () => {
  const installedWrapper = installed(["workers"]);
  const before = installedWrapper.text();
  const said: string[] = [];
  assert.deepEqual(tickRerenderGhWrapper({ host: installedWrapper.host([]), err: (line) => { said.push(line); } }), [], "no finding for a refused write");
  assert.match(said.join(""), /^could not re-render the gh wrapper: .*names no App role and the installed one names workers/);
  assert.equal(installedWrapper.text(), before);
});

test("A11-84 DOWNGRADE, ASKED FOR: `host:install --allow-no-apps` writes the no-app wrapper for a host that really dropped its Apps, and without it the same call throws", () => {
  const installedWrapper = installed(["workers"]);
  assert.throws(() => hostIdentityInstall({ host: installedWrapper.host([]), ...directoriesOf(installedWrapper.root) }), /--allow-no-apps/);
  assert.deepEqual(wrapperRoles(installedWrapper.text()), ["workers"], "the refused install wrote nothing");
  hostIdentityInstall({ host: installedWrapper.host([]), allowNoApps: true, ...directoriesOf(installedWrapper.root) });
  assert.deepEqual(wrapperRoles(installedWrapper.text()), [], "with the flag, the table is empty, as the host declares");
});

test("A11-84 REFUSAL 3: in production, a wrapper whose minter runs from /tmp is refused, as a scratch checkout's; a path elsewhere is the control", () => {
  const root = temporaryDirectory("gh-wrapper-guard-tmp-");
  const host = hostOf(root, ["workers"]);
  const target = join(root, "bin", "gh");
  const scratch = rendered(root, ["workers"]).replace(/(app_script=\$\{A11Y_APP_TOKEN_SCRIPT:-)[^}\n]*\}/, "$1/tmp/claude-1000/scratch/project/plugins/github/app-token.ts}");
  assert.match(scratch, /app_script=\$\{A11Y_APP_TOKEN_SCRIPT:-\/tmp\/claude-1000\/scratch\/project\/plugins\/github\/app-token\.ts\}/, "the control: the path is rewritten");
  assert.throws(() => writeGhWrapper({ target, mode: 0o755, text: scratch, host, realBin: join(root, "elsewhere"), under: false, ...noWrites }),
    /the wrapper runs \/tmp\/claude-1000\/scratch\/project\/plugins\/github\/app-token\.ts, which is in a temporary directory/);
  assert.equal(existsSync(target), false);
  const elsewhere = shippedCheckout(rendered(root, ["workers"]));
  writeGhWrapper({ target, mode: 0o755, text: elsewhere, host, realBin: join(root, "elsewhere"), under: false });
  assert.equal(readFileSync(target, "utf8"), elsewhere, "POSITIVE CONTROL: the shipped checkout's path is written");
});

test("A11-84 REFUSAL 3 IS NOT A TEST RUN'S: under a test run a fixture's checkout in a temporary directory renders and is written, and the real bin is still refused", () => {
  const root = temporaryDirectory("gh-wrapper-guard-fixture-tmp-");
  const host = hostOf(root, ["workers"]);
  const scratch = rendered(root, ["workers"]).replace(/(app_script=\$\{A11Y_APP_TOKEN_SCRIPT:-)[^}\n]*\}/, "$1/tmp/claude-1000/scratch/project/plugins/github/app-token.ts}");
  const target = join(root, "bin", "gh");
  writeGhWrapper({ target, mode: 0o755, text: scratch, host, realBin: join(root, "elsewhere"), under: true });
  assert.equal(readFileSync(target, "utf8"), scratch, "a fixture's own bin directory takes the fixture's checkout");
  assert.throws(() => writeGhWrapper({ target: join(userInfo().homedir, ".local", "bin", "gh"), mode: 0o755, text: scratch, host, under: true, ...noWrites }),
    /a test run may not write the real home's bin directory/, "the machine's own wrapper is still refused under a test run");
});

function assertRealBinRefusedWithHomeMoved({ host, text, realTarget, root }: RealBinCase) {
  const saved = process.env.HOME;
  try {
    process.env.HOME = root;
    assert.throws(() => writeGhWrapper({ target: realTarget, mode: 0o755, text, host, under: true, ...noWrites }),
      /a test run may not write the real home's bin directory/, "the real bin directory is refused even with $HOME moved");
  } finally {
    process.env.HOME = saved;
  }
}

test("A11-84 TRIPWIRE: under a test run, the real home's bin directory is refused, found by the account and not by $HOME; a fixture's bin directory is allowed", () => {
  const root = temporaryDirectory("gh-wrapper-guard-tripwire-");
  const host = hostOf(root, ["workers"]);
  const text = shippedCheckout(rendered(root, ["workers"]));
  const realTarget = join(userInfo().homedir, ".local", "bin", "gh");
  const realBefore = existsSync(realTarget) ? readFileSync(realTarget, "utf8") : null;
  assertRealBinRefusedWithHomeMoved({ host, text, realTarget, root });
  assert.equal(existsSync(realTarget) ? readFileSync(realTarget, "utf8") : null, realBefore, "the real wrapper, if there is one, is as it was");
  const fixtureBin = join(root, "realbin");
  writeGhWrapper({ target: join(fixtureBin, "gh"), mode: 0o755, text, host, realBin: fixtureBin, under: false });
  assert.equal(readFileSync(join(fixtureBin, "gh"), "utf8"), text, "CONTROL: outside a test run the same directory is written");
  writeGhWrapper({ target: join(root, "bin", "gh"), mode: 0o755, text, host, realBin: join(root, "elsewhere"), under: true });
  assert.equal(readFileSync(join(root, "bin", "gh"), "utf8"), text, "CONTROL: under a test run, a fixture's bin directory is written");
});

test("A11-84: the detector says what is wrong with the installed wrapper, and nothing when it is the one host.json declares", () => {
  const installedWrapper = installed(["workers"]);
  assert.equal(ghWrapperDivergence({ host: installedWrapper.host(["workers"]) }), null, "POSITIVE: the matching wrapper");
  writeFileSync(installedWrapper.target, rendered(installedWrapper.root, []));
  assert.match(ghWrapperDivergence({ host: installedWrapper.host(["workers"]) }) ?? "", /names no App role, but host\.json declares workers, so no App token is minted for any of them/);
  writeFileSync(installedWrapper.target, `${rendered(installedWrapper.root, ["workers"])}# hand-edited\n`);
  assert.match(ghWrapperDivergence({ host: installedWrapper.host(["workers"]) }) ?? "", /is not the wrapper this repository renders from host\.json, though its App roles agree/);
  rmSync(installedWrapper.target);
  assert.match(ghWrapperDivergence({ host: installedWrapper.host(["workers"]) }) ?? "", /there is no gh wrapper at/);
});

test("A11-84: `wrapperRoles` reads the role table of a rendered wrapper, empty as [], and text with no table as null", () => {
  const root = temporaryDirectory("gh-wrapper-guard-roles-");
  assert.deepEqual(wrapperRoles(rendered(root, ["scheduler", "workers"])), ["scheduler", "workers"]);
  assert.deepEqual(wrapperRoles(rendered(root, [])), []);
  assert.equal(wrapperRoles("#!/bin/sh\nexec /usr/bin/gh \"$@\"\n"), null, "a copy from before #4900 names no table");
});

const ok: MintRun = () => ({ status: 0, stdout: "ghs_token\n", stderr: "" });

test("A11-84: `mintFailure` runs the wrapper's own minter with the declared app and a token directory of its own, and names the first line the minter printed", () => {
  const root = temporaryDirectory("gh-wrapper-guard-mint-");
  const host = hostOf(root, ["workers"]);
  const calls: MintCall[] = [];
  assert.equal(mintFailure("workers", { host, run: (script, role, environment) => { calls.push({ script, role, env: environment }); return ok(script, role, environment); } }), null, "POSITIVE: it mints");
  assert.match(calls[0].script, /app-token\.ts$/, "the minter the wrapper names");
  assert.equal(calls[0].env.A11Y_APP_ID, "id-workers");
  assert.equal(calls[0].env.A11Y_APP_KEY_PATH, "/scratch/workers.pem");
  assert.notEqual(calls[0].env.A11Y_APP_TOKEN_DIR, undefined);
  assert.equal(existsSync(calls[0].env.A11Y_APP_TOKEN_DIR), false, "the scratch token directory is removed afterwards");

  assert.equal(mintFailure("workers", { host, run: failingMint }), "could not read the key /scratch/workers.pem", "the first line the minter printed");
  assert.equal(mintFailure("workers", { host, run: spacedMint }), "the minter exited 0", "a token is one word; a stdout of two is no token");
  assert.equal(mintFailure("scheduler", { host, run: () => { throw new Error("a role the host does not declare is not minted"); } }), null);
});

test("A11-84 START-UP: a diverged wrapper is said LOUDLY and re-rendered through the one writer, and a role that mints is said nothing", () => {
  const installedWrapper = installed([]);
  const said: string[] = [];
  const reading = startupGhWrapper({ host: installedWrapper.host(["workers"]), err: (line) => { said.push(line); }, run: ok });
  assert.match(said[0], /^ERROR gh wrapper: .*names no App role, but host\.json declares workers/);
  assert.match(said[1], new RegExp(String.raw`^re-rendered ${RegExp.escape(installedWrapper.target)} from host\.json`));
  assert.equal(reading.rerendered, installedWrapper.target);
  assert.deepEqual(wrapperRoles(installedWrapper.text()), ["workers"], "the wrapper now names what host.json declares");
  assert.equal(said.length, 2, "a role that mints is not said");
});

test("A11-84 START-UP: a re-render the guard REFUSES is logged and returned, and the instance is not stopped: the check returns", () => {
  const installedWrapper = installed(["scheduler", "workers"]);
  const before = installedWrapper.text();
  const said: string[] = [];
  const reading = startupGhWrapper({ host: installedWrapper.host([]), err: (line) => { said.push(line); }, run: ok });
  assert.equal(reading.rerendered, null);
  assert.match(reading.refused ?? "", /names no App role and the installed one names scheduler, workers/);
  assert.match(said.join(""), /ERROR gh wrapper NOT re-rendered: .*The instance starts anyway/);
  assert.equal(installedWrapper.text(), before, "the installed bytes are as they were");
});

test("A11-84 START-UP: a role whose mint fails is logged with its reason on every start, and a wrapper that is right is not re-rendered", () => {
  const installedWrapper = installed(["workers"]);
  const said: string[] = [];
  const first = startupGhWrapper({ host: installedWrapper.host(["workers"]), err: (line) => { said.push(line); }, run: unreadableKeyMint });
  assert.equal(first.divergence, null, "the matching wrapper is not re-rendered");
  assert.equal(first.rerendered, null);
  assert.match(said.join(""), /^ERROR app role workers: its token mint failed: could not read the key \/scratch\/workers\.pem\n$/);
  said.length = 0;
  startupGhWrapper({ host: installedWrapper.host(["workers"]), err: (line) => { said.push(line); }, run: unreadableKeyMint });
  assert.match(said.join(""), /ERROR app role workers/, "said again on the next start");
  said.length = 0;
  startupGhWrapper({ host: installedWrapper.host(["workers"]), err: (line) => { said.push(line); }, run: ok });
  assert.equal(said.join(""), "", "and silent once it mints");
});

test("A11-84 START-UP: the mint probe takes the run it is given, and makes one mint per declared role", () => {
  const installedWrapper = installed(["workers"]);
  const calls: string[] = [];
  startupGhWrapper({ host: installedWrapper.host(["workers"]), err: () => {}, run: (script) => { calls.push(script); return ok(script, "workers", {}); } });
  assert.equal(calls.length, 1, "one mint for the one declared role");
});

test("A11-84 START-UP: a start never CREATES a missing wrapper, as the tick never has, and says how to install it", () => {
  const root = temporaryDirectory("gh-wrapper-guard-missing-");
  const host = hostOf(root, ["workers"]);
  const target = join(root, "bin", "gh");
  const said: string[] = [];
  const reading = startupGhWrapper({ host, err: (line) => { said.push(line); }, run: ok });
  assert.equal(existsSync(target), false, "nothing was created");
  assert.equal(reading.rerendered, null);
  assert.match(reading.refused ?? "", /there is no wrapper at .*\/bin\/gh, and a start does not create/);
  assert.match(said.join(""), /ERROR gh wrapper NOT re-rendered: there is no wrapper at .*\/bin\/gh/);
});

const OTHER_TOOL = /`tool` names \S*old-checkout, .*not the tool this process runs from/;

test("HEY-428: the one writer refuses another checkout's host file, naming the host file and both folders, and writes nothing", () => {
  const { root, target, checkout, otherHost, text } = besideAnotherCheckout();
  const before = text();
  const hostFile = join(root, "host.json");
  assert.throws(() => writeGhWrapper({ target, mode: 0o755, text: wrapperText(otherHost), host: otherHost, hostFile, realBin: join(root, "elsewhere"), under: true, ...noWrites }),
    (error: Error) => error.message.startsWith(`${hostFile}: \`tool\` names ${checkout}, `) && error.message.includes(`(${TOOL_ROOT})`));
  assert.equal(text(), before);
});

test("HEY-428: the tick says another checkout's host file as a note and leaves the installed wrapper byte for byte", () => {
  const { otherHost, text } = besideAnotherCheckout();
  const before = text();
  const said: string[] = [];
  assert.deepEqual(tickRerenderGhWrapper({ host: otherHost, err: (line) => { said.push(line); } }), []);
  assert.match(said.join(""), /^could not re-render the gh wrapper: /);
  assert.match(said.join(""), OTHER_TOOL);
  assert.equal(text(), before);
});

test("HEY-428: the start-up logs another checkout's refusal, says the wrapper is left, and leaves it", () => {
  const { otherHost, text } = besideAnotherCheckout();
  const before = text();
  const said: string[] = [];
  const reading = startupGhWrapper({ host: otherHost, err: (line) => { said.push(line); }, run: ok });
  assert.match(reading.refused ?? "", OTHER_TOOL);
  assert.match(said.join(""), /ERROR gh wrapper NOT re-rendered: .*The instance starts anyway, and the installed wrapper is left as it is\./);
  assert.equal(text(), before);
});

test("HEY-428: an install from another copy than the host file's is refused and leaves the wrapper", () => {
  const { root, otherHost, text } = besideAnotherCheckout();
  const before = text();
  assert.throws(() => hostIdentityInstall({ host: otherHost, ...directoriesOf(root) }), OTHER_TOOL);
  assert.equal(text(), before);
});

test("HEY-428: `tool` naming the `current` link is the release behind it, and stops being it when the link moves", () => {
  const { root, target, host, text } = installed([]);
  const [running, next, current] = [join(root, "versions", "v1"), join(root, "versions", "v2"), join(root, "current")];
  for (const release of [running, next]) mkdirSync(release, { recursive: true });
  symlinkSync(running, current, "dir");
  const linked = { ...host(["workers"]), tool: current };
  const tick = () => tickRerenderGhWrapper({ host: linked, runsFrom: running, err: () => {} });
  assert.equal(tick().length, 1, "written from the release the link points at");
  assert.equal(text(), wrapperText(linked));
  rmSync(current);
  symlinkSync(next, current, "dir");
  writeFileSync(target, wrapperText(host([])));
  const before = text();
  assert.deepEqual(tick(), [], "the link has moved on, and this process has not");
  assert.equal(text(), before);
});
